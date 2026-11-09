import json
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx


class LLMUnavailable(RuntimeError):
    def __init__(self, message, *, code="provider_unavailable"):
        super().__init__(message)
        self.code = code
        self.http_status = None


def _finish(reason):
    if reason == "length":
        raise LLMUnavailable("回答达到本次输出长度上限，尚未完整生成，请分段提问或重试。", code="output_truncated")
    if reason == "content_filter":
        raise LLMUnavailable("模型服务未返回此问题的完整回答，请调整提问后重试。", code="content_filtered")


def _unwrap_json(text):
    """Some OpenAI-compatible gateways wrap JSON in a markdown fence even when
    response_format=json_object is requested. Strip only an outer fence that wraps
    a JSON object/array; never touch code fences inside string values."""
    t = text.strip()
    if t.startswith("```"):
        newline = t.find("\n")
        if newline != -1:
            inner = t[newline + 1 :].rstrip()
            if inner.endswith("```"):
                inner = inner[:-3].strip()
                if inner.startswith("{") or inner.startswith("["):
                    return inner
    return text


def complete(
    settings,
    messages: list[dict],
    *,
    json_output: bool = False,
    max_output_tokens: int = 1000,
    timeout_seconds: int = 30,
    on_delta=None,
    on_response=None,
) -> str:
    try:
        body = {"model": settings.llm_model, "messages": messages, "temperature": 0.3, "max_tokens": max_output_tokens}
        host = (urlsplit(settings.llm_base_url).hostname or "").lower()
        bailian = host in {
            "dashscope.aliyuncs.com", "dashscope-intl.aliyuncs.com", "dashscope-us.aliyuncs.com",
            "cn-hongkong.dashscope.aliyuncs.com",
        } or host.endswith(".maas.aliyuncs.com")
        if bailian and (settings.llm_model == "qwen3.8-flash" or settings.llm_model.startswith("deepseek-v4")):
            body["enable_thinking"] = False
        # These bounded teaching replies need final content within their token budget.
        # Current DeepSeek models otherwise spend that budget on reasoning by default.
        if urlsplit(settings.llm_base_url).hostname == "api.deepseek.com" and settings.llm_model in {
            "deepseek-chat", "deepseek-flash", "deepseek-v4-flash", "deepseek-v4-flash-vision-exp", "deepseek-v4-pro",
        }:
            body["thinking"] = {"type": "disabled"}
        if json_output:
            body["response_format"] = {"type": "json_object"}
        if on_delta is not None:
            body["stream"] = True
            if bailian and on_response is not None:
                body["stream_options"] = {"include_usage": True}
            pieces, finished, finish_reason = [], False, None
            with httpx.stream(
                "POST", settings.llm_base_url.rstrip("/") + "/chat/completions",
                headers={"Authorization": f"Bearer {settings.llm_api_key}"},
                json=body, timeout=timeout_seconds,
            ) as response:
                response.raise_for_status()
                for line in response.iter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    chunk = json.loads(data)
                    if on_response is not None and isinstance(chunk.get("usage"), dict):
                        on_response(chunk)
                    for choice in chunk.get("choices", []):
                        reason = choice.get("finish_reason")
                        if reason:
                            finish_reason = reason
                        finished |= reason == "stop"
                        delta = choice.get("delta", {}).get("content")
                        if delta:
                            pieces.append(delta)
                            on_delta(delta)
            text = "".join(pieces)
            # Usage may arrive after the terminal choice. Keep its receipt even
            # when the generated JSON was truncated and cannot be published.
            _finish(finish_reason)
            if not finished or not text:
                raise LLMUnavailable("回答传输中断或未完整返回，请重试。", code="incomplete_response")
            return _unwrap_json(text) if json_output else text
        response = httpx.post(
            settings.llm_base_url.rstrip("/") + "/chat/completions",
            headers={"Authorization": f"Bearer {settings.llm_api_key}"},
            json=body,
            timeout=timeout_seconds,
        )
        response.raise_for_status()
        data = response.json()
        if on_response is not None:
            on_response(data)
        choice = data["choices"][0]
        _finish(choice.get("finish_reason"))
        text = choice["message"]["content"]
        if not isinstance(text, str) or not text:
            raise LLMUnavailable("模型未返回回答正文，请重试。", code="empty_response")
        return _unwrap_json(text) if json_output else text
    except httpx.TimeoutException as exc:
        raise LLMUnavailable("模型回答等待超时，请稍后重试。", code="provider_timeout") from exc
    except (httpx.HTTPError, KeyError, IndexError, ValueError, TypeError, AttributeError) as exc:
        status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
        code, message = "provider_unavailable", "模型服务暂不可用，请稍后重试。"
        if status in {401, 403}:
            code, message = "provider_auth", "模型服务认证失败，请联系教师或管理员检查配置。"
        elif status == 429:
            code, message = "provider_rate_limit", "模型服务请求较多，请稍后重试。"
        elif not isinstance(exc, httpx.HTTPError):
            code, message = "invalid_provider_response", "模型返回的数据格式异常，请重试。"
        unavailable = LLMUnavailable(message, code=code)
        unavailable.http_status = status
        raise unavailable from exc


@dataclass
class CompletionReceipt:
    text: str
    usage: dict
    model: str
    request_id: str


def complete_with_usage(settings, messages, **kwargs):
    """Keep the existing transport and expose usage, including rejected output receipts."""
    captured = []

    def receipt(text):
        data = captured[-1] if captured and isinstance(captured[-1], dict) else {}
        usage = data.get("usage") or {}
        usage = {
            key: value for key, value in usage.items()
            if key in {"prompt_tokens", "completion_tokens", "total_tokens"}
            and isinstance(value, int) and not isinstance(value, bool) and value >= 0
        } if isinstance(usage, dict) else {}
        return CompletionReceipt(text, usage, str(data.get("model") or settings.llm_model)[:150], str(data.get("id") or "")[:200])

    try:
        text = complete(settings, messages, on_response=captured.append, **kwargs)
    except LLMUnavailable as exc:
        exc.receipt = receipt("")
        raise
    return receipt(text)
