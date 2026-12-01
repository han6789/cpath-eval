import base64
import binascii
import math
import re
import time
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

import httpx
from app.config import Settings


class JudgeUnavailable(RuntimeError):
    pass


class JudgeLanguageMismatch(JudgeUnavailable):
    pass


@dataclass
class JudgeResult:
    status: str
    passed: bool
    token: str = ""
    stdout: str = ""
    stderr: str = ""
    compile_output: str = ""
    time: float | None = None
    memory: int | None = None


class Judge(Protocol):
    mode: str

    def ensure_c(self) -> dict: ...
    def submit(self, code: str, stdin: str, expected: str | None, time_limit: float, memory_limit: int) -> str: ...
    def poll(self, token: str) -> JudgeResult: ...


def encode(text: str) -> str:
    return base64.b64encode(text.encode()).decode()


def decode(text: str | None) -> str:
    if text is None:
        return ""
    if not isinstance(text, str):
        raise ValueError("invalid encoded output")
    # Judge0 may wrap Base64 with ASCII whitespace; other non-alphabet bytes are invalid.
    encoded = re.sub(r"[ \t\r\n]", "", text)
    return base64.b64decode(encoded, validate=True).decode(errors="replace")


_STATUS_NAMES = {
    3: "Accepted",
    4: "Wrong Answer",
    5: "Time Limit Exceeded",
    6: "Compilation Error",
    7: "Runtime Error (SIGSEGV)",
    8: "Runtime Error (SIGXFSZ)",
    9: "Runtime Error (SIGFPE)",
    10: "Runtime Error (SIGABRT)",
    11: "Runtime Error (NZEC)",
    12: "Runtime Error (Other)",
}


