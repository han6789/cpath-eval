"""Versioned I1/I2 contract: candidates are not authoritative graph records."""

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

StableId = Annotated[str, Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.:-]*$")]

# Used by publication; seed compatibility adds only the structural Section type.
NODE_KINDS = {
    "Course",
    "Chapter",
    "Section",
    "KnowledgePoint",
    "Skill",
    "Problem",
    "PracticeProject",
    "LearningResource",
    "ErrorPattern",
}
EDGE_TYPES = {
    "PART_OF": ({"Chapter", "Section", "KnowledgePoint"}, {"Course", "Chapter", "Section"}),
    "PREREQUISITE_OF": ({"KnowledgePoint"}, {"KnowledgePoint"}),
    "SIMILAR_TO": ({"KnowledgePoint"}, {"KnowledgePoint"}),
    "INDICATES_GAP_IN": ({"ErrorPattern"}, {"KnowledgePoint"}),
    "TESTS": ({"Problem"}, {"KnowledgePoint", "Skill"}),
    "COVERS": ({"PracticeProject"}, {"KnowledgePoint", "Skill"}),
    "EXPLAINS": ({"LearningResource"}, {"KnowledgePoint"}),
}


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class SourceRef(Contract):
    kind: Literal["manual", "document", "existing"]
    reference_id: StableId | None = None
    revision: str = Field(default="", max_length=100)
    locator: str = Field(min_length=1, max_length=200)
    quote: str = Field(default="", max_length=1500)
    chunk_id: StableId | None = None
    char_start: int | None = Field(default=None, ge=0)
    char_end: int | None = Field(default=None, ge=0)


class ExtractedNodeReview(Contract):
    node_id: StableId
    name: str = Field(min_length=1, max_length=200)
    kind: Literal["Chapter", "Section", "KnowledgePoint"]
    source: SourceRef
    confidence: float = Field(ge=0, le=1)
    matches: list[StableId] = Field(default_factory=list, max_length=30)
    resolution: Literal["pending", "keep", "merge", "drop"] = "pending"
    target_id: StableId | None = None


class ExtractedRelationReview(Contract):
    id: StableId
    source: StableId
    target: StableId
    kind: Literal["PREREQUISITE_OF", "SIMILAR_TO"]
    reason: str = Field(min_length=1, max_length=500)
    provenance: SourceRef
    confidence: float = Field(ge=0, le=1)
    resolution: Literal["pending", "keep", "drop"] = "pending"


class ExtractionTrace(Contract):
    version: Literal["course-extraction.v1"] = "course-extraction.v1"
    document_id: StableId
    document_revision: str = Field(min_length=1, max_length=100)
    event_key: str = Field(pattern=r"^[a-f0-9]{64}$")
    model: str = Field(min_length=1, max_length=150)
    intent: Literal["outline", "concepts", "prerequisites"]
    chunk_ids: list[StableId] = Field(min_length=1, max_length=8)
    nodes: list[ExtractedNodeReview] = Field(max_length=18)
    relations: list[ExtractedRelationReview] = Field(max_length=24)
    warnings: list[str] = Field(default_factory=list, max_length=12)


class CurriculumNode(Contract):
    id: StableId
    kind: Literal["Chapter", "Section", "KnowledgePoint", "Skill", "ErrorPattern"]
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=6000)
    parent_id: StableId | None = None
    position: int = Field(default=0, ge=0, le=10000)
    knowledge_type: Literal["概念", "操作", "策略"] = "概念"
    is_demo: bool = False
    source: SourceRef


class CurriculumRelation(Contract):
    source: StableId
    target: StableId
    kind: Literal["PREREQUISITE_OF", "SIMILAR_TO", "INDICATES_GAP_IN"]
    reason: str = Field(min_length=1, max_length=1000)
    provenance: SourceRef


class ResourceBinding(Contract):
    kind: Literal["problem", "project", "card", "document"]
    target_id: StableId
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=100)
    skill_ids: list[StableId] = Field(default_factory=list, max_length=100)
    visibility: Literal["student", "teacher"] = "student"
    source: SourceRef


class Curriculum(Contract):
    version: Literal["course-ontology.v1"] = "course-ontology.v1"
    nodes: list[CurriculumNode] = Field(default_factory=list, max_length=1000)
    relations: list[CurriculumRelation] = Field(default_factory=list, max_length=3000)
    resources: list[ResourceBinding] = Field(default_factory=list, max_length=1000)
    extraction: ExtractionTrace | None = None


def parse_curriculum(value):
    """Read a stored/draft payload with its declared version; never add v2 defaults to v1."""
    if isinstance(value, Curriculum):
        return value
    if isinstance(value, BaseModel):
        return parse_curriculum(value.model_dump())
    if not isinstance(value, dict):
        raise ValueError("课程内容必须为对象")
    version = value.get("version")
    if version in (None, "course-ontology.v1"):
        return Curriculum.model_validate(value)
    if version == "course-ontology.v2":
        from .lesson_contract import CurriculumV2

        return CurriculumV2.model_validate(value)
    raise ValueError("不支持的课程内容版本")


class DraftInput(Contract):
    expected_edition_id: StableId | None
    origin: Literal["teacher", "extraction_candidate"] = "teacher"
    curriculum: Any = None

    @field_validator("curriculum", mode="before")
    @classmethod
    def curriculum_version(cls, value):
        return None if value is None else parse_curriculum(value)


class EditDraft(Contract):
    revision: int = Field(ge=0)
    curriculum: Any

    @field_validator("curriculum", mode="before")
    @classmethod
    def curriculum_version(cls, value):
        return parse_curriculum(value)


class Transition(Contract):
    revision: int = Field(ge=0)


class ReviewInput(Transition):
    approved: bool
    reason: str = Field(min_length=1, max_length=1500)


class PreparePublication(Transition):
    acknowledge_review: Literal[True]
    reason: str = Field(min_length=1, max_length=1500)
