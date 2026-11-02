"""Full-document analysis uses bounded calls, not a bounded course workspace."""

from typing import Literal
from pydantic import Field
from .course_contract import Contract, StableId
from .extraction_contract import ExtractNode, ExtractRelation


class BookPricing(Contract):
    input_per_million_cny: float = Field(default=3, gt=0, le=10000)
    output_per_million_cny: float = Field(default=12, gt=0, le=10000)
    note: str = Field(default="保守预算费率，非提供商账单；请按所选模型核对", min_length=1, max_length=500)


class CreateAnalysis(Contract):
    request_id: StableId
    document_ids: list[StableId] = Field(min_length=1)
    model: str | None = Field(default=None, min_length=1, max_length=150)
    budget_cny: float = Field(default=3, gt=0, le=3)
    pricing: BookPricing = Field(default_factory=BookPricing)


class ChunkCoverage(Contract):
    chunk_id: StableId
    status: Literal["extracted", "no_knowledge"]
    reason: str = Field(min_length=1, max_length=500)


class BatchOutput(Contract):
    version: Literal["book-analysis.v1"]
    nodes: list[ExtractNode] = Field(max_length=18)
    relations: list[ExtractRelation] = Field(max_length=24)
    coverage: list[ChunkCoverage] = Field(min_length=1, max_length=8)
    warnings: list[str] = Field(default_factory=list, max_length=8)


class RelationRepairOutput(Contract):
    relations: list[ExtractRelation] = Field(max_length=24)
    coverage: list[ChunkCoverage] | None = Field(default=None, min_length=1, max_length=8)


class WorkspaceRevision(Contract):
    revision: int = Field(ge=0)


class RetryBatch(WorkspaceRevision):
    acknowledge_uncertain: bool = False
    use_current_prompt: bool = False


class EditBookNode(WorkspaceRevision):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=6000)
    parent_id: StableId | None = None
    status: Literal["pending", "approved", "rejected"] = "approved"
    teacher_note: str = Field(min_length=1, max_length=1500)


class MergeBookNode(WorkspaceRevision):
    target_id: StableId
    reason: str = Field(min_length=1, max_length=1500)


class EditBookRelation(WorkspaceRevision):
    status: Literal["approved", "rejected"]
    reason: str = Field(min_length=1, max_length=1500)


class ReviewBook(WorkspaceRevision):
    approve_pending: bool = False
    reason: str = Field(min_length=1, max_length=1500)
