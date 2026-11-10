"""test_mock engine transport; real RAG-Anything path is covered by the external acceptance script.

These regressions guard the safety contract of the single formal knowledge chain:
source mapping back to SQL chunks, isolation before the model call, withdrawal
invalidation and lesson citation pinning. No developer DB or external service is read.
"""

import base64
import json
import threading
import time
from pathlib import Path

import numpy as np
import pytest

from app.adapters import knowledge_engine as engine
from app.adapters.embedding import space
from app.config import get_settings
from app.models import (
    Classroom,
    Course,
    CourseDocument,
    CourseEdition,
    CoursePublication,
    DocumentChunk,
    Enrollment,
    User,
)
from app.security import hash_password
from app.services import engine_retrieval as er
from .conftest import PASSWORD

pytestmark = pytest.mark.integration


@pytest.fixture
def engine_env(client, factory, monkeypatch, tmp_path):
    monkeypatch.setenv("KNOWLEDGE_ENGINE_ENABLED", "true")
    monkeypatch.setenv("KNOWLEDGE_ENGINE_DIR", str(tmp_path / "default-indexes"))
    monkeypatch.setenv("EMBEDDING_API_KEY", "test_mock")
    get_settings.cache_clear()
    sp = space(get_settings())
    with factory() as db:
        db.add(User(id="t-eng", username="t-eng", display_name="t", role="teacher", password_hash=hash_password(PASSWORD)))
        db.add(User(id="s-eng", username="s-eng", display_name="s", role="student", password_hash=hash_password(PASSWORD)))
        db.add(Course(id="course-eng", title="C 语言", description=""))
        db.flush()
        db.add(Classroom(id="class-eng", title="class", teacher_id="t-eng", course_id="course-eng"))
        db.flush()
        db.add(Enrollment(user_id="s-eng", class_id="class-eng"))
        visible = CourseDocument(
            id="doc-vis-eng", course_id="course-eng", owner_id="t-eng", filename="讲义.txt",
            content_hash="h-visible", status="indexed", published=True, embedding_space=sp, original=b"visible",
        )
        private = CourseDocument(
            id="doc-priv-eng", course_id="course-eng", owner_id="t-eng", filename="私有答案.txt",
            content_hash="h-private", status="indexed", published=False, embedding_space=sp, original=b"private",
        )
        db.add_all([visible, private])
        db.flush()
        db.add(DocumentChunk(id="chunk-vis-eng", document_id="doc-vis-eng", position=0, page=None,
                             chapter="循环", locator="第 1 段", content="while 先判断条件再执行循环体。"))
        db.add(DocumentChunk(id="chunk-priv-eng", document_id="doc-priv-eng", position=0, page=None,
                             chapter="答案", locator="第 1 段", content="隐藏测试标准答案 secret-42。"))
        edition = CourseEdition(id="ed-eng", course_id="course-eng", number=1, author_id="t-eng",
                                status="published", payload={"nodes": [], "resources": [
                                    {"kind": "document", "target_id": "doc-vis-eng", "visibility": "student"}]})
        db.add(edition)
        db.flush()
        db.add(CoursePublication(course_id="course-eng", edition_id="ed-eng"))
        db.commit()
    yield factory
    get_settings.cache_clear()


def _student(factory):
    with factory() as db:
        return db.get(User, "s-eng")


def write_index_files(path, items, dim, *, zero_first=False):
    """test_mock on-disk generation matching LightRAG/nano-vectordb's saved shape."""
    path = Path(path)
    path.mkdir(parents=True, exist_ok=True)
    data, chunks, docs, rows = [], {}, {}, []
    for index, (chunk_id, text) in enumerate(items):
        vector = np.zeros(dim, dtype=np.float32)
        if not (zero_first and index == 0):
            vector[index % dim] = 1.0
        rows.append(vector)
        key = f"chunk-key-{index}"
        data.append({"__id__": key, "file_path": chunk_id, "content": text})
        chunks[key] = {"file_path": chunk_id, "content": text}
        docs[chunk_id] = {"file_path": chunk_id, "content": text}
    matrix = np.vstack(rows).astype(np.float32) if rows else np.zeros((0, dim), dtype=np.float32)
    (path / "vdb_chunks.json").write_text(
        json.dumps(
            {
                "embedding_dim": dim,
                "data": data,
                "matrix": base64.b64encode(matrix.tobytes()).decode(),
            }
        ),
        encoding="utf-8",
    )
    (path / "kv_store_text_chunks.json").write_text(json.dumps(chunks), encoding="utf-8")
    (path / "kv_store_full_docs.json").write_text(json.dumps(docs), encoding="utf-8")


def write_ready_index(path, settings, manifest, items):
    write_index_files(path, items, settings.embedding_dim)
    engine.write_ready(
        str(path),
        {**manifest, "key": manifest.get("key"), "chunk_count": len(items)},
    )


