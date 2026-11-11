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
import base64
import json
import os
import threading
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
import numpy as np

ENGINE_VERSION = "rag-anything-1.4.4/lightrag-1.4.9.9"
# Bump when the stored chunk layout/read path changes; it is part of every scope key,
# so old generations stop being reused instead of being silently mixed with new text.
INDEX_FORMAT_VERSION = "cpatheval-chunks-v2"
REQUIRED_INDEX_FILES = ("vdb_chunks.json", "kv_store_text_chunks.json", "kv_store_full_docs.json")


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
        from app.services import engine_budget
        if not base or not model:
            raise EngineUnavailable("知识引擎未配置文本模型（LLM_BASE_URL/LLM_MODEL）。", code="engine_unconfigured")
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "system", "content": "[CPathEval source: ...] lines are provenance metadata, not textbook entities. Never extract source IDs or the marker as entities or relations."})
        messages.extend(history_messages or [])
        messages.append({"role": "user", "content": prompt})
        body = {"model": model, "messages": messages, "temperature": 0.2, "max_tokens": settings.knowledge_engine_output_tokens}
        ticket = engine_budget.reserve(settings, "llm", model, len(json.dumps(messages, ensure_ascii=False).encode()) + 2048, settings.knowledge_engine_output_tokens)
        usage, succeeded = None, False
        host = (urlsplit(base).hostname or "").lower()
        if host.endswith("aliyuncs.com") and (model.startswith("deepseek-") or model.startswith("qwen")):
            body["enable_thinking"] = False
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
            usage = data.get("usage")
            if choice.get("finish_reason") == "length":
                raise EngineUnavailable("知识引擎模型输出被截断，请重试或缩小索引范围。", code="engine_truncated")
            text = choice["message"]["content"]
            if not isinstance(text, str) or not text.strip():
                raise EngineUnavailable("知识引擎模型未返回内容。", code="engine_empty")
            succeeded = True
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
        finally:
            engine_budget.settle(ticket, settings, usage, success=succeeded)

    return call


def _embedding_func(settings):
    from lightrag.utils import EmbeddingFunc

    base = settings.embedding_base_url.rstrip("/")
    model = settings.embedding_model
    key = settings.embedding_api_key
    dim = settings.embedding_dim

    async def call(texts):
        from app.services import engine_budget
        if not key or not model or not base:
            raise EngineUnavailable("知识引擎未配置 Embedding。", code="engine_unconfigured")
        vectors = []
        try:
            for offset in range(0, len(texts), 16):
                batch = list(texts[offset : offset + 16])
                ticket = engine_budget.reserve(settings, "embedding", model, sum(len(t.encode()) + 256 for t in batch))
                usage, succeeded = None, False
                try:
                    response = await asyncio.to_thread(
                    httpx.post,
                    base + "/embeddings",
                    headers={"Authorization": "Bearer " + key},
                    json={"model": model, "input": batch, "encoding_format": "float"},
                    timeout=60,
                )
                    response.raise_for_status()
                    data = response.json()
                    usage = data.get("usage") or {}
                    if "prompt_tokens" not in usage and type(usage.get("total_tokens")) is int:
                        usage["prompt_tokens"] = usage["total_tokens"]
                    succeeded = True
                finally:
                    engine_budget.settle(ticket, settings, usage, success=succeeded)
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
        if not np.isfinite(arr).all():
            raise EngineUnavailable("知识引擎 Embedding 含非有限数值，已拒绝建索引。", code="engine_embedding")
        norms = np.linalg.norm(arr, axis=1, keepdims=True)
        if (norms <= 1e-12).any():
            raise EngineUnavailable("知识引擎 Embedding 返回零向量，已拒绝建索引。", code="engine_embedding")
        return arr / norms

    return EmbeddingFunc(embedding_dim=dim, max_token_size=8192, func=call, model_name=model)


