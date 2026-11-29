"""Explicit, isolated PostgreSQL test_mock acceptance; never import normal tests.

The launcher owns a fresh local container and writes its temporary connection
configuration beneath output/. Ordinary tests keep their SQLite-only guard.
"""

import json
import os
import re
import socket
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import Engine, URL, event, inspect
from sqlalchemy.orm import sessionmaker

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
TIMEOUT_OPTIONS = "-c statement_timeout=10000 -c lock_timeout=5000 -c idle_in_transaction_session_timeout=15000 -c timezone=UTC"


def _configuration():
    name = os.environ.get("CPATHEVAL_POSTGRES_ACCEPTANCE_CONFIG")
    if not name:
        pytest.skip("isolated PostgreSQL acceptance requires its explicit launcher configuration")
    try:
        path = Path(name).resolve(strict=True)
        if not path.is_relative_to((ROOT / "output").resolve()):
            raise ValueError
        value = json.loads(path.read_text(encoding="utf-8-sig"))
        if not (
            value.get("fixture") == "test_mock"
            and value.get("host") == "127.0.0.1"
            and type(value.get("port")) is int and 1 <= value["port"] <= 65535
            and value.get("user") == "test_mock"
            and re.fullmatch(r"test_mock_[0-9a-f]{32}", value.get("database", ""))
            and isinstance(value.get("password"), str) and len(value["password"]) >= 20
            and re.fullmatch(r"[0-9a-f]{12,64}", value.get("container_id", ""))
            and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,120}", value.get("run_id", ""))
        ):
            raise ValueError
        return value
    except (OSError, ValueError, TypeError, AttributeError):
        pytest.fail("invalid isolated PostgreSQL acceptance configuration", pytrace=False)


@pytest.fixture(scope="session", autouse=True)
def pg_runtime():
    config = _configuration()
    # Settings is safe to import before calling get_settings; no .env is read.
    from app.config import Settings, get_settings

    patch = pytest.MonkeyPatch()
    patch.setitem(Settings.model_config, "env_file", None)
    for field in Settings.model_fields:
        patch.delenv(field.upper(), raising=False)
    for name in list(os.environ):
        if name.startswith("PG"):
            patch.delenv(name, raising=False)
    url = URL.create("postgresql+psycopg", username=config["user"], password=config["password"],
                     host=config["host"], port=config["port"], database=config["database"],
                     query={"connect_timeout": "5", "options": TIMEOUT_OPTIONS,
                            "application_name": "cpatheval_test_mock_acceptance"})
    patch.setenv("DATABASE_URL", url.render_as_string(hide_password=False))
    get_settings.cache_clear()

    def exact_database_only(dialect, record, args, kwargs):
        if not (dialect.name == "postgresql" and not args
                and kwargs.get("host") == config["host"] and int(kwargs.get("port", 0)) == config["port"]
                and kwargs.get("user") == config["user"] and kwargs.get("password") == config["password"]
                and kwargs.get("dbname") == config["database"] and kwargs.get("options") == TIMEOUT_OPTIONS
                and not any(key in kwargs for key in ("service", "passfile", "hostaddr"))):
            raise AssertionError("test_mock acceptance forbids every other database connection")

    def deny_external(*args, **kwargs):
        raise AssertionError("test_mock PostgreSQL acceptance forbids HTTP, model and execution requests")

    event.listen(Engine, "do_connect", exact_database_only)
    patch.setattr(httpx.HTTPTransport, "handle_request", deny_external)
    patch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", deny_external)
    patch.setattr(socket, "create_connection", deny_external)
    engine = None
    try:
        from alembic import command
        from alembic.config import Config
        from app import models  # noqa: F401 -- register current metadata after safe settings
        from app.db import make_engine

        alembic = Config(str(BACKEND / "alembic.ini"))
        alembic.set_main_option("script_location", str(BACKEND / "alembic"))
        command.upgrade(alembic, "head")
        engine = make_engine(url.render_as_string(hide_password=False))
        yield SimpleNamespace(engine=engine, factory=sessionmaker(engine, expire_on_commit=False),
                              alembic=alembic, run_id=config["run_id"], container_id=config["container_id"])
    finally:
        if engine is not None:
            engine.dispose()
        # app.db's lazy global engine can have no other allowed destination.
        from app import db
        db.engine.dispose()
        event.remove(Engine, "do_connect", exact_database_only)
        get_settings.cache_clear()
        patch.undo()


