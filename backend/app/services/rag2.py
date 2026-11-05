"""Permission-first hybrid retrieval and SQL-verified Neo4j evidence, incrementally composed."""

from collections import defaultdict
import json
from time import perf_counter

from sqlalchemy import select
from app.adapters.embedding import EmbeddingUnavailable, embed, space
from app.adapters.graph import GraphUnavailable, Neo4jGraph
from app.adapters.reranker import RerankerUnavailable, rerank
from app.config import get_settings
from app.models import DocumentChunk
from app.rag_contract import GraphEvidence, GraphKnowledge, GraphRelation, RagTrace
from . import course_scope as scopes, materials
from .rag_lexical import bm25, lexical_query, route, rrf, tokens

CANDIDATES = 16


def graph_seeds(query, nodes, ranked):
    hits = {id: rank for rank, id in enumerate(ranked[:3])}
    # Single Chinese characters and punctuation are weak evidence of an entity match.
    meaningful = {t for t in tokens(query) if len(t) >= 2}
    candidates = [n for n in nodes.values() if n["source"]["chunk_id"] in hits]
    scored = [(len(meaningful & {t for t in tokens(n["name"]) if len(t) >= 2}), n) for n in candidates]
    positive = [(score, n) for score, n in scored if score]
    if positive:
        return [
            n["id"]
            for _, n in sorted(positive, key=lambda p: (-p[0], hits[p[1]["source"]["chunk_id"]], p[1]["id"]))[:3]
        ]
    # With no lexical anchor, expand one knowledge point from the closest hit only.
    return [n["id"] for n in sorted(candidates, key=lambda n: (hits[n["source"]["chunk_id"]], n["id"]))[:1]]


def valid_ref(ref, chunks, documents):
    chunk = chunks.get(ref.get("chunk_id"))
    doc = documents.get(ref.get("reference_id"))
    start, end = ref.get("char_start"), ref.get("char_end")
    return bool(
        ref.get("kind") == "document"
        and chunk
        and doc
        and chunk.document_id == doc.id
        and ref.get("revision") == doc.content_hash
        and type(start) is int
        and type(end) is int
        and 0 <= start < end <= len(chunk.content)
        and ref.get("quote") == chunk.content[start:end]
    )


def published_metadata(db, courses, chunks, documents):
    """Only immutable, currently published SQL knowledge/relations; no draft extraction."""
    nodes, relations = {}, {}
    for cid in sorted(courses):
        edition = scopes.published(db, cid)
        if not edition:
            continue
        for node in edition.payload["nodes"]:
            if node["kind"] == "KnowledgePoint" and valid_ref(node["source"], chunks, documents):
                nodes[node["id"]] = node
        for relation in edition.payload["relations"]:
            if relation["kind"] in {"PREREQUISITE_OF", "SIMILAR_TO"} and valid_ref(
                relation["provenance"], chunks, documents
            ):
                key = (relation["source"], relation["target"], relation["kind"])
                # Endpoints must belong to this same publication, even for a multi-course teacher.
                own = {n["id"] for n in edition.payload["nodes"] if n["kind"] == "KnowledgePoint"}
                if relation["source"] in own and relation["target"] in own:
                    relations[key] = relation
    return nodes, {k: v for k, v in relations.items() if k[0] in nodes and k[1] in nodes}


def expand_graph(settings, seeds, nodes, relations):
    try:
        graph = Neo4jGraph(settings)
    except Exception as exc:
        raise GraphUnavailable("Neo4j配置不可用，未将SQL结果冒充图查询") from exc
    try:
        result = graph.expand(seeds, list(nodes), depth=settings.rag_graph_depth)
    finally:
        graph.close()
    if set(result["found_seeds"]) != set(seeds):
        return GraphEvidence(status="stale", seed_ids=seeds)
    selected, edges = set(seeds), {}
    for path in result["paths"]:
        keys = [(e["source"], e["target"], e["kind"]) for e in path["edges"]]
        # Reject the ENTIRE path if any projected edge was removed or never published in SQL.
        if not keys or any(k not in relations for k in keys) or not set(path["nodes"]) <= nodes.keys():
            continue
        if len(selected | set(path["nodes"])) > 12 or len(set(edges) | set(keys)) > 16:
            continue
        selected.update(path["nodes"])
        edges.update({k: relations[k] for k in keys})
    return GraphEvidence(
        status="available" if edges else "no_matches",
        seed_ids=seeds,
        nodes=[
            GraphKnowledge(**{k: nodes[id][k] for k in ["id", "name", "description", "source"]})
            for id in sorted(selected)
        ],
        relations=[GraphRelation(**e) for _, e in sorted(edges.items())],
    )


