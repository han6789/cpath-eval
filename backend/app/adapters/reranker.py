"""Bounded BGE cross-encoder HTTP stage; no local model and no fake scores."""

from dataclasses import dataclass
import math
import httpx


class RerankerUnavailable(RuntimeError):
    pass


@dataclass
class RerankReceipt:
    scores: list[float]
    tokens: int | None
    estimate_cny: float


def rerank(settings, query, documents):
    if not documents or len(documents) > 32:
        raise RerankerUnavailable("重排候选数量无效")
    # Reuse an embedding credential ONLY with the same configured provider URL.
    base = settings.rag_reranker_base_url or settings.embedding_base_url
    key = settings.rag_reranker_api_key or (
        settings.embedding_api_key
        if not settings.rag_reranker_base_url or base.rstrip("/") == settings.embedding_base_url.rstrip("/")
        else ""
    )
    if not settings.rag_reranker_enabled or not base or not key or not settings.rag_reranker_model:
        raise RerankerUnavailable("重排服务未配置，保留混合排序")
    try:
        response = httpx.post(
            base.rstrip("/") + "/rerank",
            headers={"Authorization": "Bearer " + key},
            json={
                "model": settings.rag_reranker_model,
                "query": query[:3000],
                "documents": documents,
                "top_n": len(documents),
                "return_documents": False,
            },
            timeout=25,
        )
        response.raise_for_status()
        data = response.json()
        rows = data["results"]
        if len(rows) != len(documents) or any(type(r["index"]) is not int for r in rows):
            raise ValueError("incomplete ranking")
        if sorted(r["index"] for r in rows) != list(range(len(documents))):
            raise ValueError("invalid indices")
        scores = [r["relevance_score"] for r in sorted(rows, key=lambda r: r["index"])]
        if any(type(s) not in (int, float) or not math.isfinite(s) or not 0 <= s <= 1 for s in scores):
            raise ValueError("invalid scores")
        usage = data.get("usage") or {}
        count = usage.get("total_tokens", usage.get("prompt_tokens"))
        count = count if type(count) is int and count >= 0 else None
        # Conservative accounting ceiling, not a provider invoice or claim of free calls.
        estimate = (
            count if count is not None else sum(len(d.encode()) for d in documents) + len(query.encode())
        ) / 1_000_000
        return RerankReceipt(scores, count, estimate)
    except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError):
        raise RerankerUnavailable("重排服务失败或响应不完整，保留混合排序") from None
