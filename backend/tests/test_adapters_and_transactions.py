import httpx
import pytest
from app.adapters.llm import LLMUnavailable, complete
from app.adapters.graph import GraphUnavailable, Neo4jGraph
from app.config import Settings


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
