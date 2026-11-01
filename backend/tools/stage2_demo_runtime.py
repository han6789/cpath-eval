"""Isolated demo provider audit: forwards real requests, never synthesizes results.

The approved Flash override disables provider thinking for the existing contracts.
Conservative peak prices: input CNY 2/M, output CNY 8/M, embeddings free.
Failures consume their full reservation when provider usage cannot be recovered.
Only one process may use this ledger at a time (builder or demo API, never both).
"""

import atexit
import hashlib
import json
import os
from pathlib import Path
import threading
import time
from urllib.parse import urlsplit

import httpx

LOCK = threading.RLock()
LEASES = {}


def release(directory):
    handle = LEASES.pop(str(directory.resolve()), None)
    if handle is not None:
        handle.close()


@atexit.register
def release_all():
    for directory in list(LEASES):
        release(Path(directory))


def lease(directory):
    key = str(directory.resolve())
    if key in LEASES:
        raise RuntimeError("本进程已经使用该费用账本")
    handle = (directory / ".provider-ledger.lock").open("a+b")
    try:
        if handle.tell() == 0:
            handle.write(b"0")
            handle.flush()
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        raise RuntimeError("演示账本正在使用，请先停止另一构建器或演示服务") from None
    LEASES[key] = handle


def save(path, data):
    path = Path(path)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    temp.replace(path)


def install(directory, settings):
    """Audit actual transport, without overriding application dependencies/services."""
    lease(directory)
    ledger_path = directory / "provider-calls.private.json"
    ledger = json.loads(ledger_path.read_text(encoding="utf-8")) if ledger_path.exists() else dict(
        budget_cny=3.0, charged_upper_cny=0.0, calls=[],
        pricing="deepseek-flash peak: input 2 CNY/M, output 8 CNY/M; BAAI/bge-m3 free",
    )
    llm_host = urlsplit(settings.llm_base_url).netloc
    embedding_host = urlsplit(settings.embedding_base_url).netloc
    judge_host = urlsplit(settings.judge0_url).netloc
    original = httpx.Client.send

    def send(client, request, *args, **kwargs):
        host, path = request.url.host, request.url.path
        kind = "llm" if host == llm_host and path.endswith("/chat/completions") else (
            "embedding" if host == embedding_host and path.endswith("/embeddings") else (
                "judge0" if host == judge_host else None))
        if kind is None:
            return original(client, request, *args, **kwargs)
        with LOCK:
            body = json.loads(request.content) if request.method == "POST" else {}
            reserve = 0.0
            if kind == "llm":
                if body.get("model") != "deepseek-flash":
                    raise httpx.RequestError("隔离演示仅授权 deepseek-flash", request=request)
                body["thinking"] = {"type": "disabled"}
                if "course-extraction.v1" in body["messages"][0]["content"]:
                    # Demo-specific scope instruction, still sent to the real model.
                    # Never repair, replace or invent its returned candidate objects.
                    body["messages"][0]["content"] += (
                        "\n本次教师自编资料的抽取范围：只抽取标题作为1个Chapter及定义行冒号前的4个知识点名。"
                        "不抽取例句中的其他术语，不创建Section。知识点名称必须逐字复制定义行冒号前的文字；"
                        "不要添加符号或解释作为名称。引用完整定义行。关系也只在这4个知识点之间提取。"
                    )
                if body.get("stream"):
                    body["stream_options"] = {"include_usage": True}
                # UTF-8 byte count bounds the byte tokenizer; include full payload as a margin.
                reserve = (len(json.dumps(body, ensure_ascii=False).encode()) * 2
                           + body.get("max_tokens", 1000) * 8) / 1_000_000
                if ledger["charged_upper_cny"] + reserve > ledger["budget_cny"]:
                    raise httpx.RequestError("已到演示预算保护线，拒绝新调用", request=request)
                headers = {k: v for k, v in request.headers.items() if k.lower() != "content-length"}
                request = httpx.Request(request.method, request.url, headers=headers, json=body,
                                        extensions=request.extensions)
            record = dict(kind=kind, method=request.method, path=path, started_at=time.time(),
                          model=body.get("model"), reservation_cny=reserve)
            ledger["charged_upper_cny"] += reserve
            ledger["calls"].append(record)
            save(ledger_path, ledger)
            started = time.monotonic()
            try:
                response = original(client, request, *args, **kwargs)
                response.read()
                record["http_status"] = response.status_code
                if kind in {"llm", "embedding"} and response.is_success:
                    if body.get("stream"):
                        events = [json.loads(line[5:].strip()) for line in response.text.splitlines()
                                  if line.startswith("data:") and line[5:].strip() != "[DONE]"]
                        data = next((e for e in reversed(events) if e.get("usage")), {})
                    else:
                        data = response.json()
                    record["usage"] = data.get("usage", {})
                    if kind == "llm" and record["usage"].get("total_tokens"):
                        usage = record["usage"]
                        charge = (usage.get("prompt_tokens", 0) * 2 + usage.get("completion_tokens", 0) * 8) / 1_000_000
                        ledger["charged_upper_cny"] += charge - reserve
                        record["charge_upper_cny"] = charge
                    if kind == "llm" and not body.get("stream"):
                        # No keys/headers/request bodies, student records or private tests.
                        record["provider_id"] = data.get("id")
                        record["choices"] = data.get("choices")
                    if kind == "embedding":
                        record["vectors"] = len(data.get("data", []))
                        record["dimensions"] = sorted({len(d.get("embedding", [])) for d in data.get("data", [])})
                if kind == "judge0" and request.method == "POST" and response.is_success:
                    token = response.json().get("token", "")
                    record["token_sha256"] = hashlib.sha256(token.encode()).hexdigest()
                return response
            except Exception as exc:
                record["error_type"] = type(exc).__name__
                raise
            finally:
                record["seconds"] = round(time.monotonic() - started, 3)
                save(ledger_path, ledger)

    httpx.Client.send = send
    return ledger
