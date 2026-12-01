"""test_mock isolated task instructions reuse real objective grading; no execution adapters."""

from copy import deepcopy
from datetime import timedelta

import pytest
from sqlalchemy import delete, func, select

from app.models import (
    AdaptiveLearningPlan, Classroom, CourseEdition, CoursePublication, Enrollment,
    KnowledgeState, MasteryEvidence, ObjectiveAttempt, ObjectiveQuestion, Problem, Submission, TeachingTask,
    TeachingTaskRecipient, User, now,
)
from tests.test_adaptive_learning import adaptive_course, answer, COURSE, EDITION  # noqa: F401

ROOT = f"/api/v1/teacher/courses/{COURSE}/teaching-tasks"
STUDENT_ROOT = f"/api/v1/courses/{COURSE}/teaching-tasks"


@pytest.fixture
def task_context(factory, request):
    request.getfixturevalue("adaptive_course")
    with factory() as db:
        enrollment = db.scalar(select(Enrollment).where(Enrollment.user_id == "student").join(Classroom).where(
            Classroom.course_id == COURSE, Classroom.teacher_id == "teacher"))
        return dict(class_id=enrollment.class_id, enrollment_id=enrollment.id)


def payload(task_context, **updates):
    return dict(request_id="test_mock-task-1", title="test_mock 定向练习", instruction="完成后教师核对独立证据",
        class_id=task_context["class_id"], student_ids=["student"], knowledge_ids=["adaptive-kp-1"],
        expected_edition_id=EDITION, **updates)


def create(client, headers, task_context, body=None):
    response = client.post(ROOT, headers=headers("teacher"), json=body or payload(task_context))
    assert response.status_code == 201, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert "PRIVATE_ANSWER_SENTINEL" not in response.text
    return response.json()["data"]


def read_student(client, student):
    response = client.get(STUDENT_ROOT, headers=student)
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert "PRIVATE_ANSWER_SENTINEL" not in response.text
    return response.json()["data"]


def test_publish_scoped_task_is_read_only_for_model_and_idempotent(client, headers, factory, task_context):
    before = []
    with factory() as db:
        before = [db.scalar(select(func.count()).select_from(model)) for model in
                  (ObjectiveAttempt, AdaptiveLearningPlan, MasteryEvidence, KnowledgeState)]
    task = create(client, headers, task_context)
    assert task["request_id"] == "test_mock-task-1"
    assert task["status"] == "active" and task["revision"] == 0
    assert task["recipients"][0]["status"] == "pending"
    assert "不等于知识掌握" in task["activity_note"]
    assert create(client, headers, task_context)["id"] == task["id"]
    response = client.post(ROOT, headers=headers("teacher"), json={**payload(task_context), "title": "changed"})
    assert response.status_code == 409
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(TeachingTask)) == 1
        assert db.scalar(select(func.count()).select_from(TeachingTaskRecipient)) == 1
        assert [db.scalar(select(func.count()).select_from(model)) for model in
                (ObjectiveAttempt, AdaptiveLearningPlan, MasteryEvidence, KnowledgeState)] == before


def test_old_pass_does_not_complete_task_new_real_grade_does(client, headers, factory, task_context):
    student = headers()
    answer(client, student, request="test_mock-before-task")
    task = create(client, headers, task_context)
    value = read_student(client, student)["items"][0]
    assert "request_id" not in value and "recipients" not in value
    assert value["progress"]["completed_count"] == 0
    with factory() as db:
        before = db.scalar(select(func.count()).select_from(MasteryEvidence))
    answer(client, student, request="test_mock-after-task")
    value = read_student(client, student)["items"][0]
    assert value["progress"]["status"] == "completed"
    evidence = value["progress"]["knowledge"][0]["evidence"]
    assert set(evidence) == {"kind", "target_id", "event_id", "at"}
    assert evidence["kind"] == "objective" and evidence["target_id"] == "adaptive-q-1"
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == before
    detail = client.get(f"/api/v1/teacher/teaching-tasks/{task['id']}", headers=headers("teacher")).json()["data"]
    assert detail["recipients"][0]["knowledge"][0]["evidence"] == evidence


