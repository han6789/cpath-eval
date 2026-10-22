import httpx
import pytest
from app.adapters.judge0 import Judge0, JudgeUnavailable, encode
from app.config import Settings


def judge(handler, **settings):
    return Judge0(
        Settings(judge0_url="http://judge.test", judge0_poll_interval=0, **settings),
        httpx.Client(transport=httpx.MockTransport(handler)),
    )


def test_base64_submission_and_polling():
    requests = []

    def handle(request):
        import json

        requests.append(request)
        if request.method == "POST":
            data = json.loads(request.content)
            assert data["source_code"] == encode("C source") and data["stdin"] == encode("秘密输入")
            assert not data["enable_network"] and "wait=false" in str(request.url)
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
