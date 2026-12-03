"""Adaptive routes use isolated real SQL grades and explicit test_mock facts only."""

from copy import deepcopy
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlsplit

import pytest
from sqlalchemy import delete, func, select

from app.models import (
    AdaptiveLearningPlan, Classroom, Course, CourseEdition, CourseLearningProgress, CoursePublication,
    Enrollment, GraphNode, KnowledgeState, MasteryEvidence, ObjectiveAttempt,
    ObjectiveQuestion, Problem, Submission, now,
)
from app.services import adaptive_learning
from tests.problem_authoring_support import add_foreign_teacher

COURSE = "course-c"
EDITION = "adaptive-edition-1"
ROOT = f"/api/v1/courses/{COURSE}/adaptive-plan"
SOURCE = dict(kind="manual", locator="test_mock isolated adaptive curriculum")


@pytest.fixture
def adaptive_course(factory):
    nodes = [dict(id="adaptive-chapter", kind="Chapter", name="基础", parent_id=COURSE, source=SOURCE)]
    lessons = []
    for i in (1, 2):
        section, knowledge = f"adaptive-section-{i}", f"adaptive-kp-{i}"
        nodes.extend([
            dict(id=section, kind="Section", name=f"第{i}节", parent_id="adaptive-chapter", position=i, source=SOURCE),
            dict(id=knowledge, kind="KnowledgePoint", name=f"知识点{i}", parent_id=section, source=SOURCE),
        ])
        lessons.append(dict(section_id=section, authoring_mode="teacher", content_revision=1,
            title=f"第{i}节", knowledge_ids=[knowledge],
            blocks=[dict(id=f"adaptive-block-{i}", type="explanation", body=dict(text="教师解释", origin="teacher"))],
            last_edit=dict(actor_id="teacher", at=now().isoformat(), reason="test_mock fixture", edition_revision=1)))
    payload = dict(version="course-ontology.v2", nodes=nodes, lessons=lessons, resources=[],
                   relations=[dict(source="adaptive-kp-1", target="adaptive-kp-2", kind="PREREQUISITE_OF",
                                   reason="先学基础", provenance=SOURCE)])
    with factory() as db:
        db.add_all(GraphNode(id=f"adaptive-kp-{i}", kind="KnowledgePoint", name=f"知识点{i}",
                             description="test_mock", is_demo=False) for i in (1, 2))
        db.add(CourseEdition(id=EDITION, course_id=COURSE, number=1, author_id="teacher",
                             status="published", revision=1, payload=payload))
        db.flush()
        db.add(CoursePublication(course_id=COURSE, edition_id=EDITION))
        for i in (1, 2):
            db.add(ObjectiveQuestion(id=f"adaptive-q-{i}", course_id=COURSE, created_by="teacher",
                question_type="true_false", status="published", revision=1,
                create_request_id=f"adaptive-create-{i}", create_hash=f"hash-{i}",
                content=dict(kind="true_false", title=f"检查题{i}", prompt="教师检查", correct_boolean=True,
                             explanation="PRIVATE_ANSWER_SENTINEL", knowledge_ids=[f"adaptive-kp-{i}"],
                             section_id=f"adaptive-section-{i}", difficulty=1)))
        db.commit()
    return payload


def get_plan(client, student, **params):
    response = client.get(ROOT, headers=student, params=params)
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert "PRIVATE_ANSWER_SENTINEL" not in response.text
    return response.json()["data"]


def answer(client, student, question=1, correct=True, request="adaptive-answer-001"):
    qid = f"adaptive-q-{question}" if isinstance(question, int) else question
    response = client.post(f"/api/v1/questions/{qid}/answers", headers=student, json=dict(
        question_revision=1, request_id=request, boolean=correct, expected_edition_id=EDITION))
    assert response.status_code == 201, response.text


def save(client, student, plan, **overrides):
    payload = dict(edition_id=plan["edition_id"], revision=plan["revision"], mode=plan["mode"],
                   preferred_level=plan["preferred_level"])
    return client.put(ROOT, headers=student, json={**payload, **overrides})


def counts(factory):
    with factory() as db:
        return [db.scalar(select(func.count()).select_from(model)) for model in
                (AdaptiveLearningPlan, Submission, ObjectiveAttempt, MasteryEvidence, KnowledgeState)]


def test_remediation_is_read_only_published_graph_context_with_same_model_gates_and_teacher_gaps(
    client, headers, factory, adaptive_course, monkeypatch,
):
    student, teacher = headers(), headers("teacher")
    with factory() as db:
        published = db.get(CourseEdition, EDITION)
        payload = deepcopy(published.payload)
        payload["nodes"].append(dict(id="remediation-pattern", kind="ErrorPattern", name="课程常见边界错误",
            description="PRIVATE_PATTERN_DESCRIPTION", source={**SOURCE, "locator": "PRIVATE_PATTERN_SOURCE"}))
        payload["relations"].append(dict(source="remediation-pattern", target="adaptive-kp-2",
            kind="INDICATES_GAP_IN", reason="公开课程边界关联", provenance={**SOURCE, "locator": "PRIVATE_EXCERPT"}))
        published.payload = payload
        db.add(CourseEdition(id="remediation-unpublished", course_id=COURSE, number=2, author_id="teacher",
            status="draft", revision=1, payload={**payload, "relations": [dict(source="adaptive-kp-2",
                target="adaptive-kp-1", kind="PREREQUISITE_OF", reason="PRIVATE_DRAFT_RELATION", provenance=SOURCE)]}))
        db.commit()
    before = counts(factory)
    assert all(unit["remediation"] is None for unit in get_plan(client, student)["units"])
    assert counts(factory) == before
    answer(client, student, 2, correct=False, request="remediation-target-failed")
    before = counts(factory)
    plan = get_plan(client, student)
    assert counts(factory) == before
    first, target = plan["units"]
    assert first["ability"]["estimate"] is None and first["remediation"] is None
    assert target["status"] == "locked" and target["remediation"]["trigger"] == target["follow_up"]["trigger"]
    value = target["remediation"]
    assert value["candidates"][0]["knowledge_id"] == "adaptive-kp-1"
    assert value["candidates"][0]["evidence_state"] == "unobserved"
    assert value["candidates"][0]["status"] == "current"
    assert value["common_patterns"] == [dict(id="remediation-pattern", title="课程常见边界错误",
        reason="公开课程边界关联", observed=False)]
    assert "PRIVATE_" not in str(plan)
    endpoint = f"/api/v1/teacher/courses/{COURSE}/adaptive-overview"
    overview = client.get(endpoint, headers=teacher).json()["data"]
    original = adaptive_learning.remediation.project
    with monkeypatch.context() as patch:
        patch.setattr(adaptive_learning.remediation, "project", lambda data, units, successes: {u["id"]: None for u in units})
        without = get_plan(client, student)
        without_overview = client.get(endpoint, headers=teacher).json()["data"]
    assert adaptive_learning.remediation.project is original
    assert {**plan, "units": [{**unit, "remediation": None} for unit in plan["units"]]} == without
    assert overview["gaps"] == without_overview["gaps"]
    assert overview["summary"] == without_overview["summary"]
    assert counts(factory) == before
    answer(client, student, 1, request="remediation-prerequisite-real-success")
    updated = get_plan(client, student)
    assert updated["units"][1]["remediation"]["candidates"][0]["evidence_state"] == "recent_success"
    assert updated["units"][1]["remediation"]["trigger"] == value["trigger"]
    assert updated["units"][1]["status"] == "current"


