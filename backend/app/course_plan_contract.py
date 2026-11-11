"""Teacher course outlines, separate from published curricula and learner paths."""

from typing import Literal
from pydantic import Field, field_validator
from .book_contract import BookPricing
from .course_contract import Contract, StableId


class PlanSection(Contract):
    id: StableId
    title: str = Field(min_length=1, max_length=200)
    objectives: list[str] = Field(default_factory=list, max_length=12)
    # Existing lesson-generation contract accepts at most ten knowledge points.
    knowledge_ids: list[StableId] = Field(default_factory=list, max_length=10)

    @field_validator("objectives")
    @classmethod
    def objective_text(cls, values):
        if any(not v.strip() or len(v) > 500 for v in values):
            raise ValueError("学习目标须为1至500字符")
        return values


class PlanChapter(Contract):
    id: StableId
    title: str = Field(min_length=1, max_length=200)
    rationale: str = Field(default="", max_length=1000)
    sections: list[PlanSection] = Field(default_factory=list)


class UnassignedKnowledge(Contract):
    knowledge_id: StableId
    reason: str = Field(min_length=1, max_length=1000)


class CourseOutline(Contract):
    version: Literal["course-outline.v1"] = "course-outline.v1"
    title: str = Field(min_length=1, max_length=200)
    objectives: list[str] = Field(default_factory=list, max_length=20)
    chapters: list[PlanChapter] = Field(default_factory=list)
    unassigned: list[UnassignedKnowledge] = Field(default_factory=list)

    @field_validator("objectives")
    @classmethod
    def objective_text(cls, values):
        return PlanSection.objective_text(values)


class GeneratePlan(Contract):
    request_id: StableId
    model: str | None = Field(default=None, min_length=1, max_length=150)
    pricing: BookPricing = Field(default_factory=BookPricing)
    parent_plan_id: StableId | None = None
    parent_revision: int | None = Field(default=None, ge=0)
    acknowledge_uncertain: bool = False
    requirements: str = Field(default="", max_length=3000)
    whole_course: bool = False


class SavePlan(Contract):
    revision: int = Field(ge=0)
    outline: CourseOutline


class ConfirmPlan(Contract):
    revision: int = Field(ge=0)
    reason: str = Field(min_length=1, max_length=1500)
    acknowledge_warnings: bool = False
    acknowledge_unassigned: bool = False


class ReviewCourseDraft(ConfirmPlan):
    body_revision: int = Field(ge=0)
    acknowledge_duplicates: bool = False


class ContinueCourseDraft(Contract):
    revision: int = Field(ge=0)
    request_id: StableId
    acknowledge_uncertain: bool = False
