"""Explicit test_mock engine transport for API safety tests; never real index evidence.

In-memory scope manifests model a prepared index. Production SQL permissions and
source revalidation still run. File readiness/corruption have separate engine tests.
"""

from sqlalchemy import select

from app.adapters import embedding, knowledge_engine as engine
from app.config import get_settings
from app.models import DocumentChunk
from app.services.engine_retrieval import _chunk_text


def install_test_engine(monkeypatch, factory, tmp_path, vector=None):
    monkeypatch.setenv("KNOWLEDGE_ENGINE_DIR", str(tmp_path / "test_mock-indexes"))
    get_settings.cache_clear()
    manifests = {}

    def validate(settings, path, manifest):
        manifests[path] = manifest
        return manifest

    def query(settings, path, text, **kwargs):
        try:
            query_vector = vector if vector is not None else embedding.embed(settings, [text])[0]
        except embedding.EmbeddingUnavailable as exc:
            raise engine.EngineUnavailable(str(exc), code="engine_embedding") from exc
        with factory() as db:
            chunks = list(db.scalars(select(DocumentChunk).where(
                DocumentChunk.document_id.in_(manifests[path]["documents"])
            )))
            results = []
            for chunk in chunks:
                score = sum(a * b for a, b in zip(query_vector, chunk.vector or [], strict=True))
                if score >= 0.45:
                    results.append({"file_path": chunk.id, "content": _chunk_text(chunk), "similarity": score})
            return {"chunks": sorted(results, key=lambda r: (-r["similarity"], r["file_path"]))}

    monkeypatch.setattr(engine, "validate_index_cached", validate)
    monkeypatch.setattr(engine, "query_index", query)
