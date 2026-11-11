"""Batch lessons reuse the existing I3 teaching block contract."""

from typing import Literal
from pydantic import Field
from .course_contract import Contract, StableId
from .lesson_contract import GenBlock, LessonContentWrite, RelationRef


class KnowledgeCoverage(Contract):
    knowledge_id: StableId
    block_keys: list[StableId] = Field(min_length=1, max_length=18)


class ExampleTest(Contract):
    block_id: StableId
    stdin: str = Field(default="", max_length=2000)
    expected_output: str = Field(max_length=4000)


class BodyOutput(Contract):
    title: str = Field(min_length=1, max_length=200)
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=10)
    blocks: list[GenBlock] = Field(min_length=1, max_length=18)
    relation_refs: list[RelationRef] = Field(default_factory=list, max_length=20)
    coverage: list[KnowledgeCoverage] = Field(min_length=1, max_length=10)
    example_tests: list[ExampleTest] = Field(default_factory=list, max_length=6)
    warnings: list[str] = Field(default_factory=list, max_length=8)


class CreateBody(Contract):
    model: str | None = Field(default=None, min_length=1, max_length=150)
    allow_unconfirmed: bool = False


class ImportBody(Contract):
    expected_edition_id: StableId | None
    reason: str = Field(min_length=1, max_length=1500)


class QueueBody(Contract):
    request_id: StableId
    scope: Literal["section", "chapter", "course"]
    target_ids: list[StableId] = Field(default_factory=list)
    regenerate: bool = False
    acknowledge_uncertain: bool = False


class BodyTransition(Contract):
    revision: int = Field(ge=0)
    reason: str = Field(min_length=1, max_length=1500)


class AdoptBody(BodyTransition):
    generation_id: StableId
    replace_existing: bool = False


class SaveBody(BodyTransition):
    content: LessonContentWrite
    coverage: dict[StableId, list[StableId]]
    example_tests: list[ExampleTest] = Field(default_factory=list, max_length=6)
    generation_id: StableId | None = None
    replace_existing: bool = False


class ReviewBody(BodyTransition):
    adopt_unedited: bool = False
    acknowledge_duplicates: bool = False