def test_remediation_tracks_original_correction_and_exits_only_after_independent_check(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 12, 3, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    student = headers()
    with factory() as db:
        _follow_up_question(db, "remediation-independent", "adaptive-kp-2")
        _follow_up_attempt(db, "remediation-failure", at - timedelta(hours=3), False, question="adaptive-q-2")
        _follow_up_attempt(db, "remediation-correction", at - timedelta(hours=2), True, question="adaptive-q-2")
        db.commit()
    target = get_plan(client, student)["units"][1]
    assert target["follow_up"]["state"] == "awaiting_independent_check"
    assert target["remediation"]["trigger"]["id"] == "remediation-failure"
    assert target["remediation"]["candidates"][0]["evidence_state"] == "unobserved"
    with factory() as db:
        _follow_up_attempt(db, "remediation-independent-success", at - timedelta(hours=1), True,
                           question="remediation-independent")
        db.commit()
    target = get_plan(client, student)["units"][1]
    assert target["follow_up"]["state"] == "independently_checked" and target["remediation"] is None


def test_remediation_recent_success_requires_model_retained_events_not_raw_passed_activity(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 12, 3, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    with factory() as db:
        _follow_up_attempt(db, "remediation-expired-success", at - timedelta(days=181), True)
        _follow_up_attempt(db, "remediation-future-success", at + timedelta(hours=1), True)
        _follow_up_attempt(db, "remediation-current-target-failure", at - timedelta(hours=1), False,
                           question="adaptive-q-2")
        db.commit()
    plan = get_plan(client, headers())
    prerequisite, target = plan["units"]
    assert prerequisite["ability"]["independent_observations"] == 0
    assert prerequisite["ability"]["estimate"] is None
    assert target["remediation"]["candidates"][0]["evidence_state"] == "historical_only"


def test_get_is_read_only_default_and_rejects_other_course_or_role(client, headers, factory, adaptive_course):
    student = headers()
    before = counts(factory)
    plan = get_plan(client, student)
    assert counts(factory) == before
    assert (plan["revision"], plan["mode"], plan["round"], plan["level"]) == (0, "checkpoint", 1, "standard")
    assert [u["status"] for u in plan["units"]] == ["current", "locked"]
    assert plan["summary"] == dict(total=2, completed=0, available=1, needs_content=0)
    assert plan["units"][0]["evidence"]["attempts"] == 0
    assert plan["learning_contract"]["progress"] == "current_round_activity"
    assert plan["learning_contract"]["ability"] == "uncalibrated_evidence_estimate"
    assert plan["learning_contract"]["course_goal_attainment"] == "not_evaluated"
    assert plan["units"][0]["follow_up"]["state"] == "none"
    assert plan["notices"] and plan["evidence_note"]
    assert client.get(ROOT, headers=headers("teacher")).status_code == 403
    assert client.get(ROOT, headers=student, params=dict(expected_edition_id="stale")).status_code == 409
    assert client.get("/api/v1/courses/missing/adaptive-plan", headers=student).status_code == 404
    assert client.get(ROOT).status_code == 401


def test_checkpoint_real_current_objective_checks_unlock_prerequisites(client, headers, factory, adaptive_course):
    student = headers()
    answer(client, student, 2, request="adaptive-later-check")
    assert get_plan(client, student)["units"][1]["status"] == "locked"
    answer(client, student, 1)
    plan = get_plan(client, student)
    assert [u["status"] for u in plan["units"]] == ["completed", "completed"]
    assert plan["summary"]["completed"] == 2 and plan["current_unit_id"] is None
    assert not plan["can_advance"]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0


def test_difficulties_preferences_and_distinct_checks_are_explainable(client, headers, factory, adaptive_course):
    student = headers()
    answer(client, student, correct=False)
    answer(client, student, correct=False, request="adaptive-fail-again")
    plan = get_plan(client, student)
    assert plan["level"] == "support" and plan["units"][0]["evidence"]["attempts"] == 2
    assert save(client, student, plan, preferred_level="support").status_code == 200
    assert get_plan(client, student)["units"][1]["status"] == "locked"
    with factory() as db:
        db.execute(delete(ObjectiveAttempt))
        for i in (3, 4):
            q = db.get(ObjectiveQuestion, "adaptive-q-1")
            db.add(ObjectiveQuestion(id=f"adaptive-q-{i}", course_id=COURSE, created_by="teacher",
                question_type=q.question_type, status="published", revision=1, content=q.content,
                create_request_id=f"adaptive-create-{i}", create_hash=f"hash-{i}"))
        db.commit()
    for i in range(4):
        answer(client, student, 1, request=f"adaptive-repeated-pass-{i}")
    plan = save(client, student, get_plan(client, student), preferred_level="auto").json()["data"]
    assert plan["level"] == "standard"
    answer(client, student, 3, request="adaptive-distinct-three")
    answer(client, student, 4, request="adaptive-distinct-four")
    # Three easy binary answers have a high guessing floor and no transfer
    # coverage; they no longer elevate every concept in the course.
    plan = get_plan(client, student)
    assert plan["units"][0]["level"] == "standard"
    assert plan["units"][0]["ability"]["distinct_items"] == 3
    assert plan["units"][1]["ability"]["state"] == "unobserved"


def test_cas_mode_round_cannot_be_forged_and_students_are_isolated(client, headers, factory, adaptive_course):
    student, other = headers(), headers("student2")
    plan = get_plan(client, student)
    first = save(client, student, plan, mode="spiral")
    assert first.status_code == 200 and first.json()["data"]["revision"] == 1
    assert save(client, student, plan).status_code == 409
    assert save(client, student, first.json()["data"], action="advance").status_code == 409
    assert get_plan(client, other)["revision"] == 0
    for patch in (dict(round=3), dict(completed=True), dict(level="challenge"), dict(mode="invalid"), dict(revision=True)):
        assert save(client, student, first.json()["data"], **patch).status_code == 422


def test_spiral_overview_practice_challenge_server_gates(client, headers, factory, adaptive_course):
    student = headers()
    plan = save(client, student, get_plan(client, student), mode="spiral").json()["data"]
    assert plan["round"] == 1 and not plan["can_advance"]
    with factory() as db:
        db.add(CourseLearningProgress(user_id="student", course_id=COURSE, edition_id=EDITION, revision=1,
            sections={f"adaptive-section-{i}": dict(content_revision=1, read_block_ids=[f"adaptive-block-{i}"]) for i in (1, 2)}))
        db.commit()
    plan = get_plan(client, student)
    assert plan["can_advance"] and plan["level"] == "standard"
    plan = save(client, student, plan, action="advance").json()["data"]
    assert plan["round"] == 2 and plan["summary"]["completed"] == 0
    assert save(client, student, plan, action="advance").status_code == 409
    answer(client, student, 1)
    answer(client, student, 2, request="adaptive-spiral-check-two")
    plan = save(client, student, get_plan(client, student), action="advance").json()["data"]
    assert plan["round"] == 3 and plan["summary"]["needs_content"] == 2
    assert not plan["can_advance"] and plan["summary"]["completed"] == 0
    assert save(client, student, plan, action="advance").status_code == 409
    with factory() as db:
        for i in (1, 2):
            original = db.get(ObjectiveQuestion, f"adaptive-q-{i}")
            db.add(ObjectiveQuestion(id=f"adaptive-hard-{i}", course_id=COURSE, created_by="teacher",
                question_type="true_false", status="published", revision=1,
                content={**original.content, "title": "深化检查", "difficulty": 3},
                create_request_id=f"adaptive-hard-create-{i}", create_hash=f"hard-{i}"))
        db.commit()
    for i in (1, 2):
        answer(client, student, f"adaptive-hard-{i}", request=f"adaptive-hard-answer-{i}")
    assert get_plan(client, student)["summary"]["completed"] == 0
    for i in (1, 2):
        answer(client, student, i, request=f"adaptive-round-three-refresh-{i}")
    plan = get_plan(client, student)
    assert plan["round"] == 3 and plan["summary"]["completed"] == 2
    assert all(unit["passed_checks"] == 2 for unit in plan["units"])
    assert not plan["can_advance"]


def test_mock_services_old_revisions_and_hidden_data_do_not_become_evidence(client, headers, factory, adaptive_course):
    student = headers()
    with factory() as db:
        db.add(ObjectiveAttempt(user_id="student", question_id="adaptive-q-1", question_revision=0,
            request_id="obsolete-attempt", request_hash="old", result=dict(correct=True)))
        problem = db.get(Problem, "problem-001")
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "resources": [dict(kind="problem", target_id=problem.id,
            knowledge_ids=["adaptive-kp-1"], visibility="student", source=SOURCE)]}
        for idx, mode, status in ((1, "test_mock", "accepted"), (2, "judge0", "service_error"), (3, "judge0", "queued")):
            db.add(Submission(user_id="student", problem_id=problem.id, code="PRIVATE_CODE_SENTINEL", code_hash=str(idx),
                status=status, pass_ratio=1, judge_mode=mode, diagnostics=[dict(secret="HIDDEN_CASE_SENTINEL")],
                feedback=dict(secret="HIDDEN_OUTPUT_SENTINEL")))
        db.commit()
    plan = get_plan(client, student)
    assert plan["units"][0]["evidence"]["attempts"] == 0
    assert "HIDDEN_" not in str(plan) and "PRIVATE_CODE" not in str(plan)
    with factory() as db:
        db.add(Submission(user_id="student", problem_id="problem-001", code="test_mock stored formal result fixture",
            code_hash="formal", status="accepted", pass_ratio=1, judge_mode="judge0"))
        db.commit()
    plan = get_plan(client, student)
    assert plan["units"][0]["evidence"]["accepted"] == 1
    # Two published checks now exist, so a single accepted problem cannot skip both.
    assert plan["units"][0]["required_checks"] == 2 and plan["units"][0]["status"] == "current"


def test_edition_change_preserves_old_plan_and_rechecks_current_question_revision(client, headers, factory, adaptive_course):
    student = headers()
    answer(client, student)
    old = save(client, student, get_plan(client, student), mode="spiral").json()["data"]
    with factory() as db:
        original = db.get(CourseEdition, EDITION)
        db.add(CourseEdition(id="adaptive-edition-2", course_id=COURSE, number=2, author_id="teacher",
                             revision=1, status="published", payload=deepcopy(original.payload)))
        db.flush()
        db.get(CoursePublication, COURSE).edition_id = "adaptive-edition-2"
        db.get(ObjectiveQuestion, "adaptive-q-1").revision = 2
        db.commit()
    assert save(client, student, old).status_code == 409
    plan = get_plan(client, student)
    assert (plan["edition_id"], plan["revision"], plan["mode"]) == ("adaptive-edition-2", 0, "checkpoint")
    assert plan["units"][0]["evidence"]["attempts"] == 0
    assert any("换版" in notice for notice in plan["notices"])
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(AdaptiveLearningPlan)) == 1
        assert db.scalar(select(AdaptiveLearningPlan.edition_id)) == EDITION


def test_missing_checks_cycles_and_unavailable_reading_are_explicit(client, headers, factory, adaptive_course):
    student = headers()
    with factory() as db:
        db.get(ObjectiveQuestion, "adaptive-q-2").status = "draft"
        head = db.get(CourseEdition, EDITION)
        data = deepcopy(head.payload)
        data["relations"].append(dict(source="adaptive-kp-2", target="adaptive-kp-1", kind="PREREQUISITE_OF",
                                      reason="test_mock corrupt cycle", provenance=SOURCE))
        head.payload = data
        db.commit()
    plan = get_plan(client, student)
    assert plan["summary"]["needs_content"] == 2
    assert [u["status"] for u in plan["units"]] == ["needs_content", "locked"]
    assert all(u["content_issue"] for u in plan["units"])
    assert not plan["can_advance"]
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        data = deepcopy(head.payload)
        data["relations"] = []
        data["lessons"] = []
        head.payload = data
        db.commit()
    plan = save(client, student, plan, mode="spiral").json()["data"]
    assert plan["summary"]["needs_content"] == 2


def test_teacher_overview_is_read_only_scoped_and_does_not_label_unstarted(client, headers, factory, adaptive_course):
    teacher, student = headers("teacher"), headers()
    endpoint = f"/api/v1/teacher/courses/{COURSE}/adaptive-overview"
    before = counts(factory)
    response = client.get(endpoint, headers=teacher)
    assert response.status_code == 200
    data = response.json()["data"]
    assert counts(factory) == before
    assert all(s["status"] == "not_started" and s["level"] is None for s in data["students"])
    answer(client, student, correct=False)
    answer(client, student, correct=False, request="adaptive-teacher-second-failure")
    data = client.get(endpoint, headers=teacher).json()["data"]
    assert data["summary"]["needs_support"] == 1
    assert data["gaps"][0]["knowledge_id"] == "adaptive-kp-1"
    assert "PRIVATE_ANSWER" not in str(data)
    assert client.get(endpoint, headers=student).status_code == 403
    assert client.get(endpoint, headers=teacher, params=dict(class_id="foreign-class")).status_code == 404
    add_foreign_teacher(factory)
    assert client.get(endpoint, headers=headers("teacher2")).status_code == 404
    with factory() as db:
        db.execute(delete(Enrollment).where(Enrollment.user_id == "student"))
        db.commit()
    assert client.get(ROOT, headers=student).status_code == 404


def test_teacher_overview_isolates_same_course_classes_and_counts_each_student_once(
    client, headers, factory, adaptive_course,
):
    add_foreign_teacher(factory)
    with factory() as db:
        db.add_all([
            Classroom(id="adaptive-other-teacher", title="test_mock other teacher class", teacher_id="teacher2", course_id=COURSE),
            Classroom(id="adaptive-extra-own", title="test_mock extra own class", teacher_id="teacher", course_id=COURSE),
            Classroom(id="adaptive-empty", title="test_mock empty class", teacher_id="teacher", course_id=COURSE),
        ])
        db.flush()
        db.execute(delete(Enrollment).where(Enrollment.user_id == "student2", Enrollment.class_id == "class-demo"))
        db.add_all([
            Enrollment(user_id="student2", class_id="adaptive-other-teacher"),
            Enrollment(user_id="student", class_id="adaptive-extra-own"),
        ])
        db.commit()
    student2 = headers("student2")
    answer(client, student2, correct=False, request="adaptive-other-class-fail-first")
    answer(client, student2, correct=False, request="adaptive-other-class-fail-second")
    endpoint = f"/api/v1/teacher/courses/{COURSE}/adaptive-overview"
    teacher, other = headers("teacher"), headers("teacher2")
    own = client.get(endpoint, headers=teacher).json()["data"]
    assert own["summary"] == dict(students=1, started=0, needs_support=0, needs_attention=0, pending_reassessment=0)
    assert [student["id"] for student in own["students"]] == ["student"]
    assert own["students"][0]["status"] == "not_started" and own["students"][0]["level"] is None
    assert own["gaps"] == []
    foreign = client.get(endpoint, headers=other).json()["data"]
    assert foreign["summary"] == dict(students=1, started=1, needs_support=1, needs_attention=1, pending_reassessment=0)
    assert [student["id"] for student in foreign["students"]] == ["student2"]
    assert foreign["gaps"][0]["students"] == 1
    assert client.get(endpoint, headers=teacher, params=dict(class_id="adaptive-other-teacher")).status_code == 404
    assert client.get(endpoint, headers=other, params=dict(class_id="class-demo")).status_code == 404
    empty = client.get(endpoint, headers=teacher, params=dict(class_id="adaptive-empty")).json()["data"]
    assert empty["students"] == [] and empty["summary"] == dict(
        students=0, started=0, needs_support=0, needs_attention=0, pending_reassessment=0)
    all_classes = client.get(endpoint, headers=headers("admin")).json()["data"]
    assert all_classes["summary"] == dict(students=2, started=1, needs_support=1, needs_attention=1, pending_reassessment=0)


