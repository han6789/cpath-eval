"""Isolated SQL/API regressions. External providers are denied by conftest (test_mock)."""

import copy

import pytest
from sqlalchemy import func, select

from app.models import MasteryEvidence, ObjectiveAttempt, ObjectiveQuestion, Submission
from .problem_authoring_support import (
    COURSE, KNOWLEDGE, add_foreign_teacher, add_published_course, create_draft, valid_content,
)


def content(kind="single_choice"):
    base = dict(kind=kind, title="教师题目", prompt="请选择或填写答案", knowledge_ids=[KNOWLEDGE],
                explanation="PRIVATE_EXPLANATION_SENTINEL")
    if kind in {"single_choice", "multiple_choice"}:
        base.update(options=[dict(id="A", text="选项一"), dict(id="B", text="选项二"), dict(id="C", text="选项三")],
                    correct_option_ids=["A"] if kind == "single_choice" else ["A", "C"])
    elif kind == "true_false":
        base["correct_boolean"] = False
    else:
        base["blanks"] = [dict(accepted_answers=["scanf"], case_sensitive=False),
                          dict(accepted_answers=["%d"], case_sensitive=True)]
    return base


def create(client, teacher, body=None, request="question-create-001"):
    r = client.post(f"/api/v1/teacher/courses/{COURSE}/questions", headers=teacher,
                    json=dict(request_id=request, content=body or content()))
    assert r.status_code == 201, r.text
    return r.json()["data"]


def publish(client, teacher, question):
    r = client.post(f"/api/v1/teacher/questions/{question['id']}/publish", headers=teacher,
                    json=dict(revision=question["revision"]))
    assert r.status_code == 200, r.text
    return r.json()["data"]


@pytest.mark.parametrize(("kind", "answer", "score"), [
    ("single_choice", {"option_ids": ["A"]}, 100),
    ("single_choice", {"option_ids": ["B"]}, 0),
    ("multiple_choice", {"option_ids": ["C", "A"]}, 100),
    ("multiple_choice", {"option_ids": ["A"]}, 0),
    ("multiple_choice", {"option_ids": ["A", "B", "C"]}, 0),
    ("true_false", {"boolean": False}, 100),
    ("true_false", {"boolean": True}, 0),
    ("fill_blank", {"blanks": ["  SCANF ", "%d"]}, 100),
    ("fill_blank", {"blanks": ["scanf", "%D"]}, 50),
    ("fill_blank", {"blanks": ["", ""]}, 0),
])
def test_deterministic_grades_no_pre_submit_answers_or_mastery_side_effects(client, headers, factory, kind, answer, score):
    teacher, student = headers("teacher"), headers()
    add_published_course(factory)
    question = create(client, teacher, content(kind))
    url = f"/api/v1/questions/{question['id']}"
    assert client.get(url, headers=student).status_code == 404
    question = publish(client, teacher, question)
    before = client.get(url, headers=student)
    assert before.status_code == 200
    assert before.headers["Cache-Control"] == "no-store"
    assert "PRIVATE_EXPLANATION_SENTINEL" not in before.text
    assert not {"correct_answer", "correct_option_ids", "correct_boolean", "explanation", "blanks"} & before.json()["data"].keys()
    public_list = client.get(f"/api/v1/courses/{COURSE}/questions", headers=student)
    assert public_list.status_code == 200 and "PRIVATE_EXPLANATION_SENTINEL" not in public_list.text
    with factory() as db:
        before_counts = [db.scalar(select(func.count()).select_from(m)) for m in (Submission, MasteryEvidence)]
    payload = dict(request_id="answer-attempt-001", question_revision=question["revision"], **answer)
    first = client.post(url + "/answers", headers=student, json=payload)
    assert first.status_code == 201, first.text
    result = first.json()["data"]
    assert result["created_at"].endswith("Z")
    assert result["score"] == score and result["explanation"] == "PRIVATE_EXPLANATION_SENTINEL"
    assert result["question"]["knowledge_points"][0]["id"] == KNOWLEDGE
    replay = client.post(url + "/answers", headers=student, json=payload)
    assert replay.json()["data"]["id"] == result["id"]
    assert client.get(f"/api/v1/question-attempts/{result['id']}", headers=headers("student2")).status_code == 404
    assert client.get(f"/api/v1/question-attempts/{result['id']}", headers=student).json()["data"]["score"] == score
    assert client.get(f"/api/v1/question-attempts/{result['id']}", headers=student).json()["data"]["created_at"] == result["created_at"]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(ObjectiveAttempt)) == 1
        assert [db.scalar(select(func.count()).select_from(m)) for m in (Submission, MasteryEvidence)] == before_counts


