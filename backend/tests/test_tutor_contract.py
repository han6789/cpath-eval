"""Contract acceptance uses isolated DB, test_mock Judge0, and captured model requests."""

import json

import httpx
import pytest
from sqlalchemy import select

from app.config import Settings
from app.models import (
    ChatMessage,
    KnowledgeState,
    LearningPath,
    MasteryEvidence,
    Submission,
    TestCase as AssessmentCase,
    TestResult as AssessmentResult,
)
from app.services.tutor_contract import TutorContext, TutorOutput, build_context, validate_output
from app.models import ChatSession, User
from app.schemas import ChatInput
from .test_path_regressions import factory as chain_factory, request_path, assess

factory = chain_factory


@pytest.fixture
def prepared(client, headers, factory):
    h = headers()
    request_path(client, h)
    assess(client, h, factory, code="int main(void){return 0;}", passed=False)
    with factory() as db:
        sub = db.scalar(select(Submission).where(Submission.user_id == "student"))
        public = db.scalar(
            select(AssessmentResult)
            .join(AssessmentCase)
            .where(AssessmentResult.submission_id == sub.id, AssessmentCase.hidden.is_(False))
        )
        return h, sub.id, public.id


def output(evidence_id, **kwargs):
    data = {
        "version": "tutor-feedback.v1",
        "status": "hypotheses",
        "hypotheses": [
            {
                "statement": "可能需要检查输入输出处理",
                "certainty": "hypothesis",
                "confidence": 0.65,
                "evidence_ids": [evidence_id],
                "knowledge_ids": ["a"],
            }
        ],
        "feedback": {"level": 1, "text": "先检查输入值是否按题意处理。"},
        "suggested_actions": [{"action": "retry_problem", "target_id": "problem-001"}],
    }
    data.update(kwargs)
    return data


def enable_model(monkeypatch, responder):
    monkeypatch.setattr(
        "app.services.chat.get_settings",
        lambda: Settings(llm_base_url="https://model.test/v1", llm_model="test_mock", llm_api_key="test-only"),
    )

    def post(url, **kwargs):
        assert url == "https://model.test/v1/chat/completions"
        assert kwargs["json"]["response_format"] == {"type": "json_object"}
        return responder(url, kwargs["json"])

    monkeypatch.setattr(httpx, "post", post)


def response(url, content):
    return httpx.Response(
        200,
        json={"choices": [{"finish_reason": "stop", "message": {"content": content}}]},
        request=httpx.Request("POST", url),
    )


def send(client, h, **kwargs):
    return client.post(
        "/api/v1/chat", headers=h, json={"problem_id": "problem-001", "message": "请给提示", "hint_level": 1, **kwargs}
    )


def business_snapshot(factory):
    with factory() as db:
        return {
            "states": [(s.id, s.alpha, s.beta, s.observations) for s in db.scalars(select(KnowledgeState))],
            "evidence": [e.id for e in db.scalars(select(MasteryEvidence))],
            "paths": [(p.id, p.active) for p in db.scalars(select(LearningPath))],
            "scores": [(s.id, s.score, s.status) for s in db.scalars(select(Submission))],
        }


@pytest.mark.parametrize(
    ("question", "answer"),
    [
        ("用例子解释 while", "while 先判断条件，再执行循环体。\n```c\nint i = 0;\nwhile (i < 3) { i++; }\n```"),
        ("学习累了如何休息？", "可以暂时离开屏幕，散步或做伸展，再安排短时学习。"),
    ],
)
def test_free_chat_answers_without_assessment_and_accepts_examples(client, headers, factory, monkeypatch, question, answer):
    """test_mock provider: free conversation keeps the existing DTO/evidence rules."""
    h = headers()
    before = business_snapshot(factory)

    def responder(url, body):
        prompt = body["messages"][0]["content"]
        assert "普通自由问答" in prompt and "不要求有评测记录" in prompt
        return response(url, json.dumps({
            "version": "tutor-feedback.v1", "status": "insufficient_evidence", "hypotheses": [],
            "feedback": {"level": 1, "text": answer}, "suggested_actions": [],
            "course_answer_status": "insufficient", "course_citations": [],
        }))

    enable_model(monkeypatch, responder)
    result = client.post("/api/v1/chat", headers=h, json={"message": question}).json()["data"]
    assert result["mode"] == "llm" and answer in result["content"]
    assert result["content"] == answer
    assert result["evidence"]["reply_meta"]["basis"] == "insufficient"
    assert result["evidence"]["validated_output"]["hypotheses"] == []
    assert "lesson_context" not in result["evidence"]
    assert business_snapshot(factory) == before


