"""Independent sandbox execution: never create Submission/TestResult or update learning state."""

from contextlib import contextmanager
from dataclasses import asdict
import threading
import time

from fastapi import Depends, HTTPException

from app.adapters.judge0 import Judge0, JudgeLanguageMismatch, JudgeUnavailable
from app.config import get_settings
from .run_receipts import issue

_lock = threading.Lock()
_running = set()
_last_started = {}


def get_judge():
    judge = Judge0(get_settings())
    try:
        yield judge
    finally:
        judge.close()


def runtime_status(judge=Depends(get_judge)):
    started = time.perf_counter()
    try:
        return {
            "status": "ready",
            **judge.ensure_c(),
            "message": "当前练习使用 C，已核对 Judge0 编译器。",
            "check_ms": round((time.perf_counter() - started) * 1000, 3),
        }
    except JudgeLanguageMismatch as exc:
        return {"status": "mismatch", "language": "c", "message": str(exc)}
    except JudgeUnavailable as exc:
        return {"status": "unavailable", "language": "c", "message": str(exc)}


def require_runtime(runtime):
    if runtime["status"] != "ready":
        raise HTTPException(503, runtime["message"])


@contextmanager
def execution_slot(user_id):
    # Bound synchronous sandbox requests per API process; no unbounded job/history cache.
    stamp = time.monotonic()
    with _lock:
        for key in list(_last_started):
            if stamp - _last_started[key] > 60 and key not in _running:
                del _last_started[key]
        if user_id in _running or stamp - _last_started.get(user_id, -100) < 2:
            raise HTTPException(429, "已有自测正在运行或请求过于频繁，请稍后再试。")
        if len(_running) >= 8:
            raise HTTPException(429, "当前自测服务繁忙，请稍后重试。")
        _running.add(user_id)
        _last_started[user_id] = stamp
    try:
        yield
    finally:
        with _lock:
            _running.discard(user_id)


def run_code(user_id, problem, payload, judge):
    with execution_slot(user_id):
        started = time.monotonic()
        try:
            token = judge.submit(payload.code, payload.stdin, None, problem.time_limit, problem.memory_limit)
            result = judge.poll(token)
        except JudgeUnavailable as exc:
            raise HTTPException(503, "自测未完成：" + str(exc)) from None
        data = asdict(result)
        # 'passed' would incorrectly imply passing the problem's tests; self-test has no grade.
        data.pop("passed", None)
        data["output_truncated"] = any(len(data.get(k, "")) > 65536 for k in ("stdout", "stderr", "compile_output"))
        for key in ("stdout", "stderr", "compile_output"):
            data[key] = data.get(key, "")[:65536]
        response = {
            **data,
            "problem_id": problem.id,
            "judge_mode": judge.mode,
            "language": payload.language,
            "elapsed_seconds": round(time.monotonic() - started, 2),
            "purpose": "self_test",
            "message": "仅运行自定义输入，不评分，不更新掌握度或学习路径。",
        }
        response["analysis_receipt"] = issue(user_id, problem.id, payload.code, payload.stdin, response)
        return response