@pytest.fixture
def factory(pg_runtime):
    def empty_owned_database():
        with pg_runtime.engine.begin() as connection:
            quote = connection.dialect.identifier_preparer.quote
            tables = [name for name in inspect(connection).get_table_names() if name != "alembic_version"]
            if tables:
                connection.exec_driver_sql("TRUNCATE TABLE " + ", ".join(map(quote, tables)) + " RESTART IDENTITY CASCADE")

    empty_owned_database()
    yield pg_runtime.factory
    empty_owned_database()


@pytest.fixture
def course(factory):
    from app.models import (Classroom, Course, CourseEdition, CoursePublication, Enrollment,
                            GraphNode, ObjectiveQuestion, User, now)

    source = dict(kind="manual", locator="test_mock PostgreSQL isolated curriculum")
    nodes = [dict(id="test_mock_chapter", kind="Chapter", name="test_mock", parent_id="test_mock_course", source=source)]
    lessons = []
    for i in (1, 2):
        section, knowledge = f"test_mock_section_{i}", f"test_mock_knowledge_{i}"
        nodes.extend([
            dict(id=section, kind="Section", name=f"test_mock section {i}", parent_id="test_mock_chapter", position=i, source=source),
            dict(id=knowledge, kind="KnowledgePoint", name=f"test_mock knowledge {i}", parent_id=section, source=source),
        ])
        lessons.append(dict(section_id=section, authoring_mode="teacher", content_revision=1,
                            title=f"test_mock section {i}", knowledge_ids=[knowledge],
                            blocks=[dict(id=f"test_mock_block_{i}", type="explanation",
                                         body=dict(text="test_mock published explanation", origin="teacher"))],
                            last_edit=dict(actor_id="test_mock_teacher", at=now().isoformat(),
                                           reason="test_mock", edition_revision=1)))
    payload = dict(version="course-ontology.v2", nodes=nodes, lessons=lessons, resources=[], relations=[])
    with factory() as db:
        db.add_all(User(id="test_mock_" + name, username="test_mock_" + name, display_name="test_mock " + name,
                        password_hash="test_mock_not_a_login_hash", role=role)
                   for name, role in [("teacher", "teacher"), ("teacher2", "teacher"),
                                      ("student", "student"), ("student2", "student"), ("outsider", "teacher")])
        db.add(Course(id="test_mock_course", title="test_mock PostgreSQL course", description="test_mock"))
        db.flush()
        db.add_all(Classroom(id="test_mock_class_" + suffix, title="test_mock", teacher_id="test_mock_" + teacher,
                            course_id="test_mock_course") for suffix, teacher in [("1", "teacher"), ("2", "teacher2")])
        db.add_all(GraphNode(id=f"test_mock_knowledge_{i}", kind="KnowledgePoint", name="test_mock",
                             description="test_mock", is_demo=False) for i in (1, 2))
        db.add(CourseEdition(id="test_mock_published", course_id="test_mock_course", number=1,
                             author_id="test_mock_teacher", status="published", revision=1, payload=payload))
        db.flush()
        db.add(CourseEdition(id="test_mock_draft", course_id="test_mock_course", number=2,
                             author_id="test_mock_teacher", base_id="test_mock_published", status="draft",
                             revision=1, payload=payload))
        db.add(CoursePublication(course_id="test_mock_course", edition_id="test_mock_published"))
        db.add_all(Enrollment(user_id="test_mock_" + student, class_id="test_mock_class_1")
                   for student in ("student", "student2"))
        for i in (1, 2):
            db.add(ObjectiveQuestion(id=f"test_mock_question_{i}", course_id="test_mock_course",
                                    created_by="test_mock_teacher", question_type="true_false", status="published", revision=1,
                                    create_request_id=f"test_mock_create_{i}", create_hash="test_mock",
                                    content=dict(kind="true_false", title="test_mock", prompt="test_mock", correct_boolean=True,
                                                 explanation="test_mock_PRIVATE_ANSWER", knowledge_ids=[f"test_mock_knowledge_{i}"],
                                                 section_id=f"test_mock_section_{i}", difficulty=1)))
        db.commit()
    return dict(course_id="test_mock_course", published="test_mock_published", draft="test_mock_draft",
                section="test_mock_section_1")
