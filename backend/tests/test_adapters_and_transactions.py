import httpx
import pytest
from sqlalchemy import select
from app.adapters.llm import LLMUnavailable, complete
from app.adapters.graph import GraphUnavailable, Neo4jGraph
from app.config import Settings
from app.models import KnowledgeState, LearningPath, MasteryEvidence, Submission
from app.services.judging import process_one
from app.algorithms.static_analysis import analyze
from .test_api import TestJudge, submit


def test_llm_compatible_request_and_failure(monkeypatch):
    settings = Settings(llm_base_url="https://llm.test/v1", llm_model="test-model", llm_api_key="test-only")

    def response(url, **kwargs):
        assert url == "https://llm.test/v1/chat/completions"
        assert kwargs["json"]["model"] == "test-model"
        assert kwargs["json"]["messages"][-1]["content"] == "提示"
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": "真实适配器格式的模拟回复"}}]},
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(httpx, "post", response)
    assert complete(settings, [{"role": "user", "content": "提示"}]) == "真实适配器格式的模拟回复"
    monkeypatch.setattr(
        httpx, "post", lambda *a, **k: httpx.Response(503, request=httpx.Request("POST", "https://llm.test"))
    )
    with pytest.raises(LLMUnavailable):
        complete(settings, [])


def test_graph_failure_never_silently_falls_back(monkeypatch):
    class Driver:
        def session(self):
            raise RuntimeError("offline")

        def close(self):
            pass

    monkeypatch.setattr("app.adapters.graph.GraphDatabase.driver", lambda *a, **k: Driver())
    graph = Neo4jGraph(Settings())
    with pytest.raises(GraphUnavailable, match="未自动回退"):
        graph.query(["kp-01-01"])


@pytest.mark.usefixtures("legacy_learning")
def test_failed_state_path_transaction_rolls_back_all_evidence(client, headers, factory, monkeypatch):
    id = submit(client, headers())

    def fail(*a, **k):
        raise RuntimeError("injected persistence failure")

    monkeypatch.setattr("app.services.judging.generate_path", fail)
    process_one(factory, TestJudge())
    with factory() as db:
        assert db.get(Submission, id).status == "service_error"
        assert db.get(Submission, id).score is None
        assert not list(db.scalars(select(KnowledgeState)))
        assert not list(db.scalars(select(MasteryEvidence)))
        assert not list(db.scalars(select(LearningPath)))


@pytest.mark.usefixtures("legacy_learning")
def test_new_failure_reintroduces_review_after_reading(client, headers, factory):
    h = headers()
    p = client.post("/api/v1/learning/path", headers=h, json={"goals": ["kp-01-01"]}).json()["data"]
    task = next(i for i in p["items"] if i["task_type"] == "knowledge")
    assert client.post(f"/api/v1/learning/items/{task['id']}/complete", headers=h).status_code == 200
    id = submit(client, h)
    process_one(factory, TestJudge(False))
    r = client.get(f"/api/v1/submissions/{id}", headers=h).json()["data"]
    assert r["status"] == "wrong_answer"
    p = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert any(i["task_type"] == "knowledge" and i["target_id"] == "kp-01-01" for i in p["items"])
    history = client.get("/api/v1/learning/knowledge/kp-01-01/history", headers=h).json()["data"]
    assert history["submissions"][0]["id"] == id
    assert (
        client.get("/api/v1/learning/knowledge/kp-01-01/history", headers=headers("student2")).json()["data"][
            "submissions"
        ]
        == []
    )


def test_static_signals_explain_limitations():
    assert analyze("/* gets(buffer); */\nint main(void){return 0;}", []) == []
    result = analyze("int main(void){ gets(buffer); }", ["kp-04-15"])
    assert result[0]["source"] == "lexical_static_signal" and result[0]["confidence"] < 1


def test_migrations_upgrade_downgrade_and_metadata(tmp_path, monkeypatch):
    from alembic.config import Config
    from alembic import command
    from app.db import make_engine, Base
    from sqlalchemy import inspect
    from app.config import get_settings

    url = "sqlite:///" + str(tmp_path / "migrations.db")
    monkeypatch.setenv("DATABASE_URL", url)
    get_settings.cache_clear()
    try:
        command.upgrade(Config("alembic.ini"), "head")
        engine = make_engine(url)
        assert set(Base.metadata.tables) <= set(inspect(engine).get_table_names())
        engine.dispose()
        command.downgrade(Config("alembic.ini"), "base")
        command.upgrade(Config("alembic.ini"), "head")
    finally:
        get_settings.cache_clear()
