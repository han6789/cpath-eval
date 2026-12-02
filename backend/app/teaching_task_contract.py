"""Teaching activity requests never carry grades, model estimates or answers."""

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.course_contract import StableId


class FollowUpTrigger(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["objective", "programming"]
    id: StableId


class TeachingFollowUpCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    student_id: StableId
    knowledge_id: StableId
    trigger: FollowUpTrigger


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
    follow_ups: list[TeachingFollowUpCreate] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def follow_up_scope(self):
        pairs = [(item.student_id, item.knowledge_id) for item in self.follow_ups]
        if len(set(pairs)) != len(pairs):
            raise ValueError("同一学生与知识点不能重复跟进")
        if any(sid not in self.student_ids or kid not in self.knowledge_ids for sid, kid in pairs):
            raise ValueError("跟进对象必须属于本次任务的学生与知识点")
        self.follow_ups.sort(key=lambda item: (item.student_id, item.knowledge_id))
        return self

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


class TeachingFollowUpReview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: StableId
    expected_revision: int = Field(ge=0)
    feedback: str = Field(min_length=1, max_length=6000)

    @field_validator("feedback")
    @classmethod
    def non_blank_feedback(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("请填写教师反馈")
        return value
