"""Persisted assessment pipeline + test_mock Judge0/LLM. Never developer data."""

import json
from datetime import timedelta
import pytest
from sqlalchemy import select, func
from app.config import Settings
from app.models import (
    Classroom,
    Enrollment,
    LearningPath,
    MasteryEvidence,
    Resource,
    TeachingDecision,
    TestCase as Case,
    TestResult as Result,
    User,
    now,
)
from app.adapters.llm import LLMUnavailable
from app.services import teaching
from app.services.teaching_context import assemble
from app.services.teaching_contract import DecisionRequest
from .test_path_regressions import factory as chain_factory, request_path, assess
from .test_tutor_contract import business_snapshot

factory = chain_factory
pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("legacy_learning")]


@pytest.fixture(autouse=True)
def enrolled(factory):
    with factory() as db:
        db.add(Classroom(id="class", title="test_mock", teacher_id="student", course_id="course-c"))
        db.flush()
        db.add_all([Enrollment(user_id=u, class_id="class") for u in ("student", "student2")])
        db.add(Resource(id="card-a", knowledge_id="a", title="变量知识卡", content="变量与表达式基础讲解。"))
        db.commit()


def valid(context):
    evidence = [r["id"] for a in context["recent_assessments"] for r in a["public_results"]]
    candidate = next(c for c in context["candidates"] if c["kind"] in {"exercise", "diagnostic"})
    return dict(
        version="teaching-decision.v1",
        status="supported" if evidence else "insufficient_evidence",
        difficulty=None,
        evidence_ids=evidence[:1],
        knowledge_ids=candidate["knowledge_ids"],
        help=dict(needed=True, method="diagnostic_prompt", hint_level=1, reason="先取得可核对的证据"),
        next_action=dict(intent=candidate["allowed_intents"][0], candidate_id=candidate["id"], reason="建议尝试此题"),
        path_adjustment=dict(recommended=False, reason="先验证当前假设"),
        rationale="仅提出下一步建议。",
        course_citations=[],
    )