def graph_prompt(graph):
    """Compact projection for the model; full SQL-verified evidence remains stored."""
    if not graph:
        return None
    names = {n.id: n.name for n in graph.nodes}
    def source(ref):
        return dict(chunk_id=ref.chunk_id, locator=ref.locator, quote=ref.quote)
    return dict(status=graph.status, backend=graph.backend,
                knowledge=[dict(name=n.name, description=n.description, source=source(n.source)) for n in graph.nodes],
                relations=[dict(source=names[r.source], target=names[r.target], kind=r.kind,
                                reason=r.reason, evidence=source(r.provenance)) for r in graph.relations])


def _graph_text(graph):
    return json.dumps(graph_prompt(graph), ensure_ascii=False, separators=(",", ":")) if graph else ""


def pack_context(sources, graph, budget):
    """Same text budget for all schemes; graph text spends it, never receives extra space.

    Snippets are literal contiguous slices. No summary or generated quote is substituted.
    The count covers evidence text (not transport IDs/keys), consistently for A/B/C/D.
    """
    original = graph.model_copy(deep=True) if graph else None
    if original:
        graph = GraphEvidence(status=original.status, seed_ids=original.seed_ids)
        lookup = {n.id: n.model_copy(update={"description": n.description[:200]}) for n in original.nodes}
        # Keep a relationship together with its endpoints; do not evict all edges first.
        for edge in original.relations:
            ids = {n.id for n in graph.nodes} | {edge.source, edge.target}
            proposal = graph.model_copy(
                update={"nodes": [lookup[id] for id in sorted(ids)], "relations": [*graph.relations, edge]}
            )
            if len(_graph_text(proposal)) <= budget // 4:
                graph = proposal
        for node in lookup.values():
            if node.id not in {n.id for n in graph.nodes}:
                proposal = graph.model_copy(update={"nodes": [*graph.nodes, node]})
                if len(_graph_text(proposal)) <= budget // 4:
                    graph = proposal
    remaining = budget - len(_graph_text(graph))
    # Preserve complete high-ranked passages instead of chopping EVERY source
    # to 200-500 characters and losing definitions near the end of each chunk.
    packed = []
    for source in sources[:5]:
        if remaining < 80:
            break
        excerpt = source.excerpt[:remaining]
        if len(excerpt) < len(source.excerpt):
            boundary = max(excerpt.rfind("\n"), excerpt.rfind(". "), excerpt.rfind("; "))
            if boundary >= len(excerpt) * 0.7:
                excerpt = excerpt[:boundary + 1]
        packed.append(source.model_copy(update={"excerpt": excerpt}))
        remaining -= len(excerpt)
    used = sum(len(s.excerpt) for s in packed) + len(_graph_text(graph))
    return packed, graph, used


def graph_current(db, user, retrieval):
    diag, graph = retrieval.diagnostics, retrieval.graph_context
    if not graph or (not graph.nodes and not graph.relations):
        return True
    if not diag:
        return False
    courses, documents = materials.retrieval_documents(db, user, course_scope=list(diag.course_versions))
    docs = {d.id: d for d in documents if d.status == "indexed" and d.embedding_space == space(get_settings())}
    chunks = {c.id: c for c in db.scalars(select(DocumentChunk).where(DocumentChunk.document_id.in_(docs)))}
    nodes, edges = published_metadata(db, courses, chunks, docs)
    for node in graph.nodes:
        current = nodes.get(node.id)
        if not current or node.name != current["name"] or node.description != current["description"][:200]:
            return False
        if node.source.model_dump() != current["source"]:
            return False
    for edge in graph.relations:
        current = edges.get((edge.source, edge.target, edge.kind))
        if not current or edge.model_dump() != current:
            return False
    return True