def test_program_revision_timestamp_and_other_learner_cannot_unlock(client, headers, factory, adaptive_course):
    student = headers()
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "resources": [dict(kind="problem", target_id="problem-001",
            knowledge_ids=["adaptive-kp-1"], visibility="student", source=SOURCE)]}
        for uid, stamp in (("student", now() - timedelta(days=1)), ("student2", now())):
            db.add(Submission(user_id=uid, problem_id="problem-001", code="test_mock formal fixture", code_hash=uid,
                              status="accepted", pass_ratio=1, judge_mode="judge0", created_at=stamp))
        db.commit()
    assert get_plan(client, student)["units"][0]["evidence"]["attempts"] == 0


def test_migration_round_trip_preserves_student_records_and_enforces_preferences(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import inspect, text
    from sqlalchemy.exc import IntegrityError
    from sqlalchemy.orm import sessionmaker
    from app.config import get_settings
    from app.db import make_engine
    from seed.import_data import import_seed
    from tests.conftest import PASSWORD

    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(tmp_path / "adaptive-migration.db"))
    get_settings.cache_clear()
    config = Config("alembic.ini")
    command.upgrade(config, "0016")
    engine = make_engine(get_settings().database_url)
    with sessionmaker(engine)() as db:
        import_seed(db, demo=True, password=PASSWORD)
        db.add_all(CourseEdition(id=f"migration-edition-{i}", course_id=COURSE, number=i,
            author_id="teacher", status="published", revision=1,
            payload=dict(version="course-ontology.v1", nodes=[], relations=[], resources=[])) for i in (1, 2))
        db.add(ObjectiveQuestion(id="migration-question", course_id=COURSE, created_by="teacher",
            question_type="true_false", status="published", revision=1, content=dict(test_mock="historical question"),
            create_request_id="migration-question-create", create_hash="migration-question"))
        db.flush()
        db.add_all([
            ObjectiveAttempt(user_id="student", question_id="migration-question", question_revision=1,
                request_id="migration-answer", request_hash="migration-answer", result=dict(correct=True)),
            Submission(user_id="student", problem_id="problem-001", code="test_mock historical code",
                code_hash="migration-submission", status="accepted", pass_ratio=1, judge_mode="test_mock"),
            CourseLearningProgress(user_id="student", course_id=COURSE, edition_id="migration-edition-1",
                revision=3, sections=dict(test_mock=dict(read_block_ids=["historical-block"]))),
        ])
        db.commit()
    with engine.begin() as connection:
        tables = [name for name in inspect(connection).get_table_names() if name != "alembic_version"]
        before = {name: connection.execute(text(f'SELECT * FROM "{name}"')).fetchall() for name in tables}

    def assert_history(connection):
        for name, rows in before.items():
            assert connection.execute(text(f'SELECT * FROM "{name}"')).fetchall() == rows

    command.upgrade(config, "0017")
    with engine.connect() as connection:
        assert_history(connection)
        assert connection.scalar(text("SELECT count(*) FROM adaptive_learning_plans")) == 0
    valid = dict(id="migration-plan", user_id="student", course_id=COURSE,
                 edition_id="migration-edition-1", revision=1, mode="checkpoint", round=1, preferred_level="auto")
    with engine.begin() as connection:
        connection.execute(AdaptiveLearningPlan.__table__.insert(), valid)
    invalid = [dict(mode="invalid"), dict(round=0), dict(round=4), dict(revision=-1), dict(preferred_level="challenge")]
    for i, changes in enumerate(invalid):
        with pytest.raises(IntegrityError), engine.begin() as connection:
            connection.execute(AdaptiveLearningPlan.__table__.insert(), {
                **valid, "id": f"migration-invalid-{i}", "user_id": "student2", **changes})
    with pytest.raises(IntegrityError), engine.begin() as connection:
        connection.execute(AdaptiveLearningPlan.__table__.insert(), {**valid, "id": "migration-duplicate"})
    with engine.begin() as connection:
        connection.execute(AdaptiveLearningPlan.__table__.insert(), [
            {**valid, "id": "migration-other-user", "user_id": "student2"},
            {**valid, "id": "migration-other-edition", "edition_id": "migration-edition-2"},
        ])
        assert connection.scalar(text("SELECT count(*) FROM adaptive_learning_plans")) == 3
        assert_history(connection)
    command.downgrade(config, "0016")
    with engine.connect() as connection:
        assert "adaptive_learning_plans" not in inspect(connection).get_table_names()
        assert_history(connection)
    command.upgrade(config, "0017")
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM adaptive_learning_plans")) == 0
        assert_history(connection)
    engine.dispose()


def test_service_read_does_not_invoke_retired_mastery(factory, adaptive_course, monkeypatch):
    from app.services import learning

    def forbidden(*args, **kwargs):
        raise AssertionError("legacy mastery must not inform adaptive plan")

    monkeypatch.setattr(learning, "states", forbidden)
    with factory() as db:
        from app.models import User
        plan = adaptive_learning.read(db, db.get(User, "student"), COURSE)
        assert plan["level"] == "standard"


def test_concurrent_first_writes_have_one_cas_winner(factory, adaptive_course):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from fastapi import HTTPException
    from app.adaptive_contract import AdaptivePlanWrite
    from app.models import User

    barrier = Barrier(2)

    def attempt(mode):
        with factory() as db:
            user = db.get(User, "student")
            barrier.wait(timeout=10)
            try:
                plan = adaptive_learning.write(db, user, COURSE, AdaptivePlanWrite(
                    edition_id=EDITION, revision=0, mode=mode))
                return 200, plan["revision"]
            except HTTPException as exc:
                return exc.status_code, None

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, ["checkpoint", "spiral"]))
    assert sorted(status for status, _ in results) == [200, 409]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(AdaptiveLearningPlan)) == 1
        assert db.scalar(select(AdaptiveLearningPlan.revision)) == 1


@pytest.mark.parametrize("scenario", ["first-save", "existing-save", "advance"])
@pytest.mark.parametrize("same_intent", [False, True], ids=["changed-intent", "same-intent"])
def test_post_commit_newer_plan_is_not_acknowledged_as_this_write(
    factory, adaptive_course, monkeypatch, scenario, same_intent,
):
    from fastapi import HTTPException
    from app.adaptive_contract import AdaptivePlanWrite
    from app.models import User

    revision = 0
    if scenario != "first-save":
        with factory() as db:
            initial = adaptive_learning.write(db, db.get(User, "student"), COURSE, AdaptivePlanWrite(
                edition_id=EDITION, revision=0, mode="spiral"))
            revision = initial["revision"]
            if scenario == "advance":
                db.add(CourseLearningProgress(user_id="student", course_id=COURSE, edition_id=EDITION,
                    revision=1, sections={f"adaptive-section-{i}": dict(content_revision=1,
                        read_block_ids=[f"adaptive-block-{i}"]) for i in (1, 2)}))
                db.commit()

    newer_mode = "spiral" if same_intent else "checkpoint"
    newer_preference = "auto" if same_intent else "support"
    interleaved = False
    with factory() as first:
        original_refresh = first.refresh

        def interleave(row, *args, **kwargs):
            nonlocal interleaved
            if isinstance(row, AdaptiveLearningPlan) and not interleaved:
                interleaved = True
                with factory() as second:
                    newer = adaptive_learning.write(second, second.get(User, "student"), COURSE, AdaptivePlanWrite(
                        edition_id=EDITION, revision=revision + 1, mode=newer_mode,
                        preferred_level=newer_preference))
                    assert newer["revision"] == revision + 2
            return original_refresh(row, *args, **kwargs)

        monkeypatch.setattr(first, "refresh", interleave)
        with pytest.raises(HTTPException) as conflict:
            adaptive_learning.write(first, first.get(User, "student"), COURSE, AdaptivePlanWrite(
                edition_id=EDITION, revision=revision, mode="spiral",
                action="advance" if scenario == "advance" else "save"))
        assert conflict.value.status_code == 409
        assert interleaved

    with factory() as db:
        current = adaptive_learning.read(db, db.get(User, "student"), COURSE)
        assert current["revision"] == revision + 2
        assert (current["mode"], current["preferred_level"]) == (newer_mode, newer_preference)
        assert current["round"] == (2 if scenario == "advance" and same_intent else 1)
        assert db.scalar(select(func.count()).select_from(AdaptiveLearningPlan)) == 1


def test_unpublished_course_has_explicit_empty_plan_without_persisting(client, headers, factory):
    student = headers()
    plan = get_plan(client, student)
    assert plan["edition_id"] is None and plan["units"] == [] and not plan["can_advance"]
    assert plan["notices"]
    assert save(client, student, {**plan, "edition_id": "unpublished"}).status_code == 409
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(AdaptiveLearningPlan)) == 0


def test_checkpoint_is_linear_without_explicit_prerequisites_and_uses_stable_topology(client, headers, factory, adaptive_course):
    student = headers()
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "relations": []}
        db.commit()
    answer(client, student, 2, request="adaptive-independent-downstream")
    plan = get_plan(client, student)
    assert [u["status"] for u in plan["units"]] == ["current", "locked"]
    assert plan["summary"]["completed"] == 0
    answer(client, student, 1, request="adaptive-independent-first")
    assert get_plan(client, student)["summary"]["completed"] == 2
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        data = deepcopy(head.payload)
        data["relations"] = adaptive_course["relations"]
        for node in data["nodes"]:
            if node["id"] == "adaptive-section-1":
                node["position"] = 9
            elif node["id"] == "adaptive-section-2":
                node["position"] = 0
        head.payload = data
        db.execute(delete(ObjectiveAttempt))
        db.commit()
    plan = get_plan(client, student)
    assert [u["id"] for u in plan["units"]] == ["adaptive-kp-1", "adaptive-kp-2"]
    assert [u["status"] for u in plan["units"]] == ["current", "locked"]
    spiral = save(client, student, plan, mode="spiral").json()["data"]
    assert [u["status"] for u in spiral["units"]] == ["current", "available"]
    assert all(u["required_checks"] == 0 for u in spiral["units"])


def test_recommendations_change_with_level_but_never_reduce_checkpoint_threshold(client, headers, factory, adaptive_course):
    student = headers()
    with factory() as db:
        original = db.get(ObjectiveQuestion, "adaptive-q-1")
        for difficulty in range(2, 6):
            db.add(ObjectiveQuestion(id=f"adaptive-level-{difficulty}", course_id=COURSE, created_by="teacher",
                question_type="true_false", status="published", revision=1,
                content={**original.content, "difficulty": difficulty},
                create_request_id=f"adaptive-level-create-{difficulty}", create_hash=f"level-{difficulty}"))
        db.commit()
    plan = get_plan(client, student)
    standard = plan["units"][0]
    assert len(standard["tasks"]) == 5
    assert len([t for t in standard["tasks"] if t["recommended"]]) == 3
    assert all(0 < t["predicted_success"] < 1 and t["selection_reason"] for t in standard["tasks"])
    support = save(client, student, plan, preferred_level="support").json()["data"]["units"][0]
    assert sum(t["recommended"] for t in support["tasks"]) == 2
    assert support["target_success"] > standard["target_success"]
    assert support["required_checks"] == standard["required_checks"] == 2
    for difficulty in range(2, 5):
        answer(client, student, f"adaptive-level-{difficulty}", request=f"adaptive-level-answer-{difficulty}")
    plan = save(client, student, get_plan(client, student), preferred_level="auto").json()["data"]
    assert standard["ability"]["estimate"] is None
    assert plan["units"][0]["ability"]["estimate"] is not None
    assert plan["units"][0]["ability"]["distinct_items"] == 3
    assert plan["units"][1]["ability"]["state"] == "unobserved"
    assert len(plan["units"][0]["tasks"]) == 5


