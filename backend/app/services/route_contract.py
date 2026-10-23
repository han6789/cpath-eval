"""Two model contracts: interpret a goal, then order a real or conceptual route."""

from typing import Literal, Annotated
from pydantic import Field, model_validator
from .tutor_contract import Contract, CourseCitation


class RouteRequest(Contract):
    version: Literal["route-request.v1"] = "route-request.v1"
    goal_text: str = Field(min_length=2, max_length=1000)
    course_id: str | None = Field(default=None, max_length=80)
    max_load: int = Field(default=6, ge=1, le=10)
    expected_path_id: str | None

    @model_validator(mode="after")
    def meaningful(self):
        if len(self.goal_text.strip()) < 2:
            raise ValueError("请描述希望学习的内容")
        return self


class ConfirmRoute(Contract):
    state_revision: str = Field(pattern=r"^[a-f0-9]{64}$")


class GoalMatch(Contract):
    version: Literal["goal-match.v1"]
    interpretation: str = Field(min_length=1, max_length=400)
    knowledge_ids: list[str] = Field(max_length=12)
    coverage: Literal["covered", "partial", "conceptual"]
    uncovered_topics: list[str] = Field(max_length=8)


class StepText(Contract):
    topic: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=400)


class ConceptStep(StepText):
    kind: Literal["concept"]
    candidate_id: None
    entry: Literal["concept_only"]


class ExecutableStep(StepText):
    kind: Literal["study", "diagnostic", "practice", "challenge", "project"]
    candidate_id: str = Field(min_length=1, max_length=180)
    entry: Literal["now", "after_prerequisites"]


RouteStep = Annotated[ConceptStep | ExecutableStep, Field(discriminator="kind")]


class RoutePhase(Contract):
    title: str = Field(min_length=1, max_length=120)
    objective: str = Field(min_length=1, max_length=400)
    steps: list[RouteStep] = Field(min_length=1, max_length=6)


class RouteOutput(Contract):
    version: Literal["learning-route.v1"]
    title: str = Field(min_length=1, max_length=120)
    personalization: str = Field(min_length=1, max_length=1000)
    phases: list[RoutePhase] = Field(min_length=1, max_length=6)
    course_citations: list[CourseCitation] = Field(max_length=5)