def test_permissions_cas_immutable_publish_and_request_identity(client, headers, factory):
    add_published_course(factory)
    add_foreign_teacher(factory)
    teacher, student, foreign = headers("teacher"), headers(), headers("teacher2")
    q = create(client, teacher)
    assert create(client, teacher)["id"] == q["id"]
    assert client.post(f"/api/v1/teacher/courses/{COURSE}/questions", headers=teacher,
                       json=dict(request_id="question-create-001", content=content("true_false"))).status_code == 409
    private_url = f"/api/v1/teacher/questions/{q['id']}"
    assert client.get(private_url, headers=student).status_code == 403
    assert client.get(private_url, headers=foreign).status_code == 404
    updated = client.put(private_url, headers=teacher, json=dict(revision=0, content=content("true_false")))
    assert updated.status_code == 200 and updated.json()["data"]["revision"] == 1
    assert client.put(private_url, headers=teacher, json=dict(revision=0, content=content())).status_code == 409
    assert client.post(private_url + "/publish", headers=teacher, json=dict(revision=0)).status_code == 409
    q = publish(client, teacher, updated.json()["data"])
    assert client.put(private_url, headers=teacher, json=dict(revision=q["revision"], content=content())).status_code == 409
    assert client.post(f"/api/v1/questions/{q['id']}/answers", headers=teacher,
                       json=dict(request_id="answer-teacher-001", question_revision=q["revision"], boolean=False)).status_code == 403
    answer = dict(request_id="answer-request-001", question_revision=q["revision"], boolean=False)
    assert client.post(f"/api/v1/questions/{q['id']}/answers", headers=student, json=answer).status_code == 201
    assert client.post(f"/api/v1/questions/{q['id']}/answers", headers=student, json={**answer, "boolean": True}).status_code == 409
    assert client.post(f"/api/v1/questions/{q['id']}/answers", headers=student,
                       json={**answer, "request_id": "answer-stale-001", "question_revision": 0}).status_code == 409


def test_learning_report_includes_objective_history_without_mastery_side_effect(client, headers, factory):
    add_published_course(factory)
    teacher, student = headers("teacher"), headers("student")
    question = publish(client, teacher, create(client, teacher, content("single_choice")))
    answer = client.post(
        f"/api/v1/questions/{question['id']}/answers",
        headers=student,
        json={"request_id": "report-objective-001", "question_revision": question["revision"], "option_ids": ["A"]},
    )
    assert answer.status_code == 201
    report = client.get("/api/v1/learning/report", headers=student)
    assert report.status_code == 200
    data = report.json()["data"]
    assert data["objective_summary"]["attempt_count"] == 1
    assert data["objective_summary"]["accuracy"] == 1
    assert data["objective_attempts"][0]["title"] == "教师题目"
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0


@pytest.mark.parametrize("patch", [
    {"correct_option_ids": ["A", "B"]}, {"correct_option_ids": ["X"]},
    {"knowledge_ids": []}, {"options": [{"id": "A", "text": "one"}, {"id": "A", "text": "two"}]},
    {"correct_boolean": True}, {"kind": "programming"}, {"title": "  "},
])
def test_invalid_question_formats_are_422(client, headers, factory, patch):
    add_published_course(factory)
    r = client.post(f"/api/v1/teacher/courses/{COURSE}/questions", headers=headers("teacher"),
                    json=dict(request_id="invalid-question-001", content={**content(), **patch}))
    assert r.status_code == 422
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(ObjectiveQuestion)) == 0


