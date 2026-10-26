"""Private problem authoring DTOs. Drafts and validation reports are teacher-only."""

import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.course_contract import StableId

DEFAULT_STARTER = "#include <stdio.h>\nint main(void) { return 0; }"
DEFAULT_CONTENT = {
    "title": "",
    "description": "",
    "input_description": "",
    "output_description": "",
    "constraints_text": "",
    "starter_code": DEFAULT_STARTER,
    "reference_code": "",
    "difficulty": 1,
    "time_limit": 2.0,
    "memory_limit": 128000,
    "weights": {"correctness": 1.0},
    "knowledge_ids": [],
    "tests": [],
}
DRAFT_STATUSES = ("draft", "validating", "validated", "validation_failed", "published")
VALIDATION_STATUSES = ("queued", "running", "passed", "failed", "service_error", "stale")
DraftStatus = Literal["draft", "validating", "validated", "validation_failed", "published"]


class DraftTest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: StableId
    stdin: str = Field(default="", max_length=20000)
    expected_output: str = Field(default="", max_length=20000)
    hidden: bool = True
    weight: float = Field(default=1, gt=0, le=100)
    knowledge_ids: list[StableId] = Field(default_factory=list, max_length=30)
    explanation: str = Field(default="", max_length=1000)


class DraftContent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=10000)
    input_description: str = Field(default="", max_length=2000)
    output_description: str = Field(default="", max_length=2000)
    constraints_text: str = Field(default="", max_length=2000)
    starter_code: str = Field(default=DEFAULT_STARTER, max_length=30000)
    reference_code: str = Field(default="", max_length=30000)
    difficulty: int = Field(default=1, ge=1, le=5)
    time_limit: float = Field(default=2, gt=0, le=10)
    memory_limit: int = Field(default=128000, ge=16000, le=256000)
    weights: dict[str, float] = Field(default_factory=lambda: {"correctness": 1.0})
    knowledge_ids: list[StableId] = Field(default_factory=list, max_length=30)
    tests: list[DraftTest] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def consistent(self):
        from app.algorithms.assessment import score_submission

        score_submission([], self.weights, "", self.time_limit)
        if len(json.dumps(self.model_dump(), ensure_ascii=False).encode()) > 2 * 1024 * 1024:
            raise ValueError("草稿内容不能超过2MiB")
        if len(set(self.knowledge_ids)) != len(self.knowledge_ids):
            raise ValueError("题目知识点不得重复")
        if len({test.id for test in self.tests}) != len(self.tests):
            raise ValueError("用例 ID 不得重复")
        knowledge = set(self.knowledge_ids)
        for test in self.tests:
            if len(set(test.knowledge_ids)) != len(test.knowledge_ids):
                raise ValueError("用例知识点不得重复")
            if not set(test.knowledge_ids) <= knowledge:
                raise ValueError("用例知识点必须属于题目知识点")
        return self


class DraftCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    course_id: StableId
    request_id: str = Field(min_length=8, max_length=80, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.:-]*$")
    base_problem_id: StableId | None = None


class DraftUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int = Field(ge=0)
    content: DraftContent


class ValidationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int = Field(ge=0)
    request_id: str = Field(min_length=8, max_length=80, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.:-]*$")


class PublishRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int = Field(ge=0)
    validation_id: StableId
