"""RAG-Anything knowledge engine transport (LightRAG core).

The engine is a derived, rebuildable retrieval index. SQL ``DocumentChunk`` rows stay
authoritative for sources and permissions; every engine chunk carries the business
``chunk_id`` as its ``file_path`` so retrieval maps back to verifiable original text.

No silent fake fallback: missing configuration or provider failure raises
``EngineUnavailable``. Indexes are scope-isolated by working directory; the caller
decides which documents enter an index *before* any model call.
"""

from __future__ import annotations

import asyncio
import json
import os
import threading
from pathlib import Path
from urllib.parse import urlsplit

import httpx
import numpy as np

ENGINE_VERSION = "rag-anything-1.4.4/lightrag-1.4.9.9"


class EngineUnavailable(RuntimeError):
    def __init__(self, message, *, code="engine_unavailable"):
        super().__init__(message)
        self.code = code


def engine_space(settings) -> str:
    # Vector indexes depend only on the embedding model/dimension and engine version,
    # NOT on the chat text model: switching the LLM must not invalidate built indexes.
    parsed = urlsplit(settings.embedding_base_url)
    embed = f"{parsed.scheme}://{parsed.hostname}:{parsed.port or 443}{parsed.path.rstrip('/')}|{settings.embedding_model}|{settings.embedding_dim}"
    return f"{ENGINE_VERSION}|{embed}"


def _strip_fences(text: str) -> str:
    t = (text or "").strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else t[3:]
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3]
    return t.strip()


def _llm_func(settings):
    base = settings.llm_base_url.rstrip("/")
    model = settings.llm_model
    key = settings.llm_api_key
    timeout = settings.knowledge_engine_timeout_seconds

    async def call(prompt, system_prompt=None, history_messages=None, **kwargs):
        if not base or not model:
            raise EngineUnavailable("知识引擎未配置文本模型（LLM_BASE_URL/LLM_MODEL）。", code="engine_unconfigured")
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.extend(history_messages or [])
        messages.append({"role": "user", "content": prompt})
        body = {"model": model, "messages": messages, "temperature": 0.2, "max_tokens": 2000}
        host = (urlsplit(base).hostname or "").lower()
        if host == "api.deepseek.com" and model in {
            "deepseek-chat", "deepseek-flash", "deepseek-v4-flash", "deepseek-v4-pro",
        }:
            body["thinking"] = {"type": "disabled"}
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                response = await client.post(
                    base + "/chat/completions", headers={"Authorization": f"Bearer {key}"}, json=body
                )
                response.raise_for_status()
                data = response.json()
            choice = data["choices"][0]
            if choice.get("finish_reason") == "length":
                raise EngineUnavailable("知识引擎模型输出被截断，请重试或缩小索引范围。", code="engine_truncated")
            text = choice["message"]["content"]
            if not isinstance(text, str) or not text.strip():
                raise EngineUnavailable("知识引擎模型未返回内容。", code="engine_empty")
            return _strip_fences(text)
        except EngineUnavailable:
            raise
        except httpx.TimeoutException as exc:
            raise EngineUnavailable("知识引擎模型请求超时。", code="engine_timeout") from exc
        except httpx.HTTPStatusError as exc:
            raise EngineUnavailable(
                f"知识引擎模型服务 HTTP {exc.response.status_code}。", code="engine_provider"
            ) from None
        except (httpx.HTTPError, KeyError, IndexError, ValueError, TypeError) as exc:
            raise EngineUnavailable("知识引擎模型请求失败或返回格式异常。", code="engine_provider") from exc

    return call


