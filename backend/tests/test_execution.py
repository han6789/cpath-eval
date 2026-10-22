"""Self-test boundary checks: temporary SQL DB + explicit test_mock sandbox adapter."""

from dataclasses import replace
import json

import httpx
import pytest
from sqlalchemy import func, select

from app.adapters.judge0 import Judge0, JudgeLanguageMismatch, JudgeResult, JudgeUnavailable, encode
from app.config import Settings
from app.main import app
from app.models import KnowledgeState, LearningPath, MasteryEvidence, Submission, TestResult as Result
from app.services.execution import execution_slot, get_judge, runtime_status
from app.services import execution
from app.services.judging import process_one
from .test_api import TestJudge, submit


class SelfJudge(TestJudge):
    def __init__(self, status="Accepted", failure=False):
        super().__init__()
        self.status, self.failure = status, failure

    def poll(self, token):
        if self.failure:
            raise JudgeUnavailable("test_mock 超时")
        return JudgeResult(
            status=self.status,
            passed=self.status == "Accepted",
            token=token,
            stdout="自定义输出\n",
            stderr="调试信息\n",
            compile_output="语法错误" if self.status == "Compilation Error" else "",
            time=0.015,
            memory=1024,
        )


@pytest.fixture(autouse=True)
def slots():
    execution._running.clear()
    execution._last_started.clear()
    yield
    execution._running.clear()
    execution._last_started.clear()


def snapshot(factory):
    with factory() as db:
        return {
            model.__tablename__: db.scalar(select(func.count()).select_from(model))
            for model in (
                Submission,
                Result,
                MasteryEvidence,
                KnowledgeState,
                LearningPath,
            )
        }


def run(client, h, **kw):
    return client.post(
        "/api/v1/runs",
        headers=h,
        json={
            "problem_id": "problem-001",
            "code": "int main(void){return 0;}",
            "stdin": "7 8\n",
            "language": "c",
            **kw,
        },
    )


@pytest.mark.parametrize("status", ["Accepted", "Compilation Error", "Runtime Error (NZEC)", "Time Limit Exceeded"])
def test_custom_run_never_creates_assessments_or_learning_evidence(client, headers, factory, status):
    judge = SelfJudge(status)
    app.dependency_overrides[get_judge] = lambda: judge
    h = headers()
    before = snapshot(factory)
    response = run(client, h)
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["purpose"] == "self_test" and data["judge_mode"] == "test_mock"
    assert data["status"] == status and data["stdout"] == "自定义输出\n" and data["stderr"] == "调试信息\n"
    assert data["time"] == 0.015 and "score" not in data and "passed" not in data
    assert judge.calls == [("int main(void){return 0;}", "7 8\n", None)]  # No official or hidden testcase oracle.
    assert snapshot(factory) == before


def test_self_test_errors_validation_and_rate_limit(client, headers, factory):
    judge = SelfJudge(failure=True)
    app.dependency_overrides[get_judge] = lambda: judge
    h = headers()
    before = snapshot(factory)
    assert run(client, {}).status_code == 401
    assert not judge.calls
    assert run(client, h, stdin="x" * 20001).status_code == 422
    assert run(client, h, language="cpp").status_code == 422
    assert run(client, h, judge0_language_id=54).status_code == 422
    assert run(client, h, code="").status_code == 422
    assert run(client, h).status_code == 503
    assert run(client, h).status_code == 429
    assert snapshot(factory) == before


def test_running_slot_blocks_same_user_and_is_released_after_exception():
    with pytest.raises(RuntimeError):
        with execution_slot("test_mock"):
            with pytest.raises(Exception) as err:
                with execution_slot("test_mock"):
                    pass
            assert err.value.status_code == 429
            raise RuntimeError()
    assert not execution._running


def adapter(handler, language=50):
    return Judge0(
        Settings(judge0_url="https://judge.test", judge0_language_id=language, judge0_poll_interval=0),
        httpx.Client(transport=httpx.MockTransport(handler)),
    )


