import hashlib
import json
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.adapters.embedding import EmbeddingUnavailable, embed, space
from app.config import get_settings
from app.db import get_db
from app.models import Course, CourseDocument, DocumentChunk, Problem, Submission, User
from app.schemas import ChatInput
from app.security import current_user, teacher
from app.services.document_parser import DocumentInvalid, MAX_BYTES, parse_document
from app.services.materials import course_ids, document_public, retrieve
from app.services import course_scope
from app.services.tutor_contract import build_context
from .routes import ok, require
from .teacher import course_access

router = APIRouter(prefix="/api/v1")


class Publication(BaseModel):
    model_config = ConfigDict(extra="forbid")
    published: bool
    knowledge_ids: list[str] = Field(default_factory=list, max_length=40)


class RetrievalPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field(min_length=1, max_length=2000)


@router.post("/teacher/courses/{course_id}/retrieval-preview")
def preview_retrieval(course_id: str, payload: RetrievalPreview, user: User = Depends(teacher), db: Session = Depends(get_db)):
    course_access(db, user, course_id)
    return ok(retrieve(db, user, query=payload.query, course_scope=[course_id]).model_dump())


@router.post("/teacher/courses/{course_id}/knowledge-index")
def build_knowledge_index(course_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    """Build the scope-isolated RAG-Anything index for this course (teacher prep step)."""
    course_access(db, user, course_id)
    settings = get_settings()
    if not settings.knowledge_engine_enabled:
        raise HTTPException(409, "当前部署未启用正式知识引擎。")
    from app.services import engine_retrieval

    try:
        student = engine_retrieval.build_student_index(db, course_id)
        staff = engine_retrieval.build_indexes_for_user(db, user, course_scope=[course_id])
    except Exception as exc:
        from app.adapters.knowledge_engine import EngineUnavailable

        if isinstance(exc, EngineUnavailable):
            raise HTTPException(503, str(exc)) from None
        raise
    return ok({"student": student, "staff": staff})


def managed(db, user, id):
    doc = require(db, CourseDocument, id)
    course_access(db, user, doc.course_id)
    return doc


def require_course_knowledge(db, user, course_id, ids):
    # Global access to another course must not admit foreign IDs; keep the
    # message neutral so an unrelated course's existence is not disclosed.
    if ids and not set(ids) <= course_scope.knowledge_ids(db, user, [course_id]):
        raise HTTPException(422, "关联知识点不存在或不属于本课程")


@router.get("/materials/courses")
def courses(user: User = Depends(current_user), db: Session = Depends(get_db)):
    ids = course_ids(db, user)
    return ok([{"id": c.id, "title": c.title} for c in db.scalars(select(Course).where(Course.id.in_(ids)))])


@router.get("/teacher/materials")
def documents(course_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    course_access(db, user, course_id)
    return ok(
        [
            document_public(db, d)
            for d in db.scalars(
                select(CourseDocument)
                .where(
                    CourseDocument.course_id == course_id,
                )
                .order_by(CourseDocument.created_at.desc())
            )
        ]
    )


@router.post("/teacher/materials", status_code=201)
def upload(
    course_id: str = Form(...),
    knowledge_ids: str = Form("[]"),
    file: UploadFile = File(...),
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    course_access(db, user, course_id)
    try:
        ids = json.loads(knowledge_ids)
        if not isinstance(ids, list) or len(ids) > 40 or any(not isinstance(k, str) for k in ids):
            raise ValueError()
    except ValueError:
        raise HTTPException(422, "knowledge_ids 必须为知识点 ID 数组，最多40项") from None
    if ids:
        require_course_knowledge(db, user, course_id, ids)
    filename = Path((file.filename or "").replace("\\", "/")).name[:255]
    raw = file.file.read(MAX_BYTES + 1)
    try:
        chunks, warnings = parse_document(filename, raw)
    except DocumentInvalid as exc:
        raise HTTPException(422, str(exc)) from None
    digest = hashlib.sha256(raw).hexdigest()
    existing = db.scalar(
        select(CourseDocument).where(
            CourseDocument.course_id == course_id,
            CourseDocument.content_hash == digest,
        )
    )
    if existing:
        return ok(document_public(db, existing), duplicate=True)
    doc = CourseDocument(
        course_id=course_id,
        owner_id=user.id,
        filename=filename,
        content_hash=digest,
        original=raw,
        knowledge_ids=ids,
        warnings=warnings,
    )
    db.add(doc)
    try:
        db.flush()
        for i, chunk in enumerate(chunks):
            db.add(DocumentChunk(document_id=doc.id, position=i, **chunk))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "该文件已由另一个请求导入，请刷新列表。") from None
    return ok(document_public(db, doc))


@router.post("/teacher/materials/{id}/index")
def index(id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    doc = managed(db, user, id)
    settings = get_settings()
    if doc.status == "indexed" and doc.embedding_space == space(settings):
        return ok(document_public(db, doc), reused=True)
    chunks = list(
        db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == id).order_by(DocumentChunk.position))
    )
    try:
        vectors = embed(settings, [f"{c.chapter}\n{c.content}" for c in chunks])
    except EmbeddingUnavailable as exc:
        # Keep a previously valid index intact if a model/config change cannot be indexed.
        doc.error = str(exc)
        db.commit()
        raise HTTPException(503, str(exc)) from None
    for chunk, vector in zip(chunks, vectors):
        chunk.vector = vector
    doc.status, doc.embedding_space, doc.error = "indexed", space(settings), ""
    db.commit()
    return ok(document_public(db, doc))


@router.put("/teacher/materials/{id}")
def publication(id: str, payload: Publication, user: User = Depends(teacher), db: Session = Depends(get_db)):
    doc = managed(db, user, id)
    changed = set(payload.knowledge_ids) != set(doc.knowledge_ids)
    if changed:
        course_scope.protect_resource(db, "document", id)
    # A withdrawal that leaves the stored mapping untouched stays possible even
    # for irregular historical data; publishing or remapping is always checked.
    if payload.knowledge_ids and (payload.published or changed):
        require_course_knowledge(db, user, doc.course_id, payload.knowledge_ids)
    if payload.published and doc.status != "indexed":
        raise HTTPException(422, "请先成功建立索引再发布。")
    doc.published, doc.knowledge_ids = payload.published, payload.knowledge_ids
    db.commit()
    return ok(document_public(db, doc))


@router.delete("/teacher/materials/{id}")
def remove(id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    doc = managed(db, user, id)
    course_scope.protect_resource(db, "document", id)
    db.execute(delete(DocumentChunk).where(DocumentChunk.document_id == id))
    db.delete(doc)
    db.commit()
    return ok({"deleted": True})


@router.get("/materials/{id}/source")
def source(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    doc = require(db, CourseDocument, id)
    if doc.course_id not in course_ids(db, user) or (user.role == "student" and (
        not doc.published or id not in course_scope.resource_ids(db, user, "document")
    )):
        raise HTTPException(404, "课程资料不存在或未发布")
    # Attachment, not executable HTML; filename is encoded by the browser in the UI.
    return Response(doc.original, media_type="application/octet-stream", headers={"Content-Disposition": "attachment"})


@router.get("/submissions/{id}/materials")
def submission_materials(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.models import ChatSession, uid

    submission = require(db, Submission, id)
    if submission.user_id != user.id:
        raise HTTPException(404, "提交不存在")
    if submission.status in {"queued", "judging", "service_error"}:
        raise HTTPException(409, "本次提交尚无有效评测结果")
    payload = ChatInput(
        problem_id=submission.problem_id,
        message="如何复习本题相关课程知识？",
        expected_submission_id=id,
        current_code=submission.code,
    )
    context = build_context(db, user, ChatSession(id=uid(), user_id=user.id, problem_id=submission.problem_id), payload)
    result = retrieve(
        db,
        user,
        query=payload.message,
        problem=db.get(Problem, submission.problem_id),
        knowledge=context.knowledge,
        assessment=context.assessment,
    )
    return ok(result.model_dump())
