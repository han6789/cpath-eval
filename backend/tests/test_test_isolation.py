from pathlib import Path
import httpx
import pytest
from sqlalchemy import text

from app.config import Settings, get_settings
from app.db import make_engine
from app.services.learning import generate_path


def test_settings_ignore_developer_dotenv(tmp_path, monkeypatch):
    # A hostile .env contains no real credentials and must not affect any test.
    (tmp_path / ".env").write_text(
        "LLM_BASE_URL=https://must-not-call.invalid/v1\nLLM_API_KEY=test-only\nLLM_MODEL=unexpected\nJUDGE0_URL=https://must-not-call.invalid\nDATABASE_URL=postgresql+psycopg://invalid/test\n",
        encoding="utf-8",
    )
    monkeypatch.chdir(tmp_path)
    get_settings.cache_clear()
    settings = get_settings()
    assert settings.llm_base_url == settings.llm_api_key == settings.llm_model == settings.judge0_url == ""
    assert settings.database_url.startswith("sqlite:///")
    assert Settings().llm_model == ""


def test_accidental_real_http_is_blocked():
    with pytest.raises(AssertionError, match="普通测试禁止真实外部请求"):
        httpx.get("https://must-not-call.invalid")


def test_developer_database_connection_is_blocked():
    engine = make_engine("sqlite:///" + str(Path(__file__).resolve().parents[1] / "cpatheval.db"))
    try:
        with pytest.raises(AssertionError, match="测试禁止连接开发数据库"):
            with engine.connect() as db:
                db.execute(text("SELECT 1"))
    finally:
        engine.dispose()


def test_planner_uses_registered_temporary_database(factory):
    with factory() as db:
        assert str(db.bind.url.database).endswith("test.db")
        assert Path(db.bind.url.database).resolve() != Path("cpatheval.db").resolve()
        path = generate_path(db, "student", goals=["kp-03-01"])
        db.commit()
        assert path.id and path.user_id == "student"


def test_policy_can_be_configured_without_changing_beta_model(monkeypatch):
    monkeypatch.setenv("PATH_POLICY", '{"project_limit":0,"diagnostic_limit":2}')
    get_settings.cache_clear()
    assert get_settings().path_policy.project_limit == 0
    assert get_settings().path_policy.diagnostic_limit == 2
