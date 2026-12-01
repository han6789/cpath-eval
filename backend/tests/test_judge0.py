"""Judge0 contract tests use explicit test_mock HTTP responses, never remote execution."""

import json
import math

import httpx
import pytest
from app.adapters import judge0 as judge0_module
from app.adapters.judge0 import Judge0, JudgeUnavailable, encode
from app.config import Settings


def judge(handler, **settings):
    return Judge0(
        Settings(**{"judge0_url": "http://judge.test", "judge0_poll_interval": 0, **settings}),
        httpx.Client(transport=httpx.MockTransport(handler)),
    )


def test_base64_submission_and_polling():
    requests = []

    def handle(request):
        requests.append(request)
        if request.method == "POST":
            data = json.loads(request.content)
            assert data["source_code"] == encode("C source") and data["stdin"] == encode("秘密输入")
            assert not data["enable_network"] and "wait=false" in str(request.url)
            assert data["expected_output"] == encode("输出")
            assert data["cpu_time_limit"] == 2 and data["wall_time_limit"] == 5
            assert data["memory_limit"] == 128000 and data["max_file_size"] == 1024
            return httpx.Response(201, json={"token": "abc"})
        return httpx.Response(
            200,
            json={"status": {"id": 2, "description": "Processing"}}
            if len(requests) == 2
            else {
                "status": {"id": 3, "description": "Accepted"},
                "stdout": encode("输出"),
                "time": "0.012",
                "memory": 100,
            },
        )

    j = judge(handle)
    assert j.submit("C source", "秘密输入", "输出", 2, 128000) == "abc"
    r = j.poll("abc")
    assert r.passed and r.stdout == "输出" and r.time == 0.012


@pytest.mark.parametrize(
    "status,name",
    [(6, "Compilation Error"), (5, "Time Limit Exceeded"), (11, "Runtime Error (NZEC)"), (4, "Wrong Answer")],
)
def test_judge_outcomes(status, name):
    j = judge(
        lambda r: httpx.Response(
            200,
            json={
                "status": {"id": status, "description": name},
                "compile_output": encode("error") if status == 6 else None,
            },
        )
    )
    result = j.poll("a")
    assert not result.passed and result.status == name


def test_judge_timeout_and_internal_error():
    with pytest.raises(JudgeUnavailable, match="超时"):
        judge(lambda r: httpx.Response(200, json={"status": {"id": 1}}), judge0_poll_limit=2).poll("a")
    with pytest.raises(JudgeUnavailable, match="内部"):
        judge(lambda r: httpx.Response(200, json={"status": {"id": 13}})).poll("a")


def test_http_error_and_missing_configuration():
    with pytest.raises(JudgeUnavailable):
        judge(lambda r: httpx.Response(503)).submit("c", "", "", 2, 128000)
    with pytest.raises(JudgeUnavailable, match="未配置"):
        Judge0(Settings(judge0_url="")).submit("c", "", "", 2, 128000)


@pytest.mark.parametrize("payload", [None, [], "test_mock_private_response", 3, {}, {"token": []}])
def test_mock_submit_rejects_non_object_or_missing_token_without_body_disclosure(payload):
    calls = []

    def handle(request):
        calls.append(request)
        return httpx.Response(201, content=json.dumps(payload))

    with pytest.raises(JudgeUnavailable, match="有效任务 token") as error:
        judge(handle).submit("test_mock source", "", None, 2, 128000)
    assert len(calls) == 1  # A failed POST is never retried; the remote task may already exist.
    assert "test_mock_private_response" not in str(error.value)


@pytest.mark.parametrize("token", ["", " ", "a/b", "../x", "x?fields=all", "x#fragment", "x\n", "中", "x" * 129, True])
def test_mock_invalid_tokens_are_never_interpolated_into_poll_urls(token):
    calls = []

    def handle(request):
        calls.append(request)
        return httpx.Response(201, json={"token": token})

    j = judge(handle)
    with pytest.raises(JudgeUnavailable, match="token"):
        j.submit("test_mock source", "", None, 2, 128000)
    with pytest.raises(JudgeUnavailable, match="token"):
        j.poll(token)
    assert len(calls) == 1


