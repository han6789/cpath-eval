"""Short-lived authenticated self-test summaries; never mastery evidence or persisted grades."""

import base64
import hashlib
import hmac
import json
import secrets
import time

from fastapi import HTTPException

_key = secrets.token_bytes(32)  # Process scoped: restart/multiple processes require a fresh self-test.
TTL_SECONDS = 1800


def issue(user_id, problem_id, code, stdin, result):
    data = {
        "user_id": user_id,
        "problem_id": problem_id,
        "code_hash": hashlib.sha256(code.encode()).hexdigest(),
        "expires": int(time.time()) + TTL_SECONDS,
        "run_id": secrets.token_hex(16),
        "status": result["status"],
        "judge_mode": result["judge_mode"],
        "stdin": stdin[:2000],
        **{k: result.get(k, "")[:3000] for k in ("stdout", "stderr", "compile_output")},
        "time": result.get("time"),
        "summary_truncated": len(stdin) > 2000
        or any(len(result.get(k, "")) > 3000 for k in ("stdout", "stderr", "compile_output")),
    }
    body = base64.urlsafe_b64encode(json.dumps(data, ensure_ascii=True).encode()).decode()
    return body + "." + hmac.new(_key, body.encode(), "sha256").hexdigest()


def verify(receipt, user_id, problem_id, code_hash):
    try:
        body, signature = receipt.rsplit(".", 1)
        if not hmac.compare_digest(signature, hmac.new(_key, body.encode(), "sha256").hexdigest()):
            raise ValueError()
        data = json.loads(base64.urlsafe_b64decode(body))
        if data["expires"] <= time.time():
            raise ValueError()
        if (data["user_id"], data["problem_id"], data["code_hash"]) != (user_id, problem_id, code_hash):
            raise ValueError()
        return data
    except (ValueError, KeyError, TypeError):
        raise HTTPException(409, "自测凭据已过期、来源不符或服务已重启，请重新自测后分析") from None
