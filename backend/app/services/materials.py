"""Course-scoped retrieval. SQL is authoritative; model suggestions never write graph edges."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.adapters.embedding import EmbeddingUnavailable, embed, space
from app.config import get_settings
from app.models import CourseDocument, DocumentChunk, Problem, ProblemKnowledge
from .course_scope import course_ids  # shared/re-exported for existing callers
from . import course_scope as curriculum_scope
from .source_versions import timestamp_matches


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    chunk_id: str
    document_id: str
    document_name: str
    course_id: str
    page: int | None
    chapter: str
    locator: str
    excerpt: str
    similarity: float
    document_revision: str


class Retrieval(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: Literal["course-retrieval.v1"] = "course-retrieval.v1"
    status: Literal["available", "insufficient", "unavailable"]
    message: str
    sources: list[Source] = Field(default_factory=list)
    resource_gaps: list[dict[str, str]] = Field(default_factory=list)


def document_public(db, document):
    chunks = list(db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == document.id)))
    count = len(chunks)
    vector_count = sum(bool(c.vector) for c in chunks)
    return {
        **{
            k: getattr(document, k)
            for k in (
                "id",
                "course_id",
                "filename",
                "status",
                "published",
                "knowledge_ids",
                "error",
                "warnings",
                "updated_at",
            )
        },
        "chunk_count": count,
        "embedding_space": document.embedding_space,
        "content_revision": document.content_hash,
        "processing": {
            "upload": "complete",
            "parse": "complete",
            "chunk": "complete" if count else "empty",
            "embedding": "complete" if vector_count == count and count else "pending",
            "index": "complete" if document.status == "indexed" and vector_count == count and count
            and document.embedding_space == space(get_settings()) else "pending",
            "vector_count": vector_count,
            "error": document.error,
        },
    }


def retrieve(db, user, *, query, problem=None, knowledge=(), assessment=None, course_scope=None, document_scope=None):
    settings = get_settings()
    courses = course_ids(db, user)
    if course_scope is not None:
        courses = [c for c in courses if c in course_scope]
    if problem:
        courses = [problem.course_id] if problem.course_id in courses else []
    document_ids = set(curriculum_scope.resource_ids(db, user, "document", courses))
    if document_scope is not None:
        # Lesson tutoring must intersect the caller's normal permission with
        # the current edition's student-visible document bindings.
        document_ids &= set(document_scope)
    documents = list(
        db.scalars(
            select(CourseDocument)
            .where(
                CourseDocument.course_id.in_(courses),
                CourseDocument.id.in_(document_ids),
                CourseDocument.published.is_(True),
            )
            .order_by(CourseDocument.id)
        )
    )
    relevant = {k.id: k.name for k in knowledge}
    exercised = set(
        db.scalars(select(ProblemKnowledge.knowledge_id).join(Problem).where(
            Problem.course_id.in_(courses), Problem.id.in_(curriculum_scope.resource_ids(db, user, "problem", courses))
        ))
    )
    gaps = []
    for kid, name in relevant.items():
        if kid not in exercised:
            gaps.append({"knowledge_id": kid, "kind": "exercise", "message": f"{name}：当前课程缺少映射的练习。"})
        if not any(kid in d.knowledge_ids for d in documents):
            gaps.append(
                {
                    "knowledge_id": kid,
                    "kind": "material_mapping",
                    "message": f"{name}：尚无明确绑定的课程资料，请教师确认覆盖范围。",
                }
            )
    eligible = [d for d in documents if d.status == "indexed" and d.embedding_space == space(settings)]
    if not eligible:
        return Retrieval(
            status="insufficient",
            message="课程资料证据不足：没有已发布且与当前向量模型一致的索引。",
            resource_gaps=gaps,
        )
    chunks = list(
        db.scalars(
            select(DocumentChunk)
            .where(
                DocumentChunk.document_id.in_([d.id for d in eligible]),
                DocumentChunk.vector.is_not(None),
            )
            .order_by(DocumentChunk.id)
        )
    )
    # Only the question and task-specific public summaries go to the embedding provider.
    # No user identifiers, hidden tests, code history or personal learner records are sent.
    parts = [query[:3000]]
    if problem:
        parts += [problem.title, problem.description[:1500]]
    parts += list(relevant.values())
    if assessment and assessment.applicability == "current":
        parts.append(assessment.status)
        parts += [f"{r.status}: {r.compile_error[:300]} {r.runtime_error[:200]}" for r in assessment.public_results[:3]]
    try:
        vector = embed(settings, ["\n".join(parts)[:6000]])[0]
    except EmbeddingUnavailable as exc:
        return Retrieval(status="unavailable", message=str(exc), resource_gaps=gaps)
    ranked = []
    for chunk in chunks:
        if len(chunk.vector) != len(vector):
            continue
        similarity = sum(a * b for a, b in zip(vector, chunk.vector))
        if similarity >= settings.rag_min_similarity:
            ranked.append((similarity, chunk))
    ranked.sort(key=lambda pair: (-pair[0], pair[1].id))
    by_id = {d.id: d for d in eligible}
    sources = []
    for similarity, chunk in ranked[:5]:
        doc = by_id[chunk.document_id]
        sources.append(
            Source(
                chunk_id=chunk.id,
                document_id=doc.id,
                document_name=doc.filename,
                course_id=doc.course_id,
                page=chunk.page,
                chapter=chunk.chapter,
                locator=chunk.locator,
                excerpt=chunk.content,
                similarity=round(similarity, 6),
                document_revision=doc.updated_at.isoformat(),
            )
        )
    return Retrieval(
        status="available" if sources else "insufficient",
        message="检索片段仅提供课程依据，不代表已证实学生薄弱知识。"
        if sources
        else "课程资料证据不足：没有达到相关性门槛的片段，不能编造教材出处。",
        sources=sources,
        resource_gaps=gaps,
    )


def sources_current(db, user, retrieval, document_scope=None):
    courses = set(course_ids(db, user))
    document_ids = set(curriculum_scope.resource_ids(db, user, "document", list(courses)))
    if document_scope is not None:
        document_ids &= set(document_scope)
    for source in retrieval.sources:
        chunk = db.get(DocumentChunk, source.chunk_id)
        doc = db.get(CourseDocument, source.document_id)
        if (not chunk or not doc or chunk.document_id != doc.id or doc.course_id not in courses
                or doc.id not in document_ids):
            return False
        if not doc.published or doc.status != "indexed" or not timestamp_matches(source.document_revision, doc.updated_at):
            return False
        if chunk.content != source.excerpt or doc.embedding_space != space(get_settings()):
            return False
    return True