def test_import_preview_atomic_commit_no_overwrite_and_replay(client, headers, factory):
    add_published_course(factory)
    teacher = headers("teacher")
    file = dict(version="objective-bank.v1", questions=[content(), content("fill_blank")])
    root = f"/api/v1/teacher/courses/{COURSE}/question-import"
    preview = client.post(root + "/preview", headers=teacher, json=file)
    assert preview.status_code == 200
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(ObjectiveQuestion)) == 0
    request = dict(version=file["version"], questions=preview.json()["data"]["questions"],
                   preview_digest=preview.json()["data"]["preview_digest"], request_id="import-batch-001")
    changed = copy.deepcopy(request)
    changed["questions"][0]["prompt"] = "不匹配的预览"
    assert client.post(root + "/confirm", headers=teacher, json=changed).status_code == 409
    first = client.post(root + "/confirm", headers=teacher, json=request)
    assert first.status_code == 201
    repeat = client.post(root + "/confirm", headers=teacher, json=request)
    assert [q["id"] for q in first.json()["data"]["items"]] == [q["id"] for q in repeat.json()["data"]["items"]]
    assert all(q["status"] == "draft" for q in first.json()["data"]["items"])
    invalid = copy.deepcopy(file)
    invalid["questions"][1]["knowledge_ids"] = ["foreign-knowledge"]
    assert client.post(root + "/preview", headers=teacher, json=invalid).status_code == 422
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(ObjectiveQuestion)) == 2


def test_append_test_import_preserves_cases_replays_and_rejects_stale_or_invalid(client, headers):
    teacher = headers("teacher")
    draft = create_draft(client, teacher, content=valid_content())
    root = f"/api/v1/teacher/problem-drafts/{draft['id']}/test-import"
    file = dict(version="programming-tests.v1", revision=draft["revision"],
                tests=[dict(stdin="2\n2 3\n", expected_output="5\n", hidden=True, weight=1)])
    assert client.post(root + "/preview", headers=headers(), json=file).status_code == 403
    invalid = copy.deepcopy(file)
    invalid["tests"][0]["knowledge_ids"] = ["outside-tags"]
    assert client.post(root + "/preview", headers=teacher, json=invalid).status_code == 422
    preview = client.post(root + "/preview", headers=teacher, json=file)
    assert preview.status_code == 200
    request = {k: preview.json()["data"][k] for k in ("revision", "tests", "preview_digest")}
    changed = copy.deepcopy(request)
    changed["tests"][0]["expected_output"] = "tampered"
    assert client.post(root + "/confirm", headers=teacher, json=changed).status_code == 409
    result = client.post(root + "/confirm", headers=teacher, json=request)
    assert result.status_code == 200, result.text
    row = result.json()["data"]
    assert row["content"]["tests"][:3] == draft["content"]["tests"]
    assert len(row["content"]["tests"]) == 4
    assert row["content"]["reference_code"] == draft["content"]["reference_code"]
    assert row["status"] == "draft" and row["last_validation_id"] is None
    assert client.post(root + "/confirm", headers=teacher, json=request).json()["data"]["revision"] == row["revision"]
    assert client.post(root + "/preview", headers=teacher, json=file).status_code == 409


