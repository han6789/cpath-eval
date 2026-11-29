"""Real PostgreSQL Markdown transactions over isolated test_mock course fixtures.

The production lock, validation, revision checks and commit are never replaced.
Events only schedule real SQL; the rollback case uses an explicitly test_mock
deferred PostgreSQL constraint trigger. No learner-effect claim is measured.
"""

import json
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier, Event
from time import monotonic
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import event, inspect, text
from sqlalchemy.exc import IntegrityError


def _snapshot(factory, excluding=()):
    with factory.kw["bind"].connect() as connection:
        quote = connection.dialect.identifier_preparer.quote
        return {table: sorted(json.dumps(list(row), sort_keys=True, default=str, ensure_ascii=False)
                              for row in connection.exec_driver_sql("SELECT * FROM " + quote(table)))
                for table in inspect(connection).get_table_names()
                if table != "alembic_version" and table not in excluding}


def _user(db, role="teacher"):
    from app.models import User
    return db.get(User, "test_mock_" + role)


@pytest.fixture
def workspace(factory, course):
    from app.course_contract import parse_curriculum
    from app.models import CourseEdition, LessonWorkingDraft, Resource
    from app.services import lesson_content

    with factory() as db:
        assert 160000 <= int(db.scalar(text("SHOW server_version_num"))) < 170000
        db.add(Resource(id="test_mock_import_card", knowledge_id="test_mock_knowledge_1",
                        title="test_mock existing card", content="test_mock preserved real SQL resource",
                        source_type="test_mock", is_demo=False))
        db.flush()
        for edition_id in (course["published"], course["draft"]):
            row = db.get(CourseEdition, edition_id)
            payload = deepcopy(row.payload)
            payload["resources"] = [dict(kind="card", target_id="test_mock_import_card",
                                         knowledge_ids=["test_mock_knowledge_1"], visibility="student",
                                         source=dict(kind="manual", locator="test_mock verified fixture"))]
            payload["lessons"][0]["resource_links"] = [dict(kind="card", target_id="test_mock_import_card")]
            row.payload = parse_curriculum(payload).model_dump()
        for author in ("teacher", "teacher2"):
            db.add(LessonWorkingDraft(course_id=course["course_id"], edition_id=course["draft"],
                                      section_id=course["section"], author_id="test_mock_" + author, revision=3,
                                      base_edition_revision=1, base_content_revision=1, deleted=False,
                                      editor_state={"test_mock_private": author + " unfinished text"},
                                      last_write_id="test_mock_private_" + author, last_write_hash="a" * 64))
        db.commit()
        payload = deepcopy(db.get(CourseEdition, course["draft"]).payload)
        student = lesson_content.student_read(db, _user(db, "student"), course["course_id"],
                                              course["section"], course["published"])
    assert student["availability"] == "available" and student["lesson"]["resources"][0]["available"]
    return SimpleNamespace(**course, payload=payload, student=student, before=_snapshot(factory))


def _request(suffix="A", **changes):
    from app.markdown_import_contract import PreviewMarkdownImport
    values = dict(revision=1, markdown=f"# test_mock import {suffix}\n## test_mock first {suffix}\n"
                  f"test_mock first body {suffix}\n## test_mock second {suffix}\ntest_mock second body {suffix}\n",
                  source_note="test_mock teacher-provided verified source", reason="test_mock explicit append",
                  chapter_mappings=[], section_knowledge=[dict(line=2, knowledge_ids=["test_mock_knowledge_1"]),
                                                         dict(line=4, knowledge_ids=["test_mock_knowledge_2"])])
    values.update(changes)
    return PreviewMarkdownImport.model_validate(values)


def _preview(factory, workspace, request):
    from app.services import markdown_import
    with factory() as db:
        return markdown_import.preview(db, _user(db), workspace.draft, request)


def _import(workspace, request, preview):
    from app.markdown_import_contract import ApplyMarkdownImport
    from app.services import markdown_import
    applied = ApplyMarkdownImport(**request.model_dump(), fingerprint=preview["fingerprint"])
    return lambda db: markdown_import.apply(db, _user(db), workspace.draft, applied)


def _edit(workspace, revision=1, *, read_current=False):
    from app.course_contract import EditDraft
    from app.services import curriculum

    def edit(db):
        row = curriculum.own(db, _user(db), workspace.draft)
        payload = deepcopy(row.payload if read_current else workspace.payload)
        payload["nodes"][0]["description"] = "test_mock ordinary edit"
        return curriculum.change(db, _user(db), row, EditDraft(revision=revision, curriculum=payload), "edit")
    return edit