def test_evidence_projection_bounds_history_transfers_preserves_counts_and_distinct_acceptances(factory, adaptive_course):
    from sqlalchemy import event
    from app.models import User

    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "resources": [dict(kind="problem", target_id="problem-001",
            knowledge_ids=["adaptive-kp-1"], visibility="student", source=SOURCE)]}
        for i in range(40):
            db.add(ObjectiveAttempt(user_id="student", question_id="adaptive-q-1", question_revision=1,
                request_id=f"projection-attempt-{i}", request_hash=str(i),
                created_at=now() + timedelta(seconds=i),
                result=dict(correct=i < 4, answer="PRIVATE_LONG_ANSWER_SENTINEL" * 100)))
        for i in range(5):
            db.add(Submission(user_id="student", problem_id="problem-001", code="test_mock stored formal grade",
                code_hash=f"projection-{i}", judge_mode="judge0", status="accepted", pass_ratio=1,
                created_at=now() + timedelta(seconds=i)))
        db.commit()

    def forbid_history_orm(instance, context):
        raise AssertionError("adaptive reads must not load attempt/submission ORM history")

    event.listen(ObjectiveAttempt, "load", forbid_history_orm)
    event.listen(Submission, "load", forbid_history_orm)
    try:
        with factory() as db:
            user, head = db.get(User, "student"), db.get(CourseEdition, EDITION)
            context = adaptive_learning._context(db, head)
            tasks, events, latest, totals = adaptive_learning._evidence(db, user.id, context)
            assert len(events) <= len(latest) + 20
            assert totals["objective:adaptive-q-1"] == dict(attempts=40, correct=4)
            plan = adaptive_learning._build(db, user, COURSE, head, context=context)
            evidence = plan["units"][0]["evidence"]
            assert evidence == dict(attempts=45, correct=4, accepted=1, distinct_checks=2)
            assert len(tasks) == 3
            assert "PRIVATE_LONG_ANSWER" not in str(plan)
    finally:
        event.remove(ObjectiveAttempt, "load", forbid_history_orm)
        event.remove(Submission, "load", forbid_history_orm)


def test_teacher_overview_reuses_request_local_course_metadata(client, headers, factory, adaptive_course, monkeypatch):
    calls = {"pool": 0, "sections": 0}
    original_pool = adaptive_learning._task_pool
    original_availability = adaptive_learning.lesson_content.section_learning_summary

    def pool(*args, **kwargs):
        calls["pool"] += 1
        return original_pool(*args, **kwargs)

    def availability(*args, **kwargs):
        calls["sections"] += 1
        return original_availability(*args, **kwargs)

    monkeypatch.setattr(adaptive_learning, "_task_pool", pool)
    monkeypatch.setattr(adaptive_learning.lesson_content, "section_learning_summary", availability)
    response = client.get(f"/api/v1/teacher/courses/{COURSE}/adaptive-overview", headers=headers("teacher"))
    assert response.status_code == 200
    assert response.json()["data"]["summary"]["students"] >= 2
    assert calls == dict(pool=1, sections=2)


def test_review_failure_changes_support_and_review_recommendation_without_relocking(client, headers, factory, adaptive_course):
    student = headers()
    answer(client, student, 1, request="adaptive-retained-first-pass")
    answer(client, student, 2, request="adaptive-retained-second-pass")
    assert get_plan(client, student)["summary"]["completed"] == 2
    answer(client, student, 1, correct=False, request="adaptive-retained-review-fail")
    answer(client, student, 1, correct=False, request="adaptive-retained-review-fail-again")
    plan = get_plan(client, student)
    assert plan["level"] == "support" and plan["summary"]["completed"] == 2
    assert [unit["status"] for unit in plan["units"]] == ["completed", "completed"]
    task = plan["units"][0]["tasks"][0]
    assert task["status"] == "passed" and task["latest_status"] == "retry" and task["recommended"]
    assert any("复习" in notice for notice in plan["notices"])
    overview = client.get(f"/api/v1/teacher/courses/{COURSE}/adaptive-overview", headers=headers("teacher")).json()["data"]
    assert overview["gaps"][0]["knowledge_id"] == "adaptive-kp-1"
    with factory() as db:
        db.get(ObjectiveQuestion, "adaptive-q-1").revision = 2
        db.commit()
    plan = get_plan(client, student)
    assert [unit["status"] for unit in plan["units"]] == ["current", "locked"]
    assert plan["units"][0]["evidence"]["attempts"] == 0


def test_programming_acceptance_is_retained_distinctly_after_review_failure(client, headers, factory, adaptive_course):
    student = headers()
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "resources": [dict(kind="problem", target_id="problem-001",
            knowledge_ids=["adaptive-kp-1"], visibility="student", source=SOURCE)]}
        for i, status in enumerate(("accepted", "accepted", "wrong_answer")):
            db.add(Submission(user_id="student", problem_id="problem-001", code="test_mock persisted formal outcome",
                code_hash=f"review-program-{i}", judge_mode="judge0", status=status,
                pass_ratio=1 if status == "accepted" else 0, created_at=now() + timedelta(seconds=i)))
        db.commit()
    plan = get_plan(client, student)
    evidence = plan["units"][0]["evidence"]
    assert evidence["accepted"] == 1 and evidence["attempts"] == 3
    task = next(t for t in plan["units"][0]["tasks"] if t["kind"] == "programming")
    assert task["status"] == "passed" and task["latest_status"] == "retry" and task["recommended"]


@pytest.mark.parametrize("mode,round_number", [("checkpoint", 1), ("spiral", 1), ("spiral", 2), ("spiral", 3)])
def test_missing_reading_blocks_every_mode_even_with_passed_checks(
    client, headers, factory, adaptive_course, mode, round_number,
):
    student = headers()
    answer(client, student, 1, request="adaptive-missing-reading-first")
    answer(client, student, 2, request="adaptive-missing-reading-second")
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "lessons": []}
        for qid in ("adaptive-q-1", "adaptive-q-2"):
            question = db.get(ObjectiveQuestion, qid)
            question.content = {**question.content, "difficulty": 3}
        db.add(AdaptiveLearningPlan(user_id="student", course_id=COURSE, edition_id=EDITION,
            revision=1, mode=mode, round=round_number, preferred_level="auto"))
        db.commit()
    plan = get_plan(client, student)
    assert plan["summary"]["completed"] == 0
    assert plan["summary"]["needs_content"] == 2
    assert all("正文" in unit["content_issue"] for unit in plan["units"])
    assert not plan["can_advance"]
    assert save(client, student, plan, action="advance").status_code == 409


def test_difficulty_prior_and_binary_guessing_do_not_equal_strong_free_response_evidence():
    from app.algorithms import adaptive

    at = now()
    tasks = [dict(key=str(i), id=str(i), kind="objective", question_kind="fill_blank", difficulty=3,
                  knowledge_ids=["one-concept"]) for i in range(3)]
    events = [dict(key=str(i), at=at, event_id=str(i), passed=True) for i in range(3)]
    strong = adaptive.estimate(tasks, events, at)
    binary = adaptive.estimate([{**task, "question_kind": "true_false", "difficulty": 1} for task in tasks], events, at)
    assert strong["estimate"] > binary["estimate"]
    assert adaptive_learning._concept_level(strong, events, "auto")[0] == "challenge"
    assert adaptive_learning._concept_level(binary, events, "auto")[0] == "standard"


def test_repetition_cannot_raise_ability_or_contaminate_another_concept(client, headers, factory, adaptive_course):
    student = headers()
    answer(client, student, correct=False, request="independent-initial-failure")
    first = get_plan(client, student)
    for index in range(12):
        answer(client, student, request=f"independent-exposed-repeat-{index}")
    plan = get_plan(client, student)
    first_ability, after = first["units"][0]["ability"], plan["units"][0]["ability"]
    assert after["estimate"] == pytest.approx(first_ability["estimate"], abs=0.0001)
    assert after["independent_observations"] == 1 and after["distinct_items"] == 1
    assert plan["units"][0]["evidence"]["attempts"] == 13
    assert plan["units"][1]["ability"]["estimate"] is None
    assert plan["model"]["calibration"] == "uncalibrated_policy"


def test_spiral_old_checks_do_not_pass_new_round_and_preference_save_preserves_boundary(
    client, headers, factory, adaptive_course,
):
    student = headers()
    answer(client, student, 1, request="round-before-mode-first")
    answer(client, student, 2, request="round-before-mode-second")
    with factory() as db:
        db.add(CourseLearningProgress(user_id="student", course_id=COURSE, edition_id=EDITION, revision=1,
            sections={f"adaptive-section-{i}": dict(content_revision=1,
                read_block_ids=[f"adaptive-block-{i}"]) for i in (1, 2)}))
        db.commit()
    plan = save(client, student, get_plan(client, student), mode="spiral").json()["data"]
    plan = save(client, student, plan, action="advance").json()["data"]
    assert plan["round"] == 2 and plan["summary"]["completed"] == 0
    assert not plan["can_advance"] and plan["round_started_at"]
    boundary = plan["round_started_at"]
    answer(client, student, 1, request="round-after-boundary-first")
    plan = save(client, student, get_plan(client, student), preferred_level="support").json()["data"]
    assert plan["round_started_at"] == boundary and plan["units"][0]["passed_checks"] == 1
    assert not plan["units"][1]["tasks"][0]["round_passed"]
    assert save(client, student, plan, action="advance").status_code == 409


def test_due_review_preserves_completed_gate_and_becomes_next_action(client, headers, factory, adaptive_course):
    student = headers()
    answer(client, student, 1, request="review-old-first")
    answer(client, student, 2, request="review-old-second")
    with factory() as db:
        for attempt in db.scalars(select(ObjectiveAttempt)):
            attempt.created_at = now() - timedelta(days=40)
        db.commit()
    plan = get_plan(client, student)
    assert plan["summary"]["completed"] == 2
    assert plan["next_action"]["kind"] == "review"
    assert plan["next_action"]["unit_id"] == "adaptive-kp-1"
    assert all(unit["ability"]["review_due"] for unit in plan["units"])
    answer(client, student, 1, correct=False, request="review-delayed-failure")
    plan = get_plan(client, student)
    assert plan["units"][0]["status"] == "completed" and plan["units"][0]["level"] == "support"
    assert plan["units"][0]["ability"]["independent_observations"] == 2


def test_daily_scalar_model_evidence_is_bounded_and_excludes_identical_code_and_compile_errors(factory, adaptive_course):
    from app.models import User

    at = now()
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "resources": [dict(kind="problem", target_id="problem-001",
            knowledge_ids=["adaptive-kp-1"], visibility="student", source=SOURCE)]}
        db.get(Problem, "problem-001").updated_at = at - timedelta(days=200)
        for index in range(80):
            db.add(ObjectiveAttempt(user_id="student", question_id="adaptive-q-1", question_revision=1,
                request_id=f"daily-model-{index}", request_hash=str(index),
                created_at=at - timedelta(days=79 - index), result=dict(correct=index % 2 == 0,
                    answer="PRIVATE_ANSWER_SENTINEL" * 100)))
        for index, (mode, status, code_hash) in enumerate([
            ("judge0", "wrong_answer", "same-code"), ("judge0", "accepted", "same-code"),
            ("judge0", "compile_error", "compile"), ("test_mock", "accepted", "mock"),
            ("judge0", "accepted", "new-code"),
        ]):
            db.add(Submission(user_id="student", problem_id="problem-001", code="PRIVATE_CODE_SENTINEL",
                code_hash=code_hash, judge_mode=mode, status=status,
                pass_ratio=1 if status == "accepted" else 0, created_at=at - timedelta(days=5 - index)))
        db.commit()
        context = adaptive_learning._context(db, head)
        events = adaptive_learning._model_evidence(db, "student", context, at)
        objective = [event for event in events if event["key"].startswith("objective:")]
        programming = [event for event in events if event["key"].startswith("programming:")]
        assert len(objective) == 32 and all(not event["first_attempt"] for event in objective)
        assert len(programming) == 2 and {event["passed"] for event in programming} == {True, False}
        plan = adaptive_learning._build(db, db.get(User, "student"), COURSE, head, context=context)
        assert "PRIVATE_ANSWER_SENTINEL" not in str(plan) and "PRIVATE_CODE_SENTINEL" not in str(plan)


