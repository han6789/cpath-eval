"""Single formal knowledge retrieval chain backed by the RAG-Anything engine.

SQL is authoritative: the engine index is derived from exactly the documents the
caller may see (isolation happens before any model call), and every retrieved chunk
is mapped back to a ``DocumentChunk`` row so the existing literal citation validator
and ``sources_current`` re-check stay authoritative. Indexes are keyed by course,
published edition, the allowed document set and engine space; a publication or
withdrawal changes the key, so stale/private indexes are never queried.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
from pathlib import Path
from uuid import uuid4

from sqlalchemy import select

from app.adapters import knowledge_engine as engine
from app.adapters.embedding import space
from app.adapters.knowledge_engine import EngineUnavailable
from app.config import get_settings
from app.models import CourseDocument, DocumentChunk
from . import course_scope as scopes, materials


def _base_dir(settings) -> Path:
    return Path(settings.knowledge_engine_dir).resolve()


def eligible_documents(db, user, problem=None, course_scope=None, document_scope=None):
    courses, documents = materials.retrieval_documents(db, user, problem, course_scope, document_scope)
    settings = get_settings()
    eligible = [d for d in documents if d.status == "indexed" and d.embedding_space == space(settings)]
    return courses, eligible


def scope_manifest(db, settings, course_id, documents) -> dict:
    edition = scopes.published(db, course_id)
    docs = {d.id: d.content_hash for d in sorted(documents, key=lambda d: d.id)}
    return {
        "engine_space": engine.engine_space(settings),
        "course_id": course_id,
        "edition_id": edition.id if edition else "legacy",
        "documents": docs,
    }


def scope_key(manifest: dict) -> str:
    return hashlib.sha256(json.dumps(manifest, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:32]


def index_path(settings, key: str) -> Path:
    return _base_dir(settings) / key


def _chunk_items(db, documents):
    items = []
    for doc in documents:
        chunks = db.scalars(
            select(DocumentChunk).where(DocumentChunk.document_id == doc.id).order_by(DocumentChunk.position)
        )
        for chunk in chunks:
            text = f"{chunk.chapter}\n{chunk.content}" if chunk.chapter else chunk.content
            items.append((chunk.id, text))
    return items


def build_course_index(db, course_id, documents, *, force=False) -> dict:
    """Build (or reuse) the scope-isolated engine index for one course's allowed docs."""
    settings = get_settings()
    documents = [d for d in documents if d.course_id == course_id]
    manifest = scope_manifest(db, settings, course_id, documents)
    key = scope_key(manifest)
    target = index_path(settings, key)
    ready = engine.read_ready(str(target))
    if ready and ready.get("key") == key and not force:
        return {"key": key, "path": str(target), "reused": True, "documents": len(documents)}
    if not documents:
        return {"key": key, "path": str(target), "reused": False, "documents": 0, "empty": True}
    items = _chunk_items(db, documents)
    base = _base_dir(settings)
    base.mkdir(parents=True, exist_ok=True)
    staging = base / f"{key}.building-{uuid4().hex[:8]}"
    if staging.exists():
        shutil.rmtree(staging, ignore_errors=True)
    receipt = engine.build_index(settings, str(staging), items)
    manifest.update({"key": key, "chunk_count": len(items), "indexed_chunks": receipt["indexed_chunks"]})
    engine.write_ready(str(staging), manifest)
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)
    os.replace(staging, target)
    return {"key": key, "path": str(target), "reused": False, "documents": len(documents), "chunks": len(items)}


def build_indexes_for_user(db, user, course_scope=None) -> list[dict]:
    """Build indexes for every course the caller may retrieve (teacher prep / worker)."""
    courses, documents = eligible_documents(db, user, course_scope=course_scope)
    by_course = {}
    for doc in documents:
        by_course.setdefault(doc.course_id, []).append(doc)
    results = []
    for course_id in courses:
        docs = by_course.get(course_id, [])
        if docs:
            results.append(build_course_index(db, course_id, docs))
    return results


