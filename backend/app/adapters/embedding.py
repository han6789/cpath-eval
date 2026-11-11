"""OpenAI-compatible embeddings, independent of the chat provider. No silent fake fallback."""

import math
from urllib.parse import urlsplit

import httpx


class EmbeddingUnavailable(RuntimeError):
    pass


def space(settings):
    # Credentials never form part of persisted identity or messages.
    parsed = urlsplit(settings.embedding_base_url)
    return (
        f"{parsed.scheme}://{parsed.hostname}:{parsed.port or 443}{parsed.path.rstrip('/')}"
        f"|{settings.embedding_model}|{settings.embedding_dim}"
    )


def normalize(vector):
    if not isinstance(vector, list) or not vector or len(vector) > 16384:
        raise ValueError("invalid vector shape")
    if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in vector):
        raise ValueError("invalid vector value")
    norm = math.sqrt(sum(v * v for v in vector))
    if not math.isfinite(norm) or norm == 0:
        raise ValueError("zero vector")
    return [v / norm for v in vector]


def embed(settings, texts: list[str], *, on_response=None) -> list[list[float]]:
    from app.services import engine_budget
    if not settings.embedding_api_key or not settings.embedding_model or not settings.embedding_base_url:
        raise EmbeddingUnavailable(
            "Embedding 未配置：请设置 EMBEDDING_API_KEY、EMBEDDING_BASE_URL 和 EMBEDDING_MODEL。"
        )
    vectors = []
    for offset in range(0, len(texts), 16):
        batch = texts[offset : offset + 16]
        ticket = engine_budget.reserve(settings, "embedding", settings.embedding_model, sum(len(t.encode()) + 256 for t in batch))
        usage, succeeded = None, False
        try:
            response = httpx.post(
                settings.embedding_base_url.rstrip("/") + "/embeddings",
                headers={"Authorization": "Bearer " + settings.embedding_api_key},
                json={"model": settings.embedding_model, "input": batch, "encoding_format": "float"},
                timeout=45,
            )
            response.raise_for_status()
            data = response.json()
            usage = data.get("usage") or {}
            if "prompt_tokens" not in usage and type(usage.get("total_tokens")) is int:
                usage["prompt_tokens"] = usage["total_tokens"]
            if on_response is not None:
                on_response(data)
            rows = data["data"]
            if not isinstance(rows, list) or sorted(r["index"] for r in rows) != list(range(len(batch))):
                raise ValueError("incomplete embedding response")
            vectors.extend(normalize(r["embedding"]) for r in sorted(rows, key=lambda r: r["index"]))
            succeeded = True
        except httpx.HTTPStatusError as exc:
            raise EmbeddingUnavailable(f"Embedding 服务 HTTP {exc.response.status_code}，未使用模拟向量。") from None
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
            raise EmbeddingUnavailable("Embedding 请求超时、连接失败或向量格式无效，未使用模拟向量。") from None
        finally:
            engine_budget.settle(ticket, settings, usage, success=succeeded)
    if len({len(v) for v in vectors}) != 1:
        raise EmbeddingUnavailable("Embedding 返回的向量维数不一致。")
    if vectors and len(vectors[0]) != settings.embedding_dim:
        raise EmbeddingUnavailable(
            f"Embedding 返回 {len(vectors[0])} 维向量，与配置 EMBEDDING_DIM={settings.embedding_dim} 不一致。"
        )
    return vectors
