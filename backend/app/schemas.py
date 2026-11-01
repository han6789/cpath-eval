from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, model_serializer, model_validator

from app.course_contract import StableId


class LoginInput(BaseModel):
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=200)


class PasswordInput(BaseModel):
    current_password: str = Field(max_length=200)
    new_password: str = Field(min_length=12, max_length=200)


class CodeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    problem_id: str = Field(max_length=80)
    code: str = Field(min_length=1, max_length=30000)
    language: Literal["c"] = "c"


class RunInput(CodeInput):
    stdin: str = Field(default="", max_length=20000)


class PathInput(BaseModel):
    goals: list[str] = Field(default_factory=list, max_length=10)
    max_load: int = Field(default=6, ge=1, le=10)
    replace_ai: bool = False


class SelectionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    start: int = Field(ge=0, le=60000)
    end: int = Field(ge=0, le=60000)


class LessonContextInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    course_id: StableId
    edition_id: StableId
    section_id: StableId
    content_revision: int = Field(ge=1)
    block_id: StableId


class ChatInput(BaseModel):
    _claimed_step_id: str | None = PrivateAttr(default=None)
    context_version: Literal["tutor-context.v1"] = "tutor-context.v1"
    session_id: str | None = None
    problem_id: str | None = None
    course_id: StableId | None = None
    lesson_context: LessonContextInput | None = Field(default=None, exclude=True)
    current_code: str | None = Field(default=None, max_length=30000)
    expected_path_id: str | None = None
    expected_submission_id: str | None = None
    message: str = Field(min_length=1, max_length=4000)
    hint_level: int = Field(default=1, ge=1, le=3)
    focus: Literal["draft", "submission", "self_test"] = "draft"
    analysis_submission_id: str | None = Field(default=None, max_length=80)
    self_test_receipt: str | None = Field(default=None, max_length=100000)
    selection: SelectionInput | None = None
    guided: bool = False
    activity_id: str | None = Field(default=None, max_length=80)
    activity_revision: int | None = Field(default=None, ge=0)
    request_id: str | None = Field(default=None, min_length=8, max_length=80)
    teaching_action: Literal["start", "answer", "hint", "explain"] = "start"

    @model_serializer(mode="wrap")
    def serialize_compatible_request(self, handler):
        data = handler(self)
        # v1 guided hashes include every legacy default. Omit only the new,
        # unbound course field; exclude_none/exclude_unset would change v1 hashes.
        if self.course_id is None:
            data.pop("course_id", None)
        return data

    @model_validator(mode="after")
    def analysis_source(self):
        if (self.focus == "submission") != bool(self.analysis_submission_id):
            raise ValueError("正式评测分析必须指定且只能使用正式提交ID")
        if (self.focus == "self_test") != bool(self.self_test_receipt):
            raise ValueError("自测分析必须指定且只能使用服务端自测凭据")
        if self.guided:
            if not self.problem_id or not self.request_id:
                raise ValueError("教学活动需要题目和幂等请求ID")
            if bool(self.activity_id) != (self.activity_revision is not None):
                raise ValueError("教学活动ID和版本必须同时提供")
            if self.teaching_action != "start" and not self.activity_id:
                raise ValueError("继续教学活动需要活动ID")
        elif self.activity_id or self.request_id or self.activity_revision is not None:
            raise ValueError("活动字段仅用于引导式教学")
        if self.lesson_context is not None:
            if self.course_id is not None:
                raise ValueError("小节课程范围由 lesson_context 提供")
            if self.guided:
                raise ValueError("小节问答不能启用引导式教学")
            if self.problem_id is not None:
                raise ValueError("小节问答不能关联题目")
            if self.current_code is not None or self.selection is not None:
                raise ValueError("小节问答不能提交代码或代码选区")
            if self.focus != "draft" or self.analysis_submission_id is not None or self.self_test_receipt is not None:
                raise ValueError("小节问答不支持正式评测分析或自测凭据")
            if self.expected_submission_id is not None:
                raise ValueError("小节问答不支持正式评测版本")
            if (
                self.activity_id is not None
                or self.activity_revision is not None
                or self.request_id is not None
                or self.teaching_action != "start"
            ):
                raise ValueError("小节问答不支持引导式活动参数")
        return self


class TestInput(BaseModel):
    stdin: str = Field(max_length=20000)
    expected_output: str = Field(max_length=20000)
    hidden: bool = True
    weight: float = Field(default=1, gt=0, le=100)
    knowledge_ids: list[str] = Field(default_factory=list)


class ProblemInput(BaseModel):
    course_id: str = "course-c"
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=10000)
    input_description: str = Field(min_length=1, max_length=2000)
    output_description: str = Field(min_length=1, max_length=2000)
    starter_code: str = Field(default="#include <stdio.h>\nint main(void) { return 0; }", max_length=30000)
    difficulty: int = Field(ge=1, le=5)
    time_limit: float = Field(default=2, gt=0, le=10)
    memory_limit: int = Field(default=128000, ge=16000, le=256000)
    weights: dict[str, float] = Field(default_factory=lambda: {"correctness": 1.0})
    knowledge_ids: list[str] = Field(min_length=1, max_length=30)
    tests: list[TestInput] = Field(min_length=3, max_length=30)

    @model_validator(mode="after")
    def check_weights(self):
        from app.algorithms.assessment import score_submission

        score_submission([], self.weights, "", self.time_limit)
        if not any(not t.hidden for t in self.tests):
            raise ValueError("至少提供一个公开样例")
        if not any(t.hidden for t in self.tests):
            raise ValueError("至少提供一个隐藏用例")
        return self


class ProjectInput(BaseModel):
    course_id: str = "course-c"
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=10000)
    difficulty: int = Field(ge=1, le=5)
    cognitive_load: int = Field(ge=1, le=10)
    skills: list[str] = Field(min_length=1, max_length=30)
    recommendation_conditions: dict = Field(default_factory=lambda: {"min_readiness": 0.6})
    rubric: dict[str, int] = Field(default_factory=lambda: {"功能正确性": 60, "边界情况": 20, "结构与资源管理": 20})
    knowledge_ids: list[str] = Field(min_length=1, max_length=30)
    problem_ids: list[str] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def check_rubric(self):
        if sum(self.rubric.values()) != 100 or any(v < 0 for v in self.rubric.values()):
            raise ValueError("评分标准权重必须非负且合计100")
        return self


class KnowledgeInput(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    chapter: str = Field(min_length=1, max_length=80)
    knowledge_type: Literal["概念", "操作", "策略"] = "概念"
    description: str = Field(min_length=1, max_length=10000)


class EdgeInput(BaseModel):
    source: str
    target: str
    kind: Literal["PREREQUISITE_OF", "PART_OF", "TESTS", "COVERS", "INDICATES_GAP_IN", "EXPLAINS", "SIMILAR_TO"]
    description: str = Field(min_length=1, max_length=1000)


class ProjectWorkInput(BaseModel):
    artifact: str = Field(min_length=20, max_length=30000)


class ReviewInput(BaseModel):
    scores: dict[str, float]
    review: str = Field(min_length=5, max_length=4000)

    @model_validator(mode="after")
    def finite_scores(self):
        import math

        if not all(math.isfinite(v) for v in self.scores.values()):
            raise ValueError("得分必须是有限数值")
        return self