def _valid_token(token) -> bool:
    return isinstance(token, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", token) is not None


def _result_number(value, *, integer=False):
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise ValueError("invalid result number")
    number = float(value)
    if not math.isfinite(number) or number < 0:
        raise ValueError("invalid result number")
    if integer:
        if not number.is_integer():
            raise ValueError("invalid result integer")
        return int(number)
    return number


class Judge0:
    mode = "judge0"

    def __init__(self, settings: Settings, client: httpx.Client | None = None):
        self.settings = settings
        self.client = client or httpx.Client(timeout=15)
        self.headers = {settings.judge0_auth_header: settings.judge0_api_key} if settings.judge0_api_key else {}
        self.reset_metrics()

    def reset_metrics(self):
        self.metrics = {
            "submit_http_ms": 0.0,
            "poll_http_ms": 0.0,
            "language_http_ms": 0.0,
            "poll_sleep_ms": 0.0,
            "poll_calls": 0,
            "queued_observations": 0,
            "processing_observations": 0,
            "reported_cpu_ms_sum": None,
            "reported_wall_ms_sum": None,
            "remote_turnaround_ms_sum": None,
            "reported_cpu_samples": 0,
            "reported_wall_samples": 0,
            "remote_turnaround_samples": 0,
        }

    def _request(self, method: str, path: str, **kwargs):
        if not self.settings.judge0_url:
            raise JudgeUnavailable("未配置 JUDGE0_URL；应用不会在宿主机运行代码")
        started = time.perf_counter()
        stage = (
            "language_http_ms"
            if path.startswith("/languages/")
            else "submit_http_ms"
            if method == "POST"
            else "poll_http_ms"
        )
        try:
            response = self.client.request(
                method, self.settings.judge0_url.rstrip("/") + path, headers=self.headers, **kwargs
            )
            response.raise_for_status()
            return response.json()
        except httpx.HTTPStatusError as exc:
            raise JudgeUnavailable(f"Judge0 服务 HTTP {exc.response.status_code}，请检查服务、认证和语言配置") from None
        except (httpx.HTTPError, ValueError) as exc:
            raise JudgeUnavailable(f"Judge0 请求失败 ({type(exc).__name__})，请检查地址、认证和服务健康状态") from None
        finally:
            self.metrics[stage] += (time.perf_counter() - started) * 1000

    def ensure_c(self):
        data = self._request("GET", f"/languages/{self.settings.judge0_language_id}")
        if (
            not isinstance(data, dict)
            or data.get("id") != self.settings.judge0_language_id
            or not isinstance(data.get("name"), str)
        ):
            raise JudgeUnavailable("Judge0 返回的语言信息无效，无法确认 C 编译器。")
        name = data["name"][:100]
        if not re.match(r"^C(?:\s|\(|$)", name):
            raise JudgeLanguageMismatch(
                f"当前题目只支持 C，但 JUDGE0_LANGUAGE_ID={self.settings.judge0_language_id} 对应 {name}。"
                "请管理员依据当前 Judge0 实例的语言列表配置 C 编译器并重启 API 和 worker。"
            )
        return {"language": "c", "language_id": self.settings.judge0_language_id, "compiler": name}

    def submit(self, code, stdin, expected, time_limit, memory_limit) -> str:
        data = self._request(
            "POST",
            "/submissions?base64_encoded=true&wait=false",
            json={
                "source_code": encode(code),
                "language_id": self.settings.judge0_language_id,
                "stdin": encode(stdin),
                # Self-tests have no oracle: null disables output comparison in Judge0.
                "expected_output": encode(expected) if expected is not None else None,
                "cpu_time_limit": time_limit,
                "wall_time_limit": time_limit + 3,
                "memory_limit": memory_limit,
                "max_file_size": 1024,
                "enable_network": False,
            },
        )
        token = data.get("token") if isinstance(data, dict) else None
        if not _valid_token(token):
            raise JudgeUnavailable("Judge0 未返回有效任务 token")
        return token

    def poll(self, token: str) -> JudgeResult:
        if not _valid_token(token):
            raise JudgeUnavailable("Judge0 任务 token 无效")
        deadline = time.monotonic() + self.settings.judge0_deadline_seconds
        for _ in range(self.settings.judge0_poll_limit):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            self.metrics["poll_calls"] += 1
            data = self._request(
                "GET",
                f"/submissions/{token}?base64_encoded=true&fields=status,stdout,stderr,compile_output,time,memory,wall_time,created_at,finished_at",
                # httpx timeouts bound I/O phases, not an entire streamed response.
                # Also reject late responses below so they cannot become learning evidence.
                timeout=min(15.0, remaining),
            )
            if time.monotonic() >= deadline:
                break
            try:
                if not isinstance(data, dict) or not isinstance(data.get("status"), dict):
                    raise ValueError("invalid status object")
                status = data["status"]["id"]
                if type(status) is not int:
                    raise ValueError("invalid status id")
                if status in (1, 2):
                    self.metrics["queued_observations" if status == 1 else "processing_observations"] += 1
                    sleep_started = time.perf_counter()
                    time.sleep(min(self.settings.judge0_poll_interval, max(0, deadline - time.monotonic())))
                    self.metrics["poll_sleep_ms"] += (time.perf_counter() - sleep_started) * 1000
                    continue
                if status in (13, 14):
                    raise JudgeUnavailable("Judge0 内部错误，结果不作为学习证据")
                description = data["status"].get("description")
                if status not in _STATUS_NAMES or not isinstance(description, str) or not description.strip():
                    raise ValueError("invalid terminal status")
                result = JudgeResult(
                    # The protocol's numeric ID is authoritative. Do not echo an untrusted
                    # service description into stored/public results or depend on its wording.
                    status=_STATUS_NAMES[status],
                    passed=status == 3,
                    token=token,
                    stdout=decode(data.get("stdout")),
                    stderr=decode(data.get("stderr")),
                    compile_output=decode(data.get("compile_output")),
                    time=_result_number(data.get("time")),
                    memory=_result_number(data.get("memory"), integer=True),
                )
            except (KeyError, TypeError, ValueError, OverflowError, binascii.Error):
                raise JudgeUnavailable("Judge0 返回了无效结果，本次不作为学习证据") from None
            self._record_remote_times(data)
            return result
        raise JudgeUnavailable("Judge0 状态轮询超时，本次不计入掌握度")

    def _record_remote_times(self, data):
        # Missing fields remain unknown, not fabricated zero-duration compilation/queue time.
        for source, target in [("time", "reported_cpu_ms_sum"), ("wall_time", "reported_wall_ms_sum")]:
            try:
                seconds = _result_number(data[source])
                if seconds is None:
                    continue
                value = seconds * 1000
                total = (self.metrics[target] or 0) + value
                if math.isfinite(total):
                    self.metrics[target] = total
                    self.metrics["reported_cpu_samples" if source == "time" else "reported_wall_samples"] += 1
            except (KeyError, TypeError, ValueError, OverflowError):
                pass
        try:
            created = datetime.fromisoformat(data["created_at"].replace("Z", "+00:00"))
            finished = datetime.fromisoformat(data["finished_at"].replace("Z", "+00:00"))
            delta = (finished - created).total_seconds() * 1000
            if delta >= 0:
                self.metrics["remote_turnaround_ms_sum"] = (self.metrics["remote_turnaround_ms_sum"] or 0) + delta
                self.metrics["remote_turnaround_samples"] += 1
        except (KeyError, TypeError, ValueError, AttributeError):
            pass

    def close(self):
        self.client.close()
