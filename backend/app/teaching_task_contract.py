"""Teaching activity requests never carry grades, model estimates or answers."""

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.course_contract import StableId


class TeachingTaskCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: StableId
    title: str = Field(min_length=1, max_length=200)
    instruction: str = Field(default="", max_length=6000)
    kind: Literal["knowledge_practice"] = "knowledge_practice"
    class_id: StableId
    expected_edition_id: StableId
    student_ids: list[StableId] = Field(min_length=1, max_length=200)
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=80)
    due_at: datetime | None = None

    @field_validator("title")
    @classmethod
    def non_blank(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("请填写任务标题")
        return value

    @field_validator("student_ids", "knowledge_ids")
    @classmethod
    def unique_ids(cls, value):
        if len(set(value)) != len(value):
            raise ValueError("不能重复选择")
        return sorted(value)

    @field_validator("due_at")
    @classmethod
    def aware_due_at(cls, value):
        if value is not None:
            if value.tzinfo is None:
                raise ValueError("截止时间必须包含时区")
            return value.astimezone(timezone.utc)
        return value


class TeachingTaskCancel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0)
