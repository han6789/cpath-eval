import httpx


class LLMUnavailable(RuntimeError):
    pass


def complete(settings, messages: list[dict]) -> str:
    try:
        response = httpx.post(
            settings.llm_base_url.rstrip("/") + "/chat/completions",
            headers={"Authorization": f"Bearer {settings.llm_api_key}"},
            json={"model": settings.llm_model, "messages": messages, "temperature": 0.3, "max_tokens": 1000},
            timeout=30,
        )
        response.raise_for_status()
        text = response.json()["choices"][0]["message"]["content"]
        if not isinstance(text, str) or not text:
            raise ValueError("empty content")
        return text
    except (httpx.HTTPError, KeyError, ValueError, TypeError) as exc:
        raise LLMUnavailable("模型服务调用失败，本条改用规则反馈；请检查模型配置。") from exc