def test_round_boundary_migration_is_nullable_reversible_and_preserves_preferences(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from app.db import make_engine
    from sqlalchemy import inspect, text
    from sqlalchemy.orm import Session
    from seed.import_data import import_seed

    url = "sqlite:///" + str(tmp_path / "round-boundary.db")
    monkeypatch.setenv("DATABASE_URL", url)
    config = Config("alembic.ini")
    engine = make_engine(url)
    command.upgrade(config, "0017")
    with Session(engine) as db:
        import_seed(db, demo=True, password="Tests-Only-Password!")
        db.add(CourseEdition(id="round-old-edition", course_id=COURSE, number=1, author_id="teacher",
            status="published", revision=1, payload=dict(version="course-ontology.v1", nodes=[], relations=[], resources=[])))
        db.commit()
    with engine.begin() as connection:
        connection.execute(text("INSERT INTO adaptive_learning_plans "
            "(id,created_at,updated_at,user_id,course_id,edition_id,revision,mode,round,preferred_level) "
            "VALUES ('old-plan',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'student','course-c','round-old-edition',4,'spiral',2,'auto')"))
    command.upgrade(config, "0018")
    with engine.connect() as connection:
        assert connection.execute(text("SELECT revision,round,round_started_at FROM adaptive_learning_plans")).one() == (4, 2, None)
    command.downgrade(config, "0017")
    with engine.connect() as connection:
        assert "round_started_at" not in {column["name"] for column in inspect(connection).get_columns("adaptive_learning_plans")}
        assert connection.execute(text("SELECT revision,round FROM adaptive_learning_plans")).one() == (4, 2)
    engine.dispose()


def test_same_day_correction_advances_review_schedule_without_inflating_ability(client, headers, factory, adaptive_course):
    student = headers()
    answer(client, student, 1, correct=False, request="schedule-first-failure")
    first = get_plan(client, student)["units"][0]["ability"]
    assert first["review_due"]
    answer(client, student, 1, request="schedule-same-day-correction")
    plan = get_plan(client, student)
    corrected = plan["units"][0]["ability"]
    assert corrected["estimate"] == pytest.approx(first["estimate"], abs=0.0001)
    assert corrected["independent_observations"] == first["independent_observations"] == 1
    assert not corrected["review_due"] and corrected["review_due_at"] > first["review_due_at"]
    assert "订正" in corrected["schedule_reason"]
    assert plan["next_action"]["kind"] == "practice" and plan["next_action"]["unit_id"] == "adaptive-kp-2"


def test_deepening_round_never_completes_on_a_single_hard_check(client, headers, factory, adaptive_course):
    student = headers()
    with factory() as db:
        for question in db.scalars(select(ObjectiveQuestion).where(ObjectiveQuestion.id.like("adaptive-q-%"))):
            question.content = {**question.content, "difficulty": 3}
        db.add(AdaptiveLearningPlan(user_id="student", course_id=COURSE, edition_id=EDITION,
            revision=1, mode="spiral", round=3, preferred_level="auto", round_started_at=now() - timedelta(seconds=10)))
        db.commit()
    answer(client, student, 1, request="one-hard-first")
    answer(client, student, 2, request="one-hard-second")
    plan = get_plan(client, student)
    assert plan["summary"]["completed"] == 0 and plan["summary"]["needs_content"] == 2
    assert all(unit["required_checks"] == 2 and "两道" in unit["content_issue"] for unit in plan["units"])


def test_teacher_content_gaps_are_course_wide_deduplicated_and_actionable(client, headers, factory, adaptive_course):
    endpoint = f"/api/v1/teacher/courses/{COURSE}/adaptive-overview"
    teacher = headers("teacher")
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        payload = deepcopy(head.payload)
        payload["lessons"] = []
        payload["relations"].append(dict(source="adaptive-kp-2", target="adaptive-kp-1",
            kind="PREREQUISITE_OF", reason="test_mock corrupt cycle", provenance=SOURCE))
        head.payload = payload
        db.execute(delete(ObjectiveQuestion).where(ObjectiveQuestion.id == "adaptive-q-2"))
        db.add(Classroom(id="intervention-empty", title="test_mock empty class", teacher_id="teacher", course_id=COURSE))
        db.commit()
    response = client.get(endpoint, headers=teacher)
    assert response.status_code == 200
    data = response.json()["data"]
    gaps = data["content_gaps"]
    assert len({gap["id"] for gap in gaps}) == len(gaps) == 6
    first = {gap["kind"] for gap in gaps if gap["knowledge_id"] == "adaptive-kp-1"}
    second = {gap["kind"] for gap in gaps if gap["knowledge_id"] == "adaptive-kp-2"}
    assert first == {"structure", "reading", "deepening"}
    assert second == {"structure", "reading", "checks"}
    assert all(gap["action"]["href"].startswith(f"/teacher/courses/{COURSE}/") for gap in gaps)
    assert data["interventions"]["content_gaps"] == len(gaps)
    assert data["gaps"] == []
    assert all(student["level"] is None and student["observed_concepts"] == 0
               and student["support_concepts"] == 0 and student["review_due_count"] == 0 for student in data["students"])
    empty = client.get(endpoint, headers=teacher, params=dict(class_id="intervention-empty")).json()["data"]
    assert empty["students"] == [] and empty["content_gaps"] == gaps
    assert client.get(endpoint, headers=teacher).json()["data"]["content_gaps"] == gaps


def test_teacher_interventions_aggregate_review_and_support_without_duplicate_enrollment(
    client, headers, factory, adaptive_course,
):
    student, teacher = headers(), headers("teacher")
    answer(client, student, 1, request="intervention-old-success")
    with factory() as db:
        attempt = db.scalar(select(ObjectiveAttempt).where(ObjectiveAttempt.user_id == "student"))
        attempt.created_at = now() - timedelta(days=40)
        db.add(Classroom(id="intervention-second-class", title="test_mock duplicate learner", teacher_id="teacher", course_id=COURSE))
        db.flush()
        db.add(Enrollment(user_id="student", class_id="intervention-second-class"))
        db.commit()
    answer(client, student, 2, correct=False, request="intervention-current-difficulty")
    endpoint = f"/api/v1/teacher/courses/{COURSE}/adaptive-overview"
    data = client.get(endpoint, headers=teacher).json()["data"]
    learner = next(item for item in data["students"] if item["id"] == "student")
    assert sum(item["id"] == "student" for item in data["students"]) == 1
    assert learner["observed_concepts"] == 2 and learner["support_concepts"] == 1
    assert learner["review_due_count"] == 2 and learner["needs_support"]
    assert learner["detail_href"] == f"/teacher/analytics?course={COURSE}&student=student&edition={EDITION}"
    assert data["interventions"]["review_due_students"] == 1
    by_id = {gap["knowledge_id"]: gap for gap in data["gaps"]}
    assert by_id["adaptive-kp-1"]["students"] == 1
    assert by_id["adaptive-kp-1"]["review_due_students"] == 1
    assert by_id["adaptive-kp-1"]["support_students"] == 0
    assert by_id["adaptive-kp-2"]["students"] == by_id["adaptive-kp-2"]["support_students"] == 1
    assert all(gap["available_difficulties"] == [1] and gap["available_checks"] == 1
               and gap["observed_students"] == 1 and gap["actions"] for gap in by_id.values())
    assert "PRIVATE_ANSWER_SENTINEL" not in str(data)


def test_teacher_can_repair_unreadable_or_empty_course_without_fabricated_learner_labels(
    client, headers, factory, adaptive_course,
):
    teacher = headers("teacher")
    endpoint = f"/api/v1/teacher/courses/{COURSE}/adaptive-overview"
    with factory() as db:
        db.add(AdaptiveLearningPlan(user_id="student", course_id=COURSE, edition_id=EDITION,
            revision=1, mode="spiral", round=2, preferred_level="auto", round_started_at=now()))
        db.get(CourseEdition, EDITION).payload = dict(version="unknown-broken")
        db.commit()
    broken = client.get(endpoint, headers=teacher)
    assert broken.status_code == 200
    data = broken.json()["data"]
    assert [gap["kind"] for gap in data["content_gaps"]] == ["structure"]
    assert data["edition_id"] == EDITION and not data["gaps"]
    assert all(student["level"] is None and student["observed_concepts"] == 0 for student in data["students"])
    assert all(not student["data_available"] for student in data["students"])
    persisted = next(student for student in data["students"] if student["id"] == "student")
    assert persisted["status"] == "active" and persisted["mode"] == "spiral"
    with factory() as db:
        db.get(CourseEdition, EDITION).payload = dict(version="course-ontology.v1", nodes=[], relations=[], resources=[])
        db.commit()
    empty = client.get(endpoint, headers=teacher).json()["data"]
    assert [gap["kind"] for gap in empty["content_gaps"]] == ["structure"]
    with factory() as db:
        db.execute(delete(CoursePublication).where(CoursePublication.course_id == COURSE))
        db.commit()
    unpublished = client.get(endpoint, headers=teacher).json()["data"]
    assert unpublished["edition_id"] is None
    assert [gap["kind"] for gap in unpublished["content_gaps"]] == ["publication"]


def test_expired_ability_window_preserves_historical_activity_and_due_review_after_181_days(
    client, headers, factory, adaptive_course,
):
    student, teacher = headers(), headers("teacher")
    answer(client, student, 1, request="expired-window-first-check")
    answer(client, student, 2, request="expired-window-second-check")
    old = now() - timedelta(days=181)
    with factory() as db:
        for index, attempt in enumerate(db.scalars(select(ObjectiveAttempt).order_by(ObjectiveAttempt.question_id))):
            attempt.created_at = old + timedelta(seconds=index)
        db.commit()
    plan = get_plan(client, student)
    assert plan["summary"]["completed"] == 2
    assert plan["next_action"]["kind"] == "review" and plan["next_action"]["unit_id"] == "adaptive-kp-1"
    for unit in plan["units"]:
        ability = unit["ability"]
        assert ability["estimate"] is None and ability["interval"] is None
        assert ability["independent_observations"] == ability["distinct_items"] == 0
        assert ability["historical_distinct_items"] == 1 and ability["last_activity_at"]
        assert ability["evidence_window"] == "historical_only" and ability["review_due"]
        assert ability["review_due_at"] < now().isoformat() and ability["last_evidence_at"] is None
    overview = client.get(f"/api/v1/teacher/courses/{COURSE}/adaptive-overview", headers=teacher).json()["data"]
    learner = next(item for item in overview["students"] if item["id"] == "student")
    assert learner["review_due_count"] == 2 and learner["observed_concepts"] == 0
    answer(client, student, 1, request="expired-window-new-retrieval")
    refreshed = get_plan(client, student)
    ability = refreshed["units"][0]["ability"]
    assert ability["estimate"] is not None and ability["evidence_window"] == "recent"
    assert not ability["review_due"] and ability["historical_distinct_items"] == 1
    assert refreshed["next_action"]["unit_id"] == "adaptive-kp-2"


def test_primary_practice_action_never_starves_pending_check_after_easy_same_day_correction(
    client, headers, factory, adaptive_course,
):
    student = headers()
    with factory() as db:
        original = db.get(ObjectiveQuestion, "adaptive-q-1")
        original.question_type = "fill_blank"
        original.content = dict(kind="fill_blank", title="test_mock easy retrieval", prompt="写出结果",
            blanks=[dict(accepted_answers=["1"])], knowledge_ids=["adaptive-kp-1"],
            section_id="adaptive-section-1", difficulty=1)
        db.add(ObjectiveQuestion(id="starvation-hard", course_id=COURSE, created_by="teacher",
            question_type="fill_blank", status="published", revision=1,
            content={**original.content, "title": "test_mock hard retrieval", "difficulty": 5},
            create_request_id="starvation-hard-create", create_hash="starvation-hard"))
        db.commit()
    for request, value in [("starvation-first-fail", "0"), ("starvation-correct", "1")]:
        result = client.post("/api/v1/questions/adaptive-q-1/answers", headers=student, json=dict(
            question_revision=1, request_id=request, blanks=[value], expected_edition_id=EDITION))
        assert result.status_code == 201
    plan = get_plan(client, student)
    unit = plan["units"][0]
    assert unit["passed_checks"] == 1 and unit["required_checks"] == 2
    assert not unit["ability"]["review_due"]
    assert plan["next_action"]["kind"] == "practice"
    assert plan["next_action"]["task_id"] == "starvation-hard"
    result = client.post("/api/v1/questions/starvation-hard/answers", headers=student, json=dict(
        question_revision=1, request_id="starvation-hard-complete", blanks=["1"], expected_edition_id=EDITION))
    assert result.status_code == 201
    assert get_plan(client, student)["next_action"]["unit_id"] == "adaptive-kp-2"


def test_deepening_primary_action_requires_new_hard_then_remaining_distinct_check(
    client, headers, factory, adaptive_course,
):
    student = headers()
    with factory() as db:
        original = db.get(ObjectiveQuestion, "adaptive-q-1")
        db.add(ObjectiveQuestion(id="deepening-pending-hard", course_id=COURSE, created_by="teacher",
            question_type="true_false", status="published", revision=1,
            content={**original.content, "difficulty": 5},
            create_request_id="deepening-pending-create", create_hash="deepening-pending"))
        db.add(AdaptiveLearningPlan(user_id="student", course_id=COURSE, edition_id=EDITION,
            revision=1, mode="spiral", round=3, preferred_level="auto", round_started_at=now() - timedelta(seconds=1)))
        db.commit()
    plan = get_plan(client, student)
    assert plan["next_action"]["task_id"] == "deepening-pending-hard"
    answer(client, student, "deepening-pending-hard", request="deepening-hard-now")
    plan = get_plan(client, student)
    assert plan["next_action"]["kind"] == "practice" and plan["next_action"]["task_id"] == "adaptive-q-1"
    answer(client, student, 1, request="deepening-easy-now")
    assert get_plan(client, student)["units"][0]["status"] == "completed"


def test_compile_error_offers_code_correction_without_inventing_concept_failure_or_probability_update(
    client, headers, factory, adaptive_course,
):
    student, teacher = headers(), headers("teacher")
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "resources": [dict(kind="problem", target_id="problem-001",
            knowledge_ids=["adaptive-kp-1"], visibility="student", source=SOURCE)]}
        db.commit()
    baseline = get_plan(client, student)["units"][0]["ability"]
    with factory() as db:
        db.add(Submission(user_id="student", problem_id="problem-001", code="test_mock formal compile error",
            code_hash="compile-only", status="compile_error", pass_ratio=0, judge_mode="judge0"))
        db.commit()
    plan = get_plan(client, student)
    unit = plan["units"][0]
    assert unit["execution_support"] and unit["evidence"]["attempts"] == 1
    assert unit["ability"]["estimate"] is baseline["estimate"] is None
    assert unit["ability"]["independent_observations"] == 0 and not unit["ability"]["review_due"]
    assert unit["level"] == "standard" and "独立检查遇到困难" not in unit["level_reason"]
    assert plan["next_action"]["task_id"] == "problem-001" and "订正代码" in plan["next_action"]["title"]
    assert "不作为知识能力观测" in plan["next_action"]["reason"]
    assert "平分权重" in plan["model"]["evidence_policy"] and "不能据此单独诊断" in plan["model"]["evidence_policy"]
    overview = client.get(f"/api/v1/teacher/courses/{COURSE}/adaptive-overview", headers=teacher).json()["data"]
    learner = next(item for item in overview["students"] if item["id"] == "student")
    assert learner["execution_support_count"] == 1 and learner["support_concepts"] == 0
    assert learner["observed_concepts"] == learner["review_due_count"] == 0
    gap = overview["gaps"][0]
    assert gap["code_support_students"] == 1 and gap["support_students"] == gap["review_due_students"] == 0
    with factory() as db:
        db.add(Submission(user_id="student", problem_id="problem-001", code="test_mock earlier formal acceptance",
            code_hash="old-accepted", status="accepted", pass_ratio=1, judge_mode="judge0", created_at=now() - timedelta(hours=1)))
        db.get(Problem, "problem-001").updated_at = now() - timedelta(days=1)
        db.commit()
    before = get_plan(client, student)["units"][0]["ability"]
    with factory() as db:
        db.add(Submission(user_id="student", problem_id="problem-001", code="test_mock later formal compile error",
            code_hash="compile-again", status="compile_error", pass_ratio=0, judge_mode="judge0"))
        db.commit()
    after = get_plan(client, student)["units"][0]["ability"]
    assert after["estimate"] == pytest.approx(before["estimate"], abs=0.0001)
    assert after["independent_observations"] == before["independent_observations"] == 1
    assert after["review_due"] == before["review_due"] is False


