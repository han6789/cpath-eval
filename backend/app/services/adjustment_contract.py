"""A bounded patch to an agreed route, never a replacement goal or grade."""

from typing import Annotated, Literal
from pydantic import Field
from .tutor_contract import Contract, CourseCitation


class Insert(Contract):
    kind: Literal["insert"]
    candidate_id: str = Field(min_length=1, max_length=180)
    phase: int = Field(ge=1, le=6)
    before_step_key: str | None
    mode: Literal["study", "diagnostic", "practice", "challenge", "project"]
    reason: str = Field(min_length=1, max_length=400)


class Move(Contract):
    kind: Literal["move"]
    step_key: str = Field(min_length=1, max_length=100)
    phase: int = Field(ge=1, le=6)
    before_step_key: str | None
    reason: str = Field(min_length=1, max_length=400)


class Remove(Contract):
    kind: Literal["remove"]
    step_key: str = Field(min_length=1, max_length=100)
    reason: str = Field(min_length=1, max_length=400)


Operation = Annotated[Insert | Move | Remove, Field(discriminator="kind")]


class AdjustmentOutput(Contract):
    version: Literal["route-adjustment.v1"]
    decision: Literal["keep", "adjust"]
    rationale: str = Field(min_length=1, max_length=1000)
    evidence_ids: list[str] = Field(min_length=1, max_length=8)
    operations: list[Operation] = Field(max_length=12)
    course_citations: list[CourseCitation] = Field(max_length=5)
