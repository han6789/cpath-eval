"""Formative activity acceptance: isolated SQL + explicitly test_mock Judge0/model."""

import json
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import func, select

from app.models import (
    ChatMessage,
    MasteryEvidence,
    ProblemKnowledge,
    TeachingActivity,
    TeachingStep,
)
from app.services import teaching_context
from app.services.teaching_contract import DecisionRequest
from app.services.judging import process_one
from .test_api import TestJudge
from .test_path_regressions import assess, request_path
from .test_tutor_contract import business_snapshot, enable_model, output, response
from .test_tutor_contract import factory as factory  # noqa: F401 -- isolated chain DB
from .test_workbench_tutor import read_context

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("legacy_learning")]


@pytest.fixture(autouse=True)
def valid_isolated_goal(client, headers):
    # This fixture's graph is a→b→c, not the production kp-* catalog.
    request_path(client, headers())


def request(client, h, *, activity=None, **kwargs):
    body = dict(
        problem_id="problem-001",
        current_code="wrong-code",
        message="请帮助我定位错误",
        hint_level=2,
        guided=True,
        request_id=uuid4().hex,
    )
    if activity:
        body.update(
            activity_id=activity["id"],
            activity_revision=activity["revision"],
            session_id=activity["session_id"],
            teaching_action="answer",
        )
    body.update(kwargs)
    return client.post("/api/v1/chat", headers=h, json=body)


def model_output(c, **changes):
    evidence = (
        [r.id for r in c.assessment.public_results]
        if c.assessment and (c.assessment.applicability == "current")
        else []
    )
    data = output(
        "unused",
        hypotheses=[],
        status="insufficient_evidence",
        suggested_actions=[],
        feedback={"level": 2, "text": "先跟踪输入值进入计算和输出的过程。"},
    )
    data["guidance"] = dict(
        version="guided-step.v1",
        strategy="guided_question",
        strategy_reason="公开结果与预期不同，先检验计算过程。",
        error_kind="logic" if evidence else "unknown",
        evidence_ids=evidence,
        knowledge_ids=[c.problem.knowledge_ids[0]],
        understanding="not_checked",
        check_reason="尚未获得学生对程序过程的回答。",
        answer_quote=None,
        question="输入7和8时，你认为变量和输出应该如何变化？",
        next_action="answer",
        resource_ids=[],
        transfer_problem_id=None,
    )
    data["guidance"].update(changes)
    return data


def install(monkeypatch, answers=None, captured=None):
    def respond(url, body):
        c = read_context(body)
        if captured is not None:
            captured.append(c)
        data = model_output(c, **(answers.pop(0) if answers else {}))
        return response(url, json.dumps(data, ensure_ascii=False))

    enable_model(monkeypatch, respond)


def test_first_compilation_error_can_choose_direct_explanation(client, headers, factory, monkeypatch):
    h = headers()
    s = client.post("/api/v1/submissions", headers=h, json={"problem_id": "problem-001", "code": "wrong-code"}).json()[
        "data"
    ]["id"]
    assert process_one(factory, TestJudge(False, "Compilation Error"))
    before = business_snapshot(factory)
    seen = []
    install(
        monkeypatch,
        [dict(strategy="direct_explanation", error_kind="compile", question=None, next_action="revise_code")],
        seen,
    )
    r = request(client, h, focus="submission", analysis_submission_id=s)
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert data["mode"] == "llm"
    assert data["evidence"]["activity"]["state"]["strategy"] == "direct_explanation"
    assert seen[0].assessment.public_results[0].compile_error == "main.c:2: error: expected ;"
    assert business_snapshot(factory) == before