@pytest.mark.parametrize("change", ["publication", "material"])
def test_index_status_requires_rebuild_after_course_changes(engine_env, client, headers, monkeypatch, change):
    """test_mock engine files; actual API manifests must detect changed SQL scope."""
    factory = engine_env
    teacher = headers("t-eng")
    url = "/api/v1/teacher/courses/course-eng/knowledge-index"

    def build(settings, path, items):
        write_index_files(path, items, settings.embedding_dim)
        return {"indexed_chunks": len(items)}

    monkeypatch.setattr(engine, "build_index", build)
    assert client.post(url, headers=teacher).status_code == 200
    initial = client.get(url, headers=teacher).json()["data"]
    assert initial["student"]["state"] == initial["staff"]["state"] == "ready"
    with factory() as db:
        if change == "publication":
            previous = db.get(CourseEdition, "ed-eng")
            db.add(CourseEdition(id="ed-eng-2", course_id="course-eng", number=2, author_id="t-eng",
                                 status="published", payload=previous.payload))
            db.flush()
            db.get(CoursePublication, "course-eng").edition_id = "ed-eng-2"
        else:
            db.get(DocumentChunk, "chunk-vis-eng").content += "test_mock 更新的教材原文。"
            db.get(CourseDocument, "doc-vis-eng").content_hash = "h-updated"
        db.commit()
    changed = client.get(url, headers=teacher).json()["data"]
    for scope in ("student", "staff"):
        assert changed[scope]["state"] == "missing"
        assert changed[scope]["key"] != initial[scope]["key"]
    assert client.post(url, headers=teacher).status_code == 200
    rebuilt = client.get(url, headers=teacher).json()["data"]
    assert rebuilt["student"]["state"] == rebuilt["staff"]["state"] == "ready"


def test_engine_maps_sources_and_excludes_private_even_if_leaked(engine_env, monkeypatch):
    factory = engine_env
    settings = get_settings()
    with factory() as db:
        user = _student(factory)
        docs = er.student_documents(db, "course-eng")
        manifest = er.scope_manifest(db, settings, "course-eng", docs)
        key = er.scope_key(manifest)
        path = er.index_path(settings, key)
        indexed = "循环\nwhile 先判断条件再执行循环体。"
        write_ready_index(path, settings, {**manifest, "key": key}, [("chunk-vis-eng", indexed)])
        # Engine pretends to return both a visible and a private chunk; mapping must drop private.
        monkeypatch.setattr(engine, "query_index", lambda *a, **k: {
            "chunks": [{"file_path": "chunk-priv-eng", "content": "leaked"},
                       {"file_path": "chunk-vis-eng", "content": indexed}],
            "entities": [], "relationships": [],
        })
        result = er.retrieve(db, user, query="while 循环", course_scope=["course-eng"])
    assert result.status == "available", result.message
    assert [s.chunk_id for s in result.sources] == ["chunk-vis-eng"]
    assert result.sources[0].excerpt == "while 先判断条件再执行循环体。"
    assert result.sources[0].document_id == "doc-vis-eng"
    assert all("secret-42" not in s.excerpt for s in result.sources)
    # Engine sources carry no rag2 diagnostics; the existing literal/permission re-check must still pass.
    from app.services.materials import sources_current

    with factory() as db:
        assert sources_current(db, _student(factory), result) is True


def test_engine_scope_key_changes_when_visible_set_changes(engine_env):
    factory = engine_env
    settings = get_settings()
    with factory() as db:
        docs = er.student_documents(db, "course-eng")
        key_before = er.scope_key(er.scope_manifest(db, settings, "course-eng", docs))
        # Withdraw the document from the published edition -> student set empties -> key changes.
        edition = db.get(CourseEdition, "ed-eng")
        edition.payload = {"nodes": [], "resources": []}
        db.commit()
        docs_after = er.student_documents(db, "course-eng")
        key_after = er.scope_key(er.scope_manifest(db, settings, "course-eng", docs_after))
    assert docs_after == []
    assert key_before != key_after


def test_engine_missing_index_is_not_faked(engine_env, monkeypatch):
    factory = engine_env
    monkeypatch.setattr(engine, "read_ready", lambda p: None)
    with factory() as db:
        result = er.retrieve(db, _student(factory), query="while", course_scope=["course-eng"])
    assert result.status in {"insufficient", "unavailable"}
    assert result.sources == []


