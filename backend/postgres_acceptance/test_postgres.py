"""Real PostgreSQL test_mock SQL, migrations and bounded competing connections.

No HTTP service, execution adapter, model, business database or learning-effect
measurement is used. The independent directory retains normal tests' guards.
"""

import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, local

import pytest
from fastapi import HTTPException
from sqlalchemy import func, inspect, select, text


def _snapshot(factory, excluding=()):
    with factory.kw["bind"].connect() as connection:
        quote = connection.dialect.identifier_preparer.quote
        return {table: sorted(json.dumps(list(row), sort_keys=True, default=str, ensure_ascii=False)
                              for row in connection.exec_driver_sql("SELECT * FROM " + quote(table)))
                for table in inspect(connection).get_table_names()
                if table != "alembic_version" and table not in excluding}


def _user(db, name):
    from app.models import User
    return db.get(User, "test_mock_" + name)


def _adaptive(db, course, revision, *, mode="spiral", action="save", preference="auto"):
    from app.adaptive_contract import AdaptivePlanWrite
    from app.services import adaptive_learning
    return adaptive_learning.write(db, _user(db, "student"), course["course_id"], AdaptivePlanWrite(
        edition_id=course["published"], revision=revision, mode=mode, action=action, preferred_level=preference))


def _working(revision=0, *, write_id="test_mock_write", body="test_mock private unfinished text"):
    from app.lesson_working_draft_contract import PutWorkingDraft
    return PutWorkingDraft.model_validate(dict(
        revision=revision, write_id=write_id, base_edition_revision=1, base_content_revision=1,
        editor_state=dict(version="lesson-working-draft.v1", reason="test_mock", content=dict(
            title="", knowledge_ids=[], relation_refs=[], citations=[], resource_links=[],
            blocks=[dict(id="test_mock_private_block", type="explanation", body=dict(text=body, origin="teacher"))]))))


def _parallel(actions):
    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = [executor.submit(action) for action in actions]
        return [future.result(timeout=20) for future in futures]


def test_real_postgres_full_migration_and_metadata(pg_runtime, factory):
    from app.db import Base
    from app.schema_readiness import schema_status
    with pg_runtime.engine.connect() as connection:
        assert connection.dialect.name == "postgresql"
        assert 160000 <= int(connection.scalar(text("SHOW server_version_num"))) < 170000
        assert connection.scalar(text("SHOW timezone")) == "UTC"
        assert schema_status(connection)["ready"]
        inspector = inspect(connection)
        assert set(Base.metadata.tables) <= set(inspector.get_table_names())
        for name, table in Base.metadata.tables.items():
            columns = {item["name"]: item for item in inspector.get_columns(name)}
            assert set(columns) == set(table.columns.keys()), name
            assert {key: value["nullable"] for key, value in columns.items()} == {
                column.name: column.nullable for column in table.columns}, name


def test_real_0018_upgrade_and_downgrade_preserve_old_rows(pg_runtime, factory, course):
    from alembic import command
    from app.schema_readiness import schema_status
    command.downgrade(pg_runtime.alembic, "0018")
    before = _snapshot(factory)
    try:
        command.upgrade(pg_runtime.alembic, "head")
        assert _snapshot(factory, excluding={"lesson_working_drafts"}) == before
        with pg_runtime.engine.connect() as connection:
            assert schema_status(connection)["ready"]
            assert connection.scalar(text("SELECT count(*) FROM lesson_working_drafts")) == 0
            constraints = inspect(connection).get_unique_constraints("lesson_working_drafts")
            assert any(item["column_names"] == ["course_id", "edition_id", "section_id", "author_id"]
                       for item in constraints)
        command.downgrade(pg_runtime.alembic, "0018")
        assert _snapshot(factory) == before
    finally:
        command.upgrade(pg_runtime.alembic, "head")


@pytest.mark.parametrize("scenario", ["first_save", "existing_save", "advance"])
def test_adaptive_true_competing_connections_have_one_cas_winner(factory, course, scenario):
    from app.models import AdaptiveLearningPlan, CourseLearningProgress
    revision = 0
    if scenario != "first_save":
        with factory() as db:
            revision = _adaptive(db, course, 0)["revision"]
            if scenario == "advance":
                db.add(CourseLearningProgress(user_id="test_mock_student", course_id=course["course_id"],
                                             edition_id=course["published"], revision=1,
                                             sections={f"test_mock_section_{i}": dict(
                                                 content_revision=1, read_block_ids=[f"test_mock_block_{i}"])
                                                       for i in (1, 2)}))
                db.commit()
    barrier = Barrier(2)

    def attempt(preference):
        with factory() as db:
            pid = db.scalar(text("SELECT pg_backend_pid()"))
            barrier.wait(timeout=5)
            try:
                response = _adaptive(db, course, revision, preference=preference,
                                     action="advance" if scenario == "advance" else "save")
                return dict(status=200, pid=pid, plan=response)
            except HTTPException as error:
                return dict(status=error.status_code, pid=pid)

    results = _parallel([lambda: attempt("auto"), lambda: attempt("support")])
    assert len({item["pid"] for item in results}) == 2
    assert sorted(item["status"] for item in results) == [200, 409]
    winner = next(item["plan"] for item in results if item["status"] == 200)
    assert winner["revision"] == revision + 1
    assert winner["round"] == (2 if scenario == "advance" else 1)
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(AdaptiveLearningPlan)) == 1
        row = db.scalar(select(AdaptiveLearningPlan))
        assert (row.revision, row.preferred_level, row.round) == (
            winner["revision"], winner["preferred_level"], winner["round"])


