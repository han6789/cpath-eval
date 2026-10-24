"""Versioned I1/I2 contract: candidates are not authoritative graph records."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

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


class DraftInput(Contract):
    expected_edition_id: StableId | None
    origin: Literal["teacher", "extraction_candidate"] = "teacher"
    curriculum: Curriculum | None = None


class EditDraft(Contract):
    revision: int = Field(ge=0)
    curriculum: Curriculum


class Transition(Contract):
    revision: int = Field(ge=0)


class ReviewInput(Transition):
    approved: bool
    reason: str = Field(min_length=1, max_length=1500)
