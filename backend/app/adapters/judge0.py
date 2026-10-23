import base64
import re
import time
import math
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
    return base64.b64decode(text).decode(errors="replace") if text else ""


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
            raise JudgeUnavailable(f"Judge0 请求失败 ({type(exc).__name__})，请检查地址、认证和服务健康状态") from exc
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
        token = data.get("token")
        if not isinstance(token, str) or not token:
            raise JudgeUnavailable("Judge0 未返回有效任务 token")
        return token

    def poll(self, token: str) -> JudgeResult:
        deadline = time.monotonic() + self.settings.judge0_deadline_seconds
        for _ in range(self.settings.judge0_poll_limit):
            if time.monotonic() >= deadline:
                break
            self.metrics["poll_calls"] += 1
            data = self._request(
                "GET",
                f"/submissions/{token}?base64_encoded=true&fields=status,stdout,stderr,compile_output,time,memory,wall_time,created_at,finished_at",
            )
            try:
                status = data["status"]["id"]
                if status in (1, 2):
                    self.metrics["queued_observations" if status == 1 else "processing_observations"] += 1
                    sleep_started = time.perf_counter()
                    time.sleep(self.settings.judge0_poll_interval)
                    self.metrics["poll_sleep_ms"] += (time.perf_counter() - sleep_started) * 1000
                    continue
                if status >= 13 or status < 3:
                    raise JudgeUnavailable("Judge0 内部错误，结果不作为学习证据")
                self._record_remote_times(data)
                return JudgeResult(
                    status=data["status"]["description"],
                    passed=status == 3,
                    token=token,
                    stdout=decode(data.get("stdout")),
                    stderr=decode(data.get("stderr")),
                    compile_output=decode(data.get("compile_output")),
                    time=float(data["time"]) if data.get("time") is not None else None,
                    memory=int(data["memory"]) if data.get("memory") is not None else None,
                )
            except (KeyError, TypeError, ValueError) as exc:
                raise JudgeUnavailable("Judge0 返回了无效结果") from exc
        raise JudgeUnavailable("Judge0 状态轮询超时，本次不计入掌握度")

    def _record_remote_times(self, data):
        # Missing fields remain unknown, not fabricated zero-duration compilation/queue time.
        for source, target in [("time", "reported_cpu_ms_sum"), ("wall_time", "reported_wall_ms_sum")]:
            try:
                value = float(data[source]) * 1000
                if math.isfinite(value) and value >= 0:
                    self.metrics[target] = (self.metrics[target] or 0) + value
                    self.metrics["reported_cpu_samples" if source == "time" else "reported_wall_samples"] += 1
            except (KeyError, TypeError, ValueError):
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
