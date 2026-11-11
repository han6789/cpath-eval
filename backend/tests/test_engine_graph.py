"""test_mock providers; isolated SQL, actual GraphML, permissions and durable budgets."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO

import networkx as nx
import numpy as np
from PIL import Image
import pytest
from sqlalchemy import select

from app.config import Settings, get_settings
from app.models import EngineBudget, EngineCall, User
from app.adapters import knowledge_engine as engine
from app.services import engine_budget, engine_graph, engine_retrieval as er
from tests.test_knowledge_engine import engine_env, write_index_files  # noqa: F401 -- isolated source fixture


def test_atomic_budget_reservation_and_unknown_call_do_not_refund(factory):
    settings = Settings(_env_file=None, knowledge_engine_budget_enabled=True, knowledge_engine_budget_cny=.01)

    def attempt():
        with factory() as db, engine_budget.bind(db):
            try:
                return engine_budget.reserve(settings, "llm", "test_mock", 1000)
            except engine.EngineUnavailable as exc:
                assert exc.code == "engine_budget_exhausted"
                return None
    with ThreadPoolExecutor(max_workers=2) as pool:
        tickets = list(pool.map(lambda _: attempt(), range(2)))
    assert sum(t is not None for t in tickets) == 1
    ticket = next(t for t in tickets if t)
    engine_budget.settle(ticket, settings, success=False)
    engine_budget.settle(ticket, settings, success=False)
    with factory() as db:
        row = db.get(EngineBudget, settings.knowledge_engine_budget_id)
        assert row.charged_micro == 8000 and row.reserved_micro == 0
        assert db.scalar(select(EngineCall)).status == "unknown"


def test_provider_receipt_settles_only_actual_configured_rate_usage(factory):
    settings = Settings(_env_file=None, knowledge_engine_budget_enabled=True)
    with factory() as db, engine_budget.bind(db):
        ticket = engine_budget.reserve(settings, "llm", "test_mock", 10000, 2000)
    engine_budget.settle(ticket, settings, {"prompt_tokens": 10, "completion_tokens": 20}, success=True)
    with factory() as db:
        row = db.get(EngineBudget, settings.knowledge_engine_budget_id)
        assert row.charged_micro == 720 and row.reserved_micro == 0


def graph_files(db, user, *, private=False):
    settings, docs, chunks, manifest, path = engine_graph.corpus(db, user, "course-eng", "student")
    write_index_files(path, er._chunk_items(chunks), settings.embedding_dim)
    engine.write_ready(str(path), {**manifest, "chunk_count": len(chunks)})
    graph = nx.Graph()
    graph.add_node("while", entity_type="concept", description="test_mock 先判断", file_path="chunk-vis-eng")
    graph.add_node("condition", entity_type="concept", description="test_mock 条件", file_path="chunk-vis-eng")
    graph.add_edge("while", "condition", description="test_mock uses", file_path="chunk-vis-eng")
    if private:
        graph.add_node("secret-42", file_path="chunk-priv-eng")
        graph.add_edge("while", "secret-42", file_path="chunk-priv-eng")
    nx.write_graphml(graph, path / "graph_chunk_entity_relation.graphml")
    return path, manifest


def test_graph_read_is_free_scoped_and_filters_unverifiable_provenance(client, factory, engine_env, headers):  # noqa: F811
    with factory() as db:
        graph_files(db, db.get(User, "t-eng"), private=True)
    student = headers("s-eng")
    response = client.get("/api/v1/courses/course-eng/engine-graph", headers=student)
    assert response.status_code == 200, response.text
    assert "secret-42" not in response.text
    assert len(response.json()["data"]["nodes"]) == 2
    assert client.get("/api/v1/courses/course-eng/engine-graph?scope=staff", headers=student).status_code == 403
    assert client.post("/api/v1/teacher/courses/course-eng/engine-graph", headers=student, json={}).status_code == 403
    with factory() as db:
        assert list(db.scalars(select(EngineCall))) == []


def test_ready_graph_drives_mix_retrieval_and_trace(factory, engine_env, monkeypatch):  # noqa: F811
    with factory() as db:
        user = db.get(User, "s-eng")
        graph_files(db, user)
        calls = []

        def query(settings, path, question, **kwargs):
            calls.append(kwargs)
            return dict(chunks=[dict(file_path="chunk-vis-eng", content="循环\nwhile 先判断条件再执行循环体。")],
                        entities=[dict(entity_name="while")], relationships=[dict(src_id="while", tgt_id="condition")])
        monkeypatch.setattr(engine, "query_index", query)
        result = er.retrieve(db, user, query="while", course_scope=["course-eng"])
        assert result.status == "available"
        assert calls[0]["mode"] == "mix"
        assert result.engine_trace["indexes"][0]["entities"] == ["while"]
        assert result.sources[0].chunk_id == "chunk-vis-eng"


def test_queue_is_idempotent_and_worker_uses_existing_sql_lane(client, factory, engine_env, headers, monkeypatch):  # noqa: F811
    monkeypatch.setenv("LLM_API_KEY", "test_mock")
    monkeypatch.setenv("LLM_MODEL", "test_mock")
    get_settings.cache_clear()
    teacher = headers("t-eng")
    first = client.post("/api/v1/teacher/courses/course-eng/engine-graph", headers=teacher, json={})
    assert first.status_code == 202, first.text
    again = client.post("/api/v1/teacher/courses/course-eng/engine-graph", headers=teacher, json={})
    assert first.json()["data"]["id"] == again.json()["data"]["id"]

    def build(settings, path, items, *, graph=False):
        assert graph
        write_index_files(path, items, settings.embedding_dim)
        return dict(indexed_chunks=len(items))
    monkeypatch.setattr(engine, "build_index", build)
    assert engine_graph.process_next(factory)
    assert not engine_graph.process_next(factory)
    response = client.get("/api/v1/courses/course-eng/engine-graph", headers=teacher)
    assert response.json()["data"]["job"]["status"] == "succeeded"
    assert response.json()["data"]["state"] == "empty"


def test_visual_upload_is_explicit_preserves_provenance_and_reuses_duplicate(client, headers, monkeypatch):
    from app.services import vision_parser
    count = []

    def read(image, settings):
        count.append(True)
        return "【AI视觉识别文字，待核对】\nwhile 先判断，再执行。"
    monkeypatch.setattr(vision_parser, "image_text", read)
    buffer = BytesIO()
    Image.new("RGB", (20, 20), "white").save(buffer, format="PNG")
    files = {"file": ("test_mock.png", buffer.getvalue(), "image/png")}
    auth = headers("teacher")
    assert client.post("/api/v1/teacher/materials", headers=auth, data={"course_id": "course-c"}, files=files).status_code == 422
    for _ in range(2):
        response = client.post("/api/v1/teacher/materials", headers=auth,
                               data={"course_id": "course-c", "parse_mode": "vision"}, files=files)
        assert response.status_code == 201, response.text
        assert response.json()["data"]["parse_method"] == "vision"
        assert "尚未人工核对" in response.text
    assert len(count) == 1


def test_visual_missing_configuration_is_reported_without_provider_call():
    from app.services.vision_parser import image_text
    with pytest.raises(engine.EngineUnavailable, match="视觉模型尚未配置"):
        image_text(Image.new("RGB", (10, 10)), Settings(_env_file=None, vision_model=""))


def test_sdk_workspaces_isolate_two_corpora_in_one_process(tmp_path, monkeypatch):
    from lightrag.utils import EmbeddingFunc
    settings = Settings(_env_file=None, embedding_dim=2, knowledge_engine_budget_enabled=False)

    async def vectors(texts):
        return np.asarray([[1.0, 0.0] for _ in texts])

    monkeypatch.setattr(engine, "_embedding_func", lambda _: EmbeddingFunc(embedding_dim=2, max_token_size=8192, func=vectors))
    for name in ("test_mock-public", "test_mock-private"):
        path = tmp_path / name
        receipt = engine.build_index(settings, str(path), [(name, name)])
        assert receipt["indexed_chunks"] == 1
        import json
        chunks = json.loads((path / "kv_store_text_chunks.json").read_text(encoding="utf-8"))
        assert {c["file_path"] for c in chunks.values()} == {name}


def test_unknown_graph_search_preserves_ready_state_and_global_count(factory, engine_env):  # noqa: F811
    with factory() as db:
        user = db.get(User, "s-eng")
        graph_files(db, user)
        view = engine_graph.snapshot(db, user, "course-eng", query="test_mock-no-match")
        assert view["state"] == "ready" and view["total_nodes"] == 2
        assert view["total_edges"] == 1
        assert view["nodes"] == [] and "没有匹配" in view["message"]


def test_native_viewer_depth_traverses_only_authorized_edges_and_prioritizes_match(factory, engine_env):  # noqa: F811
    with factory() as db:
        path, _ = graph_files(db, db.get(User, "s-eng"))
        graph = nx.read_graphml(path / "graph_chunk_entity_relation.graphml")
        graph.add_node("body", file_path="chunk-vis-eng")
        graph.add_node("reachable-only-through-private-edge", file_path="chunk-vis-eng")
        graph.add_edge("condition", "body", file_path="chunk-vis-eng")
        graph.add_edge("body", "reachable-only-through-private-edge", file_path="chunk-priv-eng")
        nx.write_graphml(graph, path / "graph_chunk_entity_relation.graphml")
        one = engine.read_graph(str(path), ["chunk-vis-eng"], query="while", depth=1)
        two = engine.read_graph(str(path), ["chunk-vis-eng"], query="while", depth=2)
        assert {n["id"] for n in one["nodes"]} == {"while", "condition"}
        assert {n["id"] for n in two["nodes"]} == {"while", "condition", "body"}
        bounded = engine.read_graph(str(path), ["chunk-vis-eng"], query="body", max_nodes=1)
        assert [n["id"] for n in bounded["nodes"]] == ["body"] and bounded["truncated"]


def test_native_viewer_query_limits_are_validated_and_do_not_call_models(client, factory, engine_env, headers):  # noqa: F811
    with factory() as db:
        graph_files(db, db.get(User, "s-eng"))
    for params in ("depth=0", "depth=6", "max_nodes=0", "max_nodes=1001"):
        assert client.get(f"/api/v1/courses/course-eng/engine-graph?{params}", headers=headers("s-eng")).status_code == 422
    result = client.get("/api/v1/courses/course-eng/engine-graph?q=while&depth=2&max_nodes=1000", headers=headers("s-eng"))
    assert result.status_code == 200 and len(result.json()["data"]["nodes"]) == 2
    with factory() as db:
        assert list(db.scalars(select(EngineCall))) == []


def test_paid_graph_checkpoint_survives_failure_and_is_reused(factory, engine_env, monkeypatch):  # noqa: F811
    attempts = []

    def build(settings, path, items, *, graph=False):
        from pathlib import Path
        checkpoint = Path(path)
        marker = checkpoint / "test_mock_completed_call"
        attempts.append(str(path))
        if not marker.exists():
            checkpoint.mkdir(parents=True, exist_ok=True)
            marker.write_text("test_mock paid checkpoint", encoding="utf-8")
            raise engine.EngineUnavailable("test_mock timeout")
        write_index_files(path, items, settings.embedding_dim)
        return dict(indexed_chunks=len(items))
    monkeypatch.setattr(engine, "build_index", build)
    with factory() as db:
        docs = er.student_documents(db, "course-eng")
        with pytest.raises(engine.EngineUnavailable):
            er.build_course_index(db, "course-eng", docs, graph=True)
        result = er.build_course_index(db, "course-eng", docs, graph=True)
        assert result["documents"] == 1 and attempts[0] == attempts[1]


def test_rate_reconciliation_keeps_receipt_and_original_estimate(factory):
    original = Settings(_env_file=None, knowledge_engine_budget_enabled=True)
    with factory() as db, engine_budget.bind(db):
        ticket = engine_budget.reserve(original, "llm", "test_mock", 10000, 2000)
    engine_budget.settle(ticket, original, {"prompt_tokens": 10, "completion_tokens": 20}, success=True)
    revised = original.model_copy(update={"engine_input_per_million_cny": 3, "engine_output_per_million_cny": 12})
    with factory() as db:
        assert engine_budget.reconcile_known_receipts(db, revised, model="test_mock", reason="test_mock verified rates") == 1
        call = db.scalar(select(EngineCall))
        assert call.charged_micro == 270
        assert call.usage["prompt_tokens"] == 10
        assert call.usage["estimate_revisions"][0]["old_micro"] == 720


def test_answer_budget_blocks_provider_before_request(factory, monkeypatch):
    from app.services import chat
    called = []
    monkeypatch.setattr(chat, "complete", lambda *a, **k: called.append(True))
    settings = Settings(_env_file=None, knowledge_engine_budget_enabled=True, knowledge_engine_budget_cny=.0001)
    with factory() as db, pytest.raises(engine.EngineUnavailable, match="预算不足"):
        chat._budgeted_complete(db, settings, [{"role": "user", "content": "test_mock"}], max_output_tokens=100)
    assert called == []


def test_answer_provider_failure_keeps_reserved_estimate(factory, monkeypatch):
    from app.services import chat
    from app.adapters.llm import LLMUnavailable

    def fail(*a, **k):
        raise LLMUnavailable("test_mock timeout")
    monkeypatch.setattr(chat, "complete", fail)
    settings = Settings(_env_file=None, knowledge_engine_budget_enabled=True)
    with factory() as db, pytest.raises(LLMUnavailable):
        chat._budgeted_complete(db, settings, [{"role": "user", "content": "test_mock"}], max_output_tokens=100)
    with factory() as db:
        row = db.scalar(select(EngineCall))
        assert row.kind == "answer" and row.status == "unknown"
        assert row.charged_micro == row.reserved_micro > 0
