"""I4 student learning read/write DTOs; no teacher-only fields are accepted."""

import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.course_contract import StableId


class CoursePositionWrite(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: Literal["course-position-write.v1"]
    edition_id: StableId
    revision: int = Field(ge=0)
    write_id: str = Field(min_length=8, max_length=80)
    section_id: StableId
    content_revision: int = Field(ge=1)
    block_id: StableId
    offset_ratio: float = Field(ge=0, le=1)
    read_block_ids: list[StableId] = Field(default_factory=list)

    @field_validator("offset_ratio")
    @classmethod
    def finite_offset(cls, value):
        if not math.isfinite(value):
            raise ValueError("offset_ratio 必须是有限数值")
        return value

    @field_validator("read_block_ids")
    @classmethod
    def unique_read_blocks(cls, values):
        unique = list(dict.fromkeys(values))
        if len(unique) > 18:
            raise ValueError("read_block_ids 去重后最多18项")
        return unique