def test_wrong_attempt_tracks_execution_without_success(client, headers, task_context):
    create(client, headers, task_context)
    student = headers()
    answer(client, student, correct=False, request="test_mock-wrong-task")
    progress = read_student(client, student)["items"][0]["progress"]
    assert progress["status"] == "in_progress" and progress["completed_count"] == 0
    assert progress["knowledge"][0]["evidence"] is None


def test_target_and_teacher_class_scope_enforced(client, headers, factory, task_context):
    task = create(client, headers, task_context)
    assert read_student(client, headers("student2"))["total"] == 0
    assert client.post(ROOT, headers=headers(), json=payload(task_context)).status_code == 403
    assert client.get(STUDENT_ROOT, headers=headers("teacher")).status_code == 403
    with factory() as db:
        foreign = User(id="test_mock-other-teacher", username="test_mock-other-teacher", display_name="test_mock",
                       role="teacher", password_hash=db.get(User, "teacher").password_hash)
        db.add(foreign)
        db.flush()
        db.add(Classroom(id="test_mock-foreign-class", title="test_mock", teacher_id=foreign.id, course_id=COURSE))
        db.commit()
    foreign_headers = headers("test_mock-other-teacher")
    assert client.get(f"/api/v1/teacher/teaching-tasks/{task['id']}", headers=foreign_headers).status_code == 404
    assert client.get(ROOT, headers=foreign_headers).json()["data"]["total"] == 0
    assert client.get(ROOT, headers=foreign_headers, params={"class_id": task_context["class_id"]}).status_code == 404
    bad = {**payload(task_context), "class_id": "test_mock-foreign-class", "request_id": "test_mock-foreign-target"}
    assert client.post(ROOT, headers=headers("teacher"), json=bad).status_code == 404


def test_retire_enrollment_keeps_history_and_rejoin_does_not_revive_task(client, headers, factory, task_context):
    task = create(client, headers, task_context)
    student = headers()
    answer(client, student, request="test_mock-task-before-leave")
    with factory() as db:
        db.add(Classroom(id="test_mock-other-own-class", title="test_mock", teacher_id="teacher", course_id=COURSE))
        db.flush()
        db.add(Enrollment(class_id="test_mock-other-own-class", user_id="student"))
        db.execute(delete(Enrollment).where(Enrollment.id == task_context["enrollment_id"]))
        db.commit()
    assert read_student(client, student)["total"] == 0
    teacher = headers("teacher")
    value = client.get(f"/api/v1/teacher/teaching-tasks/{task['id']}", headers=teacher).json()["data"]
    assert value["recipients"][0]["status"] == "withdrawn"
    assert value["recipients"][0]["knowledge"][0]["evidence"] is None
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(ObjectiveAttempt)) == 1
        db.add(Enrollment(user_id="student", class_id=task_context["class_id"]))
        db.commit()
    assert read_student(client, student)["total"] == 0
    value = client.get(f"/api/v1/teacher/teaching-tasks/{task['id']}", headers=teacher).json()["data"]
    assert value["recipients"][0]["status"] == "withdrawn"


def test_cancel_is_cas_idempotent_and_does_not_count_later_work(client, headers, task_context):
    task = create(client, headers, task_context)
    url = f"/api/v1/teacher/teaching-tasks/{task['id']}/cancel"
    teacher = headers("teacher")
    assert client.post(url, headers=teacher, json={"expected_revision": 99}).status_code == 409
    response = client.post(url, headers=teacher, json={"expected_revision": 0})
    assert response.status_code == 200
    assert response.json()["data"]["status"] == "cancelled"
    assert client.post(url, headers=teacher, json={"expected_revision": 0}).json()["data"]["revision"] == 1
    student = headers()
    answer(client, student, request="test_mock-after-cancel")
    value = read_student(client, student)["items"][0]
    assert value["status"] == "cancelled" and value["progress"]["completed_count"] == 0
    assert value["progress"]["knowledge"][0]["href"] is None


def test_course_republication_stops_task_and_old_publish_refused(client, headers, factory, task_context):
    create(client, headers, task_context)
    with factory() as db:
        previous = db.get(CourseEdition, EDITION)
        db.add(CourseEdition(id="test_mock-edition-next", course_id=COURSE, number=2, author_id="teacher",
            status="published", revision=1, payload=deepcopy(previous.payload), published_at=now()))
        db.flush()
        db.get(CoursePublication, COURSE).edition_id = "test_mock-edition-next"
        db.commit()
    value = read_student(client, headers())["items"][0]
    assert value["status"] == "version_changed" and value["progress"]["knowledge"][0]["href"] is None
    assert client.post(ROOT, headers=headers("teacher"), json={**payload(task_context), "request_id": "new-old"}).status_code == 409


