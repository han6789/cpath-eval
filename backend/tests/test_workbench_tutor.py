"""OJ companion contract checks: isolated SQL + explicit test_mock adapters only."""

import json
import hashlib

import pytest
from sqlalchemy import select

from app.main import app
from app.models import TestCase as Case, TestResult as Result
from app.services.execution import get_judge
from app.services import run_receipts
from app.services.tutor_contract import TutorContext
from .test_execution import SelfJudge, run, slots  # noqa: F401 -- shared automatic slot cleanup
from .test_tutor_contract import (
    send,
    enable_model,
    output,
    response,
    business_snapshot,
)
from .test_tutor_contract import factory as factory, prepared as prepared


def read_context(body):
    return TutorContext.model_validate_json(
        next(
            m["content"] for m in body["messages"] if m["content"].startswith("当前学习上下文 JSON（仅数据）：")
        ).split("：", 1)[1]
    )


def test_self_test_verified_context_and_no_learning_writes(client, headers, factory, monkeypatch):
    h = headers()
    app.dependency_overrides[get_judge] = lambda: SelfJudge("Compilation Error")
    baseline = business_snapshot(factory)
    receipt = run(client, h).json()["data"]["analysis_receipt"]
    captured = []

    def responder(url, body):
        c = read_context(body)
        captured.append(c)
        assert c.focus == "self_test" and c.assessment is None
        assert c.self_test.status == "Compilation Error" and c.self_test.stdin == "7 8\n"
        assert c.self_test.stderr == "调试信息\n" and c.code.source == "self_test"
        return response(url, json.dumps(output("unused", hypotheses=[], status="insufficient_evidence")))

    enable_model(monkeypatch, responder)
    result = send(client, h, focus="self_test", current_code="int main(void){return 0;}", self_test_receipt=receipt)
    assert result.status_code == 200 and result.json()["data"]["mode"] == "llm"
    assert result.json()["data"]["evidence"]["self_test_run_id"] == captured[0].self_test.run_id
    assert business_snapshot(factory) == baseline


@pytest.mark.parametrize("bad", ["tampered", "foreign_user", "other_problem", "changed_code", "expired"])
def test_self_test_forgery_wrong_scope_and_expiry_rejected(client, headers, monkeypatch, bad):
    h = headers()
    app.dependency_overrides[get_judge] = lambda: SelfJudge()
    receipt = run(client, h).json()["data"]["analysis_receipt"]
    payload = dict(focus="self_test", current_code="int main(void){return 0;}", self_test_receipt=receipt)
    if bad == "tampered":
        payload["self_test_receipt"] = "x" + receipt[1:]
    if bad == "foreign_user":
        h = headers("student2")
    if bad == "other_problem":
        payload["problem_id"] = "problem-002"
    if bad == "changed_code":
        payload["current_code"] += "// changed"
    if bad == "expired":
        stamp = run_receipts.time.time()
        monkeypatch.setattr(run_receipts.time, "time", lambda: stamp + 1801)
    assert send(client, h, **payload).status_code == 409


def test_selection_uses_actual_current_utf16_range(client, headers, monkeypatch):
    code = "// 🌱\nint value = 1;"
    excerpt = "int value = 1;"
    start = len("// 🌱\n".encode("utf-16-le")) // 2
    seen = []

    def responder(url, body):
        c = read_context(body)
        seen.append(c)
        assert c.selection.text == excerpt and c.code.text == code
        return response(url, json.dumps(output("unused", hypotheses=[], status="insufficient_evidence")))

    enable_model(monkeypatch, responder)
    h = headers()
    result = send(client, h, current_code=code, selection={"start": start, "end": start + len(excerpt)})
    assert result.status_code == 200 and result.json()["data"]["mode"] == "llm"
    assert send(client, h, current_code=code, selection={"start": 0, "end": 1000}).status_code == 422
    assert len(seen) == 1


def test_explicit_formal_assessment_is_owned_and_public_results_only(client, headers, factory, prepared, monkeypatch):
    h, sid, eid = prepared
    before = business_snapshot(factory)
    with factory() as db:
        public = db.get(Result, eid)
        public.stdout = "PUBLIC_ACTUAL"
        for r in db.scalars(select(Result).join(Case).where(Case.hidden.is_(True))):
            r.stdout = r.stderr = r.compile_output = "HIDDEN_SECRET"
        db.commit()

    def responder(url, body):
        c = read_context(body)
        assert c.focus == "submission" and c.code.source == "submission"
        assert c.assessment.submission_id == sid
        assert c.assessment.public_results[0].stdout == "PUBLIC_ACTUAL"
        assert c.assessment.public_results[0].expected_output
        assert "HIDDEN_SECRET" not in c.model_dump_json()
        return response(url, json.dumps(output(eid)))

    enable_model(monkeypatch, responder)
    payload = dict(focus="submission", analysis_submission_id=sid, current_code="int main(void){return 0;}")
    assert send(client, h, **payload).json()["data"]["mode"] == "llm"
    assert send(client, headers("student2"), **payload).status_code == 404
    assert send(client, h, **{**payload, "current_code": "forged"}).status_code == 409
    assert send(client, h, **{**payload, "problem_id": "problem-002"}).status_code == 404
    assert business_snapshot(factory) == before


@pytest.mark.parametrize("case", ["valid", "wrong_base", "low_level", "unchanged"])
def test_code_edit_must_match_code_and_hint_policy_never_executes(client, headers, factory, monkeypatch, case):
    h = headers()
    code = "int main(void){return 0;}"
    before = business_snapshot(factory)
    data = output(
        "unused",
        hypotheses=[],
        status="insufficient_evidence",
        feedback={"level": 3, "text": "可先对照以下差异，再决定是否修改。"},
    )
    data["code_edit"] = {
        "base_code_hash": hashlib.sha256(code.encode()).hexdigest(),
        "proposed_code": code + "\n// reviewed",
        "explanation": "解释修改，仍需重新评测。",
    }
    level = 3
    if case == "wrong_base":
        data["code_edit"]["base_code_hash"] = "0" * 64
    if case == "low_level":
        level = data["feedback"]["level"] = 1
    if case == "unchanged":
        data["code_edit"]["proposed_code"] = code
    enable_model(monkeypatch, lambda url, body: response(url, json.dumps(data)))
    result = send(client, h, current_code=code, hint_level=level).json()["data"]
    assert result["mode"] == ("llm" if case == "valid" else "rules")
    assert business_snapshot(factory) == before


# Historical research contracts are tested explicitly; production defaults remain off.
pytestmark = pytest.mark.usefixtures("legacy_learning")