def test_objective_0011_migration_preserves_every_old_table(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from app.config import get_settings
    from app.db import make_engine
    from app.schema_readiness import schema_status
    from seed.import_data import import_seed
    from sqlalchemy import inspect, text
    from sqlalchemy.orm import sessionmaker

    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(tmp_path / "migration.db"))
    get_settings.cache_clear()
    config = Config("alembic.ini")
    command.upgrade(config, "0010")
    engine = make_engine(get_settings().database_url)
    with sessionmaker(engine)() as db:
        import_seed(db)
    with engine.connect() as c:
        old_tables = [t for t in inspect(c).get_table_names() if t != "alembic_version"]
        before = {t: c.execute(text(f'SELECT * FROM "{t}"')).fetchall() for t in old_tables}
        assert not schema_status(c)["ready"]
    command.upgrade(config, "head")
    with engine.connect() as c:
        assert schema_status(c)["ready"]
        for table, rows in before.items():
            assert c.execute(text(f'SELECT * FROM "{table}"')).fetchall() == rows
        assert c.scalar(text("SELECT count(*) FROM objective_questions")) == 0
        assert c.scalar(text("SELECT count(*) FROM objective_attempts")) == 0
    engine.dispose()


@pytest.mark.parametrize(("kind", "answer"), [
    ("single_choice", {"option_ids": ["A", "A"]}),
    ("single_choice", {"option_ids": ["A", "B"]}),
    ("multiple_choice", {"option_ids": ["foreign-option"]}),
    ("true_false", {"boolean": "false"}),
    ("true_false", {"boolean": False, "option_ids": ["A"]}),
    ("fill_blank", {"blanks": ["scanf"]}),
    ("fill_blank", {"blanks": ["scanf", "%d"], "boolean": True}),
])
def test_malformed_answers_never_create_grade_records(client, headers, factory, kind, answer):
    add_published_course(factory)
    q = publish(client, headers("teacher"), create(client, headers("teacher"), content(kind)))
    response = client.post(f"/api/v1/questions/{q['id']}/answers", headers=headers(),
                           json=dict(request_id="malformed-answer-001", question_revision=q["revision"], **answer))
    assert response.status_code == 422
    assert "PRIVATE_EXPLANATION_SENTINEL" not in response.text
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(ObjectiveAttempt)) == 0


def test_formal_course_changes_and_revoked_enrollment_protect_questions_and_attempts(client, headers, factory):
    from sqlalchemy import delete
    from app.models import CourseEdition, CoursePublication, Enrollment

    add_published_course(factory)
    teacher, student = headers("teacher"), headers()
    q = publish(client, teacher, create(client, teacher))
    path = f"/api/v1/questions/{q['id']}"
    payload = dict(request_id="access-change-answer-001", question_revision=q["revision"], option_ids=["A"])
    attempt = client.post(path + "/answers", headers=student, json=payload).json()["data"]
    with factory() as db:
        original = db.get(CourseEdition, "authoring-edition")
        data = copy.deepcopy(original.payload)
        data["nodes"] = [n for n in data["nodes"] if n["kind"] != "KnowledgePoint"]
        db.add(CourseEdition(id="changed-formal", course_id=COURSE, number=2, author_id="teacher",
                             revision=0, status="published", payload=data))
        db.flush()
        db.get(CoursePublication, COURSE).edition_id = "changed-formal"
        db.commit()
    assert client.get(path + "?expected_edition_id=authoring-edition", headers=student).status_code == 409
    assert client.get(path, headers=student).status_code == 404
    listing = client.get(f"/api/v1/courses/{COURSE}/questions", headers=student)
    assert listing.status_code == 200 and listing.json()["data"]["items"] == []
    assert client.post(path + "/answers", headers=student, json=payload).status_code == 404
    assert client.get(f"/api/v1/question-attempts/{attempt['id']}", headers=student).status_code == 404
    with factory() as db:
        db.get(CoursePublication, COURSE).edition_id = "authoring-edition"
        db.execute(delete(Enrollment).where(Enrollment.user_id == "student"))
        db.commit()
    assert client.get(path, headers=student).status_code == 404
    assert client.get(f"/api/v1/courses/{COURSE}/questions", headers=student).status_code == 404
    assert client.get(f"/api/v1/question-attempts/{attempt['id']}", headers=student).status_code == 404
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(ObjectiveAttempt)) == 1
