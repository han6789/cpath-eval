"""Course-scoped retrieval. SQL is authoritative; model suggestions never write graph edges."""

import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.adapters.embedding import space
from app.config import get_settings
from app.models import CourseDocument, DocumentChunk, Problem, ProblemKnowledge
from .course_scope import course_ids  # shared/re-exported for existing callers
from . import course_scope as curriculum_scope
from .source_versions import timestamp_matches
from app.rag_contract import GraphEvidence, RagTrace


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
    excerpt_start: int = Field(default=0, ge=0)
    parse_method: str = "local"


class Retrieval(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: Literal["course-retrieval.v1"] = "course-retrieval.v1"
    status: Literal["available", "insufficient", "unavailable"]
    message: str
    sources: list[Source] = Field(default_factory=list)
    resource_gaps: list[dict[str, str]] = Field(default_factory=list)
    graph_context: GraphEvidence | None = None
    diagnostics: RagTrace | None = None
    engine_trace: dict | None = None


def valid_vector(vector, dim: int) -> bool:
    if not isinstance(vector, list) or len(vector) != dim:
        return False
    return all(
        not isinstance(value, bool)
        and isinstance(value, (int, float))
        and math.isfinite(value)
        for value in vector
    )


def document_public(db, document):
    chunks = list(db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == document.id)))
    count = len(chunks)
    dim = get_settings().embedding_dim
    vector_count = sum(valid_vector(c.vector, dim) for c in chunks)
    return {
        "parse_method": document.parse_method,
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
            "index": "complete"
            if document.status == "indexed"
            and vector_count == count
            and count
            and document.embedding_space == space(get_settings())
            else "pending",
            "vector_count": vector_count,
            "error": document.error,
        },
    }


def retrieval_documents(db, user, problem=None, course_scope=None, document_scope=None):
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
    return courses, documents


def embedding_query(query, problem=None, knowledge=(), assessment=None):
    parts = [query[:3000]]
    if problem:
        parts += [problem.title, problem.description[:1500]]
    parts += [k.name for k in knowledge]
    if assessment and assessment.applicability == "current":
        parts.append(assessment.status)
        parts += [f"{r.status}: {r.compile_error[:300]} {r.runtime_error[:200]}" for r in assessment.public_results[:3]]
    return "\n".join(parts)[:6000]


def retrieve(db, user, *, lesson_sources=(), question=None, **kwargs):
    if not get_settings().knowledge_engine_enabled:
        return Retrieval(status="unavailable", message="当前部署未启用正式知识引擎。")
    from .engine_retrieval import retrieve as engine_retrieve

    return engine_retrieve(db, user, lesson_sources=lesson_sources, question=question, **kwargs)


def resource_gaps(db, user, courses, documents, knowledge):
    relevant = {k.id: k.name for k in knowledge}
    exercised = set(
        db.scalars(
            select(ProblemKnowledge.knowledge_id)
            .join(Problem)
            .where(
                Problem.course_id.in_(courses),
                Problem.id.in_(curriculum_scope.resource_ids(db, user, "problem", courses)),
            )
        )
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
    return gaps


def sources_current(db, user, retrieval, document_scope=None):
    courses = set(course_ids(db, user))
    document_ids = set(curriculum_scope.resource_ids(db, user, "document", list(courses)))
    if document_scope is not None:
        document_ids &= set(document_scope)
    for source in retrieval.sources:
        chunk = db.get(DocumentChunk, source.chunk_id)
        doc = db.get(CourseDocument, source.document_id)
        if (
            not chunk
            or not doc
            or chunk.document_id != doc.id
            or doc.course_id not in courses
            or doc.id not in document_ids
        ):
            return False
        if source.course_id != doc.course_id or source.document_name != doc.filename:
            return False
        if source.page != chunk.page or source.locator != chunk.locator or source.chapter != chunk.chapter:
            return False
        if (
            not doc.published
            or doc.status != "indexed"
            or not timestamp_matches(source.document_revision, doc.updated_at)
        ):
            return False
        start = source.excerpt_start
        if (
            not source.excerpt
            or chunk.content[start : start + len(source.excerpt)] != source.excerpt
            or doc.embedding_space != space(get_settings())
        ):
            return False
    if retrieval.diagnostics:
        current = curriculum_scope.versions(db, retrieval.diagnostics.course_versions)
        if current != retrieval.diagnostics.course_versions or not set(current) <= courses:
            return False
    if retrieval.graph_context:
        from .legacy_rag_evidence import graph_current

        if not graph_current(db, user, retrieval):
            return False
    if retrieval.engine_trace:
        versions = retrieval.engine_trace.get("course_versions", {})
        if not set(versions) <= courses or curriculum_scope.versions(db, versions) != versions:
            return False
    return True


def validate_history_sources(db, user, messages):
    """Never resend withdrawn/course-revoked evidence via otherwise valid old dialogue."""
    from fastapi import HTTPException
    from pydantic import ValidationError

    for message in messages:
        raw = (message.evidence or {}).get("course_materials") if message.role == "assistant" else None
        if not isinstance(raw, dict):
            continue
        try:
            retrieval = Retrieval.model_validate(raw)
            if any(s.course_id not in set(course_ids(db, user)) for s in retrieval.sources):
                raise HTTPException(404, "课程不存在或没有权限")
            valid = sources_current(db, user, retrieval)
        except ValidationError:
            valid = False
        if not valid:
            raise HTTPException(409, "会话资料或发布版本已变化，请重新开始问答")
