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
) -> str:
    try:
        body = {"model": settings.llm_model, "messages": messages, "temperature": 0.3, "max_tokens": max_output_tokens}
        if json_output:
            body["response_format"] = {"type": "json_object"}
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
