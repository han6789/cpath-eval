"""Bounded document extraction and explicit teacher resolution; no graph writer."""

from typing import Literal
from pydantic import Field
from .course_contract import Contract, StableId


class ExtractRequest(Contract):
    document_revision: str = Field(min_length=1, max_length=100)
    expected_edition_id: StableId | None
    chunk_ids: list[StableId] = Field(min_length=1, max_length=8)
    intent: Literal["outline", "concepts", "prerequisites"] = "concepts"


class Quote(Contract):
    chunk_id: StableId
    quote: str = Field(min_length=2, max_length=500)


class ExtractNode(Contract):
    key: StableId
    kind: Literal["Chapter", "Section", "KnowledgePoint"]
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=1500)
    parent_key: StableId | None
    knowledge_type: Literal["概念", "操作", "策略"] = "概念"
    confidence: float = Field(ge=0, le=1)
    source: Quote


class ExtractRelation(Contract):
    source_key: StableId
    target_key: StableId
    kind: Literal["PREREQUISITE_OF", "SIMILAR_TO"]
    reason: str = Field(min_length=1, max_length=500)
    confidence: float = Field(ge=0, le=1)
    source: Quote


class ExtractOutput(Contract):
    version: Literal["course-extraction.v1"]
    nodes: list[ExtractNode] = Field(min_length=1, max_length=18)
    relations: list[ExtractRelation] = Field(max_length=24)
    warnings: list[str] = Field(max_length=8)


class NodeDecision(Contract):
    node_id: StableId
    action: Literal["keep", "merge", "drop"]
    target_id: StableId | None = None


class RelationDecision(Contract):
    relation_id: StableId
    action: Literal["keep", "drop"]


class ResolveRequest(Contract):
    revision: int = Field(ge=0)
    nodes: list[NodeDecision] = Field(max_length=18)
    relations: list[RelationDecision] = Field(max_length=24)