def student_documents(db, course_id):
    """Documents a student may retrieve: published edition's student-visible bindings only."""
    settings = get_settings()
    edition = scopes.published(db, course_id)
    if not edition:
        return []
    visible = {
        r["target_id"]
        for r in edition.payload.get("resources", [])
        if r["kind"] == "document" and r["visibility"] == "student"
    }
    if not visible:
        return []
    docs = db.scalars(
        select(CourseDocument).where(
            CourseDocument.course_id == course_id,
            CourseDocument.id.in_(visible),
            CourseDocument.published.is_(True),
        )
    )
    return [d for d in docs if d.status == "indexed" and d.embedding_space == space(settings)]


def build_student_index(db, course_id, *, force=False) -> dict:
    """Build the student-facing index from exactly the student-visible published documents."""
    return build_course_index(db, course_id, student_documents(db, course_id), force=force)


def _source_from_chunk(chunk, doc, similarity=0.0):
    return materials.Source(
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


def retrieve(
    db,
    user,
    *,
    query,
    problem=None,
    knowledge=(),
    assessment=None,
    course_scope=None,
    document_scope=None,
    lesson_sources=(),
    question=None,
    _limit=5,
):
    settings = get_settings()
    courses, documents = eligible_documents(db, user, problem, course_scope, document_scope)
    gaps = materials.resource_gaps(db, user, courses, documents, knowledge)
    if not documents:
        return materials.Retrieval(
            status="insufficient",
            message="课程资料证据不足：没有已发布且索引就绪的课程资料。",
            resource_gaps=gaps,
        )
    by_course = {}
    for doc in documents:
        by_course.setdefault(doc.course_id, []).append(doc)
    chunk_by_id = {
        c.id: c
        for c in db.scalars(select(DocumentChunk).where(DocumentChunk.document_id.in_([d.id for d in documents])))
    }
    doc_by_id = {d.id: d for d in documents}
    sources, seen, warnings = [], set(), []
    engine_used = False
    for course_id in courses:
        docs = by_course.get(course_id, [])
        if not docs:
            continue
        manifest = scope_manifest(db, settings, course_id, docs)
        key = scope_key(manifest)
        path = index_path(settings, key)
        ready = engine.read_ready(str(path))
        if not ready or ready.get("key") != key:
            warnings.append(f"课程 {course_id} 的知识索引尚未就绪，请先完成资料索引。")
            continue
        try:
            data = engine.query_index(
                settings, str(path), question or query, chunk_top_k=settings.knowledge_engine_chunk_top_k
            )
        except EngineUnavailable as exc:
            warnings.append(str(exc))
            continue
        engine_used = True
        for chunk_ref in data.get("chunks", []):
            chunk_id = chunk_ref.get("file_path") or chunk_ref.get("chunk_id")
            chunk = chunk_by_id.get(chunk_id)
            if not chunk or chunk_id in seen:
                continue
            doc = doc_by_id.get(chunk.document_id)
            if not doc:
                continue
            seen.add(chunk_id)
            sources.append(_source_from_chunk(chunk, doc))
    # Lesson tutoring may pin the current section's cited chunks; keep them verifiable.
    for chunk_id in lesson_sources:
        if chunk_id in seen or chunk_id not in chunk_by_id:
            continue
        chunk = chunk_by_id[chunk_id]
        doc = doc_by_id.get(chunk.document_id)
        if doc:
            seen.add(chunk_id)
            sources.append(_source_from_chunk(chunk, doc))
    sources = sources[:_limit]
    if not engine_used and not sources:
        return materials.Retrieval(
            status="unavailable" if warnings else "insufficient",
            message="；".join(warnings) if warnings else "课程资料证据不足，不能编造教材出处。",
            resource_gaps=gaps,
        )
    return materials.Retrieval(
        status="available" if sources else "insufficient",
        message="检索片段仅提供课程依据，不代表已证实学生薄弱知识。"
        if sources
        else "课程资料证据不足：没有达到相关性门槛的片段，不能编造教材出处。",
        sources=sources,
        resource_gaps=gaps,
    )