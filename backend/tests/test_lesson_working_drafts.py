"""test_mock private workspaces: isolated SQL only, never production or external services."""

import copy
import hashlib
import json

import pytest
from fastapi import HTTPException
from sqlalchemy import event, inspect, select, text

from app.lesson_working_draft_contract import DeleteWorkingDraft, PutWorkingDraft
from app.models import Classroom, Course, CourseEdition, LessonWorkingDraft, User
from app.services import lesson_working_drafts as service
from tests.test_lesson_content import KNOWLEDGE, SECTION, SECTION_NAME, new_draft, prepare_base


@pytest.fixture
def workspace(client, headers, factory):
    teacher, head, _ = prepare_base(client, headers, factory)
    return teacher, new_draft(client, teacher, head), head


def path(row, section=SECTION):
    return f"/api/v1/teacher/course-editions/{row['id']}/sections/{section}/lesson-working-draft"


def content(*, complete=False):
    return dict(title=SECTION_NAME if complete else "", knowledge_ids=KNOWLEDGE if complete else [],
                relation_refs=[], citations=[], resource_links=[], blocks=[dict(
                    id="working-text", type="explanation", body=dict(
                        text="test_mock 未完成的私人文字" if complete else "", origin="teacher", citation_ids=[], note=""))])


def payload(row, *, revision=0, write_id="working-write-1", body=None):
    return dict(revision=revision, write_id=write_id, base_edition_revision=row["revision"], base_content_revision=0,
                editor_state=dict(version="lesson-working-draft.v1", content=body or content(), reason=""))


def put(client, teacher, row, **kwargs):
    return client.put(path(row), headers=teacher, json=payload(row, **kwargs))


def delete(client, teacher, row, revision, write_id="working-delete-1"):
    return client.request("DELETE", path(row), headers=teacher, json=dict(revision=revision, write_id=write_id))


def business_snapshot(factory):
    with factory().get_bind().connect() as connection:
        result = {}
        for table in sorted(inspect(connection).get_table_names()):
            if table in {"lesson_working_drafts", "alembic_version", "auth_sessions"}:
                continue
            rows = [tuple(map(str, row)) for row in connection.execute(text(f'SELECT * FROM "{table}"'))]
            result[table] = hashlib.sha256(json.dumps(sorted(rows), ensure_ascii=False).encode()).hexdigest()
        return result


