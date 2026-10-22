import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker
from app.db import Base, get_db, make_engine
from app.main import app
from seed.import_data import import_seed

PASSWORD = "Tests-Only-Password!"


@pytest.fixture(scope="session")
def seeded_db(tmp_path_factory):
    engine = make_engine("sqlite:///" + str(tmp_path_factory.mktemp("db") / "template.db"))
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory() as db:
        import_seed(db, demo=True, password=PASSWORD)
    yield engine
    engine.dispose()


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
def client(factory):
    def override():
        with factory() as db:
            yield db

    app.dependency_overrides[get_db] = override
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