def test_adaptive_pg_json_window_facts_and_student_isolation(factory, course):
    from app.models import ObjectiveAttempt, now
    from app.services import adaptive_learning, course_task_facts
    with factory() as db:
        db.add(ObjectiveAttempt(user_id="test_mock_student", question_id="test_mock_question_1",
                                question_revision=1, request_id="test_mock_attempt", request_hash="test_mock",
                                result=dict(correct=True), created_at=now()))
        db.commit()
        plan = adaptive_learning.read(db, _user(db, "student"), course["course_id"])
        other = adaptive_learning.read(db, _user(db, "student2"), course["course_id"])
        progress = course_task_facts.objective_progress(db, _user(db, "student"), course["course_id"], course["published"])
    assert plan["units"][0]["ability"]["independent_observations"] == 1
    assert other["units"][0]["ability"]["independent_observations"] == 0
    assert next(item for item in progress["items"] if item["question_id"] == "test_mock_question_1")["ever_correct"]
    assert "test_mock_PRIVATE_ANSWER" not in json.dumps(plan, default=str)


@pytest.mark.parametrize("scenario", ["first_put", "update", "delete_vs_put", "first_delete_vs_put",
                                      "identical_create", "identical_update"])
def test_working_draft_real_unique_cas_tombstone_and_replay_races(factory, course, monkeypatch, scenario):
    from app.lesson_working_draft_contract import DeleteWorkingDraft
    from app.models import LessonWorkingDraft
    from app.services import lesson_working_drafts as service
    revision = 0
    if scenario in {"update", "delete_vs_put", "identical_update"}:
        with factory() as db:
            service.put(db, _user(db, "teacher"), course["draft"], course["section"], _working(write_id="test_mock_seed"))
        revision = 1
    before = _snapshot(factory, excluding={"lesson_working_drafts"})
    barrier, observed = Barrier(2), local()
    original = service._existing

    def synchronized_read(db, *args):
        row = original(db, *args)
        if not getattr(observed, "read", False):
            observed.read = True
            barrier.wait(timeout=5)
        return row

    monkeypatch.setattr(service, "_existing", synchronized_read)
    identical = scenario.startswith("identical")

    def attempt(index):
        deleting = index == 0 and scenario in {"delete_vs_put", "first_delete_vs_put"}
        write_id = "test_mock_same_write" if identical else f"test_mock_competitor_{index}"
        request = (DeleteWorkingDraft(revision=revision, write_id=write_id) if deleting else
                   _working(revision, write_id=write_id, body="test_mock identical" if identical else f"test_mock value {index}"))
        with factory() as db:
            pid = db.scalar(text("SELECT pg_backend_pid()"))
            try:
                method = service.delete if deleting else service.put
                result = method(db, _user(db, "teacher"), course["draft"], course["section"], request)
                return dict(status=200, pid=pid, response=result, deleting=deleting, write_id=write_id)
            except HTTPException as error:
                return dict(status=error.status_code, pid=pid)

    results = _parallel([lambda: attempt(0), lambda: attempt(1)])
    assert len({item["pid"] for item in results}) == 2
    assert sorted(item["status"] for item in results) == ([200, 200] if identical else [200, 409])
    winner = next(item for item in results if item["status"] == 200)
    assert winner["response"]["revision"] == revision + 1
    with factory() as db:
        rows = list(db.scalars(select(LessonWorkingDraft)))
        assert len(rows) == 1
        assert (rows[0].revision, rows[0].deleted, rows[0].last_write_id) == (
            revision + 1, winner["deleting"], winner["write_id"])
    assert _snapshot(factory, excluding={"lesson_working_drafts"}) == before


def test_working_draft_author_isolation_and_formal_student_content_unchanged(factory, course):
    from app.services import lesson_content, lesson_working_drafts as service
    with factory() as db:
        published_before = lesson_content.student_read(db, _user(db, "student"), course["course_id"],
                                                       course["section"], course["published"])
    before = _snapshot(factory, excluding={"lesson_working_drafts"})
    for name in ("teacher", "teacher2"):
        with factory() as db:
            result = service.put(db, _user(db, name), course["draft"], course["section"],
                                 _working(body="test_mock_PRIVATE_" + name))
            assert result["scope"]["author_id"] == "test_mock_" + name
    with factory() as db:
        for name in ("teacher", "teacher2"):
            result = service.read(db, _user(db, name), course["draft"], course["section"])
            assert result["draft"]["editor_state"]["content"]["blocks"][0]["body"]["text"] == "test_mock_PRIVATE_" + name
        with pytest.raises(HTTPException) as denied:
            service.read(db, _user(db, "outsider"), course["draft"], course["section"])
        assert denied.value.status_code == 404
        published_after = lesson_content.student_read(db, _user(db, "student"), course["course_id"],
                                                      course["section"], course["published"])
    assert published_after == published_before
    assert "test_mock_PRIVATE" not in json.dumps(published_after, default=str)
    assert _snapshot(factory, excluding={"lesson_working_drafts"}) == before


@pytest.mark.parametrize("kind", ["adaptive", "working_draft"])
def test_get_is_read_only_in_postgres(factory, course, kind):
    from app.services import adaptive_learning, lesson_working_drafts
    before = _snapshot(factory)
    statements = []

    def capture(connection, cursor, statement, parameters, context, executemany):
        statements.append(statement.lstrip().upper())

    from sqlalchemy import event
    engine = factory.kw["bind"]
    event.listen(engine, "before_cursor_execute", capture)
    try:
        with factory() as db:
            if kind == "adaptive":
                adaptive_learning.read(db, _user(db, "student"), course["course_id"])
            else:
                lesson_working_drafts.read(db, _user(db, "teacher"), course["draft"], course["section"])
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert not any(item.startswith(("INSERT", "UPDATE", "DELETE", "TRUNCATE", "CREATE", "ALTER", "DROP"))
                   for item in statements)
    assert _snapshot(factory) == before
