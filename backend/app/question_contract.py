"""Objective answers remain teacher-private until a validated student submission."""

import json
import unicodedata
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.course_contract import StableId
from app.problem_authoring_contract import DraftTest

QuestionKind = Literal["single_choice", "multiple_choice", "true_false", "fill_blank"]
RequestId = Annotated[str, Field(min_length=8, max_length=80, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.:-]*$")]
ShortAnswer = Annotated[str, Field(min_length=1, max_length=200)]


def normalize_blank(value, case_sensitive=True):
    value = unicodedata.normalize("NFKC", value).strip()
    return value if case_sensitive else value.casefold()


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Choice(StrictModel):
    id: StableId
    text: str = Field(min_length=1, max_length=2000)


class Blank(StrictModel):
    accepted_answers: list[ShortAnswer] = Field(min_length=1, max_length=10)
    case_sensitive: bool = True

    @model_validator(mode="after")
    def meaningful(self):
        values = [normalize_blank(a, self.case_sensitive) for a in self.accepted_answers]
        if not all(values) or len(set(values)) != len(values):
            raise ValueError("填空答案不得为空或在标准化后重复")
        return self


class ObjectiveContent(StrictModel):
    kind: QuestionKind
    title: str = Field(min_length=1, max_length=200)
    prompt: str = Field(min_length=1, max_length=10000)
    options: list[Choice] = Field(default_factory=list, max_length=20)
    correct_option_ids: list[StableId] = Field(default_factory=list, max_length=20)
    correct_boolean: bool | None = None
    blanks: list[Blank] = Field(default_factory=list, max_length=12)
    explanation: str = Field(default="", max_length=6000)
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=30)
    section_id: StableId | None = None
    points: int = Field(default=100, ge=1, le=1000)
    difficulty: int = Field(default=1, ge=1, le=5)

    @model_validator(mode="after")
    def consistent(self):
        if not self.title.strip() or not self.prompt.strip():
            raise ValueError("标题和题干不得仅包含空白")
        if len(set(self.knowledge_ids)) != len(self.knowledge_ids):
            raise ValueError("知识点不得重复")
        ids = [o.id for o in self.options]
        if len(set(ids)) != len(ids) or any(not o.text.strip() for o in self.options):
            raise ValueError("选项 ID 不得重复，选项文本不得为空")
        answers = self.correct_option_ids
        if self.kind in {"single_choice", "multiple_choice"}:
            if len(ids) < 2 or not answers or len(set(answers)) != len(answers) or not set(answers) <= set(ids):
                raise ValueError("选择题需要至少两个选项和有效且不重复的正确选项 ID")
            if self.kind == "single_choice" and len(answers) != 1:
                raise ValueError("单选题必须且只能有一个正确选项")
            if self.correct_boolean is not None or self.blanks:
                raise ValueError("选择题不能包含判断或填空答案")
        elif self.kind == "true_false":
            if self.correct_boolean is None or self.options or answers or self.blanks:
                raise ValueError("判断题仅允许布尔正确答案")
        elif not self.blanks or self.options or answers or self.correct_boolean is not None:
            raise ValueError("填空题需要至少一个空，不能包含选择或判断答案")
        return self


class QuestionCreate(StrictModel):
    request_id: RequestId
    content: ObjectiveContent


class QuestionUpdate(StrictModel):
    revision: int = Field(ge=0)
    content: ObjectiveContent


class ObjectiveImport(StrictModel):
    version: Literal["objective-bank.v1"]
    questions: list[ObjectiveContent] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def bounded(self):
        if len(json.dumps(self.model_dump(), ensure_ascii=False).encode()) > 2 * 1024 * 1024:
            raise ValueError("导入文件不能超过 2MiB")
        return self


class ObjectiveImportConfirm(ObjectiveImport):
    request_id: RequestId
    preview_digest: str = Field(pattern=r"^[a-f0-9]{64}$")


class StudentAnswer(StrictModel):
    request_id: RequestId
    question_revision: int = Field(ge=0)
    expected_edition_id: StableId | None = None
    option_ids: list[StableId] = Field(default_factory=list, max_length=20)
    boolean: bool | None = None
    blanks: list[Annotated[str, Field(max_length=200)]] = Field(default_factory=list, max_length=12)


class ImportedTest(StrictModel):
    stdin: str = Field(default="", max_length=20000)
    expected_output: str = Field(default="", max_length=20000)
    hidden: bool = True
    weight: float = Field(default=1, gt=0, le=100)
    knowledge_ids: list[StableId] = Field(default_factory=list, max_length=30)
    explanation: str = Field(default="", max_length=1000)


class TestImportPreview(StrictModel):
    version: Literal["programming-tests.v1"]
    revision: int = Field(ge=0)
    tests: list[ImportedTest] = Field(min_length=1, max_length=30)


class TestImportConfirm(StrictModel):
    revision: int = Field(ge=0)
    preview_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    tests: list[DraftTest] = Field(min_length=1, max_length=30)