def test_compile_errors_preserve_the_last_unresolved_knowledge_check_and_teacher_support(
    client, headers, factory, adaptive_course,
):
    student, teacher = headers(), headers("teacher")
    at = now()
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "resources": [dict(kind="problem", target_id="problem-001",
            knowledge_ids=["adaptive-kp-1"], visibility="student", source=SOURCE)]}
        db.get(ObjectiveQuestion, "adaptive-q-1").status = "draft"
        db.get(Problem, "problem-001").updated_at = at - timedelta(days=10)
        for index, status in enumerate(("accepted", "wrong_answer")):
            db.add(Submission(user_id="student", problem_id="problem-001", code="test_mock knowledge check",
                code_hash=f"unresolved-knowledge-{index}", status=status, pass_ratio=int(status == "accepted"),
                judge_mode="judge0", created_at=at - timedelta(days=4 - index)))
        db.commit()
    before = get_plan(client, student)["units"][0]
    assert before["status"] == "completed" and before["level"] == "support"
    with factory() as db:
        for index in range(12):
            db.add(Submission(user_id="student", problem_id="problem-001", code="test_mock compilation retry",
                code_hash=f"unresolved-compile-{index}", status="compile_error", pass_ratio=0, judge_mode="judge0",
                created_at=at - timedelta(hours=1) + timedelta(seconds=index)))
        db.commit()
    after = get_plan(client, student)["units"][0]
    assert after["status"] == "completed" and after["execution_support"]
    assert after["level"] == "support" and after["ability"]["review_due"]
    assert after["ability"]["estimate"] == pytest.approx(before["ability"]["estimate"], abs=0.0001)
    overview = client.get(f"/api/v1/teacher/courses/{COURSE}/adaptive-overview", headers=teacher).json()["data"]
    learner = next(item for item in overview["students"] if item["id"] == "student")
    assert learner["support_concepts"] == learner["execution_support_count"] == 1
    with factory() as db:
        db.add(Submission(user_id="student", problem_id="problem-001", code="test_mock corrected program",
            code_hash="unresolved-corrected", status="accepted", pass_ratio=1, judge_mode="judge0"))
        db.commit()
    corrected = get_plan(client, student)["units"][0]
    assert not corrected["execution_support"] and not corrected["ability"]["review_due"]
    overview = client.get(f"/api/v1/teacher/courses/{COURSE}/adaptive-overview", headers=teacher).json()["data"]
    learner = next(item for item in overview["students"] if item["id"] == "student")
    assert learner["support_concepts"] == learner["execution_support_count"] == 0


def test_success_on_a_different_check_does_not_hide_an_unresolved_local_error(
    client, headers, factory, adaptive_course,
):
    student = headers()
    with factory() as db:
        original = db.get(ObjectiveQuestion, "adaptive-q-1")
        db.add(ObjectiveQuestion(id="another-local-check", course_id=COURSE, created_by="teacher",
            question_type="true_false", status="published", revision=1, content=original.content,
            create_request_id="another-local-check-create", create_hash="another-local-check"))
        db.commit()
    answer(client, student, 1, correct=False, request="local-unresolved-error")
    answer(client, student, "another-local-check", request="local-other-success")
    unit = get_plan(client, student)["units"][0]
    assert unit["ability"]["review_due"] and unit["level"] == "support"
    assert unit["tasks"][0]["id"] == "adaptive-q-1"
    answer(client, student, 1, request="local-real-correction")
    unit = get_plan(client, student)["units"][0]
    assert not unit["ability"]["review_due"] and unit["level"] == "standard"


def _follow_up_attempt(db, identifier, at, passed, question="adaptive-q-1", user="student", revision=1):
    """Explicit test_mock scalar grade, never an external assessment result."""
    db.add(ObjectiveAttempt(id=identifier, user_id=user, question_id=question, question_revision=revision,
        request_id="test_mock_" + identifier, request_hash=identifier, created_at=at,
        result=dict(correct=passed, answer="PRIVATE_FOLLOWUP_SENTINEL")))


def _follow_up_question(db, identifier="follow-up-other", knowledge="adaptive-kp-1"):
    original = db.get(ObjectiveQuestion, "adaptive-q-1")
    db.add(ObjectiveQuestion(id=identifier, course_id=COURSE, created_by="teacher",
        question_type="true_false", status="published", revision=1,
        content={**original.content, "knowledge_ids": [knowledge]},
        create_request_id="test_mock_" + identifier, create_hash=identifier))
    db.flush()


def test_follow_up_correction_retains_teacher_attention_without_relocking_or_inflating_evidence(
    client, headers, factory, adaptive_course,
):
    student, teacher = headers(), headers("teacher")
    answer(client, student, 1, correct=False, request="follow-up-initial-failure")
    initial = get_plan(client, student)["units"][0]
    assert initial["follow_up"]["state"] == "needs_correction"
    assert initial["follow_up"]["trigger"]["kind"] == "objective"
    assert initial["follow_up"]["trigger"]["task_id"] == "adaptive-q-1"
    answer(client, student, 1, request="follow-up-corrected")
    plan = get_plan(client, student)
    unit = plan["units"][0]
    assert unit["follow_up"]["state"] == "awaiting_independent_check"
    assert unit["follow_up"]["trigger"] == initial["follow_up"]["trigger"]
    assert unit["follow_up"]["corrected_at"] and unit["follow_up"]["resolved_by"] is None
    assert unit["status"] == "completed" and plan["units"][1]["status"] == "current"
    assert not unit["ability"]["review_due"] and plan["next_action"]["unit_id"] == "adaptive-kp-2"
    assert unit["ability"]["estimate"] == initial["ability"]["estimate"]
    assert unit["ability"]["independent_observations"] == 1
    assert "_retained_events" not in str(plan) and "PRIVATE_FOLLOWUP" not in str(plan)
    endpoint = f"/api/v1/teacher/courses/{COURSE}/adaptive-overview"
    overview = client.get(endpoint, headers=teacher).json()["data"]
    learner = next(item for item in overview["students"] if item["id"] == "student")
    assert not learner["needs_support"] and learner["needs_attention"]
    assert learner["support_concepts"] == learner["review_due_count"] == 0
    assert learner["pending_reassessment_count"] == 1
    assert overview["summary"]["needs_support"] == 0
    assert overview["summary"]["needs_attention"] == overview["summary"]["pending_reassessment"] == 1
    gap = next(item for item in overview["gaps"] if item["knowledge_id"] == "adaptive-kp-1")
    assert gap["students"] == gap["pending_reassessment_students"] == 1
    assert gap["support_students"] == gap["review_due_students"] == 0
    assert get_plan(client, headers("student2"))["units"][0]["follow_up"]["state"] == "none"
    add_foreign_teacher(factory)
    assert client.get(endpoint, headers=headers("teacher2")).status_code == 404