def _transition(workspace, *, publish=False):
    from app.course_contract import PreparePublication, Transition
    from app.services import curriculum

    def transition(db):
        row = curriculum.own(db, _user(db), workspace.draft)
        if publish:
            prepared = curriculum.prepare_publication(db, _user(db), row, PreparePublication(
                revision=1, acknowledge_review=True, reason="test_mock explicit review"))
            return curriculum.change(db, _user(db), row, Transition(revision=prepared["revision"]), "publish")
        return curriculum.change(db, _user(db), row, Transition(revision=1), "submit")
    return transition


def _attempt(factory, action, *, role=None, scope=None, barrier=None, pids=None, after_commit=None):
    # Keeping the external Connection open pins each Session to a distinct live
    # backend even when a production service commits before constructing output.
    with factory.kw["bind"].connect() as connection:
        connection.info["test_mock_markdown_role"] = (scope, role)
        try:
            with factory(bind=connection, expire_on_commit=after_commit is not None) as db:
                pid = db.scalar(text("SELECT pg_backend_pid()"))
                if pids is not None:
                    pids[role] = pid
                if barrier is not None:
                    barrier.wait(timeout=5)
                if after_commit is not None:
                    event.listen(db, "after_commit", after_commit)
                try:
                    return dict(status=200, pid=pid, response=action(db), role=role)
                except HTTPException as error:
                    db.rollback()
                    return dict(status=error.status_code, pid=pid, role=role)
        finally:
            connection.info.pop("test_mock_markdown_role", None)


def _ordered(factory, leading, following):
    """Observe the actual follower blocked on the leader's production SQL lock."""
    engine, scope = factory.kw["bind"], object()
    held, attempted, release = Event(), Event(), Event()
    pids = {}

    def is_role(connection, role):
        return connection.info.get("test_mock_markdown_role") == (scope, role)

    def is_lock(statement):
        return statement.lstrip().lower().startswith("update courses set")

    def before(connection, cursor, statement, parameters, context, executemany):
        if is_role(connection, "following") and is_lock(statement):
            attempted.set()

    def after(connection, cursor, statement, parameters, context, executemany):
        if is_role(connection, "leading") and is_lock(statement) and not held.is_set():
            held.set()
            assert release.wait(timeout=8), "test_mock leader lock was not released"

    event.listen(engine, "before_cursor_execute", before)
    event.listen(engine, "after_cursor_execute", after)
    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(_attempt, factory, leading, role="leading", scope=scope, pids=pids)
            try:
                assert held.wait(timeout=4), "production course lock was not acquired"
                second = executor.submit(_attempt, factory, following, role="following", scope=scope, pids=pids)
                assert attempted.wait(timeout=4), "competing connection never issued its course lock"
                assert pids["leading"] != pids["following"]
                blocked, deadline = False, monotonic() + 2
                with engine.connect() as observer:
                    while monotonic() < deadline:
                        blocked = observer.scalar(text("SELECT :leader = ANY(pg_blocking_pids(:follower))"),
                                                  dict(leader=pids["leading"], follower=pids["following"]))
                        if blocked:
                            break
                        release.wait(timeout=0.01)
                assert blocked, "real PostgreSQL did not observe the prescribed lock contention"
            finally:
                release.set()
            results = [first.result(timeout=12), second.result(timeout=12)]
    finally:
        release.set()
        event.remove(engine, "before_cursor_execute", before)
        event.remove(engine, "after_cursor_execute", after)
    assert len({row["pid"] for row in results}) == 2
    assert [row["status"] for row in results] == [200, 409]
    return results


def _kept(factory, workspace, *, published=False):
    from app.models import CourseEdition, CoursePublication
    from app.services import lesson_content
    with factory() as db:
        assert db.get(CourseEdition, workspace.published).payload == workspace.payload
        head = workspace.draft if published else workspace.published
        assert db.get(CoursePublication, workspace.course_id).edition_id == head
        student = lesson_content.student_read(db, _user(db, "student"), workspace.course_id, workspace.section, head)
        assert student["lesson"] == workspace.student["lesson"] and student["availability"] == "available"
    allowed = {"course_editions"}
    if published:
        allowed.update({"course_publications", "course_reviews", "graph_nodes", "graph_edges"})
    assert _snapshot(factory, excluding=allowed) == {k: v for k, v in workspace.before.items() if k not in allowed}