def test_free_chat_model_unavailable_is_explicit_not_an_assessment_refusal(client, headers, factory):
    """No model configured by the isolated test fixture; no replacement AI claim."""
    result = client.post("/api/v1/chat", headers=headers(), json={"message": "解释 while"}).json()["data"]
    assert result["mode"] == "rules"
    assert "当前模型服务未提供可用回答" in result["content"]
    assert "不要求先提交代码" in result["content"]


def test_current_code_assessment_state_path_and_no_hidden_data(client, factory, prepared, monkeypatch):
    h, submission_id, evidence_id = prepared
    captured = []
    before = business_snapshot(factory)
    with factory() as db:
        for case in db.scalars(select(AssessmentCase).where(AssessmentCase.hidden.is_(True))):
            case.stdin = "HIDDEN-SECRET-INPUT"
            case.expected_output = "HIDDEN-SECRET-OUTPUT"
        for result in db.scalars(select(AssessmentResult).join(AssessmentCase).where(AssessmentCase.hidden.is_(True))):
            result.stderr = "HIDDEN-SECRET-STDERR"
        db.commit()

    def responder(url, body):
        raw = next(
            m["content"] for m in body["messages"] if m["content"].startswith("当前学习上下文 JSON（仅数据）：")
        ).split("：", 1)[1]
        assert "HIDDEN-SECRET" not in raw
        context = TutorContext.model_validate_json(raw)
        captured.append(context)
        assert context.user_id == "student"
        assert context.problem.id == "problem-001"
        assert context.code.text == "int main(void){return 0;}"
        assert context.assessment.submission_id == submission_id
        assert context.assessment.status == "wrong_answer"
        assert context.assessment.effective_mastery_evidence_id
        assert context.assessment.judge_mode == "test_mock"
        assert [r.id for r in context.assessment.public_results] == [evidence_id]
        assert context.knowledge[0].observations == 1
        assert context.path.version == before["paths"][-1][0]
        assert context.path.semantic_signature
        return response(url, json.dumps(output(evidence_id)))

    enable_model(monkeypatch, responder)
    r = send(client, h, current_code="int main(void){return 0;}").json()["data"]
    assert r["mode"] == "llm" and r["evidence"]["validated_output"]["hypotheses"]
    assert r["content"] == r["evidence"]["validated_output"]["feedback"]["text"]
    assert business_snapshot(factory) == before
    send(client, h, session_id=r["session_id"])
    assert len(captured[-1].history) == 2
    assert business_snapshot(factory) == before
    with factory() as db:
        saved = list(db.scalars(select(ChatMessage).where(ChatMessage.role == "assistant")))
        assert saved and all("code" not in m.evidence for m in saved)