def test_guided_answer_changed_explanation_assisted_pass_and_independent_transfer(
    client,
    headers,
    factory,
    monkeypatch,
):
    h = headers()
    assess(client, h, factory, code="wrong-code", passed=False)
    before = business_snapshot(factory)
    seen = []
    answer = "输入7和8应分别保存到变量，再把相加结果15输出，之前只输出了第一个变量。"
    install(
        monkeypatch,
        [
            {},
            dict(
                strategy="graded_hint",
                strategy_reason="学生尚不理解，改用逐步跟踪而非重复原提示。",
                question="把7放进a、8放进b后，a+b和单独a分别是多少？",
            ),
            dict(
                strategy="understanding_check",
                understanding="understood",
                answer_quote="相加结果15",
                check_reason="学生正确区分了变量值和算术表达式结果。",
                question=None,
                next_action="revise_code",
            ),
        ],
        seen,
    )
    first = request(client, h).json()["data"]
    a = first["evidence"]["activity"]
    assert a["state"]["question"] and a["state"]["understanding"] == "not_checked"
    second = request(client, h, activity=a, teaching_action="hint", message="我还是不理解，请换一种讲法").json()["data"]
    a = second["evidence"]["activity"]
    assert a["state"]["strategy"] == "graded_hint"
    third = request(client, h, activity=a, message=answer)
    assert third.status_code == 200, third.text
    a = third.json()["data"]["evidence"]["activity"]
    assert a["state"]["understanding"] == "understood" and a["status"] == "active"
    assert seen[2].guidance["activity_history"][-1]["student"] == "我还是不理解，请换一种讲法"
    assert business_snapshot(factory) == before  # Three model turns do not change any official evidence.

    result = assess(client, h, factory, code="corrected-code", passed=True)
    assert result["feedback"]["assistance"]["recorded"]
    a = client.get("/api/v1/teaching/activities/" + a["id"], headers=h).json()["data"]
    assert a["status"] == "resolved" and not a["state"]["question"]
    assert a["state"]["independent_transfer"]["status"] == "not_checked"
    assert a["state"]["assessment_followups"][-1]["code_hash"] != a["code_hash"]
    context = None
    with factory() as db:
        from app.models import User

        context = teaching_context.assemble(db, db.get(User, "student"), DecisionRequest(problem_id="problem-001"))
    assert context["teaching_activities"][0]["understanding"] == "understood"
    assert context["recent_assessments"][0]["assistance"]["recorded"]

    # Resolving the same activity does not ask another question or call the model.
    repeat = request(client, h, activity=a, teaching_action="hint", message="下一步呢")
    assert repeat.status_code == 200 and len(seen) == 3
    assert repeat.json()["data"]["evidence"]["activity"]["status"] == "resolved"

    transfer = client.post(
        f"/api/v1/teaching/activities/{a['id']}/transfer",
        headers=h,
        json={"problem_id": "problem-004", "revision": a["revision"]},
    )
    assert transfer.status_code == 200, transfer.text
    assert transfer.json()["data"]["state"]["independent_transfer"]["status"] == "pending"
    other = assess(client, h, factory, problem="problem-004", code="new-independent-code", passed=True)
    a = client.get("/api/v1/teaching/activities/" + a["id"], headers=h).json()["data"]
    assert a["state"]["independent_transfer"]["status"] == "passed"
    assert a["state"]["independent_transfer"]["submission_id"] == other["id"]
    assert len(seen) == 3  # Objective result attachment invokes no additional model.


def test_identical_error_event_and_network_retry_are_idempotent(client, headers, factory, monkeypatch):
    h = headers()
    seen = []
    install(monkeypatch, captured=seen)
    rid = uuid4().hex
    a = request(client, h, request_id=rid)
    b = request(client, h, request_id=rid)
    c = request(client, h)  # New request ID, identical code/error event.
    assert a.status_code == b.status_code == c.status_code == 200
    assert a.json()["data"] == b.json()["data"] == c.json()["data"]
    assert len(seen) == 1
    assert request(client, h, request_id=rid, message="changed").status_code == 409
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(TeachingActivity)) == 1
        assert db.scalar(select(func.count()).select_from(TeachingStep)) == 1
        assert db.scalar(select(func.count()).select_from(ChatMessage)) == 2
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0


