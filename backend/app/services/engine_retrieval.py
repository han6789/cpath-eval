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
import time
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4
from urllib.parse import urlsplit

from filelock import FileLock, Timeout
from sqlalchemy import select

from app.adapters import knowledge_engine as engine
from app.adapters.embedding import space
from app.adapters.knowledge_engine import EngineUnavailable
from app.config import get_settings
from app.models import CourseDocument, DocumentChunk
from . import course_scope as scopes, materials, engine_budget

BUILD_LOCK_TIMEOUT_SECONDS = 600
STALE_BUILD_SECONDS = 3600


def _base_dir(settings) -> Path:
    return Path(settings.knowledge_engine_dir).resolve()


def eligible_documents(db, user, problem=None, course_scope=None, document_scope=None):
    courses, documents = materials.retrieval_documents(db, user, problem, course_scope, document_scope)
    settings = get_settings()
    eligible = [d for d in documents if d.status == "indexed" and d.embedding_space == space(settings)]
    return courses, eligible


def _chunks_for(db, documents):
    if not documents:
        return []
    return list(
        db.scalars(
            select(DocumentChunk)
            .where(DocumentChunk.document_id.in_([d.id for d in documents]))
            .order_by(DocumentChunk.document_id, DocumentChunk.position, DocumentChunk.id)
        )
    )


def _chunk_text(chunk) -> str:
    return f"{chunk.chapter}\n{chunk.content}" if chunk.chapter else chunk.content


def _chunk_digest(chunks) -> str:
    """Identity of the exact text/position set that was embedded, not just the raw file."""
    digest = hashlib.sha256()
    for chunk in sorted(chunks, key=lambda c: (c.document_id, c.position, c.id)):
        for part in (
            chunk.document_id,
            chunk.id,
            str(chunk.position),
            str(chunk.page),
            chunk.chapter or "",
            chunk.locator or "",
            chunk.content,
        ):
            digest.update(part.encode("utf-8"))
            digest.update(b"\0")
    return digest.hexdigest()


def scope_manifest(db, settings, course_id, documents, *, chunks=None, graph=False) -> dict:
    edition = scopes.published(db, course_id)
    documents = sorted(documents, key=lambda d: d.id)
    docs = {d.id: d.content_hash for d in documents}
    if chunks is None:
        chunks = _chunks_for(db, documents)
    manifest = {
        "engine_space": engine.engine_space(settings),
        "index_format": engine.INDEX_FORMAT_VERSION,
        "course_id": course_id,
        "edition_id": edition.id if edition else "legacy",
        "documents": docs,
        "chunks_sha256": _chunk_digest(chunks),
    }
    if graph:
        url = urlsplit(settings.llm_base_url)
        host = url.hostname or ""
        if url.port:
            host += f":{url.port}"
        public_endpoint = url._replace(netloc=host, query="", fragment="").geturl().rstrip("/")
        manifest.update(graph_format="lightrag-entities-zh-v1", graph_model=public_endpoint + "|" + settings.llm_model)
    return manifest