@pytest.mark.parametrize(
    "payload",
    [
        None, [], "test_mock_private_response", {}, {"status": None}, {"status": []},
        *({"status": {"id": value, "description": "Accepted"}} for value in (True, 3.0, "3", None, 0, 15)),
        *({"status": {"id": 3, "description": value}} for value in (None, [], "", " ")),
    ],
)
def test_mock_malformed_poll_status_is_unavailable_not_a_grade(payload):
    j = judge(lambda _: httpx.Response(200, content=json.dumps(payload)))
    with pytest.raises(JudgeUnavailable, match="无效结果") as error:
        j.poll("test_mock-token")
    assert "test_mock_private_response" not in str(error.value)
    assert j.metrics["reported_cpu_samples"] == 0


@pytest.mark.parametrize("status", [13, 14])
def test_mock_internal_and_executor_failures_are_not_student_outcomes(status):
    j = judge(lambda _: httpx.Response(200, json={"status": {"id": status, "description": "test_mock private"}}))
    with pytest.raises(JudgeUnavailable, match="内部错误") as error:
        j.poll("test_mock-token")
    assert "test_mock private" not in str(error.value)


@pytest.mark.parametrize(
    "status,name",
    [
        (7, "Runtime Error (SIGSEGV)"), (8, "Runtime Error (SIGXFSZ)"), (9, "Runtime Error (SIGFPE)"),
        (10, "Runtime Error (SIGABRT)"), (12, "Runtime Error (Other)"),
    ],
)
def test_mock_other_official_runtime_statuses_remain_valid(status, name):
    result = judge(lambda _: httpx.Response(200, json={"status": {"id": status, "description": name}})).poll("test_mock")
    assert result.status == name and not result.passed


def test_mock_numeric_status_is_authoritative_and_remote_description_is_not_disclosed():
    payload = {"status": {"id": 10, "description": "test_mock_private_response"}}
    result = judge(lambda _: httpx.Response(200, json=payload)).poll("test_mock")
    assert result.status == "Runtime Error (SIGABRT)" and not result.passed


@pytest.mark.parametrize("field", ["stdout", "stderr", "compile_output"])
@pytest.mark.parametrize("value", [False, 0, [], {}, "!!!", "a", "é"])
def test_mock_invalid_base64_is_unavailable_without_partial_result(field, value):
    payload = {"status": {"id": 3, "description": "Accepted"}, "time": "0.01", field: value}
    j = judge(lambda _: httpx.Response(200, json=payload))
    with pytest.raises(JudgeUnavailable, match="无效结果"):
        j.poll("test_mock")
    assert j.metrics["reported_cpu_samples"] == 0


def test_mock_wrapped_base64_and_non_utf8_program_output_are_supported():
    payload = {
        "status": {"id": 3, "description": "Accepted"},
        "stdout": " \r\n" + encode("test_mock output\n") + "\n",
        "stderr": "/w==", "compile_output": "", "time": 0, "memory": "0",
    }
    result = judge(lambda _: httpx.Response(200, json=payload)).poll("test_mock")
    assert result.passed and result.stdout == "test_mock output\n" and result.stderr == "�"
    assert result.compile_output == "" and result.time == 0 and result.memory == 0


@pytest.mark.parametrize("field", ["time", "memory"])
@pytest.mark.parametrize("value", [True, "NaN", "Infinity", "-Infinity", -1, "-1", [], {}, 10**400])
def test_mock_non_finite_or_invalid_result_numbers_never_reach_json_or_metrics(field, value):
    payload = {"status": {"id": 3, "description": "Accepted"}, field: value}
    j = judge(lambda _: httpx.Response(200, content=json.dumps(payload)))
    with pytest.raises(JudgeUnavailable, match="无效结果"):
        j.poll("test_mock")
    assert j.metrics["reported_cpu_samples"] == 0


def test_mock_fractional_memory_is_rejected_instead_of_silently_truncated():
    payload = {"status": {"id": 3, "description": "Accepted"}, "memory": 12.5}
    with pytest.raises(JudgeUnavailable, match="无效结果"):
        judge(lambda _: httpx.Response(200, json=payload)).poll("test_mock")


@pytest.mark.parametrize("memory", [12, 12.0, "12", "12.0", "1.2e1"])
def test_mock_integral_memory_values_accept_numeric_and_string_forms(memory):
    payload = {"status": {"id": 3, "description": "Accepted"}, "memory": memory}
    assert judge(lambda _: httpx.Response(200, json=payload)).poll("test_mock").memory == 12