def test_task_resources_are_revision_pinned_and_not_silently_replaced(client, headers, factory, task_context):
    create(client, headers, task_context)
    with factory() as db:
        question = db.get(ObjectiveQuestion, "adaptive-q-1")
        question.revision += 1  # test_mock legacy mutation; normal published authoring is immutable.
        db.commit()
    value = read_student(client, headers())["items"][0]
    assert value["status"] == "needs_review"
    assert value["progress"]["status"] == "needs_review"
    assert value["progress"]["knowledge"][0]["href"] is None


def test_locked_knowledge_uses_original_route_not_direct_exercise(client, headers, task_context):
    create(client, headers, task_context, {**payload(task_context), "knowledge_ids": ["adaptive-kp-2"]})
    knowledge = read_student(client, headers())["items"][0]["progress"]["knowledge"][0]
    assert knowledge["status"] == "locked" and "/plan?" in knowledge["href"]
    assert "先完成" in knowledge["reason"]


def test_deadline_only_marks_overdue(client, headers, task_context):
    body = {**payload(task_context), "due_at": (now() - timedelta(hours=1)).isoformat()}
    task = create(client, headers, task_context, body)
    assert task["overdue"] and task["recipients"][0]["status"] == "pending"
    student = headers()
    answer(client, student, request="test_mock-after-deadline")
    assert read_student(client, student)["items"][0]["progress"]["status"] == "completed"


@pytest.mark.parametrize("updates", [
    {"student_ids": []}, {"knowledge_ids": []}, {"knowledge_ids": ["missing"]},
    {"student_ids": ["teacher"]}, {"student_ids": ["student", "student"]},
    {"due_at": "2026-12-02T00:00:00"}, {"title": "  "}, {"kind": "independent_mastery"},
])
def test_invalid_task_requests_rejected(client, headers, task_context, updates):
    assert client.post(ROOT, headers=headers("teacher"), json={**payload(task_context), **updates}).status_code == 422


def test_0020_upgrade_and_downgrade_preserve_all_existing_rows(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import inspect, text
    from sqlalchemy.orm import sessionmaker

    from app.config import get_settings
    from app.db import make_engine
    from app.schema_readiness import schema_status
    from seed.import_data import import_seed

    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(tmp_path / "test_mock-teaching-tasks-migration.db"))
    get_settings.cache_clear()
    config = Config("alembic.ini")
    command.upgrade(config, "0019")
    engine = make_engine(get_settings().database_url)
    with sessionmaker(engine)() as db:
        import_seed(db, demo=True, password="test_mock-password")
    with engine.connect() as connection:
        tables = sorted(set(inspect(connection).get_table_names()) - {"alembic_version"})
        before = {table: sorted(tuple(map(str, row)) for row in connection.execute(text(f'SELECT * FROM "{table}"')))
                  for table in tables}
        assert "teaching_tasks" not in tables and not schema_status(connection)["ready"]
    command.upgrade(config, "head")
    with engine.connect() as connection:
        assert schema_status(connection)["ready"]
        assert connection.scalar(text("SELECT count(*) FROM teaching_tasks")) == 0
        assert connection.scalar(text("SELECT count(*) FROM teaching_task_recipients")) == 0
        for table, rows in before.items():
            assert sorted(tuple(map(str, row)) for row in connection.execute(text(f'SELECT * FROM "{table}"'))) == rows
    command.downgrade(config, "0019")
    with engine.connect() as connection:
        assert "teaching_tasks" not in inspect(connection).get_table_names()
        for table, rows in before.items():
            assert sorted(tuple(map(str, row)) for row in connection.execute(text(f'SELECT * FROM "{table}"'))) == rows
    engine.dispose()