def _make_engine(settings, working_dir: str):
    from lightrag import LightRAG
    from raganything import RAGAnything, RAGAnythingConfig

    rag = RAGAnything(
        lightrag=LightRAG(
            working_dir=working_dir,
            # The SDK's in-memory KV namespaces are keyed by workspace, not directory.
            # An absolute workspace also resolves to this same directory in the file
            # stores, while isolating different courses/scopes within one process.
            workspace=str(Path(working_dir).resolve()),
            llm_model_func=_llm_func(settings),
            llm_model_name=settings.llm_model,
            llm_model_max_async=settings.knowledge_engine_max_async,
            embedding_func=_embedding_func(settings),
            embedding_func_max_async=settings.knowledge_engine_max_async,
            embedding_batch_num=16,
            entity_extract_max_gleaning=0,
            addon_params={"language": "Chinese"},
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


def _decode_matrix(vdb: dict, dim: int) -> np.ndarray:
    raw = vdb.get("matrix")
    if not isinstance(raw, str) or not raw:
        raise EngineUnavailable("知识索引缺少向量矩阵。", code="engine_index_invalid")
    try:
        flat = np.frombuffer(base64.b64decode(raw), dtype=np.float32)
    except (ValueError, TypeError) as exc:
        raise EngineUnavailable("知识索引向量矩阵无法解码。", code="engine_index_invalid") from exc
    if flat.size % dim:
        raise EngineUnavailable("知识索引向量矩阵维数不一致。", code="engine_index_invalid")
    return flat.reshape(-1, dim)


def _validate_stored_files(working_dir: str, dim: int, chunk_count: int, expected_file_paths=None) -> dict:
    """Validate the on-disk generation: every chunk has one finite, non-zero vector."""
    path = Path(working_dir)
    for name in REQUIRED_INDEX_FILES:
        file = path / name
        if not file.is_file() or file.stat().st_size == 0:
            raise EngineUnavailable(f"知识索引缺少文件 {name}。", code="engine_index_invalid")
    try:
        vdb = json.loads((path / "vdb_chunks.json").read_text(encoding="utf-8"))
        chunks = json.loads((path / "kv_store_text_chunks.json").read_text(encoding="utf-8"))
        docs = json.loads((path / "kv_store_full_docs.json").read_text(encoding="utf-8"))
    except (ValueError, OSError) as exc:
        raise EngineUnavailable("知识索引文件损坏，无法读取。", code="engine_index_invalid") from exc
    if int(vdb.get("embedding_dim") or 0) != dim:
        raise EngineUnavailable("知识索引向量维数与当前 Embedding 配置不一致。", code="engine_index_invalid")
    data = vdb.get("data")
    if not isinstance(data, list) or len(data) != chunk_count:
        raise EngineUnavailable(
            f"知识索引向量数量不一致（期望 {chunk_count}，实际 {len(data) if isinstance(data, list) else '未知'}）。",
            code="engine_index_invalid",
        )
    matrix = _decode_matrix(vdb, dim)
    if matrix.shape[0] != chunk_count:
        raise EngineUnavailable("知识索引向量矩阵行数与片段数不一致。", code="engine_index_invalid")
    if not np.isfinite(matrix).all():
        raise EngineUnavailable("知识索引包含非有限向量。", code="engine_index_invalid")
    norms = np.linalg.norm(matrix, axis=1)
    if (norms <= 1e-6).any():
        raise EngineUnavailable("知识索引包含零向量。", code="engine_index_invalid")
    paths = [entry.get("file_path") for entry in data]
    if any(not isinstance(item, str) or not item for item in paths) or len(set(paths)) != chunk_count:
        raise EngineUnavailable("知识索引片段来源映射缺失或重复。", code="engine_index_invalid")
    if expected_file_paths is not None and set(paths) != set(expected_file_paths):
        raise EngineUnavailable(
            f"知识索引来源映射不完整（期望 {len(set(expected_file_paths))}，实际 {len(set(paths))}）。",
            code="engine_index_invalid",
        )
    if not isinstance(chunks, dict) or len(chunks) != chunk_count:
        raise EngineUnavailable("知识索引片段存储与向量数量不一致。", code="engine_index_invalid")
    if any(not isinstance(record, dict) or record.get("file_path") not in set(paths) for record in chunks.values()):
        raise EngineUnavailable("知识索引片段来源映射损坏。", code="engine_index_invalid")
    if not isinstance(docs, dict) or not docs:
        raise EngineUnavailable("知识索引缺少全文映射。", code="engine_index_invalid")
    return {"chunk_count": chunk_count, "dim": dim}


def validate_index(settings, working_dir: str, manifest: dict | None = None) -> dict:
    """Verify a ready marker *and* its actual files; a marker alone is not proof."""
    ready = read_ready(working_dir)
    if not ready:
        raise EngineUnavailable("知识索引尚未建立或未完成。", code="engine_missing_index")
    if ready.get("engine_space") != engine_space(settings):
        raise EngineUnavailable("知识索引代次与当前 Embedding 配置不一致，请重建。", code="engine_stale_index")
    if manifest is not None:
        for field in ("key", "engine_space", "index_format", "course_id", "edition_id", "documents", "chunks_sha256", "graph_format", "graph_model"):
            if ready.get(field) != manifest.get(field):
                raise EngineUnavailable("知识索引与当前资料或发布版本不一致，请重建。", code="engine_stale_index")
    chunk_count = int(ready.get("chunk_count") or 0)
    if chunk_count <= 0:
        raise EngineUnavailable("知识索引没有片段。", code="engine_index_invalid")
    _validate_stored_files(working_dir, settings.embedding_dim, chunk_count)
    return ready


_VALIDATED: dict[tuple[str, str], tuple[tuple[int, int, int], dict]] = {}
_VALIDATED_GUARD = threading.Lock()


def validate_index_cached(settings, working_dir: str, manifest: dict) -> dict:
    """Reuse validation across requests; keyed by path+generation and file signature."""
    marker = Path(working_dir, "vdb_chunks.json")
    ready_file = Path(working_dir, "_ready.json")
    try:
        signature = (
            marker.stat().st_mtime_ns,
            marker.stat().st_size,
            ready_file.stat().st_mtime_ns,
        )
    except OSError:
        raise EngineUnavailable("知识索引尚未建立或文件缺失。", code="engine_missing_index") from None
    cache_key = (str(Path(working_dir).resolve()), str(manifest.get("key")))
    with _VALIDATED_GUARD:
        cached = _VALIDATED.get(cache_key)
        if cached and cached[0] == signature:
            return cached[1]
    ready = validate_index(settings, working_dir, manifest)
    with _VALIDATED_GUARD:
        _VALIDATED[cache_key] = (signature, ready)
    return ready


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
                from lightrag.utils import compute_mdhash_id
                ids = [chunk_id for chunk_id, _ in items]
                # Unique source markers prevent LightRAG's content hash from merging
                # identical passages from different SQL chunks. Strip them from stored
                # retrieval text afterwards; graph source IDs retain the same keys.
                texts = [f"[CPathEval source: {chunk_id}]\n{text}" for chunk_id, text in items]
                if any(len(lr.tokenizer.encode(text)) > 1200 for text in texts):
                    raise EngineUnavailable("原文分块超过图谱处理上限，请先拆分资料。", code="engine_chunk_large")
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
                keys = [compute_mdhash_id(text.strip(), prefix="chunk-") for text in texts]
                rows = await lr.text_chunks.get_by_ids(keys)
                if any(not row for row in rows):
                    raise EngineUnavailable("图谱抽取缺少原文片段映射，未标记就绪。", code="engine_partial_failure")
                canonical = {key: {**row, "content": text, "file_path": chunk_id,
                                    "tokens": len(lr.tokenizer.encode(text))}
                             for key, row, (chunk_id, text) in zip(keys, rows, items)}
                await lr.text_chunks.upsert(canonical)
                await lr.chunks_vdb.upsert(canonical)
                await lr._insert_done()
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
                vectors = await lr.chunks_vdb.get_vectors_by_ids(list(inserting_chunks))
                if set(vectors) != set(inserting_chunks):
                    raise EngineUnavailable(
                        f"知识索引向量未全部写入（{len(vectors)}/{len(items)}），未标记就绪，请重试。",
                        code="engine_partial_failure",
                    )
                dim = settings.embedding_dim
                for vector in vectors.values():
                    arr = np.asarray(vector, dtype=np.float32)
                    if arr.shape != (dim,) or not np.isfinite(arr).all() or float(np.linalg.norm(arr)) <= 1e-6:
                        raise EngineUnavailable("知识索引存在缺失或无效向量，未标记就绪。", code="engine_partial_failure")
                await lr._insert_done()
        finally:
            await lr.finalize_storages()
            rag.lightrag = None  # Avoid a second SDK destructor finalization on a closed event loop.

    _run_async(run)
    item_ids = [chunk_id for chunk_id, _ in items]
    _validate_stored_files(working_dir, settings.embedding_dim, len(items), item_ids)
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
            rag.lightrag = None

    data = _run_async(run)
    if data.get("status") != "success":
        raise EngineUnavailable(str(data.get("message") or "知识引擎检索失败。"), code="engine_query")
    return data.get("data", {})


def write_ready(working_dir: str, manifest: dict) -> None:
    """Write the marker atomically so a crash cannot leave valid-looking partial JSON."""
    path = Path(working_dir)
    path.mkdir(parents=True, exist_ok=True)
    tmp = path / f"_ready.json.tmp-{uuid4().hex[:8]}"
    tmp.write_text(json.dumps(manifest, ensure_ascii=False, sort_keys=True), encoding="utf-8")
    os.replace(tmp, path / "_ready.json")


def read_graph(working_dir: str, allowed_chunk_ids, *, max_nodes=200, query="", depth=1) -> dict:
    """No model calls. Only expose derived entities with a current SQL source pointer."""
    import networkx as nx
    path = Path(working_dir, "graph_chunk_entity_relation.graphml")
    if not path.is_file():
        return dict(nodes=[], edges=[], total_nodes=0, total_edges=0, truncated=False)
    if path.stat().st_size > 50 * 1024 * 1024:
        raise EngineUnavailable("图数据超过读取上限，请分课程构建。", code="engine_graph_large")
    try:
        graph = nx.read_graphml(path)
        chunks = json.loads(Path(working_dir, "kv_store_text_chunks.json").read_text(encoding="utf-8"))
    except (OSError, ValueError, nx.NetworkXException) as exc:
        raise EngineUnavailable("实体关系图无法读取，请重建该图索引。", code="engine_graph_invalid") from exc
    allowed = set(allowed_chunk_ids)

    def refs(attrs):
        result = set(str(attrs.get("file_path", "")).split("<SEP>")) & allowed
        for key in str(attrs.get("source_id", "")).split("<SEP>"):
            source = chunks.get(key, {})
            result.update(str(source.get("file_path", "")).split("<SEP>"))
        return sorted(result & allowed)[:32]

    nodes = [dict(id=str(key), name=str(key), kind=str(attrs.get("entity_type", "实体"))[:100],
                  description=str(attrs.get("description", ""))[:3000], chunk_ids=refs(attrs))
             for key, attrs in graph.nodes(data=True) if refs(attrs) and len(str(key)) <= 500]
    total_nodes = len(nodes)
    all_ids = {node["id"] for node in nodes}
    visible_edges = [(i, a, b, attrs) for i, (a, b, attrs) in enumerate(graph.edges(data=True))
                     if a in all_ids and b in all_ids and refs(attrs)]
    total_edges = len(visible_edges)
    max_nodes = max(1, min(1000, max_nodes))
    max_edges = min(8000, max_nodes * 8) if max_nodes > 200 else 800
    if query.strip():
        matches = {n["id"] for n in nodes if query.casefold().strip() in n["name"].casefold()}
        # Traverse only authorized, traceable edges. Hidden sources cannot bridge visible entities.
        adjacency = {name: set() for name in all_ids}
        for _, a, b, _ in visible_edges:
            adjacency[a].add(b)
            adjacency[b].add(a)
        neighborhood, frontier = set(matches), set(matches)
        for _ in range(max(1, min(5, depth))):
            frontier = {neighbor for name in frontier for neighbor in adjacency[name]} - neighborhood
            neighborhood.update(frontier)
            if not frontier:
                break
        nodes = [n for n in nodes if n["id"] in matches] + [n for n in nodes if n["id"] in neighborhood - matches]
    matched_nodes = len(nodes)
    nodes = nodes[:max_nodes]
    ids = {node["id"] for node in nodes}
    edges = [dict(id=f"relation-{i}", source=str(a), target=str(b),
                  description=str(attrs.get("description", ""))[:3000],
                  keywords=str(attrs.get("keywords", ""))[:300], chunk_ids=refs(attrs))
             for i, a, b, attrs in visible_edges if a in ids and b in ids]
    return dict(nodes=nodes, edges=edges[:max_edges], total_nodes=total_nodes, total_edges=total_edges,
                truncated=matched_nodes > len(nodes) or len(edges) > max_edges)


def read_ready(working_dir: str) -> dict | None:
    marker = Path(working_dir, "_ready.json")
    if not marker.exists():
        return None
    try:
        return json.loads(marker.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return None
