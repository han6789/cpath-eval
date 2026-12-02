"""test_mock isolated fixed episodes; all scalar facts are explicit test data."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.sql.dml import Update

from app.models import (
    AdaptiveLearningPlan, Classroom, Course, CourseEdition, CourseLearningProgress, CoursePublication,
    Enrollment, KnowledgeState, MasteryEvidence, ObjectiveAttempt, ObjectiveQuestion,
    Submission, TeachingTask, TeachingTaskFollowUp, TeachingTaskRecipient, User, now,
)
from app.services import adaptive_learning, teaching_followups
from app.teaching_task_contract import TeachingFollowUpReview
from tests.test_adaptive_learning import adaptive_course, COURSE, EDITION  # noqa: F401
from tests.test_teaching_tasks import payload, task_context as task_context

ROOT = f"/api/v1/teacher/courses/{COURSE}/teaching-tasks"


def fact(factory, at, *, passed=False, target="adaptive-q-1", sid="student", event_id=None):
    with factory() as db:
        row = ObjectiveAttempt(user_id=sid, question_id=target, question_revision=1,
            request_id="test_mock_" + (event_id or uuid4().hex), request_hash="test_mock",
            created_at=at, result={"correct": passed})
        if event_id:
            row.id = event_id
        db.add(row)
        db.commit()
        return row.id


def extra_question(factory, target="test_mock-fresh", *, knowledge="adaptive-kp-1"):
    with factory() as db:
        original = db.get(ObjectiveQuestion, "adaptive-q-1")
        content = deepcopy(original.content)
        content.update(knowledge_ids=[knowledge], difficulty=3)
        db.add(ObjectiveQuestion(id=target, course_id=COURSE, created_by="teacher", status="published",
            revision=1, question_type=original.question_type, content=content,
            create_request_id=target, create_hash="test_mock"))
        db.commit()
    return target


def create(client, headers, task_context, event_id, *, kind="objective", knowledge="adaptive-kp-1", request_id="test_mock_followup", **updates):
    body = {**payload(task_context), "request_id": request_id, "knowledge_ids": [knowledge],
            "follow_ups": [dict(student_id="student", knowledge_id=knowledge, trigger=dict(kind=kind, id=event_id))], **updates}
    response = client.post(ROOT, headers=headers("teacher"), json=body)
    assert response.status_code == 201, response.text
    return response.json()["data"]


def read(client, headers, task, *, teacher=False):
    path = (f"/api/v1/teacher/teaching-tasks/{task['id']}/follow-ups?student_id=student" if teacher else
            f"/api/v1/courses/{COURSE}/teaching-tasks/{task['id']}/follow-ups")
    response = client.get(path, headers=headers("teacher") if teacher else headers())
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    for forbidden in ("PRIVATE_ANSWER_SENTINEL", "_retained_events", "_distribution", "review_request", "request_hash"):
        assert forbidden not in response.text
    return response.json()["data"]["items"][0]


def review_path(task, row):
    return f"/api/v1/teacher/teaching-tasks/{task['id']}/follow-ups/{row['id']}/review"


def clock(monkeypatch, at):
    monkeypatch.setattr(teaching_followups, "now", lambda: at)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)


def counts(factory):
    with factory() as db:
        return [db.scalar(select(func.count()).select_from(model)) for model in (
            ObjectiveAttempt, Submission, AdaptiveLearningPlan, CourseLearningProgress, KnowledgeState, MasteryEvidence)]


def ready(client, headers, factory, task_context, monkeypatch):
    extra_question(factory)
    trigger = fact(factory, now() - timedelta(days=2))
    task = create(client, headers, task_context, trigger)
    released = datetime.fromisoformat(task["created_at"])
    correction = fact(factory, released + timedelta(seconds=1), passed=True)
    resolved = fact(factory, released + timedelta(seconds=2), passed=True, target="test_mock-fresh")
    clock(monkeypatch, released + timedelta(seconds=3))
    row = read(client, headers, task)
    assert row["state"] == "awaiting_teacher_feedback"
    return task, row, released, trigger, correction, resolved


def test_fixed_episode_full_loop_correction_is_activity_only_and_review_adds_no_evidence(
        client, headers, factory, task_context, monkeypatch):
    extra_question(factory)
    trigger = fact(factory, now() - timedelta(days=2))
    task = create(client, headers, task_context, trigger)
    assert task["recipients"][0]["follow_up_summary"] == {"total": 1, "closed": 0}
    released = datetime.fromisoformat(task["created_at"])
    clock(monkeypatch, released + timedelta(seconds=10))
    initial = read(client, headers, task)
    assert initial["state"] == "needs_correction" and initial["trigger"]["id"] == trigger
    assert initial["next_action"]["kind"] == "correction"
    assert "adaptive-q-1" in initial["next_action"]["href"]
    correction = fact(factory, released + timedelta(seconds=1), passed=True)
    corrected = read(client, headers, task)
    assert corrected["state"] == "awaiting_independent_check" and not corrected["can_review"]
    assert corrected["correction"]["id"] == correction
    assert corrected["next_action"]["kind"] == "independent_check"
    assert "test_mock-fresh" in corrected["next_action"]["href"]
    tasks = client.get(f"/api/v1/courses/{COURSE}/teaching-tasks", headers=headers()).json()["data"]
    assert tasks["items"][0]["progress"]["status"] == "completed"
    bad = client.post(review_path(task, corrected), headers=headers("teacher"),
        json=dict(request_id="test_mock-too-early", expected_revision=0, feedback="尚无独立复评"))
    assert bad.status_code == 409
    resolved = fact(factory, released + timedelta(seconds=2), target="test_mock-fresh", passed=True)
    value = read(client, headers, task, teacher=True)
    assert value["resolved_by"]["id"] == resolved and value["can_review"]
    assert value["next_action"]["kind"] == "teacher_feedback"
    before = counts(factory)
    plan_before = client.get(f"/api/v1/courses/{COURSE}/adaptive-plan", headers=headers()).json()["data"]
    response = client.post(review_path(task, value), headers=headers("teacher"),
        json=dict(request_id="test_mock-close", expected_revision=0, feedback="已核对，请继续间隔复习。"))
    assert response.status_code == 200, response.text
    closed = response.json()["data"]
    assert closed["state"] == "closed" and closed["revision"] == 1 and not closed["can_review"]
    assert closed["review"]["trigger"]["id"] == trigger
    assert closed["review"]["correction"]["id"] == correction
    assert closed["review"]["resolved_by"]["id"] == resolved
    assert closed["review"]["model"] == "nominal-bayes-grid.v1"
    assert closed["review"]["policy"] == "fixed-error-follow-up.v1"
    assert closed["review"]["source_revision"] == "1"
    assert client.get(f"/api/v1/courses/{COURSE}/adaptive-plan", headers=headers()).json()["data"] == plan_before
    assert counts(factory) == before
    assert read(client, headers, task)["review"] == closed["review"]
    detail = client.get(f"/api/v1/teacher/teaching-tasks/{task['id']}", headers=headers("teacher")).json()["data"]
    assert detail["recipients"][0]["follow_up_summary"] == {"total": 1, "closed": 1}
    assert "review_request" not in response.text and "test_mock-close" not in response.text


def test_fixed_trigger_first_correction_survives_new_errors_and_window_expiry(
        client, headers, factory, task_context, monkeypatch):
    task, row, released, trigger, correction, resolved = ready(client, headers, factory, task_context, monkeypatch)
    later_error = fact(factory, released + timedelta(seconds=4), event_id="test_mock-new-error")
    fact(factory, released + timedelta(seconds=5), passed=True, event_id="test_mock-later-correction")
    clock(monkeypatch, released + timedelta(seconds=6))
    value = read(client, headers, task)
    assert value["trigger"]["id"] == trigger and value["correction"]["id"] == correction
    assert value["resolved_by"]["id"] == resolved
    response = client.post(review_path(task, row), headers=headers("teacher"),
        json=dict(request_id="test_mock-history-close", expected_revision=0, feedback="依据原错误闭环"))
    assert response.status_code == 200
    snapshot = response.json()["data"]["review"]
    # A new error remains a separate live episode even when the teacher closed A.
    fact(factory, released + timedelta(seconds=7), event_id="test_mock-newest-error")
    clock(monkeypatch, released + timedelta(seconds=8))
    plan = client.get(f"/api/v1/courses/{COURSE}/adaptive-plan", headers=headers()).json()["data"]
    assert plan["units"][0]["follow_up"]["state"] == "needs_correction"
    assert plan["units"][0]["follow_up"]["trigger"]["id"] != later_error
    assert read(client, headers, task)["review"] == snapshot
    clock(monkeypatch, released + timedelta(days=181))
    assert read(client, headers, task)["state"] == "closed"
    assert read(client, headers, task)["review"] == snapshot


def test_review_request_scope_exact_retries_and_stale_or_changed_writes(
        client, headers, factory, task_context, monkeypatch):
    task, row, *_ = ready(client, headers, factory, task_context, monkeypatch)
    path = review_path(task, row)
    body = dict(request_id="test_mock-idempotent", expected_revision=0, feedback="教师核对通过")
    original = client.post(path, headers=headers("teacher"), json=body)
    assert original.status_code == 200
    retry = client.post(path, headers=headers("teacher"), json=body)
    assert retry.status_code == 200
    assert retry.json()["data"]["review"] == original.json()["data"]["review"]
    for update in ({"feedback": "改变反馈"}, {"expected_revision": 1}, {"request_id": "test_mock-other-request"}):
        assert client.post(path, headers=headers("teacher"), json={**body, **update}).status_code == 409
    with factory() as db:
        stored = db.get(TeachingTaskFollowUp, row["id"])
        assert stored.review_request_id == body["request_id"] and len(stored.review_request_hash) == 64
        assert stored.revision == 1


@pytest.mark.parametrize("same_request", [False, True])
def test_concurrent_teacher_review_has_one_revision_and_safe_idempotent_replay(
        client, headers, factory, task_context, monkeypatch, same_request):
    task, row, *_ = ready(client, headers, factory, task_context, monkeypatch)

    def close(index):
        with factory() as db:
            try:
                value = teaching_followups.review(db, db.get(User, "teacher"), task["id"], row["id"],
                    TeachingFollowUpReview(request_id="test_mock-race" if same_request else f"test_mock-race-{index}",
                        expected_revision=0, feedback="独立核对"))
                return value["revision"]
            except HTTPException as exc:
                return exc.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(close, (1, 2)))
    assert sorted(results) == ([1, 1] if same_request else [1, 409])
    with factory() as db:
        assert db.get(TeachingTaskFollowUp, row["id"]).revision == 1


@pytest.mark.parametrize("winner_updates", [{}, {"request_id": "test_mock-different-request"}, {"feedback": "另一份反馈"}])
def test_cas_loser_recovers_only_the_same_committed_request(
        client, headers, factory, task_context, monkeypatch, winner_updates):
    task, row, *_ = ready(client, headers, factory, task_context, monkeypatch)
    payload_value = TeachingFollowUpReview(request_id="test_mock-cas-loser", expected_revision=0,
                                            feedback="并发请求重复反馈")
    teacher_id = "teacher"
    with factory() as db:
        execute = db.execute
        rollback = db.rollback
        winner = {}
        intercepted = []

        def simulate_cas_loss(statement, *args, **kwargs):
            if isinstance(statement, Update) and statement.table.name == TeachingTaskFollowUp.__tablename__:
                intercepted.append(statement.table.name)
                return SimpleNamespace(rowcount=0)
            return execute(statement, *args, **kwargs)

        def commit_winner_after_loser_rollback():
            rollback()
            with factory() as winner_db:
                winner["value"] = teaching_followups.review(
                    winner_db, winner_db.get(User, teacher_id), task["id"], row["id"],
                    payload_value.model_copy(update=winner_updates))

        monkeypatch.setattr(db, "execute", simulate_cas_loss)
        monkeypatch.setattr(db, "rollback", commit_winner_after_loser_rollback)
        if winner_updates:
            with pytest.raises(HTTPException) as conflict:
                teaching_followups.review(db, db.get(User, teacher_id), task["id"], row["id"], payload_value)
            assert conflict.value.status_code == 409
        else:
            recovered = teaching_followups.review(db, db.get(User, teacher_id), task["id"], row["id"], payload_value)
            assert recovered["state"] == "closed" and recovered["revision"] == 1
            assert winner["value"]["review"] == recovered["review"]

    assert intercepted == [TeachingTaskFollowUp.__tablename__]
    assert winner["value"]["state"] == "closed" and winner["value"]["revision"] == 1
    with factory() as db:
        assert db.get(TeachingTaskFollowUp, row["id"]).revision == 1


def test_0021_upgrade_and_downgrade_preserve_existing_task_rows(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import inspect, text
    from sqlalchemy.orm import sessionmaker

    from app.config import get_settings
    from app.db import make_engine

    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(tmp_path / "test_mock-followups-migration.db"))
    get_settings.cache_clear()
    config = Config("alembic.ini")
    command.upgrade(config, "0020")
    engine = make_engine(get_settings().database_url)
    with sessionmaker(engine)() as db:
        teacher = User(id="test_mock-followup-teacher", username="test_mock-followup-teacher",
            display_name="test_mock", password_hash="test_mock", role="teacher")
        student = User(id="test_mock-followup-student", username="test_mock-followup-student",
            display_name="test_mock", password_hash="test_mock", role="student")
        course = Course(id="test_mock-followup-course", title="test_mock", description="test_mock")
        db.add_all([teacher, student, course])
        db.flush()
        edition = CourseEdition(id="test_mock-followup-edition", course_id=course.id, number=1,
            author_id=teacher.id, status="published", revision=1, payload={"nodes": [], "lessons": []})
        classroom = Classroom(id="test_mock-followup-class", title="test_mock", teacher_id=teacher.id,
                              course_id=course.id)
        db.add_all([edition, classroom])
        db.flush()
        enrollment = Enrollment(id="test_mock-followup-enrollment", user_id=student.id, class_id=classroom.id)
        task = TeachingTask(id="test_mock-followup-task", course_id=course.id, edition_id=edition.id,
            class_id=classroom.id, created_by=teacher.id, title="test_mock", instruction="test_mock",
            kind="knowledge_practice", knowledge=[], request_id="test_mock-request", request_hash="test_mock")
        db.add_all([enrollment, task])
        db.flush()
        db.add(TeachingTaskRecipient(id="test_mock-followup-recipient", task_id=task.id, user_id=student.id,
                                     enrollment_id=enrollment.id))
        db.commit()

    def task_rows(connection):
        return {
            table: [tuple(map(str, row)) for row in connection.execute(text(f'SELECT * FROM "{table}" ORDER BY id'))]
            for table in ("teaching_tasks", "teaching_task_recipients")
        }

    with engine.connect() as connection:
        before = task_rows(connection)
        assert len(before["teaching_tasks"]) == len(before["teaching_task_recipients"]) == 1
        assert "teaching_task_follow_ups" not in inspect(connection).get_table_names()
    command.upgrade(config, "0021")
    with engine.connect() as connection:
        assert "teaching_task_follow_ups" in inspect(connection).get_table_names()
        assert connection.scalar(text("SELECT count(*) FROM teaching_task_follow_ups")) == 0
        assert task_rows(connection) == before
    command.downgrade(config, "0020")
    with engine.connect() as connection:
        assert "teaching_task_follow_ups" not in inspect(connection).get_table_names()
        assert task_rows(connection) == before
    engine.dispose()


def test_create_rejects_cleared_trigger_and_unrelated_or_spoofed_reference(
        client, headers, factory, task_context, monkeypatch):
    extra_question(factory)
    at = now() - timedelta(days=2)
    trigger = fact(factory, at)
    fact(factory, at + timedelta(seconds=1), passed=True)
    fact(factory, at + timedelta(seconds=2), passed=True, target="test_mock-fresh")
    body = {**payload(task_context), "follow_ups": [dict(student_id="student", knowledge_id="adaptive-kp-1",
            trigger=dict(kind="objective", id=trigger))]}
    assert client.post(ROOT, headers=headers("teacher"), json=body).status_code == 409
    for event_id in ("missing", fact(factory, at, sid="student2"), fact(factory, at, target="adaptive-q-2")):
        other = deepcopy(body)
        other["follow_ups"][0]["trigger"]["id"] = event_id
        assert client.post(ROOT, headers=headers("teacher"), json=other).status_code == 422
    for extra in ({"closed": True}, {"trigger": {"kind": "objective", "id": trigger, "at": at.isoformat()}}):
        other = deepcopy(body)
        other["follow_ups"][0].update(extra)
        assert client.post(ROOT, headers=headers("teacher"), json=other).status_code == 422
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(TeachingTaskFollowUp)) == 0


def test_followup_authorization_and_review_contract_do_not_expose_other_students(
        client, headers, factory, task_context):
    with factory() as db:
        db.add(User(id="teacher2", username="teacher2", display_name="test_mock", role="teacher",
                    password_hash=db.get(User, "teacher").password_hash))
        db.flush()
        db.add(Classroom(id="test_mock-foreign-class", title="test_mock", course_id=COURSE, teacher_id="teacher2"))
        db.commit()
    trigger = fact(factory, now() - timedelta(days=1))
    task = create(client, headers, task_context, trigger)
    row = read(client, headers, task)
    own = f"/api/v1/courses/{COURSE}/teaching-tasks/{task['id']}/follow-ups"
    teacher = f"/api/v1/teacher/teaching-tasks/{task['id']}/follow-ups"
    assert client.get(own, headers=headers("student2")).status_code == 404
    assert client.get(own, headers=headers("teacher")).status_code == 403
    assert client.get(teacher, headers=headers("teacher2"), params={"student_id": "student"}).status_code == 404
    assert client.get(teacher, headers=headers("teacher"), params={"student_id": "student2"}).status_code == 404
    assert client.get(teacher, headers=headers("teacher")).status_code == 422
    assert client.get(teacher, headers=headers(), params={"student_id": "student"}).status_code == 403
    body = dict(request_id="test_mock-permissions", expected_revision=0, feedback="反馈")
    assert client.post(review_path(task, row), headers=headers(), json=body).status_code == 403
    assert client.post(review_path(task, row), headers=headers("teacher2"), json=body).status_code == 404
    for change in ({"request_id": ""}, {"feedback": "  "}, {"expected_revision": -1}, {"closed": True}, {"resolved_by": row["trigger"]}):
        assert client.post(review_path(task, row), headers=headers("teacher"), json={**body, **change}).status_code == 422


@pytest.mark.parametrize("stop", ["cancel", "edition", "revision", "trigger_deleted", "withdraw"])
def test_stopped_or_changed_workflow_cannot_be_newly_closed(
        client, headers, factory, task_context, monkeypatch, stop):
    task, row, released, *_ = ready(client, headers, factory, task_context, monkeypatch)
    with factory() as db:
        if stop == "cancel":
            db.get(TeachingTask, task["id"]).cancelled_at = released + timedelta(seconds=2, microseconds=1)
        elif stop == "edition":
            original = db.get(CourseEdition, EDITION)
            newer = CourseEdition(id="test_mock-new-edition", course_id=COURSE, number=2, author_id="teacher",
                status="published", revision=1, payload=deepcopy(original.payload), published_at=released + timedelta(seconds=2))
            db.add(newer)
            db.flush()
            db.get(CoursePublication, COURSE).edition_id = newer.id
        elif stop == "revision":
            db.get(ObjectiveQuestion, "adaptive-q-1").revision += 1
        elif stop == "trigger_deleted":
            db.execute(delete(ObjectiveAttempt).where(ObjectiveAttempt.id == row["trigger"]["id"]))
        else:
            db.execute(delete(Enrollment).where(Enrollment.id == task_context["enrollment_id"]))
        db.commit()
    value = read(client, headers, task, teacher=True)
    assert value["state"] == "needs_review" and not value["can_review"]
    assert value["next_action"]["kind"] == "none" and value["next_action"]["href"] is None
    response = client.post(review_path(task, row), headers=headers("teacher"),
        json=dict(request_id="test_mock-stopped", expected_revision=0, feedback="不可结案"))
    assert response.status_code == 409


def test_same_item_waits_full_24h_after_first_correction_and_retains_anchor(
        client, headers, factory, task_context, monkeypatch):
    trigger = fact(factory, now() - timedelta(days=2))
    task = create(client, headers, task_context, trigger)
    released = datetime.fromisoformat(task["created_at"])
    corrected_at = released + timedelta(seconds=1)
    correction = fact(factory, corrected_at, passed=True)
    clock(monkeypatch, corrected_at + timedelta(seconds=1))
    value = read(client, headers, task)
    assert value["next_action"]["kind"] == "wait"
    assert datetime.fromisoformat(value["next_action"]["available_at"]) == corrected_at + timedelta(days=1)
    fact(factory, corrected_at + timedelta(days=1, seconds=-1), passed=True, event_id="test_mock-too-close")
    clock(monkeypatch, corrected_at + timedelta(days=1))
    value = read(client, headers, task)
    assert value["state"] == "awaiting_independent_check" and value["correction"]["id"] == correction
    # A response on the following UTC day is still only eligible when the original
    # daily-first + full-24h retained policy admits it. A fresh day avoids a burst.
    good = fact(factory, corrected_at + timedelta(days=2), passed=True, event_id="test_mock-spaced")
    clock(monkeypatch, corrected_at + timedelta(days=2, seconds=1))
    assert read(client, headers, task)["resolved_by"]["id"] == good


def test_proof_created_between_prepare_and_task_release_does_not_resolve_workflow(
        client, headers, factory, task_context, monkeypatch):
    extra_question(factory)
    trigger = fact(factory, now() - timedelta(days=2))
    original = teaching_followups.prepare

    def racing_prepare(db, head, knowledge, specifications, at, context):
        prepared = original(db, head, knowledge, specifications, at, context)
        stamp = now()
        db.add_all([ObjectiveAttempt(user_id="student", question_id="adaptive-q-1", question_revision=1,
            request_id="test_mock-racing-correction", request_hash="test_mock", result={"correct": True}, created_at=stamp),
            ObjectiveAttempt(user_id="student", question_id="test_mock-fresh", question_revision=1,
            request_id="test_mock-racing-proof", request_hash="test_mock", result={"correct": True}, created_at=stamp)])
        db.flush()
        return prepared

    monkeypatch.setattr(teaching_followups, "prepare", racing_prepare)
    task = create(client, headers, task_context, trigger)
    released = datetime.fromisoformat(task["created_at"])
    clock(monkeypatch, released + timedelta(seconds=1))
    value = read(client, headers, task)
    assert value["correction"] is not None and value["resolved_by"] is None
    assert value["state"] == "awaiting_independent_check"