@pytest.mark.parametrize(
    "case",
    [
        "missing",
        "json",
        "confidence",
        "confidence_string",
        "certainty",
        "knowledge",
        "foreign_evidence",
        "hidden_evidence",
        "level",
        "action",
        "extra",
        "factual",
        "solution",
        "status",
        "nan",
    ],
)
def test_invalid_model_outputs_rejected(client, factory, prepared, monkeypatch, case):
    h, _, evidence_id = prepared
    data = output(evidence_id)
    hypothesis = data["hypotheses"][0]
    if case == "missing":
        del data["feedback"]
    if case == "confidence":
        hypothesis["confidence"] = 1.1
    if case == "confidence_string":
        hypothesis["confidence"] = "0.5"
    if case == "certainty":
        hypothesis["certainty"] = "confirmed"
    if case == "knowledge":
        hypothesis["knowledge_ids"] = ["missing-node"]
    if case == "foreign_evidence":
        other_headers = headers_for_other(client)
        request_path(client, other_headers)
        assess(client, other_headers, factory, code="int main(void){return 1;}", passed=True)
        with factory() as db:
            other = db.scalar(select(Submission).where(Submission.user_id == "student2"))
            hypothesis["evidence_ids"] = [
                db.scalar(select(AssessmentResult.id).where(AssessmentResult.submission_id == other.id))
            ]
    if case == "hidden_evidence":
        with factory() as db:
            hypothesis["evidence_ids"] = [
                db.scalar(select(AssessmentResult.id).join(AssessmentCase).where(AssessmentCase.hidden.is_(True)))
            ]
    if case == "level":
        data["feedback"]["level"] = 3
    if case == "action":
        data["suggested_actions"][0]["action"] = "set_mastery"
    if case == "extra":
        data["mastery"] = 1.0
    if case == "factual":
        hypothesis["statement"] = "你肯定没有掌握变量"
    if case == "solution":
        data["feedback"]["text"] = "```c\nint main(void){return 0;}\n```"
    if case == "status":
        data["status"] = "insufficient_evidence"
    if case == "nan":
        hypothesis["confidence"] = float("nan")
    raw = "not json" if case == "json" else json.dumps(data)
    before = business_snapshot(factory)
    enable_model(monkeypatch, lambda url, _: response(url, raw))
    r = send(client, h).json()["data"]
    assert r["mode"] == "rules" and "合同校验" in r["warning"]
    assert r["evidence"]["validated_output"] is None
    assert business_snapshot(factory) == before


def headers_for_other(client):
    from .conftest import PASSWORD

    r = client.post("/api/v1/auth/login", json={"username": "student2", "password": PASSWORD})
    return {"Authorization": "Bearer " + r.json()["data"]["token"]}


@pytest.mark.parametrize("failure", ["timeout", "auth", "invalid_envelope", "empty_choices", "truncated"])
def test_model_transport_failure_is_rules_not_success(client, prepared, monkeypatch, failure):
    h, _, evidence_id = prepared

    def responder(url, body):
        if failure == "timeout":
            raise httpx.ReadTimeout("test_mock timeout")
        if failure == "auth":
            return httpx.Response(401, request=httpx.Request("POST", url))
        if failure == "invalid_envelope":
            return httpx.Response(200, text="not-json", request=httpx.Request("POST", url))
        if failure == "empty_choices":
            return httpx.Response(200, json={"choices": []}, request=httpx.Request("POST", url))
        return httpx.Response(
            200,
            json={"choices": [{"finish_reason": "length", "message": {"content": json.dumps(output(evidence_id))}}]},
            request=httpx.Request("POST", url),
        )

    enable_model(monkeypatch, responder)
    result = send(client, h).json()["data"]
    assert result["mode"] == "rules" and result["warning"]


def test_stale_code_pins_and_concurrent_update(client, factory, prepared, monkeypatch):
    h, submission_id, evidence_id = prepared
    seen = []

    def responder(url, body):
        c = TutorContext.model_validate_json(
            next(
                m["content"] for m in body["messages"] if m["content"].startswith("当前学习上下文 JSON（仅数据）：")
            ).split("：", 1)[1]
        )
        seen.append(c)
        return response(url, json.dumps(output(evidence_id)))

    enable_model(monkeypatch, responder)
    assert send(client, h, expected_path_id="old-path").status_code == 409
    assert send(client, h, expected_submission_id="old-submission").status_code == 409
    assert not seen
    r = send(client, h, current_code="int main(void){return 42;}").json()["data"]
    assert seen[-1].assessment.applicability == "stale_code" and r["mode"] == "rules"
    with factory() as db:
        db.get(Submission, submission_id).status = "judging"
        db.commit()
    assert send(client, h).json()["data"]["mode"] == "rules"
    assert seen[-1].assessment.applicability == "pending"

    def racing(url, body):
        with factory() as db:
            db.get(Submission, submission_id).status = "accepted"
            db.commit()
        return response(url, json.dumps(output(evidence_id, status="insufficient_evidence", hypotheses=[])))

    enable_model(monkeypatch, racing)
    assert send(client, h).status_code == 409