def _whole_payload(workspace, payload, preview):
    section_ids = [s["id"] for chapter in preview["chapters"] for s in chapter["sections"]]
    assert payload["nodes"][:len(workspace.payload["nodes"])] == workspace.payload["nodes"]
    assert payload["lessons"][:len(workspace.payload["lessons"])] == workspace.payload["lessons"]
    assert len(payload["nodes"]) == len(workspace.payload["nodes"]) + preview["counts"]["new_nodes"]
    assert len(payload["lessons"]) == len(workspace.payload["lessons"]) + len(section_ids)
    assert payload["resources"] == workspace.payload["resources"]
    assert payload["relations"] == workspace.payload["relations"]
    additions = payload["lessons"][len(workspace.payload["lessons"]):]
    assert [lesson["section_id"] for lesson in additions] == section_ids
    sections = [section for chapter in preview["chapters"] for section in chapter["sections"]]
    for lesson, section in zip(additions, sections, strict=True):
        assert lesson["blocks"] == [{k: b[k] for k in ("id", "type", "body")} for b in section["blocks"]]
        assert lesson["authoring_mode"] == "teacher" and lesson["generations"] == []
        assert lesson["last_edit"]["edition_revision"] == 2


def test_preview_has_zero_dml_and_rejected_apply_has_no_durable_mutation(factory, workspace):
    from app.markdown_import_contract import ApplyMarkdownImport
    from app.services import markdown_import
    statements = []

    def capture(connection, cursor, statement, parameters, context, executemany):
        statements.append(statement.lstrip().upper())

    engine = factory.kw["bind"]
    event.listen(engine, "before_cursor_execute", capture)
    try:
        request = _request()
        first = _preview(factory, workspace, request)
        assert first == _preview(factory, workspace, request) and first["can_apply"]
        invalid_request = _request(section_knowledge=[])
        invalid = _preview(factory, workspace, invalid_request)
        assert not invalid["can_apply"]
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert not any(sql.startswith(("INSERT", "UPDATE", "DELETE", "TRUNCATE", "CREATE", "ALTER", "DROP"))
                   for sql in statements)
    assert _snapshot(factory) == workspace.before
    for content, fingerprint, status in [(request, "0" * 64, 409),
                                         (request.model_copy(update={"revision": 2}), first["fingerprint"], 409),
                                         (invalid_request, invalid["fingerprint"], 422)]:
        with factory() as db:
            with pytest.raises(HTTPException) as denied:
                markdown_import.apply(db, _user(db), workspace.draft,
                                      ApplyMarkdownImport(**content.model_dump(), fingerprint=fingerprint))
            assert denied.value.status_code == status
            db.rollback()  # A refused apply may acquire the real no-op course lock.
        assert _snapshot(factory) == workspace.before


@pytest.mark.parametrize("different", [False, True], ids=["same-preview", "different-previews"])
def test_competing_imports_commit_exactly_one_complete_append(factory, workspace, different):
    from app.models import CourseEdition
    requests = [_request("A"), _request("B" if different else "A")]
    previews = [_preview(factory, workspace, request) for request in requests]
    assert all(item["can_apply"] for item in previews)
    assert (previews[0]["fingerprint"] != previews[1]["fingerprint"]) == different
    barrier = Barrier(2)
    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = [executor.submit(_attempt, factory, _import(workspace, request, preview),
                                   role=index, barrier=barrier)
                   for index, (request, preview) in enumerate(zip(requests, previews, strict=True))]
        results = [future.result(timeout=15) for future in futures]
    assert len({result["pid"] for result in results}) == 2
    assert sorted(result["status"] for result in results) == [200, 409]
    winner = next(result for result in results if result["status"] == 200)
    receipt = winner["response"]
    assert receipt["edition"]["revision"] == 2 and receipt["edition"]["status"] == "draft"
    _whole_payload(workspace, receipt["edition"]["curriculum"], previews[winner["role"]])
    with factory() as db:
        row = db.get(CourseEdition, workspace.draft)
        assert row.revision == 2 and row.payload == receipt["edition"]["curriculum"]
    replay = _attempt(factory, _import(workspace, requests[winner["role"]], previews[winner["role"]]))
    assert replay["status"] == 409
    _kept(factory, workspace)


@pytest.mark.parametrize("winner", ["import", "edit"])
def test_ordinary_edit_and_import_obey_actual_course_lock_order(factory, workspace, winner):
    from app.models import CourseEdition
    request = _request()
    preview = _preview(factory, workspace, request)
    actions = dict(import_=_import(workspace, request, preview), edit=_edit(workspace))
    ordered = [actions["import_"], actions["edit"]] if winner == "import" else [actions["edit"], actions["import_"]]
    receipt = _ordered(factory, *ordered)[0]["response"]
    with factory() as db:
        row = db.get(CourseEdition, workspace.draft)
        assert row.revision == 2 and row.status == "draft"
        if winner == "import":
            assert row.payload == receipt["edition"]["curriculum"]
            _whole_payload(workspace, row.payload, preview)
        else:
            expected = deepcopy(workspace.payload)
            expected["nodes"][0]["description"] = "test_mock ordinary edit"
            assert row.payload == expected
    _kept(factory, workspace)


