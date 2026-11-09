import os
import tempfile
from pathlib import Path

import httpx
import pytest
from sqlalchemy import Engine, event

# Configure before importing app.db/app.main: even accidental global SessionLocal
# access must never point at a developer's database or read their .env credentials.
from app.config import Settings, get_settings

_bootstrap = tempfile.TemporaryDirectory(prefix="cpatheval-tests-")
_allowed_roots = {Path(_bootstrap.name).resolve()}
for _field in Settings.model_fields:
    os.environ.pop(_field.upper(), None)
Settings.model_config["env_file"] = None
os.environ["DATABASE_URL"] = "sqlite:///" + str(Path(_bootstrap.name) / "bootstrap.db")
# Test doubles return two-dimensional vectors; production still verifies the configured dim.
os.environ["EMBEDDING_DIM"] = "2"
get_settings.cache_clear()

from fastapi.testclient import TestClient  # noqa: E402 -- isolate settings before importing the application
from sqlalchemy.orm import sessionmaker  # noqa: E402
from app.db import Base, get_db, make_engine  # noqa: E402
from app.main import app  # noqa: E402
from seed.import_data import import_seed  # noqa: E402

PASSWORD = "Tests-Only-Password!"


def pytest_addoption(parser):
    parser.addoption("--run-external", action="store_true", help="显式启用标记为 external 的外部服务测试")
    parser.addoption("--path-report", default=None, help="将本轮路径回归的实际场景结果写入指定JSON文件")


@pytest.fixture(scope="session")
def path_cases(request):
    import json

    cases = []
    yield cases
    filename = request.config.getoption("--path-report")
    if filename:
        Path(filename).write_text(json.dumps(cases, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def pytest_collection_modifyitems(config, items):
    if not config.getoption("--run-external"):
        for item in items:
            if item.get_closest_marker("external"):
                item.add_marker(pytest.mark.skip(reason="真实外部服务需 --run-external 显式启用"))


@event.listens_for(Engine, "do_connect")
def temporary_database_only(dialect, record, args, kwargs):
    if dialect.name != "sqlite" or (
        args[0] != ":memory:" and not any(Path(args[0]).resolve().is_relative_to(root) for root in _allowed_roots)
    ):
        raise AssertionError("测试禁止连接开发数据库；只能使用已登记的临时 SQLite 库")


@pytest.fixture(autouse=True)
def isolate_runtime(monkeypatch, tmp_path, request, legacy_learning):
    _allowed_roots.add(tmp_path.resolve())
    get_settings.cache_clear()
    if not request.node.get_closest_marker("external"):

        def deny(*args, **kwargs):
            raise AssertionError("普通测试禁止真实外部请求，请注入 fake 或 MockTransport")

        monkeypatch.setattr(httpx.HTTPTransport, "handle_request", deny)
        monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", deny)
        # Neo4j and other synchronous adapters must not bypass the HTTP guard.
        monkeypatch.setattr("socket.create_connection", deny)
    yield
    get_settings.cache_clear()


@pytest.fixture(scope="session")
def seeded_db(tmp_path_factory):
    directory = tmp_path_factory.mktemp("db")
    _allowed_roots.add(directory.resolve())
    engine = make_engine("sqlite:///" + str(directory / "template.db"))
    Base.metadata.create_all(engine)
    # Fixtures model an explicitly provisioned database, not an unstamped production DB.
    from app.schema_readiness import expected_heads

    with engine.begin() as connection:
        connection.exec_driver_sql("CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY)")
        for head in expected_heads():
            connection.exec_driver_sql("INSERT INTO alembic_version VALUES (?)", (head,))
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory() as db:
        import_seed(db, demo=True, password=PASSWORD)
    # WAL 模式下提交的数据可能仍在 -wal 边车文件；dispose 关闭最后一个连接时
    # 才会合并进主库文件。factory 只复制单个文件，必须先完成合并。
    engine.dispose()
    yield engine


@pytest.fixture
def factory(tmp_path, seeded_db):
    import shutil

    path = tmp_path / "test.db"
    shutil.copyfile(seeded_db.url.database, path)
    engine = make_engine("sqlite:///" + str(path))
    factory = sessionmaker(engine, expire_on_commit=False)
    yield factory
    engine.dispose()


@pytest.fixture
def client(factory, monkeypatch):
    from app.services.execution import runtime_status

    def override():
        with factory() as db:
            yield db

    app.dependency_overrides[get_db] = override
    app.dependency_overrides[runtime_status] = lambda: {
        "status": "ready",
        "language": "c",
        "language_id": 50,
        "compiler": "C (test_mock)",
        "message": "test_mock",
    }
    monkeypatch.setattr("app.main.SessionLocal", factory)
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


@pytest.fixture
def headers(client):
    def login(name="student"):
        response = client.post("/api/v1/auth/login", json={"username": name, "password": PASSWORD})
        assert response.status_code == 200, response.text
        return {"Authorization": "Bearer " + response.json()["data"]["token"]}

    return login


@pytest.fixture
def legacy_learning(monkeypatch, request):
    """test_mock: explicit historical-contract mode, never the release default."""
    historical = any("legacy_learning" in marker.args for marker in request.node.iter_markers("usefixtures"))
    monkeypatch.setenv("LEGACY_LEARNING_ENABLED", "true" if historical else "false")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