def retrieve(
    db,
    user,
    *,
    query,
    problem=None,
    knowledge=(),
    assessment=None,
    course_scope=None,
    document_scope=None,
    lesson_sources=(),
    question=None,
    _scheme=None,
    _limit=5,
    _query_vector=None,
    _pack=True,
    _reranker=None,
    _settings=None,
):
    started = perf_counter()
    settings = _settings or get_settings()
    decision = route(question or query, bool(lesson_sources))
    scheme = _scheme or (
        "hybrid_rerank_graph"
        if settings.rag_graph_enabled and decision in {"relational", "lesson"}
        else "hybrid_rerank"
        if settings.rag_reranker_enabled
        else "hybrid"
    )
    if scheme not in {"hybrid", "hybrid_rerank", "hybrid_rerank_graph"}:
        raise ValueError("invalid retrieval scheme")
    courses, documents = materials.retrieval_documents(db, user, problem, course_scope, document_scope)
    gaps = materials.resource_gaps(db, user, courses, documents, knowledge)
    docs = {d.id: d for d in documents if d.status == "indexed" and d.embedding_space == space(settings)}
    if not docs:
        return materials.Retrieval(
            status="insufficient", message="课程资料证据不足：没有合法的已发布索引。", resource_gaps=gaps
        )
    chunks = {
        c.id: c
        for c in db.scalars(select(DocumentChunk).where(DocumentChunk.document_id.in_(docs)).order_by(DocumentChunk.id))
    }
    nodes, relations = published_metadata(db, courses, chunks, docs)
    metadata = defaultdict(list)
    for node in nodes.values():
        metadata[node["source"]["chunk_id"]].append(node["name"])
    warnings = []
    dense_status, vector = "available", _query_vector
    if vector is None:
        try:
            vector = embed(settings, [materials.embedding_query(query, problem, knowledge, assessment)])[0]
        except EmbeddingUnavailable:
            vector, dense_status = [], "unavailable"
            warnings.append("向量服务不可用，当前仅使用合法资料的关键词证据。")
    ranked_dense = materials.dense_ranks(chunks.values(), vector, settings.rag_min_similarity) if vector else []
    similarities = {c.id: score for score, c in ranked_dense}
    dense = [c.id for _, c in ranked_dense[:CANDIDATES]]
    lexical, _ = bm25(lexical_query(question or query), {c.id: c.content + "\n" + "\n".join(metadata[c.id]) for c in chunks.values()})
    weights = [2.0, 1.0] if decision == "concept" else [1.0, 1.0]
    lists = [dense, lexical[:CANDIDATES]]
    preferred = [id for id in lesson_sources if id in chunks]
    if preferred:
        lists.append(preferred[:5])
        weights.append(0.35)
    ranked, _ = rrf(lists, weights)
    ranked = ranked[:CANDIDATES]
    graph, added, expanded = None, 0, 0
    if scheme == "hybrid_rerank_graph":
        seeds = graph_seeds(question or query, nodes, ranked)
        if seeds:
            try:
                graph = expand_graph(settings, seeds, nodes, relations)
            except GraphUnavailable:
                graph = GraphEvidence(status="unavailable", seed_ids=seeds)
                warnings.append("Neo4j查询不可用，当前回答未使用图谱扩展。")
            if graph.status == "stale":
                warnings.append("Neo4j投影缺少种子节点，当前回答未使用图谱扩展。")
            expanded = len(set(n.id for n in graph.nodes) - set(seeds))
            graph_chunks = list(
                dict.fromkeys(
                    [n.source.chunk_id for n in graph.nodes if n.id not in seeds]
                    + [r.provenance.chunk_id for r in graph.relations]
                )
            )
            extra = [id for id in graph_chunks if id in chunks and id not in ranked]
            added = min(4, len(extra))
            ranked = ranked[: CANDIDATES - added] + extra[:added]
        else:
            graph = GraphEvidence(status="no_matches")
    status, receipt = "disabled", None
    if scheme != "hybrid" and ranked:
        try:
            receipt = (_reranker or rerank)(settings, question or query, [chunks[id].content for id in ranked])
            scores = dict(zip(ranked, receipt.scores, strict=True))
            ranked.sort(key=lambda id: (-scores[id], id))
            status = "applied"
        except RerankerUnavailable as exc:
            status = "unavailable"
            warnings.append(str(exc))
    sources = []
    for id in ranked[:_limit]:
        c = chunks[id]
        d = docs[c.document_id]
        sources.append(
            materials.Source(
                chunk_id=id,
                document_id=d.id,
                document_name=d.filename,
                course_id=d.course_id,
                page=c.page,
                chapter=c.chapter,
                locator=c.locator,
                excerpt=c.content,
                similarity=round(similarities.get(id, 0.0), 6),
                document_revision=d.updated_at.isoformat(),
            )
        )
    if _pack:
        sources, graph, used = pack_context(sources, graph, settings.rag_context_chars)
    else:
        used = sum(len(s.excerpt) for s in sources) + len(_graph_text(graph))
    diag = RagTrace(
        scheme=scheme,
        route=decision,
        course_versions=scopes.versions(db, courses),
        candidate_count=len(ranked),
        dense_status=dense_status,
        reranker_status=status,
        reranker_model=settings.rag_reranker_model if scheme != "hybrid" else "",
        reranker_tokens=receipt.tokens if receipt else None,
        reranker_estimate_cny=receipt.estimate_cny if receipt else 0.0,
        graph_expanded_nodes=expanded,
        graph_added_chunks=added,
        context_chars=used,
        elapsed_ms=round((perf_counter() - started) * 1000, 3),
        warnings=warnings,
    )
    return materials.Retrieval(
        status="available" if sources else "insufficient",
        message="检索片段仅提供课程依据，不代表已证实学生薄弱知识。"
        if sources
        else "课程资料证据不足，不能编造教材出处。",
        sources=sources,
        graph_context=graph,
        diagnostics=diag,
        resource_gaps=gaps,
    )