def test_engine_lesson_sources_pinned(engine_env, monkeypatch):
    factory = engine_env
    settings = get_settings()
    with factory() as db:
        user = _student(factory)
        docs = er.student_documents(db, "course-eng")
        manifest = er.scope_manifest(db, settings, "course-eng", docs)
        key = er.scope_key(manifest)
        path = er.index_path(settings, key)
        write_ready_index(path, settings, {**manifest, "key": key}, [("chunk-vis-eng", "while 先判断条件再执行循环体。")])
        monkeypatch.setattr(engine, "query_index", lambda *a, **k: {"chunks": [], "entities": [], "relationships": []})
        result = er.retrieve(db, user, query="本节问题", course_scope=["course-eng"],
                             document_scope={"doc-vis-eng"}, lesson_sources=["chunk-vis-eng"])
    assert [s.chunk_id for s in result.sources] == ["chunk-vis-eng"]


def test_build_index_writes_ready_and_reuses(engine_env, monkeypatch, tmp_path):
    factory = engine_env
    monkeypatch.setenv("KNOWLEDGE_ENGINE_DIR", str(tmp_path / "indexes"))
    get_settings.cache_clear()
    calls = []

    def fake_build(settings, wd, items):
        write_index_files(wd, items, settings.embedding_dim)
        calls.append(items)
        return {"indexed_chunks": len(items)}

    monkeypatch.setattr(engine, "build_index", fake_build)
    with factory() as db:
        docs = er.student_documents(db, "course-eng")
        first = er.build_course_index(db, "course-eng", docs)
        second = er.build_course_index(db, "course-eng", docs)
    assert first["reused"] is False and first["chunks"] == 1
    assert second["reused"] is True
    assert len(calls) == 1  # reuse must not rebuild
    assert calls[0][0][0] == "chunk-vis-eng"
    ready = engine.read_ready(first["path"])
    assert ready["documents"] == {"doc-vis-eng": "h-visible"}


def test_build_course_index_failure_leaves_no_ready(engine_env, monkeypatch, tmp_path):
    factory = engine_env
    monkeypatch.setenv("KNOWLEDGE_ENGINE_DIR", str(tmp_path / "indexes"))
    get_settings.cache_clear()

    def fail_build(settings, wd, items):
        raise engine.EngineUnavailable("模型超时", code="engine_partial_failure")

    monkeypatch.setattr(engine, "build_index", fail_build)
    with factory() as db:
        docs = er.student_documents(db, "course-eng")
        with pytest.raises(engine.EngineUnavailable):
            er.build_course_index(db, "course-eng", docs)
    # A failed build must not leave a ready index or staging directory that retrieval would trust.
    assert list((tmp_path / "indexes").glob("*/_ready.json")) == []
    assert list((tmp_path / "indexes").glob("*.building-*")) == []


def test_engine_space_independent_of_text_model():
    from app.config import get_settings as _gs

    settings = _gs()
    baseline = engine.engine_space(settings)
    changed = settings.model_copy(update={"llm_model": "another-text-model"})
    # Switching the chat model must not invalidate built vector indexes.
    assert engine.engine_space(changed) == baseline


def test_scope_key_changes_when_chunk_text_changes(engine_env):
    factory = engine_env
    settings = get_settings()
    with factory() as db:
        docs = er.student_documents(db, "course-eng")
        before = er.scope_key(er.scope_manifest(db, settings, "course-eng", docs))
        db.get(DocumentChunk, "chunk-vis-eng").content = "while 先判断条件再执行循环体（修订）。"
        db.commit()
        after = er.scope_key(er.scope_manifest(db, settings, "course-eng", docs))
    assert before != after


def test_scope_key_ignores_text_model_but_tracks_index_format(engine_env):
    factory = engine_env
    settings = get_settings()
    with factory() as db:
        docs = er.student_documents(db, "course-eng")
        manifest = er.scope_manifest(db, settings, "course-eng", docs)
        key = er.scope_key(manifest)
        changed = settings.model_copy(update={"llm_model": "another-text-model"})
        assert er.scope_key(er.scope_manifest(db, changed, "course-eng", docs)) == key
        assert manifest["index_format"] == engine.INDEX_FORMAT_VERSION


def test_validate_index_rejects_zero_vector_and_wrong_dim(engine_env, tmp_path):
    factory = engine_env
    settings = get_settings()
    with factory() as db:
        docs = er.student_documents(db, "course-eng")
        manifest = er.scope_manifest(db, settings, "course-eng", docs)
        manifest["key"] = er.scope_key(manifest)
        path = tmp_path / "idx"
        write_ready_index(path, settings, manifest, [("chunk-vis-eng", "while")])
        assert engine.validate_index(settings, str(path), manifest)["chunk_count"] == 1

        vdb = json.loads((path / "vdb_chunks.json").read_text(encoding="utf-8"))
        vdb["matrix"] = base64.b64encode(np.zeros(settings.embedding_dim, dtype=np.float32).tobytes()).decode()
        (path / "vdb_chunks.json").write_text(json.dumps(vdb), encoding="utf-8")
        with pytest.raises(engine.EngineUnavailable) as exc:
            engine.validate_index(settings, str(path), manifest)
        assert exc.value.code == "engine_index_invalid"

        write_ready_index(path, settings, manifest, [("chunk-vis-eng", "while")])
        vdb = json.loads((path / "vdb_chunks.json").read_text(encoding="utf-8"))
        vdb["embedding_dim"] = settings.embedding_dim - 1
        (path / "vdb_chunks.json").write_text(json.dumps(vdb), encoding="utf-8")
        with pytest.raises(engine.EngineUnavailable) as exc:
            engine.validate_index(settings, str(path), manifest)
        assert exc.value.code == "engine_index_invalid"


