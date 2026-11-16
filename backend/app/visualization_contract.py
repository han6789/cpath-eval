"""Bounded teaching models, never executable code or a Judge0 trace."""

from typing import Annotated, Literal

from pydantic import Field, model_validator

from .course_contract import Contract

SmallInt = Annotated[int, Field(strict=True, ge=-99, le=99)]
Index = Annotated[int, Field(strict=True, ge=0, le=7)]


class VisualSpec(Contract):
    version: Literal["c-visual.v1"]


class LoopSpec(VisualSpec):
    template: Literal["loop"]
    start: int = Field(strict=True, ge=-20, le=20)
    end: int = Field(strict=True, ge=-20, le=20)
    step: int = Field(strict=True, ge=1, le=5)
    condition: Literal["lt", "le"]


class ArraySumSpec(VisualSpec):
    template: Literal["array_sum"]
    values: list[SmallInt] = Field(min_length=1, max_length=12)


class PointerSpec(VisualSpec):
    template: Literal["pointer"]
    values: list[SmallInt] = Field(min_length=2, max_length=8)
    initial_index: Index
    move_to: Index
    write_value: SmallInt

    @model_validator(mode="after")
    def valid_indices(self):
        if self.initial_index >= len(self.values) or self.move_to >= len(self.values):
            raise ValueError("指针下标必须位于数组范围内")
        return self


VisualizationSpec = Annotated[LoopSpec | ArraySumSpec | PointerSpec, Field(discriminator="template")]