def test_real_adapter_self_test_sends_null_expected_output_and_limits():
    requests = []

    def handler(request):
        requests.append(request)
        if request.url.path == "/languages/50":
            return httpx.Response(200, json={"id": 50, "name": "C (GCC 9.2.0)"})
        if request.method == "POST":
            body = json.loads(request.content)
            assert body["expected_output"] is None
            assert body["stdin"] == encode("7 8\n") and body["language_id"] == 50
            assert body["cpu_time_limit"] == 2 and body["memory_limit"] == 128000 and not body["enable_network"]
            return httpx.Response(201, json={"token": "test_mock-token"})
        return httpx.Response(
            200,
            json={
                "status": {"id": 3, "description": "Accepted"},
                "stdout": encode("15\n"),
                "stderr": encode("debug\n"),
                "time": "0.01",
            },
        )

    with adapter(handler).client as client:
        judge = Judge0(Settings(judge0_url="https://judge.test"), client)
        assert judge.ensure_c()["compiler"] == "C (GCC 9.2.0)"
        token = judge.submit("source", "7 8\n", None, 2, 128000)
        result = judge.poll(token)
        assert result.stdout == "15\n" and result.stderr == "debug\n" and len(requests) == 3


@pytest.mark.parametrize("name", ["C++ (GCC 9.2.0)", "C# (Mono)", "Python (3.8)", "Common Lisp"])
def test_configured_language_is_checked_by_service_name_not_assumed_id(name):
    judge = adapter(lambda _: httpx.Response(200, json={"id": 50, "name": name}))
    try:
        with pytest.raises(JudgeLanguageMismatch, match="只支持 C"):
            judge.ensure_c()
    finally:
        judge.close()


def test_mismatch_preflight_blocks_both_flows_without_submission_records(client, headers, factory):
    requests = []

    def handler(request):
        requests.append(request.method)
        return httpx.Response(200, json={"id": 50, "name": "Python (3.8)"})

    judge = adapter(handler)
    app.dependency_overrides.pop(runtime_status)
    app.dependency_overrides[get_judge] = lambda: judge
    h = headers()
    try:
        runtime = client.get("/api/v1/judge/runtime", headers=h).json()["data"]
        assert runtime["status"] == "mismatch" and "Python" in runtime["message"]
        assert run(client, h).status_code == 503
        assert (
            client.post(
                "/api/v1/submissions", headers=h, json={"problem_id": "problem-001", "code": "C code"}
            ).status_code
            == 503
        )
        assert all(method == "GET" for method in requests)
        assert snapshot(factory)["submissions"] == 0
    finally:
        judge.close()


def test_unavailable_runtime_is_explicit(client, headers):
    app.dependency_overrides.pop(runtime_status)
    judge = adapter(lambda _: httpx.Response(401))
    app.dependency_overrides[get_judge] = lambda: judge
    try:
        data = client.get("/api/v1/judge/runtime", headers=headers()).json()["data"]
        assert data["status"] == "unavailable" and "401" in data["message"]
    finally:
        judge.close()


def test_worker_rechecks_language_and_formal_progress_still_works(client, headers, factory):
    h = headers()
    id = submit(client, h)

    class Mismatch(TestJudge):
        def ensure_c(self):
            raise JudgeLanguageMismatch("test_mock 语言配置发生变化")

    judge = Mismatch()
    process_one(factory, judge)
    result = client.get(f"/api/v1/submissions/{id}", headers=h).json()["data"]
    assert result["status"] == "service_error" and not judge.calls
    assert snapshot(factory)["mastery_evidence"] == 0
    id = submit(client, h, code="different version")
    process_one(factory, TestJudge())
    result = client.get(f"/api/v1/submissions/{id}", headers=h).json()["data"]
    assert result["status"] == "accepted" and result["score"] == 100
    assert result["progress"]["completed"] == result["progress"]["total"] > 0
    assert result["feedback"]["runtime"]["compiler"] == "C (test_mock)"


def test_large_self_test_output_is_bounded(client, headers):
    judge = SelfJudge()
    base = judge.poll("test_mock")
    judge.poll = lambda _: replace(base, stdout="x" * 70000)
    app.dependency_overrides[get_judge] = lambda: judge
    data = run(client, headers()).json()["data"]
    assert len(data["stdout"]) == 65536 and data["output_truncated"]