@pytest.mark.parametrize("wall_time", [True, "NaN", "Infinity", -1, [], 10**400])
def test_mock_optional_invalid_telemetry_stays_unknown(wall_time):
    payload = {"status": {"id": 3, "description": "Accepted"}, "wall_time": wall_time}
    j = judge(lambda _: httpx.Response(200, content=json.dumps(payload)))
    assert j.poll("test_mock").passed
    assert j.metrics["reported_wall_samples"] == 0 and j.metrics["reported_wall_ms_sum"] is None


def test_mock_large_finite_times_cannot_overflow_accumulated_metrics():
    payload = {"status": {"id": 3, "description": "Accepted"}, "time": 9e304}
    j = judge(lambda _: httpx.Response(200, json=payload))
    j.poll("test_mock")
    j.poll("test_mock")
    assert all(value is None or math.isfinite(value) for value in j.metrics.values())


@pytest.mark.parametrize("operation", ["submit", "poll"])
def test_mock_transport_timeout_is_sanitized_without_retry(operation):
    calls = []

    def handle(request):
        calls.append(request)
        raise httpx.ReadTimeout("test_mock_private_response", request=request)

    j = judge(handle)
    with pytest.raises(JudgeUnavailable, match="ReadTimeout") as error:
        j.submit("test_mock", "", None, 2, 128000) if operation == "submit" else j.poll("test_mock")
    assert len(calls) == 1 and "test_mock_private_response" not in str(error.value)
    assert error.value.__suppress_context__


class TestMockClock:
    __test__ = False

    def __init__(self):
        self.now, self.sleeps = 0.0, []

    def monotonic(self):
        return self.now

    def perf_counter(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


def test_mock_late_accepted_response_is_rejected_and_request_uses_remaining_budget(monkeypatch):
    clock = TestMockClock()
    monkeypatch.setattr(judge0_module, "time", clock)
    timeouts = []

    def handle(request):
        timeouts.append(request.extensions["timeout"])
        clock.now += 14 if len(timeouts) == 1 else 1.1
        return httpx.Response(200, json={"status": {"id": 1}} if len(timeouts) == 1 else {
            "status": {"id": 3, "description": "Accepted"}, "time": "0.01",
        })

    j = judge(handle, judge0_deadline_seconds=15)
    with pytest.raises(JudgeUnavailable, match="超时"):
        j.poll("test_mock")
    assert timeouts == [dict.fromkeys(("connect", "read", "write", "pool"), seconds) for seconds in (15.0, 1.0)]
    assert j.metrics["reported_cpu_samples"] == 0


def test_mock_poll_sleep_is_capped_by_deadline(monkeypatch):
    clock = TestMockClock()
    monkeypatch.setattr(judge0_module, "time", clock)
    calls = []

    def handle(request):
        calls.append(request)
        clock.now += 13
        return httpx.Response(200, json={"status": {"id": 2}})

    with pytest.raises(JudgeUnavailable, match="超时"):
        judge(handle, judge0_poll_interval=10, judge0_deadline_seconds=15).poll("test_mock")
    assert len(calls) == 1 and clock.sleeps == [2]


@pytest.mark.parametrize("payload", [
    {"status": {"id": 13, "description": "test_mock_private_response"}},
    {"status": {"id": 3, "description": "Accepted"}, "time": "NaN"},
    {"status": {"id": 3, "description": "Accepted"}, "stdout": ["test_mock_private_response"]},
])
def test_mock_adapter_faults_leave_formal_submission_ungraded_and_create_no_learning_evidence(
    client, headers, factory, payload,
):
    from sqlalchemy import func, select
    from app.models import KnowledgeState, LearningPath, MasteryEvidence, Submission
    from app.models import TestResult as Result
    from app.services.judging import process_one
    from .test_api import submit

    submission_id = submit(client, headers())
    protected = (KnowledgeState, LearningPath, MasteryEvidence)
    with factory() as db:
        before = [db.scalar(select(func.count()).select_from(model)) for model in protected]

    def handle(request):
        if request.url.path == "/languages/50":
            return httpx.Response(200, json={"id": 50, "name": "C (test_mock)"})
        if request.method == "POST":
            return httpx.Response(201, json={"token": "test_mock-token"})
        return httpx.Response(200, json=payload)

    j = judge(handle)
    try:
        process_one(factory, j)
    finally:
        j.close()
    with factory() as db:
        submission = db.get(Submission, submission_id)
        assert submission.status == "service_error" and submission.score is None
        assert "test_mock_private_response" not in submission.error
        assert [db.scalar(select(func.count()).select_from(model)) for model in protected] == before
        assert db.scalar(select(func.count()).select_from(Result).where(Result.passed.is_(True))) == 0
