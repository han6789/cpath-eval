"""test_mock: release OJ, retired-feature isolation and persisted chat replay."""

import json

import pytest
from sqlalchemy import func, select

from app.config import get_settings
from app.models import ChatMessage, LearningPath, MasteryEvidence, Problem, Submission, TestCase as Case
from app.services import chat, judging
from .test_api import TestJudge, submit


@pytest.mark.parametrize("passed", [True, False])
def test_mock_release_grading_survives_retired_workflows(client, headers, factory, monkeypatch, passed):
    assert not get_settings().legacy_learning_enabled

    def retired(*args, **kwargs):
        pytest.fail("Retired research workflows must never run during release grading")

    for name in ("generate_path", "apply_evidence", "diagnose", "analyze"):
        monkeypatch.setattr(judging, name, retired)
    monkeypatch.setattr("app.services.route_adjustments.enqueue_evidence", retired)
    monkeypatch.setattr("app.services.guided.observe_assessment", retired)
    student = headers()
    with factory() as db:
        # Even old resources with proxy weights use objective correctness now.
        db.get(Problem, "problem-001").weights = {"style": 0.8, "correctness": 0.2}
        db.commit()
    submission_id = submit(client, student)
    assert judging.process_one(factory, TestJudge(passed))
    response = client.get(f"/api/v1/submissions/{submission_id}", headers=student)
    data = response.json()["data"]
    assert data["status"] == ("accepted" if passed else "wrong_answer")
    assert data["score"] == (100 if passed else 0)
    assert not data["diagnostics"] and not data["feedback"]["mastery_updated"]
    with factory() as db:
        assert db.get(Submission, submission_id).score == data["score"]
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
        assert db.scalar(select(func.count()).select_from(LearningPath)) == 0
        for case in db.scalars(select(Case).where(Case.problem_id == "problem-001", Case.hidden.is_(True))):
            assert case.id not in json.dumps(data)
    assert client.get(f"/api/v1/submissions/{submission_id}", headers=headers("student2")).status_code == 404
    report = client.get("/api/v1/learning/report", headers=student).json()["data"]
    assert any(row["id"] == submission_id and row["score"] == data["score"] for row in report["trend"])


@pytest.mark.parametrize("method,path,body", [
    ("post", "/learning/path", {}),
    ("get", "/graph", None),
    ("get", "/projects", None),
    ("get", "/teaching/activities?problem_id=problem-001", None),
    ("post", "/teaching/routes", {}),
    ("post", "/projects/project-001/works", {"artifact": "test_mock historical project"}),
])
def test_mock_retired_endpoints_are_closed_by_default(client, headers, method, path, body):
    result = client.request(method, "/api/v1" + path, headers=headers(), json=body)
    assert result.status_code == 410, result.text


def test_mock_plain_chat_replay_is_owned_content_bound_and_persistent(client, headers, factory, monkeypatch):
    student = headers()
    request = {"message": "解释循环的用途", "request_id": "release-chat-0001"}
    first = client.post("/api/v1/chat", headers=student, json=request)
    assert first.status_code == 200, first.text
    reply = first.json()["data"]

    def unexpected(*args, **kwargs):
        pytest.fail("A persisted retry must not retrieve or generate again")

    monkeypatch.setattr(chat, "retrieve", unexpected)
    replay = client.post("/api/v1/chat", headers=student, json=request)
    assert replay.status_code == 200 and replay.json()["data"] == reply
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(ChatMessage)) == 2
    changed = client.post("/api/v1/chat", headers=student, json={**request, "message": "另一个问题"})
    assert changed.status_code == 409
    assert client.get("/api/v1/chat/sessions/" + reply["session_id"], headers=headers("student2")).status_code == 404


def test_mock_tutor_prompt_uses_code_and_public_facts_without_mastery(client, headers, monkeypatch):
    seen = []
    monkeypatch.setattr(get_settings(), "llm_base_url", "https://model.test/v1")
    monkeypatch.setattr(get_settings(), "llm_model", "test_mock")

    def complete(settings, messages, **kwargs):
        data = json.loads(next(m["content"].split("：", 1)[1] for m in messages
                               if m["content"].startswith("当前学习上下文 JSON（仅数据）：")))
        seen.append(data)
        return json.dumps({"version": "tutor-feedback.v1", "status": "insufficient_evidence", "hypotheses": [],
                           "feedback": {"level": 3, "text": "先核对题目要求，再检查输入与输出。"},
                           "suggested_actions": [], "course_answer_status": "insufficient", "course_citations": []})

    monkeypatch.setattr(chat, "complete", complete)
    result = client.post("/api/v1/chat", headers=headers(), json={
        "problem_id": "problem-001", "current_code": "int main(void){return 0;}",
        "message": "检查当前代码", "hint_level": 3, "request_id": "release-oj-0001"})
    assert result.status_code == 200, result.text
    reply = result.json()["data"]
    assert reply["mode"] == "llm" and reply["content"] == reply["evidence"]["validated_output"]["feedback"]["text"]
    assert seen[0]["code"]["text"] == "int main(void){return 0;}"
    assert seen[0]["path"] is None and seen[0]["guidance"] is None
    assert all("mastery" not in item and "confidence_interval" not in item for item in seen[0]["knowledge"])