def test_follow_up_sees_failure_after_same_day_pass_and_keeps_first_correction_outside_recent_window(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    with factory() as db:
        _follow_up_attempt(db, "follow-up-prior-pass", at - timedelta(hours=3), True)
        _follow_up_attempt(db, "follow-up-unmodeled-failure", at - timedelta(hours=2), False)
        corrected_at = at - timedelta(hours=1)
        _follow_up_attempt(db, "follow-up-first-correction", corrected_at, True)
        for index in range(20):
            _follow_up_attempt(db, f"follow-up-exposed-repeat-{index}", corrected_at + timedelta(minutes=index + 1), True)
        db.commit()
    unit = get_plan(client, headers())["units"][0]
    follow_up = unit["follow_up"]
    assert follow_up["state"] == "awaiting_independent_check"
    assert follow_up["trigger"]["id"] == "follow-up-unmodeled-failure"
    assert follow_up["corrected_at"] == corrected_at.isoformat() and follow_up["resolved_by"] is None
    assert unit["ability"]["independent_observations"] == 1
    assert unit["status"] == "completed" and unit["evidence"]["attempts"] == 23


def test_follow_up_new_different_check_resolves_after_correction_but_not_before_or_in_other_concept(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    student = headers()
    with factory() as db:
        _follow_up_question(db)
        _follow_up_attempt(db, "follow-up-local-failure", at - timedelta(hours=3), False)
        _follow_up_attempt(db, "follow-up-other-before-correction", at - timedelta(hours=2), True,
                           question="follow-up-other")
        db.commit()
    assert get_plan(client, student)["units"][0]["follow_up"]["state"] == "needs_correction"
    with factory() as db:
        _follow_up_attempt(db, "follow-up-local-correction", at - timedelta(hours=1), True)
        _follow_up_attempt(db, "follow-up-unrelated-concept", at - timedelta(minutes=40), True, question="adaptive-q-2")
        db.commit()
    unit = get_plan(client, student)["units"][0]
    assert unit["follow_up"]["state"] == "awaiting_independent_check"
    with factory() as db:
        _follow_up_question(db, "follow-up-new-check")
        _follow_up_attempt(db, "follow-up-independent-success", at - timedelta(minutes=20), True,
                           question="follow-up-new-check")
        db.commit()
    unit = get_plan(client, student)["units"][0]
    assert unit["follow_up"]["state"] == "independently_checked"
    assert unit["follow_up"]["resolved_by"] == dict(kind="objective", id="follow-up-independent-success",
        task_id="follow-up-new-check", at=(at - timedelta(minutes=20)).isoformat())
    assert "一次独立检查" in unit["follow_up"]["reason"]
    assert unit["ability"]["estimate"] < 0.75
    overview = client.get(f"/api/v1/teacher/courses/{COURSE}/adaptive-overview", headers=headers("teacher")).json()["data"]
    learner = next(item for item in overview["students"] if item["id"] == "student")
    assert not learner["needs_attention"] and learner["pending_reassessment_count"] == 0


def test_follow_up_uses_retained_24h_events_and_same_item_spacing_from_first_correction(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    student = headers()
    failed_at, corrected_at = at - timedelta(days=2, hours=1), at - timedelta(hours=23)
    with factory() as db:
        _follow_up_question(db)
        _follow_up_attempt(db, "follow-up-original-error", failed_at, False)
        _follow_up_attempt(db, "follow-up-anchor", corrected_at, True)
        # Both are SQL daily candidates, but the latter is within 24h of the
        # former and is discarded by estimate; raw candidates cannot resolve.
        _follow_up_attempt(db, "follow-up-other-previous-day", at - timedelta(hours=23, minutes=30), True,
                           question="follow-up-other")
        _follow_up_attempt(db, "follow-up-other-too-soon", at - timedelta(hours=11), True, question="follow-up-other")
        db.commit()
    assert get_plan(client, student)["units"][0]["follow_up"]["state"] == "awaiting_independent_check"
    with factory() as db:
        _follow_up_attempt(db, "follow-up-same-too-soon", at - timedelta(hours=1), True)
        db.commit()
    assert get_plan(client, student)["units"][0]["follow_up"]["state"] == "awaiting_independent_check"
    later = at + timedelta(days=1)
    monkeypatch.setattr(adaptive_learning, "now", lambda: later)
    with factory() as db:
        _follow_up_attempt(db, "follow-up-spaced-success", later - timedelta(hours=1), True)
        _follow_up_attempt(db, "follow-up-later-practice", later - timedelta(minutes=30), True)
        db.commit()
    follow_up = get_plan(client, student)["units"][0]["follow_up"]
    assert follow_up["state"] == "independently_checked"
    assert follow_up["corrected_at"] == corrected_at.isoformat()
    assert follow_up["resolved_by"]["id"] == "follow-up-spaced-success"


def test_follow_up_new_failure_reopens_and_current_question_revision_excludes_old_episode(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    student = headers()
    with factory() as db:
        _follow_up_attempt(db, "follow-up-old-error", at - timedelta(hours=3), False)
        _follow_up_attempt(db, "follow-up-old-correction", at - timedelta(hours=2), True)
        _follow_up_attempt(db, "follow-up-latest-error", at - timedelta(hours=1), False)
        db.commit()
    follow_up = get_plan(client, student)["units"][0]["follow_up"]
    assert follow_up["state"] == "needs_correction" and follow_up["trigger"]["id"] == "follow-up-latest-error"
    assert follow_up["corrected_at"] is None and follow_up["resolved_by"] is None
    with factory() as db:
        db.get(ObjectiveQuestion, "adaptive-q-1").revision = 2
        db.commit()
    unit = get_plan(client, student)["units"][0]
    assert unit["follow_up"]["state"] == "none" and unit["follow_up"]["trigger"] is None
    assert unit["ability"]["estimate"] is None and unit["evidence"]["attempts"] == 0


def test_follow_up_programming_excludes_compile_mock_service_and_obsolete_facts(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    student = headers()
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "resources": [dict(kind="problem", target_id="problem-001",
            knowledge_ids=["adaptive-kp-1"], visibility="student", source=SOURCE)]}
        db.get(Problem, "problem-001").updated_at = at - timedelta(hours=4)
        for identifier, status, mode, hours in [
            ("obsolete-error", "wrong_answer", "judge0", 5), ("mock-error", "wrong_answer", "test_mock", 3),
            ("service-error", "service_error", "judge0", 2), ("compile-only", "compile_error", "judge0", 1),
        ]:
            db.add(Submission(id=identifier, user_id="student", problem_id="problem-001",
                code="test_mock persisted outcome", code_hash=identifier, status=status, judge_mode=mode,
                pass_ratio=0, created_at=at - timedelta(hours=hours)))
        db.commit()
    unit = get_plan(client, student)["units"][0]
    assert unit["execution_support"] and unit["follow_up"]["state"] == "none"
    assert unit["ability"]["independent_observations"] == 0
    with factory() as db:
        for identifier, status, minutes in [
            ("program-error", "wrong_answer", 50), ("program-correction", "accepted", 40),
            ("program-compile-after", "compile_error", 30),
        ]:
            db.add(Submission(id=identifier, user_id="student", problem_id="problem-001",
                code="test_mock persisted outcome", code_hash=identifier, status=status, judge_mode="judge0",
                pass_ratio=1 if status == "accepted" else 0, created_at=at - timedelta(minutes=minutes)))
        db.commit()
    unit = get_plan(client, student)["units"][0]
    assert unit["execution_support"] and unit["follow_up"]["state"] == "awaiting_independent_check"
    assert unit["follow_up"]["trigger"]["id"] == "program-error"
    assert unit["follow_up"]["trigger"]["kind"] == "programming"
    assert unit["follow_up"]["corrected_at"] == (at - timedelta(minutes=40)).isoformat()
    with factory() as db:
        db.get(Problem, "problem-001").updated_at = at - timedelta(minutes=20)
        db.commit()
    unit = get_plan(client, student)["units"][0]
    assert not unit["execution_support"] and unit["follow_up"]["state"] == "none"


def test_follow_up_keeps_another_uncorrected_error_and_deduplicates_teacher_concept_counts(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    student, teacher = headers(), headers("teacher")
    with factory() as db:
        _follow_up_question(db, "follow-up-second-error")
        _follow_up_question(db, "follow-up-first-verification")
        _follow_up_attempt(db, "follow-up-first-error", at - timedelta(hours=5), False)
        _follow_up_attempt(db, "follow-up-second-error-event", at - timedelta(hours=4), False,
                           question="follow-up-second-error")
        _follow_up_attempt(db, "follow-up-first-error-corrected", at - timedelta(hours=3), True)
        _follow_up_attempt(db, "follow-up-first-error-verified", at - timedelta(hours=2), True,
                           question="follow-up-first-verification")
        db.commit()
    follow_up = get_plan(client, student)["units"][0]["follow_up"]
    assert follow_up["state"] == "needs_correction" and follow_up["trigger"]["id"] == "follow-up-second-error-event"
    with factory() as db:
        _follow_up_attempt(db, "follow-up-second-error-corrected", at - timedelta(hours=1), True,
                           question="follow-up-second-error")
        db.commit()
    follow_up = get_plan(client, student)["units"][0]["follow_up"]
    assert follow_up["state"] == "awaiting_independent_check"
    assert follow_up["trigger"]["id"] == "follow-up-second-error-event"
    overview = client.get(f"/api/v1/teacher/courses/{COURSE}/adaptive-overview", headers=teacher).json()["data"]
    learner = next(item for item in overview["students"] if item["id"] == "student")
    assert learner["pending_reassessment_count"] == 1 and not learner["needs_support"]
    gap = next(item for item in overview["gaps"] if item["knowledge_id"] == "adaptive-kp-1")
    assert gap["students"] == gap["pending_reassessment_students"] == 1
    with factory() as db:
        _follow_up_question(db, "follow-up-final-verification")
        _follow_up_attempt(db, "follow-up-final-verified", at - timedelta(minutes=30), True,
                           question="follow-up-final-verification")
        db.commit()
    follow_up = get_plan(client, student)["units"][0]["follow_up"]
    assert follow_up["state"] == "independently_checked" and follow_up["resolved_by"]["id"] == "follow-up-final-verified"


@pytest.mark.parametrize("spacing_seconds,expected", [
    (24 * 60 * 60 - 1, "awaiting_independent_check"), (24 * 60 * 60, "independently_checked"),
])
def test_follow_up_same_item_requires_full_24h_after_correction_even_when_posterior_retains_it(
    client, headers, factory, adaptive_course, monkeypatch, spacing_seconds, expected,
):
    corrected_at = datetime(2026, 11, 28, 9, tzinfo=timezone.utc)
    at = corrected_at + timedelta(days=1, hours=1)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    with factory() as db:
        _follow_up_attempt(db, "follow-up-boundary-failure", corrected_at - timedelta(hours=1), False)
        _follow_up_attempt(db, "follow-up-boundary-correction", corrected_at, True)
        _follow_up_attempt(db, "follow-up-boundary-check", corrected_at + timedelta(seconds=spacing_seconds), True)
        db.commit()
    unit = get_plan(client, headers())["units"][0]
    assert unit["ability"]["independent_observations"] == 2
    assert unit["follow_up"]["state"] == expected
    assert unit["follow_up"]["corrected_at"] == corrected_at.isoformat()
    if expected == "independently_checked":
        assert unit["follow_up"]["resolved_by"]["id"] == "follow-up-boundary-check"
    else:
        assert unit["follow_up"]["resolved_by"] is None


def test_follow_up_programming_identical_code_does_not_resolve_but_spaced_new_code_does(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    student = headers()
    with factory() as db:
        head = db.get(CourseEdition, EDITION)
        head.payload = {**head.payload, "resources": [dict(kind="problem", target_id="problem-001",
            knowledge_ids=["adaptive-kp-1"], visibility="student", source=SOURCE)]}
        db.get(Problem, "problem-001").updated_at = at - timedelta(days=4)
        for identifier, status, code_hash, stamp in [
            ("follow-up-code-error", "wrong_answer", "failed-code", at - timedelta(days=3)),
            ("follow-up-code-correction", "accepted", "corrected-code", at - timedelta(days=2)),
            ("follow-up-code-identical", "accepted", "corrected-code", at - timedelta(hours=1)),
        ]:
            db.add(Submission(id=identifier, user_id="student", problem_id="problem-001", code="test_mock code",
                code_hash=code_hash, judge_mode="judge0", status=status, pass_ratio=1 if status == "accepted" else 0,
                created_at=stamp))
        db.commit()
    unit = get_plan(client, student)["units"][0]
    assert unit["follow_up"]["state"] == "awaiting_independent_check"
    assert unit["ability"]["independent_observations"] == 2
    with factory() as db:
        db.add(Submission(id="follow-up-code-independent", user_id="student", problem_id="problem-001",
            code="test_mock independent code", code_hash="fresh-code", judge_mode="judge0", status="accepted",
            pass_ratio=1, created_at=at - timedelta(minutes=30)))
        db.commit()
    unit = get_plan(client, student)["units"][0]
    assert unit["follow_up"]["state"] == "independently_checked"
    assert unit["follow_up"]["resolved_by"]["kind"] == "programming"
    assert unit["follow_up"]["resolved_by"]["id"] == "follow-up-code-independent"


def test_follow_up_independent_success_can_clear_attention_despite_low_estimate(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    with factory() as db:
        # Several independent low-difficulty failures keep the posterior low;
        # the follow-up projection still follows public events, not a cutoff.
        for index in range(8):
            qid = f"follow-up-low-{index}"
            _follow_up_question(db, qid)
            question = db.get(ObjectiveQuestion, qid)
            question.question_type = "fill_blank"
            question.content = dict(kind="fill_blank", title="test_mock low difficulty", prompt="test_mock",
                blanks=[dict(accepted_answers=["test_mock"])], knowledge_ids=["adaptive-kp-1"],
                section_id="adaptive-section-1", difficulty=1, explanation="test_mock")
            _follow_up_attempt(db, f"follow-up-low-error-{index}", at - timedelta(hours=3), False, question=qid)
            _follow_up_attempt(db, f"follow-up-low-correction-{index}", at - timedelta(hours=2), True, question=qid)
        _follow_up_question(db, "follow-up-low-new-check")
        _follow_up_attempt(db, "follow-up-low-independent", at - timedelta(hours=1), True,
                           question="follow-up-low-new-check")
        db.commit()
    student, teacher = headers(), headers("teacher")
    unit = get_plan(client, student)["units"][0]
    assert unit["ability"]["estimate"] < 0.3
    assert unit["follow_up"]["state"] == "independently_checked"
    overview = client.get(f"/api/v1/teacher/courses/{COURSE}/adaptive-overview", headers=teacher).json()["data"]
    learner = next(item for item in overview["students"] if item["id"] == "student")
    assert not learner["needs_attention"] and learner["pending_reassessment_count"] == 0


def test_follow_up_rechecks_expired_independent_evidence_without_relocking_historical_progress(
    client, headers, factory, adaptive_course, monkeypatch,
):
    at = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    student = headers()
    with factory() as db:
        _follow_up_attempt(db, "follow-up-expiry-error", at - timedelta(days=3), False)
        _follow_up_attempt(db, "follow-up-expiry-correction", at - timedelta(days=2), True)
        _follow_up_attempt(db, "follow-up-expiry-check", at - timedelta(days=1), True)
        db.commit()
    unit = get_plan(client, student)["units"][0]
    assert unit["follow_up"]["state"] == "independently_checked" and unit["status"] == "completed"
    monkeypatch.setattr(adaptive_learning, "now", lambda: at + timedelta(days=181))
    unit = get_plan(client, student)["units"][0]
    assert unit["follow_up"]["state"] == "awaiting_independent_check" and unit["status"] == "completed"
    assert unit["follow_up"]["resolved_by"] is None and "过期" in unit["follow_up"]["reason"]
    assert unit["ability"]["estimate"] is None and unit["ability"]["independent_observations"] == 0


@pytest.fixture
def learner_profile_scope(factory, adaptive_course):
    """test_mock classes share one course but have different responsible teachers."""
    add_foreign_teacher(factory)
    with factory() as db:
        db.add(Course(id="profile-other-course", title="test_mock other course", description="test_mock"))
        db.flush()
        db.add_all([
            Classroom(id="profile-foreign", title="test_mock foreign", course_id=COURSE, teacher_id="teacher2"),
            Classroom(id="profile-duplicate", title="test_mock duplicate", course_id=COURSE, teacher_id="teacher"),
            Classroom(id="profile-empty", title="test_mock empty", course_id=COURSE, teacher_id="teacher"),
            Classroom(id="profile-other-course-class", title="test_mock other course", course_id="profile-other-course",
                      teacher_id="teacher"),
        ])
        db.flush()
        db.execute(delete(Enrollment).where(Enrollment.user_id == "student2", Enrollment.class_id == "class-demo"))
        db.add_all([Enrollment(user_id="student2", class_id="profile-foreign"),
                    Enrollment(user_id="student", class_id="profile-duplicate")])
        db.commit()


def test_teacher_learner_profile_matches_student_projection_and_reading_never_writes(
    client, headers, factory, learner_profile_scope, monkeypatch,
):
    at = now() + timedelta(minutes=1)
    monkeypatch.setattr(adaptive_learning, "now", lambda: at)
    student, teacher = headers(), headers("teacher")
    answer(client, student, correct=False, request="test_mock_profile_error")
    answer(client, student, request="test_mock_profile_correction")
    plan = save(client, student, get_plan(client, student)).json()["data"]
    before = counts(factory)
    with factory() as db:
        progress_count = db.scalar(select(func.count()).select_from(CourseLearningProgress))
        row = db.scalar(select(AdaptiveLearningPlan).where(AdaptiveLearningPlan.user_id == "student"))
        saved = (row.id, row.revision, row.mode, row.round, row.updated_at)
    endpoint = f"/api/v1/teacher/courses/{COURSE}/students/student/adaptive-plan"
    response = client.get(endpoint, headers=teacher, params=dict(class_id="class-demo", expected_edition_id=EDITION))
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    data = response.json()["data"]
    assert data["subject"]["id"] == "student" and data["subject"]["display_name"]
    assert data["class_id"] == "class-demo" and data["generated_at"] == at.isoformat()
    assert {key: value for key, value in data.items() if key not in {"subject", "class_id", "generated_at"}} == plan
    assert data["units"][0]["follow_up"]["state"] == "awaiting_independent_check"
    assert "PRIVATE_" not in response.text and "_retained_events" not in response.text
    unfiltered = client.get(endpoint, headers=teacher).json()["data"]
    assert unfiltered["class_id"] is None and unfiltered["subject"] == data["subject"]
    assert counts(factory) == before
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CourseLearningProgress)) == progress_count
        row = db.get(AdaptiveLearningPlan, saved[0])
        assert (row.id, row.revision, row.mode, row.round, row.updated_at) == saved
    assert client.put(endpoint, headers=teacher, json={}).status_code == 405
    assert client.put(ROOT, headers=teacher, json=dict(edition_id=EDITION, revision=plan["revision"],
        mode="spiral", preferred_level="auto")).status_code == 403


def test_teacher_learner_profile_authorizes_subject_and_class_before_version_check(
    client, headers, learner_profile_scope,
):
    endpoint = f"/api/v1/teacher/courses/{COURSE}/students/{{}}/adaptive-plan"
    teacher = headers("teacher")
    for subject, classroom in [
        ("student2", None), ("missing", None), ("teacher", None),
        ("student", "profile-foreign"), ("student", "profile-empty"),
        ("student", "profile-other-course-class"), ("student2", "class-demo"),
    ]:
        params = dict(expected_edition_id="stale")
        if classroom is not None:
            params["class_id"] = classroom
        assert client.get(endpoint.format(subject), headers=teacher, params=params).status_code == 404
    assert client.get(endpoint.format("student"), headers=teacher,
        params=dict(expected_edition_id="stale")).status_code == 409
    assert client.get(endpoint.format("student"), headers=headers()).status_code == 403
    assert client.get(endpoint.format("student")).status_code == 401
    for actor in ("teacher2", "admin"):
        response = client.get(endpoint.format("student2"), headers=headers(actor),
            params=dict(class_id="profile-foreign", expected_edition_id=EDITION))
        assert response.status_code == 200 and response.json()["data"]["subject"]["id"] == "student2"
    assert client.get(endpoint.format("student"), headers=headers("teacher2")).status_code == 404


def test_teacher_learner_profile_handles_unpublished_course_without_creating_a_plan(
    client, headers, factory, learner_profile_scope,
):
    teacher = headers("teacher")
    with factory() as db:
        db.execute(delete(CoursePublication).where(CoursePublication.course_id == COURSE))
        db.commit()
    before = counts(factory)
    endpoint = f"/api/v1/teacher/courses/{COURSE}/students/student/adaptive-plan"
    response = client.get(endpoint, headers=teacher, params=dict(class_id="class-demo"))
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["edition_id"] is None and data["units"] == [] and data["subject"]["id"] == "student"
    assert data["learning_contract"]["course_goal_attainment"] == "not_evaluated"
    assert client.get(endpoint, headers=teacher, params=dict(expected_edition_id=EDITION)).status_code == 409
    assert counts(factory) == before


def test_adaptive_teacher_overview_preserves_class_and_edition_navigation_context(
    client, headers, learner_profile_scope,
):
    endpoint = f"/api/v1/teacher/courses/{COURSE}/adaptive-overview"
    teacher = headers("teacher")
    result = client.get(endpoint, headers=teacher,
        params=dict(class_id="class-demo", expected_edition_id=EDITION))
    assert result.status_code == 200
    data = result.json()["data"]
    assert data["class_id"] == "class-demo" and data["edition_id"] == EDITION
    assert [row["id"] for row in data["students"]] == ["student"]
    link = parse_qs(urlsplit(data["students"][0]["detail_href"]).query)
    assert link == dict(course=[COURSE], student=["student"], edition=[EDITION], **{"class": ["class-demo"]})
    all_own = client.get(endpoint, headers=teacher).json()["data"]
    assert all_own["class_id"] is None and all_own["summary"]["students"] == 1
    assert client.get(endpoint, headers=teacher, params=dict(expected_edition_id="stale")).status_code == 409
    assert client.get(endpoint, headers=teacher,
        params=dict(class_id="profile-foreign", expected_edition_id="stale")).status_code == 404
    empty = client.get(endpoint, headers=teacher, params=dict(class_id="profile-empty")).json()["data"]
    assert empty["class_id"] == "profile-empty" and empty["students"] == []
