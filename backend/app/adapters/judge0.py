import base64
import time
from dataclasses import dataclass
from typing import Protocol

import httpx
from app.config import Settings


class JudgeUnavailable(RuntimeError):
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

    def submit(self, code: str, stdin: str, expected: str, time_limit: float, memory_limit: int) -> str: ...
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

    def _request(self, method: str, path: str, **kwargs):
        if not self.settings.judge0_url:
            raise JudgeUnavailable("未配置 JUDGE0_URL；应用不会在宿主机运行代码")
        try:
            response = self.client.request(
                method, self.settings.judge0_url.rstrip("/") + path, headers=self.headers, **kwargs
            )
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise JudgeUnavailable(f"Judge0 请求失败 ({type(exc).__name__})，请检查地址、认证和服务健康状态") from exc

    def submit(self, code, stdin, expected, time_limit, memory_limit) -> str:
        data = self._request(
            "POST",
            "/submissions?base64_encoded=true&wait=false",
            json={
                "source_code": encode(code),
                "language_id": self.settings.judge0_language_id,
                "stdin": encode(stdin),
                "expected_output": encode(expected),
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
            data = self._request("GET", f"/submissions/{token}?base64_encoded=true")
            try:
                status = data["status"]["id"]
                if status in (1, 2):
                    time.sleep(self.settings.judge0_poll_interval)
                    continue
                if status >= 13 or status < 3:
                    raise JudgeUnavailable("Judge0 内部错误，结果不作为学习证据")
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

    def close(self):
        self.client.close()