def _embedding_func(settings):
    from lightrag.utils import EmbeddingFunc

    base = settings.embedding_base_url.rstrip("/")
    model = settings.embedding_model
    key = settings.embedding_api_key
    dim = settings.embedding_dim

    async def call(texts):
        if not key or not model or not base:
            raise EngineUnavailable("知识引擎未配置 Embedding。", code="engine_unconfigured")
        vectors = []
        try:
            for offset in range(0, len(texts), 16):
                batch = list(texts[offset : offset + 16])
                response = await asyncio.to_thread(
                    httpx.post,
                    base + "/embeddings",
                    headers={"Authorization": "Bearer " + key},
                    json={"model": model, "input": batch, "encoding_format": "float"},
                    timeout=60,
                )
                response.raise_for_status()
                data = response.json()
                rows = sorted(data["data"], key=lambda r: r["index"])
                if [r["index"] for r in rows] != list(range(len(batch))):
                    raise ValueError("incomplete embedding response")
                vectors.extend(r["embedding"] for r in rows)
        except EngineUnavailable:
            raise
        except httpx.HTTPStatusError as exc:
            raise EngineUnavailable(
                f"知识引擎 Embedding HTTP {exc.response.status_code}。", code="engine_embedding"
            ) from None
        except (httpx.HTTPError, KeyError, ValueError, TypeError) as exc:
            raise EngineUnavailable("知识引擎 Embedding 请求失败或向量格式异常。", code="engine_embedding") from exc
        arr = np.asarray(vectors, dtype=np.float32)
        if arr.ndim != 2 or arr.shape[0] != len(texts) or arr.shape[1] != dim:
            raise EngineUnavailable("知识引擎 Embedding 维数与配置不一致。", code="engine_embedding")
        norms = np.linalg.norm(arr, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return arr / norms

    return EmbeddingFunc(embedding_dim=dim, max_token_size=8192, func=call, model_name=model)


def _make_engine(settings, working_dir: str):
    from lightrag import LightRAG
    from raganything import RAGAnything, RAGAnythingConfig

    rag = RAGAnything(
        lightrag=LightRAG(
            working_dir=working_dir,
            llm_model_func=_llm_func(settings),
            llm_model_name=settings.llm_model,
            llm_model_max_async=settings.knowledge_engine_max_async,
            embedding_func=_embedding_func(settings),
            embedding_func_max_async=settings.knowledge_engine_max_async,
            embedding_batch_num=16,
            entity_extract_max_gleaning=0,
            chunk_token_size=1200,
            chunk_overlap_token_size=0,
            enable_llm_cache=False,
            enable_llm_cache_for_entity_extract=False,
        ),
        config=RAGAnythingConfig(
            working_dir=working_dir,
            enable_image_processing=False,
            enable_table_processing=False,
            enable_equation_processing=False,
        ),
    )
    return rag


def _run_async(coro_factory):
    """Run all engine coroutines on ONE persistent event loop.

    LightRAG/nano-vectordb cache asyncio locks bound to the loop that first used them;
    running build and query on separate ``asyncio.run`` loops raises "bound to a different
    event loop". A dedicated loop thread keeps every engine operation on the same loop and
    is safe to call from sync FastAPI endpoints and worker threads.
    """
    global _ENGINE_LOOP, _ENGINE_THREAD
    with _ENGINE_LOOP_GUARD:
        if _ENGINE_LOOP is None or _ENGINE_LOOP.is_closed():
            _ENGINE_LOOP = asyncio.new_event_loop()
            _ENGINE_THREAD = threading.Thread(
                target=_ENGINE_LOOP.run_forever, name="knowledge-engine-loop", daemon=True
            )
            _ENGINE_THREAD.start()
        loop = _ENGINE_LOOP
    return asyncio.run_coroutine_threadsafe(coro_factory(), loop).result()


_ENGINE_LOOP = None
_ENGINE_THREAD = None
_ENGINE_LOOP_GUARD = threading.Lock()


def build_index(settings, working_dir: str, items: list[tuple[str, str]], *, graph: bool = False) -> dict:
    """Insert ``(chunk_id, text)`` items; ``file_path`` carries the business chunk id.

    Default is a fast vector-only index (embeddings only, no per-chunk LLM entity
    extraction). Benchmarks showed LightRAG entity extraction costs ~30-60s per chunk
    on the reasoning text model, making whole-book indexing impractical; the teaching
    graph is teacher-reviewed SQL anyway. Pass ``graph=True`` to also run LightRAG
    entity/relation extraction (slow, opt-in background step for knowledge candidates).
    """
    if not items:
        raise EngineUnavailable("没有可索引的资料片段。", code="engine_empty")
    os.makedirs(working_dir, exist_ok=True)

    async def run():
        rag = _make_engine(settings, working_dir)
        lr = rag.lightrag
        await lr.initialize_storages()
        try:
            if graph:
                ids = [chunk_id for chunk_id, _ in items]
                texts = [text for _, text in items]
                await lr.ainsert(input=texts, ids=ids, file_paths=ids)
                # LightRAG logs per-document extraction failures but does not raise; a partial
                # index must never be marked ready. Verify every inserted document processed.
                counts = await lr.doc_status.get_status_counts()
                processed = int(counts.get("processed", 0))
                failed = int(counts.get("failed", 0))
                if failed or processed < len(items):
                    raise EngineUnavailable(
                        f"知识索引未全部成功（processed={processed}/{len(items)}，failed={failed}），未标记就绪，请重试。",
                        code="engine_partial_failure",
                    )
            else:
                from lightrag.utils import compute_mdhash_id

                new_docs, inserting_chunks = {}, {}
                for index, (chunk_id, text) in enumerate(items):
                    new_docs[chunk_id] = {"content": text, "file_path": chunk_id}
                    chunk_key = compute_mdhash_id(chunk_id + text, prefix="chunk-")
                    inserting_chunks[chunk_key] = {
                        "content": text,
                        "full_doc_id": chunk_id,
                        "tokens": len(lr.tokenizer.encode(text)),
                        "chunk_order_index": index,
                        "file_path": chunk_id,
                    }
                await asyncio.gather(
                    lr.chunks_vdb.upsert(inserting_chunks),
                    lr.full_docs.upsert(new_docs),
                    lr.text_chunks.upsert(inserting_chunks),
                )
                missing = await lr.text_chunks.filter_keys(set(inserting_chunks))
                if missing:
                    raise EngineUnavailable(
                        f"知识索引未全部写入（缺失 {len(missing)}/{len(items)}），未标记就绪，请重试。",
                        code="engine_partial_failure",
                    )
                await lr._insert_done()
        finally:
            await lr.finalize_storages()

    _run_async(run)
    return {"indexed_chunks": len(items), "graph": graph}


def query_index(settings, working_dir: str, query: str, *, chunk_top_k: int = 6, top_k: int = 20, mode: str = "naive") -> dict:
    """Structured retrieval (no answer generation). Returns entities/relationships/chunks.

    ``naive`` (default) is pure vector retrieval over chunks: one embedding call, no LLM
    keyword extraction, fast student-facing latency. ``mix`` additionally uses the engine
    graph when an index was built with ``graph=True`` (costs an LLM keyword call).
    """
    from lightrag import QueryParam

    if not Path(working_dir).exists():
        raise EngineUnavailable("课程知识索引尚未建立。", code="engine_missing_index")

    async def run():
        rag = _make_engine(settings, working_dir)
        await rag.lightrag.initialize_storages()
        try:
            return await rag.lightrag.aquery_data(
                query, param=QueryParam(mode=mode, chunk_top_k=chunk_top_k, top_k=top_k, enable_rerank=False)
            )
        finally:
            await rag.lightrag.finalize_storages()

    data = _run_async(run)
    if data.get("status") != "success":
        raise EngineUnavailable(str(data.get("message") or "知识引擎检索失败。"), code="engine_query")
    return data.get("data", {})


def write_ready(working_dir: str, manifest: dict) -> None:
    Path(working_dir, "_ready.json").write_text(
        json.dumps(manifest, ensure_ascii=False, sort_keys=True), encoding="utf-8"
    )


def read_ready(working_dir: str) -> dict | None:
    marker = Path(working_dir, "_ready.json")
    if not marker.exists():
        return None
    try:
        return json.loads(marker.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return None