def model(monkeypatch, transform=None):
    calls = []
    monkeypatch.setattr(
        teaching,
        "get_settings",
        lambda: Settings(llm_base_url="https://test.invalid", llm_model="test_mock", llm_api_key="test_mock"),
    )

    def complete(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        calls.append(context)
        output = valid(context)
        if transform:
            output = transform(context, output)
        return output if isinstance(output, str) else json.dumps(output, ensure_ascii=False)

    monkeypatch.setattr(teaching, "complete", complete)
    return calls


def decide(client, h, **kwargs):
    r = client.post("/api/v1/teaching/decisions", headers=h, json={"problem_id": "problem-001", **kwargs})
    assert r.status_code == 202, r.text
    return client.get("/api/v1/teaching/decisions/" + r.json()["data"]["id"], headers=h).json()["data"]


def test_novice_full_pool_not_rule_shortlist_and_no_learning_writes(client, headers, factory, monkeypatch):
    h = headers()
    request_path(client, h)
    before = business_snapshot(factory)
    calls = model(monkeypatch)
    r = decide(client, h, current_code="CURRENT_CODE", intent="concept", question="解释表达式")
    assert r["status"] == "ready", r
    assert r["result"]["output"]["status"] == "insufficient_evidence"
    assert calls[0]["tutor"]["code"]["text"] == "CURRENT_CODE"
    assert calls[0]["student_question"] == "解释表达式"
    assert all(k["knowledge_status"] == "unobserved" for k in calls[0]["learner"]["knowledge"])
    targets = {c["target_id"] for c in calls[0]["candidates"]}
    assert {"problem-001", "problem-004", "card-a"} <= targets
    assert "problem-002" not in targets
    # A project on a root concept can supply its first teacher-reviewed evidence.
    root_project = next(c for c in calls[0]["candidates"] if c["target_id"] == "project-001")
    assert root_project["prerequisites"] == []
    assert r["path_proposal"]["applied"] is False
    assert business_snapshot(factory) == before
    again = decide(client, h, current_code="CURRENT_CODE", intent="concept", question="解释表达式")
    assert again["id"] == r["id"] and len(calls) == 1


def test_actual_assessment_chain_dedup_hidden_cases_and_state_invalidation(client, headers, factory, monkeypatch):
    h = headers()
    request_path(client, h)
    sub = assess(client, h, factory, code="unique-v1", passed=False)
    calls = model(monkeypatch)
    r = decide(client, h, submission_id=sub["id"])
    assert r["status"] == "ready", r
    context = calls[0]
    assert context["recent_assessments"][0]["mastery_evidence_id"]
    with factory() as db:
        hidden = set(db.scalars(select(Result.id).join(Case).where(Case.hidden.is_(True))))
    assert not any(x in json.dumps(context) for x in hidden)
    assert len(context["recent_assessments"][0]["public_results"]) == 1
    assert client.get("/api/v1/teaching/decisions/" + r["id"], headers=headers("student2")).status_code == 404
    assess(client, h, factory, code="unique-v2", passed=True)
    stale = client.get("/api/v1/teaching/decisions/" + r["id"], headers=h).json()["data"]
    assert stale["status"] == "stale" and stale["result"] is None
    # Same code remains one history version and one mastery contribution.
    assess(client, h, factory, code="unique-v2", passed=True)
    newer = decide(client, h, current_code="unique-v2")
    assert newer["status"] == "ready"
    assert len(calls[-1]["recent_assessments"]) == 2
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 2
        assert db.get(TeachingDecision, r["id"]).result is not None  # history retained


@pytest.mark.parametrize(
    "mutation",
    [
        lambda c, o: {**o, "score": 100},
        lambda c, o: {**o, "knowledge_ids": ["nonexistent"]},
        lambda c, o: {**o, "evidence_ids": ["other-student-evidence"]},
        lambda c, o: {**o, "next_action": {**o["next_action"], "candidate_id": "exercise:problem-003"}},
        lambda c, o: {**o, "difficulty": {"statement": "可能存在困难", "certainty": "hypothesis", "confidence": 2.0}},
        lambda c, o: {**o, "course_citations": [{"chunk_id": "invented", "quote": "这是一段不存在的教材原文"}]},
        lambda c, o: "not valid json",
    ],
)
def test_reject_illegal_outputs_without_any_business_writes(client, headers, factory, monkeypatch, mutation):
    h = headers()
    request_path(client, h)
    before = business_snapshot(factory)
    model(monkeypatch, mutation)
    result = decide(client, h)
    assert result["status"] == "fallback" and result["error_code"] == "invalid_model_output"
    assert result["result"]["mode"] == "planner" and result["result"]["output"] is None
    assert business_snapshot(factory) == before


def test_provider_failure_and_outdated_path(client, headers, factory, monkeypatch):
    h = headers()
    path = request_path(client, h)
    model(monkeypatch)

    def fail(*args, **kwargs):
        raise LLMUnavailable("test_mock timeout/auth failure")

    monkeypatch.setattr(teaching, "complete", fail)
    r = decide(client, h)
    assert r["status"] == "fallback" and r["error_code"] == "model_unavailable"
    stale = client.post(
        "/api/v1/teaching/decisions", headers=h, json={"problem_id": "problem-001", "expected_path_id": "old-version"}
    )
    assert stale.status_code == 409
    assert (
        client.post(
            "/api/v1/teaching/decisions", headers=h, json={"problem_id": "problem-001", "submission_id": "foreign"}
        ).status_code
        == 404
    )
    with factory() as db:
        db.query(Enrollment).delete()
        db.commit()
    assert client.post("/api/v1/teaching/decisions", headers=h, json={"problem_id": "problem-001"}).status_code == 404
    assert path["id"]


def test_state_changes_during_model_call_do_not_publish(client, headers, factory, monkeypatch):
    h = headers()
    request_path(client, h)

    def change(context, output):
        with factory() as db:
            p = db.scalar(select(LearningPath).where(LearningPath.active.is_(True)))
            p.max_load = 4
            db.commit()
        return output

    model(monkeypatch, change)
    r = decide(client, h)
    assert r["status"] == "stale" and r["result"] is None


def test_resources_checked_beyond_mapping_and_no_api_poll_inference(client, headers, factory, monkeypatch):
    h = headers()
    request_path(client, h)
    with factory() as db:
        db.query(Case).filter(Case.problem_id == "problem-001").delete()
        db.get(Resource, "card-a").content = " "
        db.commit()
        c = assemble(db, db.get(User, "student"), DecisionRequest(problem_id="problem-001"))
    assert "problem-001" not in {x["target_id"] for x in c["candidates"]}
    assert "card-a" not in {x["target_id"] for x in c["candidates"]}
    assert any(g["knowledge_id"] == "a" and g["kind"] == "usable_material" for g in c["verified_resource_gaps"])
    calls = model(monkeypatch)
    r = decide(client, h)
    for _ in range(3):
        client.get("/api/v1/teaching/decisions/" + r["id"], headers=h)
    assert len(calls) == 1


def test_interrupted_task_has_explicit_planner_fallback(client, headers, factory, monkeypatch):
    h = headers()
    request_path(client, h)
    with factory() as db:
        row = teaching.enqueue(db, db.get(User, "student"), DecisionRequest(problem_id="problem-001"))
        row.updated_at = now() - timedelta(minutes=4)
        row.status = "processing"
        db.commit()
    r = decide(client, h)
    assert r["status"] == "fallback" and r["error_code"] == "decision_interrupted"


def test_poll_recovers_crashed_background_task_without_another_model_call(client, headers, factory):
    h = headers()
    request_path(client, h)
    with factory() as db:
        row = teaching.enqueue(db, db.get(User, "student"), DecisionRequest(problem_id="problem-001"))
        row.updated_at = now() - timedelta(minutes=4)
        row.status = "processing"
        db.commit()
        id = row.id
    r = client.get(f"/api/v1/teaching/decisions/{id}", headers=h).json()["data"]
    assert r["status"] == "fallback" and r["error_code"] == "decision_interrupted"
    with factory() as db:
        assert db.get(TeachingDecision, id).status == "fallback"


def test_explicit_retry_preserves_failed_attempt_and_deduplicates_delivery(client, headers, factory, monkeypatch):
    h = headers()
    request_path(client, h)
    calls = model(monkeypatch, lambda c, o: "bad json")
    r = decide(client, h)
    assert r["status"] == "fallback"
    calls = model(monkeypatch)
    response = client.post(f"/api/v1/teaching/decisions/{r['id']}/retry", headers=h)
    assert response.status_code == 202
    response = client.get(f"/api/v1/teaching/decisions/{r['id']}", headers=h).json()["data"]
    assert response["status"] == "ready" and len(calls) == 1
    teaching.process(factory, r["id"])
    assert len(calls) == 1
    with factory() as db:
        row = db.get(TeachingDecision, r["id"])
        assert row.attempts[0]["error_code"] == "invalid_model_output"
        assert row.attempts[0]["result"]["mode"] == "planner"


def test_weak_prerequisite_vs_mastered_changes_legal_choices(client, headers, factory, monkeypatch):
    h, good = headers(), headers("student2")
    request_path(client, h)
    request_path(client, good)
    assess(client, h, factory, code="failed1", passed=False)
    assess(client, h, factory, code="failed2", passed=False)
    assess(client, good, factory, code="pass1", passed=True)
    assess(client, good, factory, problem="problem-004", code="pass2", passed=True)
    with factory() as db:
        bad = assemble(db, db.get(User, "student"), DecisionRequest(problem_id="problem-002"))
        ready = assemble(db, db.get(User, "student2"), DecisionRequest(problem_id="problem-001"))
    assert "problem-002" not in {c["target_id"] for c in bad["candidates"]}
    assert any(c["knowledge_id"] == "b" and "problem-002" in c["problem_ids"] for c in bad["candidate_constraints"])
    assert not any(g["knowledge_id"] == "b" and g["kind"] == "usable_exercise" for g in bad["verified_resource_gaps"])
    assert "problem-002" in {c["target_id"] for c in ready["candidates"]}
    assert next(k for k in bad["learner"]["knowledge"] if k["id"] == "a")["knowledge_status"] == "weak"
    assert next(k for k in ready["learner"]["knowledge"] if k["id"] == "a")["knowledge_status"] == "proficient"


def test_missing_actual_resources_allows_teacher_request_without_invented_task(client, headers, factory, monkeypatch):
    h = headers()
    request_path(client, h)
    with factory() as db:
        db.query(Case).delete()
        db.get(Resource, "card-a").content = ""
        db.commit()
    model(monkeypatch)

    def missing(*args, **kwargs):
        return json.dumps(
            dict(
                version="teaching-decision.v1",
                status="insufficient_evidence",
                difficulty=None,
                evidence_ids=[],
                knowledge_ids=["a"],
                help=dict(needed=False, method="none", hint_level=0, reason="缺少可验证的资源"),
                next_action=dict(intent="ask_teacher", candidate_id=None, reason="请教师补充实际练习"),
                path_adjustment=dict(recommended=False, reason="保持正式路径"),
                rationale="没有可用练习和知识卡，不能虚构任务。",
                course_citations=[],
            )
        )

    monkeypatch.setattr(teaching, "complete", missing)
    r = decide(client, h)
    assert r["status"] == "ready" and r["result"]["next_candidate"] is None
    assert any(g["kind"] == "usable_exercise" for g in r["result"]["resource_gaps"])


def test_retrieved_material_is_real_and_withdrawal_invalidates_advice(client, headers, factory, monkeypatch):
    from app.adapters.embedding import space
    from app.config import get_settings
    from app.models import CourseDocument, DocumentChunk
    from app.services.materials import Retrieval, Source

    h = headers()
    request_path(client, h)
    content = "使用变量表示读入的整数，再根据题目要求选择表达式中的运算符。"
    with factory() as db:
        db.add(
            CourseDocument(
                id="doc",
                course_id="course-c",
                owner_id="student",
                filename="test_mock.txt",
                content_hash="d" * 64,
                original=content.encode(),
                status="indexed",
                published=True,
                knowledge_ids=["a"],
                embedding_space=space(get_settings()),
            )
        )
        db.flush()
        db.add(DocumentChunk(id="chunk", document_id="doc", position=0, locator="第1段", content=content, vector=[1.0]))
        db.commit()

    def retrieve(db, user, **kwargs):
        doc = db.get(CourseDocument, "doc")
        return Retrieval(
            status="available",
            message="test_mock 检索依据",
            sources=[
                Source(
                    chunk_id="chunk",
                    document_id="doc",
                    document_name=doc.filename,
                    course_id="course-c",
                    page=None,
                    chapter="",
                    locator="第1段",
                    excerpt=content,
                    similarity=1.0,
                    document_revision=doc.updated_at.isoformat(),
                )
            ],
        )

    monkeypatch.setattr(teaching, "retrieve", retrieve)

    def choose_material(context, output):
        item = next(c for c in context["candidates"] if c["kind"] == "material")
        output["next_action"] = dict(intent="review", candidate_id=item["id"], reason="先阅读检索到的课程依据")
        output["course_citations"] = [dict(chunk_id="chunk", quote=content)]
        return output

    model(monkeypatch, choose_material)
    r = decide(client, h)
    assert r["status"] == "ready", r
    assert r["result"]["next_candidate"]["target_id"] == "chunk"
    assert r["result"]["course_citations"][0]["quote"] == content
    with factory() as db:
        db.get(CourseDocument, "doc").published = False
        db.commit()
    expired = client.get(f"/api/v1/teaching/decisions/{r['id']}", headers=h).json()["data"]
    assert expired["status"] == "stale" and expired["result"] is None


def test_additive_migration_preserves_existing_records(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import inspect, text
    from app.config import get_settings
    from app.db import make_engine

    url = "sqlite:///" + str(tmp_path / "migration.db")
    monkeypatch.setenv("DATABASE_URL", url)
    get_settings.cache_clear()
    config = Config("alembic.ini")
    command.upgrade(config, "0003")
    engine = make_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id,username,display_name,password_hash,role,created_at,updated_at) "
                "VALUES ('retained','retained','test_mock','test_mock','student',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)"
            )
        )
    command.upgrade(config, "head")
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT username FROM users WHERE id='retained'")) == "retained"
        from app.schema_readiness import expected_heads

        assert conn.scalar(text("SELECT version_num FROM alembic_version")) == expected_heads()[0]
        assert {"teaching_activities", "teaching_activity_steps"} <= set(inspect(conn).get_table_names())
        assert "teaching_decisions" in inspect(conn).get_table_names()
        assert conn.scalar(text("SELECT COUNT(*) FROM teaching_decisions")) == 0
    engine.dispose()
