"""Optional, server-owned RAG2 evidence; old retrieval messages remain readable."""

from typing import Literal
from pydantic import BaseModel, ConfigDict, Field
from .course_contract import SourceRef


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class GraphKnowledge(Contract):
    id: str
    name: str
    description: str
    source: SourceRef


class GraphRelation(Contract):
    source: str
    target: str
    kind: Literal["PREREQUISITE_OF", "SIMILAR_TO"]
    reason: str
    provenance: SourceRef


class GraphEvidence(Contract):
    status: Literal["available", "no_matches", "unavailable", "stale"]
    backend: Literal["neo4j"] = "neo4j"
    seed_ids: list[str] = Field(default_factory=list, max_length=3)
    nodes: list[GraphKnowledge] = Field(default_factory=list, max_length=12)
    relations: list[GraphRelation] = Field(default_factory=list, max_length=16)


class RagTrace(Contract):
    version: Literal["rag2.v1"] = "rag2.v1"
    scheme: Literal["hybrid", "hybrid_rerank", "hybrid_rerank_graph"]
    route: Literal["concept", "lexical", "relational", "lesson"]
    course_versions: dict[str, str]
    candidate_count: int = Field(ge=0)
    dense_status: Literal["available", "unavailable"]
    lexical: Literal["bm25"] = "bm25"
    reranker_status: Literal["disabled", "applied", "unavailable"]
    reranker_model: str = ""
    reranker_tokens: int | None = Field(default=None, ge=0)
    reranker_estimate_cny: float = Field(default=0, ge=0)
    graph_expanded_nodes: int = Field(default=0, ge=0)
    graph_added_chunks: int = Field(default=0, ge=0)
    context_chars: int = Field(ge=0)
    elapsed_ms: float = Field(ge=0)
    warnings: list[str] = Field(default_factory=list)
