"""Read-only compatibility for stored rag2.v1 SQL evidence; no retrieval/providers."""

from sqlalchemy import select
from app.adapters.embedding import space
from app.config import get_settings
from app.models import DocumentChunk
from . import course_scope as scopes, materials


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
