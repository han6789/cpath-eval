"""Explicit teacher-provided Markdown, never model output or a publication DTO."""

from pydantic import Field, field_validator

from .course_contract import Contract, StableId


class MarkdownChapterMapping(Contract):
    line: int = Field(ge=1)
    target_chapter_id: StableId


class MarkdownSectionKnowledge(Contract):
    line: int = Field(ge=1)
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=10)


class PreviewMarkdownImport(Contract):
    revision: int = Field(ge=0)
    markdown: str = Field(max_length=200_000)
    source_note: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=1000)
    chapter_mappings: list[MarkdownChapterMapping] = Field(default_factory=list, max_length=100)
    section_knowledge: list[MarkdownSectionKnowledge] = Field(default_factory=list, max_length=100)

    @field_validator("markdown", "source_note", "reason")
    @classmethod
    def unicode_text(cls, value):
        try:
            value.encode("utf-8")
        except UnicodeEncodeError:
            raise ValueError("导入内容必须是有效的 Unicode 文本") from None
        return value

    @field_validator("source_note", "reason")
    @classmethod
    def meaningful_text(cls, value):
        if not value.strip():
            raise ValueError("来源说明和导入理由不得为空白")
        return value


class ApplyMarkdownImport(PreviewMarkdownImport):
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