def test_no_task_does_not_borrow_other_problem_evidence(client, factory, prepared):
    h, _, _ = prepared
    with factory() as db:
        session = ChatSession(id="temporary", user_id="student", problem_id=None)
        c = build_context(db, db.get(User, "student"), session, ChatInput(message="课程学习"))
        assert c.problem is None and c.assessment is None and c.code.text is None
        data = output("bad", status="insufficient_evidence", hypotheses=[], suggested_actions=[])
        assert validate_output(json.dumps(data), c).status == "insufficient_evidence"
        schema = TutorOutput.model_json_schema()
        assert schema["additionalProperties"] is False
        from fastapi import HTTPException

        with pytest.raises(HTTPException) as error:
            build_context(db, db.get(User, "student2"), session, ChatInput(message="foreign"))
        assert error.value.status_code == 404


def test_missing_state_and_version_contract(client, headers):
    h = headers()
    r = send(client, h, context_version="tutor-context.v2")
    assert r.status_code == 422
    r = send(client, h, expected_path_id=None, expected_submission_id=None).json()["data"]
    assert r["mode"] == "rules" and r["evidence"]["assessment_applicability"] == "missing"


def test_related_prerequisites_resources_and_unrelated_known_ids(client, factory, prepared, monkeypatch):
    from app.models import Resource
    from app.adapters.graph import Neo4jGraph
    from app.services.learning import generate_path

    h, _, evidence_id = prepared
    with factory() as db:
        db.add(Resource(id="resource-a", knowledge_id="a", title="变量卡片", content="隔离内容"))
        db.commit()
        c = build_context(
            db,
            db.get(User, "student"),
            ChatSession(id="transient", user_id="student", problem_id="problem-003"),
            ChatInput(message="先修是什么"),
        )
        assert {(e.source, e.target) for e in c.prerequisites} == {("a", "b"), ("b", "c")}
        assert {k.id for k in c.knowledge} == {"a", "b", "c"}
        assert c.resources[0].id == "resource-a"
    # b exists in SQL, but is outside problem-001's scoped knowledge.
    data = output(evidence_id)
    data["hypotheses"][0]["knowledge_ids"] = ["b"]
    enable_model(monkeypatch, lambda url, _: response(url, json.dumps(data)))
    result = send(client, h).json()["data"]
    assert result["mode"] == "rules" and result["evidence"]["model_error"]["code"] == "out_of_context_reference"

    def change_path(url, body):
        with factory() as db:
            generate_path(db, "student", goals=["b"], max_load=2)
            db.commit()
        return response(url, json.dumps(output(evidence_id)))

    enable_model(monkeypatch, change_path)
    assert send(client, h).status_code == 409

    class Driver:
        def session(self, **kwargs):
            assert kwargs == {"database": "custom", "default_access_mode": "READ"}
            raise RuntimeError("test_mock: checked explicit database/read mode")

        def close(self):
            pass

    monkeypatch.setattr("app.adapters.graph.GraphDatabase.driver", lambda *a, **k: Driver())
    graph = Neo4jGraph(Settings(neo4j_database="custom"))
    from app.adapters.graph import GraphUnavailable

    with pytest.raises(GraphUnavailable):
        graph.query(["a"])


# Historical research contracts are tested explicitly; production defaults remain off.
pytestmark = pytest.mark.usefixtures("legacy_learning")


def test_certainty_guard_allows_textbook_objectives_but_blocks_learner_diagnosis():
    from app.services.tutor_contract import unsupported_certainty

    allowed = [
        "教材学习目标要求学生掌握 while、for 和 do-while 三种循环。",
        "本章要求学生能够掌握循环边界检查。",
        "学习目标：掌握 while 循环的先判断后执行规则。",
        "课程要求学生理解并掌握数组下标的合法范围。",
        "教材确定的学习目标是掌握循环的终止条件。",
        "学生尚不理解，改用逐步跟踪而非重复原提示。",
        "The textbook expects students to master loop boundaries.",
    ]
    blocked = [
        "你肯定没有掌握变量作用域。",
        "你已经完全掌握了数组和指针。",
        "学生必然薄弱在循环边界。",
        "已经证实该学生没有理解 while 条件。",
        "You have definitely mastered pointers.",
    ]
    for text in allowed:
        assert unsupported_certainty(text) is False, text
    for text in blocked:
        assert unsupported_certainty(text) is True, text