@pytest.mark.parametrize("winner", ["import", "submit"])
def test_submission_and_import_cannot_both_advance_the_same_draft(factory, workspace, winner):
    from app.models import CourseEdition
    request = _request()
    preview = _preview(factory, workspace, request)
    actions = [_import(workspace, request, preview), _transition(workspace)]
    _ordered(factory, *(actions if winner == "import" else reversed(actions)))
    with factory() as db:
        row = db.get(CourseEdition, workspace.draft)
        assert row.revision == 2 and row.status == ("draft" if winner == "import" else "in_review")
        if winner == "import":
            _whole_payload(workspace, row.payload, preview)
        else:
            assert row.payload == workspace.payload
    _kept(factory, workspace)


@pytest.mark.parametrize("winner", ["import", "publish"])
def test_explicit_review_publication_pipeline_and_import_are_serialized(factory, workspace, winner):
    from app.models import CourseEdition
    request = _request()
    preview = _preview(factory, workspace, request)
    actions = [_import(workspace, request, preview), _transition(workspace, publish=True)]
    _ordered(factory, *(actions if winner == "import" else reversed(actions)))
    with factory() as db:
        row = db.get(CourseEdition, workspace.draft)
        if winner == "import":
            assert row.revision == 2 and row.status == "draft"
            _whole_payload(workspace, row.payload, preview)
        else:
            # Three real transitions: submit, explicit approval, publish.
            assert row.revision == 4 and row.status == "published" and row.payload == workspace.payload
    _kept(factory, workspace, published=winner == "publish")


def test_real_deferred_commit_failure_rolls_back_every_import_part(factory, workspace):
    from app.services import markdown_import
    from app.markdown_import_contract import ApplyMarkdownImport
    request = _request()
    preview = _preview(factory, workspace, request)
    engine = factory.kw["bind"]
    with engine.begin() as connection:
        connection.exec_driver_sql("""CREATE FUNCTION test_mock_markdown_commit_failure() RETURNS trigger
            LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test_mock injected deferred import failure'
            USING ERRCODE = '23514'; END $$""")
        connection.exec_driver_sql("""CREATE CONSTRAINT TRIGGER test_mock_markdown_commit_failure
            AFTER UPDATE ON course_editions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
            WHEN (NEW.id = 'test_mock_draft') EXECUTE FUNCTION test_mock_markdown_commit_failure()""")
    uncommitted = []

    def observed(connection, cursor, statement, parameters, context, executemany):
        if statement.lstrip().lower().startswith("update course_editions set"):
            uncommitted.append(_snapshot(factory))

    event.listen(engine, "after_cursor_execute", observed)
    try:
        with factory() as db:
            with pytest.raises(IntegrityError) as failure:
                markdown_import.apply(db, _user(db), workspace.draft,
                                      ApplyMarkdownImport(**request.model_dump(), fingerprint=preview["fingerprint"]))
            assert failure.value.orig.sqlstate == "23514"
            assert "test_mock injected deferred import failure" in str(failure.value.orig)
            db.rollback()
        assert uncommitted == [workspace.before]
        assert _snapshot(factory) == workspace.before
        _kept(factory, workspace)
    finally:
        event.remove(engine, "after_cursor_execute", observed)
        with engine.begin() as connection:
            connection.exec_driver_sql("DROP TRIGGER test_mock_markdown_commit_failure ON course_editions")
            connection.exec_driver_sql("DROP FUNCTION test_mock_markdown_commit_failure()")


def test_receipt_stays_at_this_transaction_after_another_connection_advances(factory, workspace):
    from app.models import CourseEdition
    request = _request()
    preview = _preview(factory, workspace, request)
    committed, advanced = Event(), Event()

    def pause_after_real_commit(session):
        committed.set()
        assert advanced.wait(timeout=8), "test_mock competing edit did not complete after commit"

    def edit_after_commit():
        assert committed.wait(timeout=5)
        try:
            return _attempt(factory, _edit(workspace, revision=2, read_current=True))
        finally:
            advanced.set()

    with ThreadPoolExecutor(max_workers=2) as executor:
        importing = executor.submit(_attempt, factory, _import(workspace, request, preview),
                                    after_commit=pause_after_real_commit)
        editing = executor.submit(edit_after_commit)
        first, second = importing.result(timeout=15), editing.result(timeout=15)
    assert first["status"] == second["status"] == 200 and first["pid"] != second["pid"]
    receipt = first["response"]["edition"]
    assert receipt["revision"] == 2 and receipt["status"] == "draft"
    _whole_payload(workspace, receipt["curriculum"], preview)
    with factory() as db:
        row = db.get(CourseEdition, workspace.draft)
        expected = deepcopy(receipt["curriculum"])
        expected["nodes"][0]["description"] = "test_mock ordinary edit"
        assert row.revision == 3 and row.payload == expected
    _kept(factory, workspace)