@pytest.mark.parametrize(
    "invalid",
    [
        "missing",
        "foreign_evidence",
        "unknown_knowledge",
        "fake_resource",
        "fake_transfer",
        "claim_understood_without_answer",
        "unquoted_answer",
        "invalid_json",
        "timeout",
        "level",
        "question_code",
    ],
)
def test_invalid_model_output_is_explicit_fallback_not_understanding_or_mastery(
    client,
    headers,
    factory,
    monkeypatch,
    invalid,
):
    h = headers()
    before = business_snapshot(factory)

    def respond(url, body):
        if invalid == "timeout":
            raise httpx.ReadTimeout("test_mock timeout")
        if invalid == "invalid_json":
            return response(url, "not-json")
        c = read_context(body)
        data = model_output(c)
        g = data["guidance"]
        if invalid == "missing":
            del data["guidance"]
        elif invalid == "foreign_evidence":
            g["evidence_ids"] = ["other-students-evidence"]
        elif invalid == "unknown_knowledge":
            g["knowledge_ids"] = ["fictional-knowledge"]
        elif invalid == "fake_resource":
            g.update(strategy="targeted_review", resource_ids=["fictional-material"])
        elif invalid == "fake_transfer":
            g.update(next_action="transfer", question=None, transfer_problem_id="fictional-problem")
        elif invalid in {"claim_understood_without_answer", "unquoted_answer"}:
            g.update(understanding="understood", answer_quote="不存在的学生回答")
        elif invalid == "level":
            data["feedback"]["level"] = 3
        elif invalid == "question_code":
            data["feedback"]["level"] = 1
            g["question"] = "请抄写 ```int main(){return 0;}``` 后再回答。"
        return response(url, json.dumps(data))

    enable_model(monkeypatch, respond)
    r = request(client, h)
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert data["mode"] == "rules" and data["warning"]
    assert data["evidence"]["activity"]["state"]["understanding"] == "not_checked"
    assert business_snapshot(factory) == before


def test_ownership_code_revision_and_activity_revision_rejected(client, headers, monkeypatch):
    h = headers()
    install(monkeypatch)
    a = request(client, h).json()["data"]["evidence"]["activity"]
    assert request(client, headers("student2"), activity=a).status_code == 404
    assert client.get("/api/v1/teaching/activities/" + a["id"], headers=headers("student2")).status_code == 404
    assert request(client, h, activity=a, current_code="changed-code").status_code == 409
    assert request(client, h, activity=a, activity_revision=0).status_code == 409
    new = request(client, h, current_code="changed-code").json()["data"]["evidence"]["activity"]
    assert new["id"] != a["id"]


def test_no_materials_and_no_related_transfer_problem_are_honest(client, headers, factory, monkeypatch):
    h = headers()
    with factory() as db:
        for m in db.scalars(select(ProblemKnowledge).where(ProblemKnowledge.problem_id == "problem-004")):
            db.delete(m)
        db.commit()
    install(monkeypatch)
    data = request(client, h).json()["data"]
    assert data["evidence"]["course_materials"]["status"] == "insufficient"
    assert data["evidence"]["course_citations"] == []
    assert data["evidence"]["activity"]["resource_gaps"]
    assert data["evidence"]["activity"]["transfer_options"] == []


def test_concurrent_state_change_discards_model_result_and_releases_own_step(client, headers, factory, monkeypatch):
    h = headers()

    def respond(url, body):
        c = read_context(body)
        with factory() as db:
            a = db.get(TeachingActivity, c.guidance["activity_id"])
            a.revision += 1
            a.busy_until = None
            db.commit()
        return response(url, json.dumps(model_output(c)))

    enable_model(monkeypatch, respond)
    result = request(client, h)
    assert result.status_code == 409
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(ChatMessage)) == 0
        assert db.scalar(select(TeachingStep)).status == "interrupted"
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0


def test_transfer_never_bypasses_true_prerequisites(client, headers, factory, monkeypatch):
    h = headers()
    with factory() as db:
        db.add(ProblemKnowledge(problem_id="problem-004", knowledge_id="c"))
        db.commit()
    install(monkeypatch)
    a = request(client, h).json()["data"]["evidence"]["activity"]
    assert a["transfer_options"] and not a["transfer_options"][0]["ready"]
    r = client.post(
        f"/api/v1/teaching/activities/{a['id']}/transfer",
        headers=h,
        json={"problem_id": "problem-004", "revision": a["revision"]},
    )
    assert r.status_code == 409