def test_get_absent_and_existing_are_no_store_and_zero_writes(client, workspace, factory):
    teacher, row, _ = workspace
    queries = []
    engine = factory.kw["bind"]

    def capture(connection, cursor, statement, parameters, context, executemany):
        queries.append(statement)

    before = business_snapshot(factory)
    event.listen(engine, "before_cursor_execute", capture)
    try:
        response = client.get(path(row), headers=teacher)
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    result = response.json()["data"]
    assert result == dict(scope=dict(course_id="course-c", edition_id=row["id"], section_id=SECTION, author_id="teacher"),
                          revision=0, draft=None, current=dict(edition_revision=row["revision"], content_revision=0,
                                                               edition_status="draft", section_exists=True),
                          stale_reasons=[])
    assert not any(q.lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE", "REPLACE")) for q in queries)
    with factory() as db:
        assert db.scalar(select(LessonWorkingDraft)) is None
    assert business_snapshot(factory) == before
    saved = put(client, teacher, row).json()["data"]
    with factory() as db:
        updated_at = db.scalar(select(LessonWorkingDraft.updated_at))
    queries.clear()
    event.listen(engine, "before_cursor_execute", capture)
    try:
        restored = client.get(path(row), headers=teacher)
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert restored.json()["data"] == saved
    assert restored.headers["cache-control"] == "no-store"
    assert not any(q.lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE", "REPLACE")) for q in queries)
    with factory() as db:
        assert db.scalar(select(LessonWorkingDraft.updated_at)) == updated_at


def test_incomplete_and_semantically_invalid_state_roundtrips_without_business_mutation(client, workspace, factory):
    teacher, row, _ = workspace
    state = content()
    state.update(title="x" * 201, knowledge_ids=["nonexistent-kp"] * 11,
                 relation_refs=[dict(source="foreign-kp", target="nonexistent-kp", kind="PREREQUISITE_OF")],
                 citations=[dict(id="unfinished-citation", source=dict(kind="manual", reference_id=None,
                     revision="", locator="", quote="", chunk_id=None, char_start=9, char_end=2))],
                 resource_links=[dict(kind="document", target_id="nonexistent-private-document")])
    state["blocks"][0]["body"].update(text="待完成" * 3000, origin="textbook_based", citation_ids=[])
    before = business_snapshot(factory)
    queries = []
    engine = factory.kw["bind"]

    def capture(connection, cursor, statement, parameters, context, executemany):
        queries.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        response = put(client, teacher, row, body=state)
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    saved = response.json()["data"]
    assert saved["revision"] == 1
    assert saved["draft"]["editor_state"]["content"] == state
    assert saved["draft"]["base_edition_revision"] == row["revision"]
    assert saved["draft"]["base_content_revision"] == 0
    mutations = [q for q in queries if q.lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE", "REPLACE"))]
    assert mutations and all("lesson_working_drafts" in q for q in mutations)
    assert business_snapshot(factory) == before
    applied = client.post(path(row).replace("lesson-working-draft", "teacher-lesson"), headers=teacher,
                          json=dict(revision=row["revision"], content_revision=0, reason="test_mock", content=state))
    assert applied.status_code == 422
    assert client.get(path(row), headers=teacher).json()["data"] == saved
    assert business_snapshot(factory) == before


def test_all_six_safe_block_shapes_and_empty_content_are_retained(client, workspace):
    teacher, row, _ = workspace
    attributed = dict(text="", origin="inference", citation_ids=[], note="")
    body = content()
    body["blocks"] = [
        dict(id="objective", type="objective", body=attributed),
        dict(id="explanation", type="explanation", body=attributed),
        dict(id="code", type="code", language="c", code=attributed, explanation=attributed),
        dict(id="pitfall", type="pitfall", mistake=attributed, correction=attributed, counterexample=None),
        dict(id="check", type="check", activity_id="unfinished-activity", mode="open_response",
             prompt=attributed, teacher_notes=""),
        dict(id="visual", type="visualization", title="", caption=attributed,
             spec=dict(version="c-visual.v1", template="loop", start=0, end=3, step=1, condition="lt")),
    ]
    response = put(client, teacher, row, body=body)
    assert response.status_code == 200, response.text
    assert response.json()["data"]["draft"]["editor_state"]["content"] == body
    body["blocks"] = []
    response = put(client, teacher, row, revision=1, write_id="empty-working-state", body=body)
    assert response.status_code == 200 and response.json()["data"]["draft"]["editor_state"]["content"] == body


def test_put_delete_idempotency_cas_tombstone_and_recreation(client, workspace, factory):
    teacher, row, _ = workspace
    request = payload(row)
    saved = client.put(path(row), headers=teacher, json=request)
    assert saved.status_code == 200
    assert client.put(path(row), headers=teacher, json=request).json() == saved.json()
    changed = copy.deepcopy(request)
    changed["editor_state"]["reason"] = "different content"
    assert client.put(path(row), headers=teacher, json=changed).status_code == 409
    assert put(client, teacher, row, write_id="other-device-create").status_code == 409
    assert delete(client, teacher, row, 0).status_code == 409
    assert delete(client, teacher, row, 1, request["write_id"]).status_code == 409
    removed = delete(client, teacher, row, 1)
    assert removed.status_code == 200 and removed.headers["cache-control"] == "no-store"
    result = removed.json()["data"]
    assert result["draft"] is None and result["revision"] == 2
    assert delete(client, teacher, row, 1).json() == removed.json()
    with factory() as db:
        stored = db.scalar(select(LessonWorkingDraft))
        assert stored.deleted and stored.editor_state == {} and stored.revision == 2
        assert stored.base_edition_revision == stored.base_content_revision == 0
    assert put(client, teacher, row, write_id="late-first-create").status_code == 409
    assert put(client, teacher, row, revision=1, write_id="late-first-update").status_code == 409
    recreated = put(client, teacher, row, revision=2, write_id="recreate-private-draft")
    assert recreated.status_code == 200 and recreated.json()["data"]["revision"] == 3
    assert delete(client, teacher, row, 1, "late-original-delete").status_code == 409
    assert client.put(path(row), headers=teacher, json=request).status_code == 409
    with factory() as db:
        assert len(list(db.scalars(select(LessonWorkingDraft)))) == 1


def test_delete_absent_builds_cas_tombstone_without_creating_content(client, workspace):
    teacher, row, _ = workspace
    removed = delete(client, teacher, row, 0)
    assert removed.status_code == 200 and removed.json()["data"]["revision"] == 1
    assert removed.json()["data"]["draft"] is None
    assert delete(client, teacher, row, 0).json() == removed.json()
    assert put(client, teacher, row).status_code == 409
    assert put(client, teacher, row, revision=1, write_id="after-empty-delete").status_code == 200


@pytest.mark.parametrize("status", ["in_review", "approved", "rejected", "published"])
def test_stale_missing_section_and_non_draft_state_keep_original_text(client, workspace, factory, status):
    teacher, row, _ = workspace
    saved = put(client, teacher, row, body=content(complete=True)).json()["data"]
    with factory() as db:
        edition = db.get(CourseEdition, row["id"])
        edition.revision += 1
        edition.status = status
        changed = copy.deepcopy(edition.payload)
        changed["nodes"] = [node for node in changed["nodes"] if node["id"] != SECTION]
        edition.payload = changed
        db.commit()
    response = client.get(path(row), headers=teacher)
    result = response.json()["data"]
    assert response.status_code == 200 and result["draft"] == saved["draft"]
    assert result["current"] == dict(edition_revision=row["revision"] + 1, content_revision=0,
                                     edition_status=status, section_exists=False)
    assert result["stale_reasons"] == ["edition_changed", "edition_not_draft", "section_missing"]
    before = business_snapshot(factory)
    resumed = put(client, teacher, row, revision=1, write_id="continue-stale-text", body=content(complete=True))
    assert resumed.status_code == 200 and resumed.json()["data"]["draft"]["base_edition_revision"] == row["revision"]
    assert business_snapshot(factory) == before
    # Even a first delayed save can preserve private text after the section disappeared.
    orphan = client.put(path(row, "removed-before-first-save"), headers=teacher, json=payload(row))
    assert orphan.status_code == 200 and "section_missing" in orphan.json()["data"]["stale_reasons"]
    assert business_snapshot(factory) == before


def test_author_scope_course_permission_and_admin_cannot_select_another_author(client, headers, workspace, factory):
    teacher, row, _ = workspace
    owner = put(client, teacher, row, body=content(complete=True)).json()["data"]
    with factory() as db:
        password_hash = db.get(User, "teacher").password_hash
        for name in ("working-colleague", "working-outsider"):
            db.add(User(id=name, username=name, display_name="test_mock", role="teacher", password_hash=password_hash))
        db.flush()
        db.add(Classroom(id="working-shared-class", title="test_mock", teacher_id="working-colleague", course_id="course-c"))
        db.commit()
    colleague = headers("working-colleague")
    admin = headers("admin")
    outsider = headers("working-outsider")
    student = headers()
    for actor, name in ((colleague, "working-colleague"), (admin, "admin")):
        result = client.get(path(row), headers=actor, params={"author_id": "teacher"}).json()["data"]
        assert result["draft"] is None and result["revision"] == 0 and result["scope"]["author_id"] == name
        assert delete(client, actor, row, 1).status_code == 409
        own = put(client, actor, row, write_id="own-private-slot").json()["data"]
        assert own["scope"]["author_id"] == name and own["revision"] == 1
    for method, body in (("GET", None), ("PUT", payload(row)), ("DELETE", dict(revision=1, write_id="unauthorized"))):
        assert client.request(method, path(row), headers=outsider, json=body).status_code == 404
        assert client.request(method, path(row), headers=student, json=body).status_code == 403
        assert client.request(method, path(row), json=body).status_code == 401
    assert client.get(path(row), headers=teacher).json()["data"] == owner
    with factory() as db:
        db.query(Classroom).filter(Classroom.teacher_id == "working-colleague").delete()
        db.commit()
    assert client.get(path(row), headers=colleague).status_code == 404
    assert delete(client, colleague, row, 1).status_code == 404


def test_edition_section_and_foreign_course_slots_are_isolated(client, headers, workspace, factory):
    teacher, row, head = workspace
    put(client, teacher, row)
    next_edition = new_draft(client, teacher, head)
    assert client.get(path(next_edition), headers=teacher).json()["data"]["revision"] == 0
    assert client.get(path(row, "another-section"), headers=teacher).json()["data"]["revision"] == 0
    assert client.get(path(dict(id="missing-edition")), headers=teacher).status_code == 404
    with factory() as db:
        db.add(Course(id="working-foreign-course", title="test_mock", description="test_mock"))
        db.flush()
        db.add(CourseEdition(id="working-foreign-edition", course_id="working-foreign-course", number=1,
                             author_id="admin", revision=0, status="draft", origin="teacher", payload=row["curriculum"]))
        db.commit()
    foreign = dict(id="working-foreign-edition", revision=0)
    assert client.get(path(foreign), headers=teacher).status_code == 404
    assert put(client, teacher, foreign).status_code == 404
    assert delete(client, teacher, foreign, 0).status_code == 404


def _set(request, field, value):
    target = request
    parts = field.split(".")
    for part in parts[:-1]:
        target = target[int(part)] if isinstance(target, list) else target[part]
    target[parts[-1]] = value


@pytest.mark.parametrize(("field", "value"), [
    ("revision", -1), ("revision", "0"), ("revision", True), ("revision", 2_147_483_647),
    ("base_edition_revision", -1), ("base_content_revision", False),
    ("write_id", ""), ("write_id", "unsafe/id"), ("write_id", "x" * 81),
    ("author_id", "admin"), ("course_id", "foreign-course"),
    ("editor_state.version", "lesson-content.v1"), ("editor_state.approved", True),
    ("editor_state.reason", "x" * 20_001), ("editor_state.content.title", "x" * 2001),
    ("editor_state.content.knowledge_ids", ["kp"] * 101), ("editor_state.content.knowledge_ids", "kp"),
    ("editor_state.content.generations", []), ("editor_state.content.blocks.0.execution_status", "passed"),
    ("editor_state.content.blocks.0.author_id", "admin"), ("editor_state.content.blocks.0.type", "html"),
    ("editor_state.content.blocks.0.body.text", 7), ("editor_state.content.blocks.0.body.text", "x" * 200_001),
    ("editor_state.content.blocks.0.body.origin", "published"),
    ("editor_state.content.blocks.0.body.source", {"url": "https://invalid.example"}),
    ("editor_state.content.blocks.0.body.citation_ids", ["unsafe/id"]),
], ids=lambda value: str(value)[:50])
def test_strict_safe_shape_and_bounds_reject_invalid_parameters(client, workspace, factory, field, value):
    teacher, row, _ = workspace
    request = payload(row)
    _set(request, field, value)
    before = business_snapshot(factory)
    response = client.put(path(row), headers=teacher, json=request)
    assert response.status_code == 422, response.text
    assert client.get(path(row), headers=teacher).json()["data"]["revision"] == 0
    assert business_snapshot(factory) == before


@pytest.mark.parametrize("bad", [
    dict(version="c-visual.v1", template="script", code="evil"),
    dict(version="c-visual.v1", template="loop", start=0, end=3, step=0, condition="lt"),
    dict(version="c-visual.v1", template="pointer", values=[1, 2], initial_index=7, move_to=0, write_value=3),
])
def test_visualization_spec_remains_bounded_and_non_executable(client, workspace, bad):
    teacher, row, _ = workspace
    body = content()
    body["blocks"] = [dict(id="unsafe-visual", type="visualization", title="", caption=body["blocks"][0]["body"], spec=bad)]
    assert put(client, teacher, row, body=body).status_code == 422


def test_utf8_total_size_is_bounded_without_truncation_and_error_does_not_echo_text(client, workspace):
    teacher, row, _ = workspace
    body = content()
    body["blocks"][0]["body"]["text"] = "密" * 200_000
    assert put(client, teacher, row, body=body).status_code == 200
    body["blocks"].append(copy.deepcopy(body["blocks"][0]))
    body["blocks"][1]["id"] = "over-total-size"
    response = put(client, teacher, row, revision=1, write_id="too-big", body=body)
    assert response.status_code == 422 and "密" * 20 not in response.text
    restored = client.get(path(row), headers=teacher).json()["data"]
    assert restored["revision"] == 1 and len(restored["draft"]["editor_state"]["content"]["blocks"][0]["body"]["text"]) == 200_000
    request = payload(row, revision=1, write_id="invalid-unicode")
    request["editor_state"]["reason"] = "\ud800"
    assert client.put(path(row), headers=teacher, content=json.dumps(request),
                      ).status_code == 422


def test_delete_and_path_parameter_validation_do_not_mutate(client, workspace):
    teacher, row, _ = workspace
    for request in ({"revision": -1, "write_id": "x"}, {"revision": "0", "write_id": "x"},
                    {"revision": 0, "write_id": ""}, {"revision": 0, "write_id": "x", "author_id": "teacher"}):
        assert client.request("DELETE", path(row), headers=teacher, json=request).status_code == 422
    assert client.get(path(row, "x" * 81), headers=teacher).status_code == 422
    assert client.get(path(row, "unsafe section"), headers=teacher).status_code == 422
    assert client.get(path(row), headers=teacher).json()["data"]["revision"] == 0


@pytest.mark.parametrize("scenario", ["first_create", "first_delete", "update", "delete", "identical_create"])
def test_actual_competing_connection_cas_and_unique_insert_races(workspace, factory, monkeypatch, scenario):
    _, row, _ = workspace
    existing = scenario in {"update", "delete"}
    initial = PutWorkingDraft.model_validate(payload(row))
    with factory() as setup:
        if existing:
            service.put(setup, setup.get(User, "teacher"), row["id"], SECTION, initial)
    expected_revision = 1 if existing else 0
    loser = PutWorkingDraft.model_validate(payload(row, revision=expected_revision, write_id="race-loser"))
    winner = (loser if scenario == "identical_create" else
              PutWorkingDraft.model_validate(payload(row, revision=expected_revision, write_id="race-winner")))
    original = service._existing
    fired = False
    with factory() as first:
        user = first.get(User, "teacher")

        def competing(db, *args):
            nonlocal fired
            found = original(db, *args)
            if db is first and not fired:
                fired = True
                with factory() as second:
                    actor = second.get(User, "teacher")
                    if scenario in {"first_delete", "delete"}:
                        service.delete(second, actor, row["id"], SECTION,
                                       DeleteWorkingDraft(revision=expected_revision, write_id="race-winner-delete"))
                    else:
                        service.put(second, actor, row["id"], SECTION, winner)
            return found

        monkeypatch.setattr(service, "_existing", competing)
        if scenario == "identical_create":
            result = service.put(first, user, row["id"], SECTION, loser)
            assert result["revision"] == 1
        else:
            with pytest.raises(HTTPException) as error:
                service.put(first, user, row["id"], SECTION, loser)
            assert error.value.status_code == 409
    assert fired
    with factory() as db:
        stored = list(db.scalars(select(LessonWorkingDraft)))
        assert len(stored) == 1 and stored[0].revision == expected_revision + 1
        assert stored[0].deleted == (scenario in {"first_delete", "delete"})


@pytest.mark.parametrize("scenario", ["first_put", "update_put", "first_delete", "delete"])
def test_post_commit_competing_snapshot_is_not_acknowledged_as_this_write(workspace, factory, monkeypatch, scenario):
    _, row, _ = workspace
    existing = scenario in {"update_put", "delete"}
    deleting = scenario in {"first_delete", "delete"}
    if existing:
        with factory() as setup:
            service.put(setup, setup.get(User, "teacher"), row["id"], SECTION,
                        PutWorkingDraft.model_validate(payload(row, write_id="post-commit-seed")))
    revision = 1 if existing else 0
    own = (DeleteWorkingDraft(revision=revision, write_id="post-commit-own-delete") if deleting else
           PutWorkingDraft.model_validate(payload(row, revision=revision, write_id="post-commit-own-put")))
    competing_content = content()
    competing_content["title"] = "test_mock newer device snapshot"
    newer = PutWorkingDraft.model_validate(payload(
        row, revision=revision + 1, write_id="post-commit-other-device", body=competing_content))
    fired = False
    with factory() as first:
        actor = first.get(User, "teacher")
        original_refresh = first.refresh

        def interleave(instance, *args, **kwargs):
            nonlocal fired
            if not fired:
                fired = True
                # The first request has committed. A separate device observes
                # that revision and saves before the first response is built.
                with factory() as second:
                    response = service.put(second, second.get(User, "teacher"), row["id"], SECTION, newer)
                    assert response["revision"] == revision + 2
            return original_refresh(instance, *args, **kwargs)

        monkeypatch.setattr(first, "refresh", interleave)
        with pytest.raises(HTTPException) as error:
            (service.delete if deleting else service.put)(first, actor, row["id"], SECTION, own)
        assert error.value.status_code == 409
    assert fired
    with factory() as db:
        result = service.read(db, db.get(User, "teacher"), row["id"], SECTION)
        assert result["revision"] == revision + 2
        assert result["draft"]["editor_state"]["content"] == competing_content


@pytest.mark.parametrize("deleting", [False, True], ids=["put", "delete"])
def test_identical_completed_write_replayed_before_response_is_still_acknowledged(workspace, factory, monkeypatch, deleting):
    _, row, _ = workspace
    request = (DeleteWorkingDraft(revision=0, write_id="post-commit-identical-delete") if deleting else
               PutWorkingDraft.model_validate(payload(row, write_id="post-commit-identical-put")))
    operation = service.delete if deleting else service.put
    fired = False
    with factory() as first:
        actor = first.get(User, "teacher")
        original_refresh = first.refresh

        def replay(instance, *args, **kwargs):
            nonlocal fired
            if not fired:
                fired = True
                with factory() as second:
                    result = operation(second, second.get(User, "teacher"), row["id"], SECTION, request)
                    assert result["revision"] == 1
            return original_refresh(instance, *args, **kwargs)

        monkeypatch.setattr(first, "refresh", replay)
        result = operation(first, actor, row["id"], SECTION, request)
        assert result["revision"] == 1
        assert (result["draft"] is None) == deleting
    assert fired
    with factory() as db:
        stored = list(db.scalars(select(LessonWorkingDraft)))
        assert len(stored) == 1 and stored[0].revision == 1 and stored[0].deleted == deleting


def test_canonical_apply_is_separate_and_cleanup_cannot_delete_a_newer_device_draft(client, workspace):
    teacher, row, _ = workspace
    saved = put(client, teacher, row, body=content(complete=True)).json()["data"]
    applied = client.post(path(row).replace("lesson-working-draft", "teacher-lesson"), headers=teacher,
                          json=dict(revision=row["revision"], content_revision=0,
                                    reason="test_mock explicit apply", content=content(complete=True)))
    assert applied.status_code == 201, applied.text
    restored = client.get(path(row), headers=teacher).json()["data"]
    assert restored["revision"] == 1 and restored["draft"] == saved["draft"]
    assert restored["stale_reasons"] == ["edition_changed", "content_changed"]
    assert restored["current"]["content_revision"] == 1
    advanced = put(client, teacher, row, revision=1, write_id="other-device-after-apply", body=content(complete=True))
    assert advanced.status_code == 200
    assert delete(client, teacher, row, 1, "cleanup-only-applied-snapshot").status_code == 409
    assert client.get(path(row), headers=teacher).json()["data"] == advanced.json()["data"]
    assert delete(client, teacher, row, 2, "explicit-current-discard").status_code == 200
