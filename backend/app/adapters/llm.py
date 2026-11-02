import json
from urllib.parse import urlsplit

import httpx


class LLMUnavailable(RuntimeError):
    pass


def complete(
    settings,
    messages: list[dict],
    *,
    json_output: bool = False,
    max_output_tokens: int = 1000,
    timeout_seconds: int = 30,
    on_delta=None,
) -> str:
    try:
        body = {"model": settings.llm_model, "messages": messages, "temperature": 0.3, "max_tokens": max_output_tokens}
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
            pieces, finished = [], False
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
                    for choice in chunk.get("choices", []):
                        reason = choice.get("finish_reason")
                        if reason in {"length", "content_filter"}:
                            raise ValueError("incomplete response")
                        finished |= reason == "stop"
                        delta = choice.get("delta", {}).get("content")
                        if delta:
                            pieces.append(delta)
                            on_delta(delta)
            text = "".join(pieces)
            if not finished or not text:
                raise ValueError("incomplete stream")
            return text
        response = httpx.post(
            settings.llm_base_url.rstrip("/") + "/chat/completions",
            headers={"Authorization": f"Bearer {settings.llm_api_key}"},
            json=body,
            timeout=timeout_seconds,
        )
        response.raise_for_status()
        choice = response.json()["choices"][0]
        if choice.get("finish_reason") in {"length", "content_filter"}:
            raise ValueError("incomplete response")
        text = choice["message"]["content"]
        if not isinstance(text, str) or not text:
            raise ValueError("empty content")
        return text
    except (httpx.HTTPError, KeyError, IndexError, ValueError, TypeError, AttributeError) as exc:
        raise LLMUnavailable("模型服务调用失败，本条改用规则反馈；请检查模型配置。") from exc