def test_duplicate_formal_code_does_not_start_another_error_activity(client, headers, factory, monkeypatch):
    h = headers()
    assess(client, h, factory, code="wrong-code", passed=False)
    seen = []
    install(monkeypatch, captured=seen)
    first = request(client, h).json()["data"]
    repeated = assess(client, h, factory, code="wrong-code", passed=False)
    assert not repeated["feedback"]["mastery_updated"]
    second = request(client, h).json()["data"]
    assert second["evidence"]["activity"]["id"] == first["evidence"]["activity"]["id"]
    assert len(seen) == 1


def test_provider_schema_repair_is_bounded_and_still_validates_references(client, headers, monkeypatch):
    h, seen = headers(), []

    def respond(url, body):
        c = read_context(body)
        seen.append(body)
        data = model_output(c)
        if len(seen) == 1:
            data["feedback"]["text_note"] = "test_mock unexpected field"
        return response(url, json.dumps(data))

    enable_model(monkeypatch, respond)
    data = request(client, h).json()["data"]
    assert data["mode"] == "llm" and data["evidence"]["model_attempts"] == 2
    assert len(seen) == 2 and "text_note" in seen[-1]["messages"][-1]["content"]
    assert data["evidence"]["activity"]["state"]["understanding"] == "not_checked"


def test_full_code_proposal_cannot_understate_the_recorded_help_level(client, headers, monkeypatch):
    h = headers()
    def respond(url, body):
        c = read_context(body)
        data = model_output(c)
        data["feedback"]["level"] = 1
        data["code_edit"] = dict(base_code_hash=c.code.sha256, proposed_code=c.code.text + "\n// test_mock proposal",
                                 explanation="示例方案必须记为完整提示。")
        return response(url, json.dumps(data))
    enable_model(monkeypatch, respond)
    data = request(client, h, hint_level=3).json()["data"]
    assert data["mode"] == "rules"
    assert data["evidence"]["model_error"]["code"] == "invalid_code_edit_base_or_level"


def test_inflight_duplicate_cannot_interrupt_the_original_request(client, headers, factory, monkeypatch):
    h = headers()

    def respond(url, body):
        c = read_context(body)
        assert request(client, h).status_code == 409
        with factory() as db:
            assert db.scalar(select(TeachingStep)).status == "processing"
        return response(url, json.dumps(model_output(c)))

    enable_model(monkeypatch, respond)
    assert request(client, h).json()["data"]["mode"] == "llm"


def test_followup_answer_keeps_verified_self_test_context_without_trusting_client_results(
    client,
    headers,
    factory,
    monkeypatch,
):
    from app.main import app
    from app.services.execution import get_judge
    from .test_execution import SelfJudge, run

    h, seen = headers(), []
    app.dependency_overrides[get_judge] = lambda: SelfJudge("Compilation Error")
    code = "int main(void){return 0;}"
    receipt = run(client, h, code=code).json()["data"]["analysis_receipt"]

    def respond(url, body):
        c = read_context(body)
        seen.append(c)
        assert c.self_test and c.self_test.status == "Compilation Error"
        data = model_output(c, error_kind="compile", evidence_ids=[c.self_test.run_id])
        return response(url, json.dumps(data))

    enable_model(monkeypatch, respond)
    before = business_snapshot(factory)
    a = request(client, h, current_code=code, focus="self_test", self_test_receipt=receipt).json()["data"]["evidence"][
        "activity"
    ]
    r = request(client, h, current_code=code, activity=a, message="我还不理解编译器说的这个语法问题")
    assert r.status_code == 200, r.text
    assert r.json()["data"]["mode"] == "llm"
    assert len(seen) == 2 and seen[0].self_test.run_id == seen[1].self_test.run_id
    assert business_snapshot(factory) == before
