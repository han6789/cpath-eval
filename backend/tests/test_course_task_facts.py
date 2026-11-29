"""test_mock: SQL-aggregated task facts, not a recent-answer or ability projection."""

from datetime import timedelta

from sqlalchemy import event, func, select

from app.models import ObjectiveAttempt, ObjectiveQuestion, now
from .problem_authoring_support import COURSE, add_foreign_teacher, add_published_course
from .test_question_bank import content, create, publish

ROOT = f"/api/v1/courses/{COURSE}/objective-progress"


def question(client, headers, factory):
    add_published_course(factory)
    teacher = headers("teacher")
    return publish(client, teacher, create(client, teacher))


def attempt(db, qid, revision, index, *, user="student", correct=False, at=None):
    db.add(ObjectiveAttempt(user_id=user, question_id=qid, question_revision=revision,
        request_id=f"task-fact-{user}-{index}", request_hash=f"test_mock-{index}", created_at=at or now(),
        result=dict(correct=correct, explanation="PRIVATE_EXPLANATION_SENTINEL", correct_answer="PRIVATE_ANSWER_SENTINEL")))


def test_all_current_attempts_are_sql_aggregated_without_answers_or_side_effects(client, headers, factory):
    published = question(client, headers, factory)
    latest = now()
    with factory() as db:
        for index in range(150):
            attempt(db, published["id"], published["revision"], index, correct=index == 0,
                    at=latest - timedelta(minutes=149-index))
        attempt(db, published["id"], published["revision"] - 1, "old", correct=True)
        attempt(db, published["id"], published["revision"], "other", user="student2", correct=True)
        db.commit()
        before = db.scalar(select(func.count()).select_from(ObjectiveAttempt))
    statements = []
    engine = factory.kw["bind"]

    def capture(connection, cursor, statement, parameters, context, many):
        if "objective_attempts" in statement:
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        response = client.get(ROOT, headers=headers())
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    facts = response.json()["data"]["items"]
    assert len(facts) == 1
    assert facts[0] == dict(question_id=published["id"], question_revision=published["revision"],
                           attempt_count=150, ever_correct=True, last_attempt_at=latest.isoformat())
    assert "PRIVATE_" not in response.text
    assert statements and all("GROUP BY" in statement for statement in statements)
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(ObjectiveAttempt)) == before
    other = client.get(ROOT, headers=headers("student2")).json()["data"]["items"][0]
    assert other["attempt_count"] == 1


def test_current_revision_visibility_and_foreign_course_are_rechecked(client, headers, factory):
    published = question(client, headers, factory)
    teacher, student = headers("teacher"), headers()
    draft = create(client, teacher, request="task-fact-draft-create")
    add_foreign_teacher(factory)
    with factory() as db:
        q = db.get(ObjectiveQuestion, published["id"])
        attempt(db, q.id, q.revision, "before-revision", correct=True)
        q.revision += 1
        original = content()
        db.add(ObjectiveQuestion(id="task-fact-hidden-knowledge", course_id=COURSE, created_by="teacher",
            status="published", revision=1, question_type="single_choice", content={**original, "knowledge_ids": ["kp-x"]},
            create_request_id="task-fact-invalid-create", create_hash="invalid"))
        db.add(ObjectiveQuestion(id="task-fact-foreign", course_id="course-x", created_by="teacher2",
            status="published", revision=1, question_type="single_choice", content=original,
            create_request_id="task-fact-foreign-create", create_hash="foreign"))
        db.commit()
    response = client.get(ROOT, headers=student)
    assert response.status_code == 200
    rows = response.json()["data"]["items"]
    assert rows == [dict(question_id=published["id"], question_revision=published["revision"] + 1,
                         attempt_count=0, ever_correct=False, last_attempt_at=None)]
    assert draft["id"] not in response.text and "task-fact-hidden" not in response.text
    assert "task-fact-foreign" not in response.text
    assert client.get(ROOT, headers=student, params=dict(expected_edition_id="stale")).status_code == 409
    assert client.get(ROOT, headers=student, params=dict(expected_edition_id="bad id")).status_code == 422
    assert client.get("/api/v1/courses/course-x/objective-progress", headers=student).status_code == 404
    assert client.get(ROOT, headers=headers("teacher2")).status_code == 404
    assert client.get(ROOT).status_code == 401


def test_more_than_one_hundred_visible_questions_are_not_truncated(client, headers, factory):
    published = question(client, headers, factory)
    with factory() as db:
        original = db.get(ObjectiveQuestion, published["id"])
        for index in range(105):
            db.add(ObjectiveQuestion(id=f"task-fact-q-{index}", course_id=COURSE, created_by="teacher",
                status="published", revision=1, question_type=original.question_type, content=original.content,
                create_request_id=f"task-fact-create-{index}", create_hash=f"task-fact-hash-{index}"))
        db.flush()
        attempt(db, "task-fact-q-104", 1, "last-question", correct=True)
        db.commit()
    response = client.get(ROOT, headers=headers())
    assert response.status_code == 200
    rows = response.json()["data"]["items"]
    assert len(rows) == 106
    assert next(row for row in rows if row["question_id"] == "task-fact-q-104")["ever_correct"] is True


def test_unpublished_course_returns_explicit_empty_facts(client, headers):
    student = headers()
    response = client.get(ROOT, headers=student)
    assert response.status_code == 200
    assert response.json()["data"] == dict(version="course-objective-progress.v1", course_id=COURSE,
                                           edition_id=None, items=[])
    assert client.get(ROOT, headers=student, params=dict(expected_edition_id="stale")).status_code == 409