def scope_key(manifest: dict) -> str:
    return hashlib.sha256(json.dumps(manifest, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:32]


def index_path(settings, key: str) -> Path:
    return _base_dir(settings) / key


def _chunk_items(chunks):
    return [(chunk.id, _chunk_text(chunk)) for chunk in chunks]


@contextmanager
def _locked(settings, key: str):
    base = _base_dir(settings)
    base.mkdir(parents=True, exist_ok=True)
    lock = FileLock(str(base / f"{key}.lock"), timeout=BUILD_LOCK_TIMEOUT_SECONDS)
    try:
        lock.acquire()
    except Timeout:
        raise EngineUnavailable("该课程索引正在构建中，请稍后重试。", code="engine_busy") from None
    try:
        yield
    finally:
        lock.release()


def _cleanup_stale(base: Path, key: str) -> None:
    """Remove abandoned staging/backup dirs left by a crashed build; never delete a ready one."""
    now = time.time()
    for pattern in (f"{key}.building-*", f"{key}.old-*"):
        for path in base.glob(pattern):
            try:
                if now - path.stat().st_mtime > STALE_BUILD_SECONDS:
                    shutil.rmtree(path, ignore_errors=True)
            except OSError:
                continue


def _reuse(settings, target: Path, manifest: dict) -> dict | None:
    try:
        engine.validate_index(settings, str(target), manifest)
    except EngineUnavailable:
        return None
    return {"key": manifest["key"], "path": str(target), "reused": True, "documents": len(manifest["documents"])}


def build_course_index(db, course_id, documents, *, force=False, graph=False) -> dict:
    """Build (or reuse) the scope-isolated engine index for one course's allowed docs.

    A per-key file lock serialises concurrent builds and processes; a failed build only
    touches a staging directory, so an existing ready generation stays queryable.
    """
    settings = get_settings()
    documents = [d for d in documents if d.course_id == course_id]
    if not documents:
        manifest = scope_manifest(db, settings, course_id, documents, chunks=[])
        return {
            "key": scope_key(manifest),
            "path": str(index_path(settings, scope_key(manifest))),
            "reused": False,
            "documents": 0,
            "empty": True,
        }
    chunks = _chunks_for(db, documents)
    manifest = scope_manifest(db, settings, course_id, documents, chunks=chunks, graph=graph)
    key = scope_key(manifest)
    manifest["key"] = key
    target = index_path(settings, key)
    base = _base_dir(settings)
    with _locked(settings, key):
        _cleanup_stale(base, key)
        if not force:
            reused = _reuse(settings, target, manifest)
            if reused:
                return reused
        items = _chunk_items(chunks)
        staging = base / (f"{key}.graph-checkpoint" if graph else f"{key}.building-{uuid4().hex[:8]}")
        if staging.exists() and not graph:
            shutil.rmtree(staging, ignore_errors=True)
        try:
            with engine_budget.bind(db):
                receipt = engine.build_index(settings, str(staging), items, **({"graph": True} if graph else {}))
            manifest.update({"chunk_count": len(items), "indexed_chunks": receipt["indexed_chunks"]})
            engine.write_ready(str(staging), manifest)
            engine.validate_index(settings, str(staging), manifest)
        except Exception:
            if not graph:
                shutil.rmtree(staging, ignore_errors=True)
            # A paid graph checkpoint is not queryable without a ready marker.
            # Preserve its completed document statuses for an explicit retry.
            raise
        if target.exists():
            backup = base / f"{key}.old-{uuid4().hex[:8]}"
            os.replace(target, backup)
            try:
                os.replace(staging, target)
                engine.validate_index(settings, str(target), manifest)
            except Exception:
                shutil.rmtree(target, ignore_errors=True)
                os.replace(backup, target)
                shutil.rmtree(staging, ignore_errors=True)
                raise
            shutil.rmtree(backup, ignore_errors=True)
        else:
            os.replace(staging, target)
            try:
                engine.validate_index(settings, str(target), manifest)
            except Exception:
                shutil.rmtree(target, ignore_errors=True)
                raise
    return {
        "key": key,
        "path": str(target),
        "reused": False,
        "documents": len(documents),
        "chunks": len(items),
    }


def build_indexes_for_user(db, user, course_scope=None, *, force=False) -> list[dict]:
    """Build indexes for every course the caller may retrieve (teacher prep / worker)."""
    courses, documents = eligible_documents(db, user, course_scope=course_scope)
    by_course = {}
    for doc in documents:
        by_course.setdefault(doc.course_id, []).append(doc)
    results = []
    for course_id in courses:
        docs = by_course.get(course_id, [])
        if docs:
            results.append(build_course_index(db, course_id, docs, force=force))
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
        parse_method=doc.parse_method,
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
    all_chunks = list(
        db.scalars(
            select(DocumentChunk)
            .where(DocumentChunk.document_id.in_([d.id for d in documents]))
            .order_by(DocumentChunk.document_id, DocumentChunk.position, DocumentChunk.id)
        )
    )
    chunk_by_id = {c.id: c for c in all_chunks}
    doc_by_id = {d.id: d for d in documents}
    chunks_by_course = {}
    for chunk in all_chunks:
        doc = doc_by_id.get(chunk.document_id)
        if doc:
            chunks_by_course.setdefault(doc.course_id, []).append(chunk)
    sources, seen, warnings, traces = [], set(), [], []
    engine_used = False
    engine_query = question or materials.embedding_query(query, problem, knowledge, assessment)
    for course_id in courses:
        docs = by_course.get(course_id, [])
        if not docs:
            continue
        manifest = scope_manifest(db, settings, course_id, docs, chunks=chunks_by_course.get(course_id, []))
        key = scope_key(manifest)
        path = index_path(settings, key)
        mode = "naive"
        if settings.knowledge_graph_enabled:
            graph_manifest = scope_manifest(db, settings, course_id, docs, chunks=chunks_by_course.get(course_id, []), graph=True)
            graph_manifest["key"] = scope_key(graph_manifest)
            graph_path = index_path(settings, graph_manifest["key"])
            if engine.read_ready(str(graph_path)):
                try:
                    engine.validate_index_cached(settings, str(graph_path), graph_manifest)
                    path, key, manifest, mode = graph_path, graph_manifest["key"], graph_manifest, "mix"
                except EngineUnavailable as exc:
                    warnings.append(f"实体关系索引不可用，当前使用向量索引：{exc}")
        try:
            engine.validate_index_cached(settings, str(path), {**manifest, "key": key})
        except EngineUnavailable as exc:
            warnings.append(f"课程 {course_id}：{exc}")
            continue
        try:
            with engine_budget.bind(db):
                data = engine.query_index(
                    settings, str(path), engine_query, chunk_top_k=settings.knowledge_engine_chunk_top_k,
                    **({"mode": "mix"} if mode == "mix" else {}),
                )
        except EngineUnavailable as exc:
            warnings.append(f"课程 {course_id}：{exc}")
            continue
        engine_used = True
        graph_scope = "student"
        if user.role in {"teacher", "admin"} and {d.id for d in docs} != {d.id for d in student_documents(db, course_id)}:
            graph_scope = "staff"
        traces.append(dict(course_id=course_id, key=key, mode=mode, scope=graph_scope,
                           entities=[str(v.get("entity_name", ""))[:500] for v in data.get("entities", [])[:40]],
                           relations=[dict(source=str(v.get("src_id", v.get("source", "")))[:500],
                                           target=str(v.get("tgt_id", v.get("target", "")))[:500])
                                      for v in data.get("relationships", [])[:60]]))
        for chunk_ref in data.get("chunks", []):
            chunk_id = chunk_ref.get("file_path") or chunk_ref.get("chunk_id")
            chunk = chunk_by_id.get(chunk_id)
            if not chunk or chunk_id in seen:
                continue
            doc = doc_by_id.get(chunk.document_id)
            if not doc:
                continue
            # The engine returns only a pointer; the displayed excerpt is SQL text.
            # Require the indexed text to match that row, so a stale/mis-mapped index
            # can never be shown as if it were a different passage of the textbook.
            engine_text = chunk_ref.get("content")
            if isinstance(engine_text, str) and engine_text != _chunk_text(chunk):
                warnings.append(f"课程 {course_id}：索引片段与教材原文不一致，已跳过。")
                continue
            seen.add(chunk_id)
            try:
                similarity = float(chunk_ref.get("similarity") or 0.0)
            except (TypeError, ValueError):
                similarity = 0.0
            sources.append(_source_from_chunk(chunk, doc, similarity))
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
    message = (
        "检索片段仅提供课程依据，不代表已证实学生薄弱知识。"
        if sources
        else "课程资料证据不足：没有达到相关性门槛的片段，不能编造教材出处。"
    )
    if warnings:
        message = f"{message}（部分索引不可用：{'；'.join(warnings)}）"
    return materials.Retrieval(
        status="available" if sources else "insufficient",
        message=message,
        sources=sources,
        resource_gaps=gaps,
        engine_trace=dict(version="engine-trace.v1", indexes=traces, course_versions=scopes.versions(db, courses),
                          source_chunk_ids=[s.chunk_id for s in sources]),
    )