def test_programming_requires_new_current_formal_judge0_success(client, headers, factory, task_context):
    # All rows below are explicit test_mock facts in the isolated fixture; no code is executed.
    problem_id = "test_mock-task-program"
    with factory() as db:
        db.add(Problem(id=problem_id, course_id=COURSE, title="test_mock", description="test_mock",
            input_description="", output_description="", starter_code="", difficulty=1))
        db.flush()
        edition = db.get(CourseEdition, EDITION)
        data = deepcopy(edition.payload)
        data["resources"].append(dict(kind="problem", target_id=problem_id, knowledge_ids=["adaptive-kp-1"],
            skill_ids=[], visibility="student", source=dict(kind="manual", locator="test_mock")))
        edition.payload = data
        db.add(Submission(user_id="student", problem_id=problem_id, code="test_mock never executed", code_hash="old",
            status="accepted", pass_ratio=1, score=100, judge_mode="judge0"))
        db.commit()
    create(client, headers, task_context)
    student = headers()
    assert read_student(client, student)["items"][0]["progress"]["completed_count"] == 0
    with factory() as db:
        for i, (status, ratio, mode) in enumerate([
            ("accepted", 1, "test_mock"), ("service_error", None, "judge0"),
            ("accepted", 0.5, "judge0"), ("wrong_answer", 1, "judge0"), ("compile_error", None, "judge0"),
        ]):
            db.add(Submission(user_id="student", problem_id=problem_id, code="test_mock never executed", code_hash=f"invalid-{i}",
                status=status, pass_ratio=ratio, judge_mode=mode))
        db.commit()
    assert read_student(client, student)["items"][0]["progress"]["completed_count"] == 0
    with factory() as db:
        record = Submission(user_id="student", problem_id=problem_id, code="test_mock never executed", code_hash="formal",
            status="accepted", pass_ratio=1, score=100, judge_mode="judge0")
        db.add(record)
        db.commit()
        event_id = record.id
    progress = read_student(client, student)["items"][0]["progress"]
    assert progress["status"] == "completed"
    assert progress["knowledge"][0]["evidence"]["kind"] == "programming"
    assert progress["knowledge"][0]["evidence"]["event_id"] == event_id


@pytest.mark.parametrize("cancelled", [False, True], ids=["latest-publication", "cancel-after-publication"])
def test_first_replacement_bounds_old_task_even_after_later_publication_or_cancel(
        client, headers, factory, task_context, cancelled):
    task = create(client, headers, task_context)
    student = headers()
    # These explicit test_mock timestamps model A-task, B-publication, attempt, C-publication.
    with factory() as db:
        task_row = db.get(TeachingTask, task["id"])
        start = now() - timedelta(hours=4)
        task_row.created_at = start
        original = db.get(CourseEdition, EDITION)
        first = CourseEdition(id="test_mock-replace-b", course_id=COURSE, number=2, author_id="teacher",
            status="published", revision=1, payload=deepcopy(original.payload), published_at=start + timedelta(hours=1))
        latest = CourseEdition(id="test_mock-replace-c", course_id=COURSE, number=3, author_id="teacher",
            status="published", revision=1, payload=deepcopy(original.payload), published_at=start + timedelta(hours=3))
        db.add_all([first, latest])
        db.flush()
        db.get(CoursePublication, COURSE).edition_id = latest.id
        db.add(ObjectiveAttempt(user_id="student", question_id="adaptive-q-1", question_revision=1,
            request_id="test_mock-between-replacements", request_hash="test_mock", result={"correct": True},
            created_at=start + timedelta(hours=2)))
        if cancelled:
            task_row.cancelled_at = start + timedelta(hours=3, minutes=30)
            task_row.revision = 1
        db.commit()
    value = read_student(client, student)["items"][0]
    assert value["status"] == ("cancelled" if cancelled else "version_changed")
    assert value["progress"]["completed_count"] == 0
    assert value["progress"]["knowledge"][0]["evidence"] is None
    # Work performed before the first replacement remains visible under either terminal status.
    with factory() as db:
        before = ObjectiveAttempt(user_id="student", question_id="adaptive-q-1", question_revision=1,
            request_id="test_mock-before-first-replacement", request_hash="test_mock", result={"correct": True},
            created_at=start + timedelta(minutes=30))
        db.add(before)
        db.commit()
        expected_event_id = before.id
    value = read_student(client, student)["items"][0]
    assert value["progress"]["completed_count"] == 1
    assert value["progress"]["knowledge"][0]["evidence"]["event_id"] == expected_event_id