def test_failed_force_rebuild_keeps_previous_ready_generation(engine_env, monkeypatch, tmp_path):
    factory = engine_env
    monkeypatch.setenv("KNOWLEDGE_ENGINE_DIR", str(tmp_path / "indexes"))
    get_settings.cache_clear()
    settings = get_settings()

    def ok_build(settings, wd, items):
        write_index_files(wd, items, settings.embedding_dim)
        return {"indexed_chunks": len(items)}

    monkeypatch.setattr(engine, "build_index", ok_build)
    with factory() as db:
        docs = er.student_documents(db, "course-eng")
        first = er.build_course_index(db, "course-eng", docs)
    target = Path(first["path"])
    assert engine.validate_index(settings, str(target))

    def fail_build(settings, wd, items):
        raise engine.EngineUnavailable("模型超时", code="engine_partial_failure")

    monkeypatch.setattr(engine, "build_index", fail_build)
    with factory() as db:
        docs = er.student_documents(db, "course-eng")
        with pytest.raises(engine.EngineUnavailable):
            er.build_course_index(db, "course-eng", docs, force=True)
    # The previous generation is still intact and queryable.
    assert engine.validate_index(settings, str(target))
    assert not list((tmp_path / "indexes").glob("*.building-*"))


def test_concurrent_builds_share_one_generation(engine_env, monkeypatch, tmp_path):
    factory = engine_env
    monkeypatch.setenv("KNOWLEDGE_ENGINE_DIR", str(tmp_path / "indexes"))
    get_settings.cache_clear()
    calls = []
    guard = threading.Lock()

    def slow_build(settings, wd, items):
        with guard:
            calls.append(items)
        time.sleep(0.3)
        write_index_files(wd, items, settings.embedding_dim)
        return {"indexed_chunks": len(items)}

    monkeypatch.setattr(engine, "build_index", slow_build)
    results, errors = [], []

    def worker():
        try:
            with factory() as db:
                docs = er.student_documents(db, "course-eng")
                results.append(er.build_course_index(db, "course-eng", docs))
        except Exception as exc:  # pragma: no cover - failure is asserted below
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert errors == []
    assert len(calls) == 1
    assert sorted(result["reused"] for result in results) == [False, True]


def test_retrieve_drops_engine_pointer_when_sql_text_differs(engine_env, monkeypatch):
    factory = engine_env
    settings = get_settings()
    with factory() as db:
        user = _student(factory)
        docs = er.student_documents(db, "course-eng")
        manifest = er.scope_manifest(db, settings, "course-eng", docs)
        key = er.scope_key(manifest)
        write_ready_index(
            er.index_path(settings, key), settings, {**manifest, "key": key},
            [("chunk-vis-eng", "while 先判断条件再执行循环体。")],
        )
        monkeypatch.setattr(engine, "query_index", lambda *a, **k: {
            "chunks": [{"file_path": "chunk-vis-eng", "content": "另一段被错误映射的原文"}],
            "entities": [], "relationships": [],
        })
        result = er.retrieve(db, user, query="while", course_scope=["course-eng"])
    assert result.sources == []
    assert result.status in {"insufficient", "unavailable"}
    assert "不一致" in result.message


def test_build_index_partial_failure_raises(monkeypatch, tmp_path):
    import types

    settings = get_settings()

    async def noop(*a, **k):
        return None

    async def missing_keys(keys):
        return set(keys)  # pretend nothing was persisted -> partial failure

    fake_lightrag = types.SimpleNamespace(
        initialize_storages=noop, finalize_storages=noop, _insert_done=noop,
        tokenizer=types.SimpleNamespace(encode=lambda t: t.split()),
        chunks_vdb=types.SimpleNamespace(upsert=noop),
        full_docs=types.SimpleNamespace(upsert=noop),
        text_chunks=types.SimpleNamespace(upsert=noop, filter_keys=missing_keys),
    )
    fake_rag = types.SimpleNamespace(lightrag=fake_lightrag)
    monkeypatch.setattr(engine, "_make_engine", lambda settings, wd: fake_rag)
    with pytest.raises(engine.EngineUnavailable) as exc:
        engine.build_index(settings, str(tmp_path / "idx"), [("c1", "a"), ("c2", "b")])
    assert exc.value.code == "engine_partial_failure"
