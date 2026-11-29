"""Private, incomplete editor state; never a validated lesson or publication DTO."""

import json
from typing import Annotated, Literal

from pydantic import Field, model_validator

from .course_contract import Contract, StableId
from .lesson_contract import Origin, RelationRef, ResourceRef
from .visualization_contract import VisualizationSpec

MAX_WORKING_DRAFT_BYTES = 1024 * 1024
MAX_TEXT = 200_000
MAX_LIST = 100
MAX_REVISION = 2_147_483_647


class WorkingText(Contract):
    text: str = Field(max_length=MAX_TEXT)
    origin: Origin
    citation_ids: list[StableId] = Field(default_factory=list, max_length=MAX_LIST)
    note: str = Field(default="", max_length=20_000)


class WorkingObjective(Contract):
    id: StableId
    type: Literal["objective"]
    body: WorkingText


class WorkingExplanation(Contract):
    id: StableId
    type: Literal["explanation"]
    body: WorkingText


class WorkingCode(Contract):
    id: StableId
    type: Literal["code"]
    language: Literal["c"] = "c"
    code: WorkingText
    explanation: WorkingText


class WorkingPitfall(Contract):
    id: StableId
    type: Literal["pitfall"]
    mistake: WorkingText
    correction: WorkingText
    counterexample: WorkingText | None = None


class WorkingCheck(Contract):
    id: StableId
    type: Literal["check"]
    activity_id: StableId
    mode: Literal["open_response"] = "open_response"
    prompt: WorkingText
    teacher_notes: str = Field(default="", max_length=20_000)


class WorkingVisualization(Contract):
    id: StableId
    type: Literal["visualization"]
    title: str = Field(max_length=2000)
    caption: WorkingText
    spec: VisualizationSpec


WorkingBlock = Annotated[
    WorkingObjective | WorkingExplanation | WorkingCode | WorkingPitfall | WorkingCheck | WorkingVisualization,
    Field(discriminator="type"),
]


class WorkingSource(Contract):
    kind: Literal["manual", "document", "existing"]
    reference_id: StableId | None = None
    revision: str = Field(default="", max_length=2000)
    locator: str = Field(max_length=2000)
    quote: str = Field(default="", max_length=MAX_TEXT)
    chunk_id: StableId | None = None
    char_start: int | None = Field(default=None, ge=0, le=MAX_REVISION)
    char_end: int | None = Field(default=None, ge=0, le=MAX_REVISION)


class WorkingCitation(Contract):
    id: StableId
    source: WorkingSource


class WorkingContent(Contract):
    title: str = Field(max_length=2000)
    knowledge_ids: list[StableId] = Field(max_length=MAX_LIST)
    relation_refs: list[RelationRef] = Field(max_length=MAX_LIST)
    citations: list[WorkingCitation] = Field(max_length=MAX_LIST)
    blocks: list[WorkingBlock] = Field(max_length=MAX_LIST)
    resource_links: list[ResourceRef] = Field(max_length=MAX_LIST)


class WorkingEditorState(Contract):
    version: Literal["lesson-working-draft.v1"]
    content: WorkingContent
    reason: str = Field(max_length=20_000)


class DeleteWorkingDraft(Contract):
    revision: int = Field(ge=0, lt=MAX_REVISION)
    write_id: StableId


class PutWorkingDraft(DeleteWorkingDraft):
    base_edition_revision: int = Field(ge=0, le=MAX_REVISION)
    base_content_revision: int = Field(ge=0, le=MAX_REVISION)
    editor_state: WorkingEditorState

    @model_validator(mode="after")
    def bounded_state(self):
        try:
            size = len(json.dumps(self.model_dump(), ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        except UnicodeEncodeError:
            raise ValueError("工作稿必须包含有效的 Unicode 文本") from None
        if size > MAX_WORKING_DRAFT_BYTES:
            raise ValueError("工作稿超过1MiB上限，请精简后保存；服务器不会截断文字")
        return self
