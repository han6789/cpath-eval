"""I3 lesson content contract: proposals are separate from the adopted body.

Versioned JSON only; no SQL table. Model output uses local keys and can never
carry authoritative fields (author, review state, execution result, href).
"""

from typing import Annotated, Literal

from pydantic import Field, model_validator

from .course_contract import Contract, Curriculum, SourceRef, StableId
from .visualization_contract import VisualizationSpec

Origin = Literal["textbook_quote", "textbook_based", "ai_supplement", "inference", "teacher"]
BlockType = Literal["objective", "explanation", "code", "pitfall", "check", "visualization"]
RELATION_KINDS = {"PREREQUISITE_OF", "SIMILAR_TO", "INDICATES_GAP_IN"}
RESOURCE_KINDS = {"problem", "project", "card", "document"}


def _unique(values, label):
    if len(set(values)) != len(values):
        raise ValueError(f"{label}不得重复")


def _regular_text(value, label):
    if len(value.text) > 2000:
        raise ValueError(f"{label}最多2000字符")


class AttributedText(Contract):
    text: str = Field(min_length=1, max_length=6000)
    origin: Origin
    citation_ids: list[StableId] = Field(default_factory=list, max_length=8)
    note: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def check_provenance(self):
        _unique(self.citation_ids, "引用 ID")
        if self.origin in {"textbook_quote", "textbook_based"} and not self.citation_ids:
            raise ValueError("教材原文或转述必须至少引用一条真实来源")
        if self.origin == "inference" and not self.note.strip():
            raise ValueError("未经证实的推测必须填写 note")
        lowered = self.text.casefold()
        if "<script" in lowered or "</script" in lowered or "<iframe" in lowered:
            raise ValueError("不接受原始 HTML 或脚本")
        return self


class ObjectiveBlock(Contract):
    id: StableId
    type: Literal["objective"] = "objective"
    body: AttributedText

    @model_validator(mode="after")
    def limits(self):
        _regular_text(self.body, "学习目标")
        return self


class ExplanationBlock(Contract):
    id: StableId
    type: Literal["explanation"] = "explanation"
    body: AttributedText


class CodeBlock(Contract):
    id: StableId
    type: Literal["code"] = "code"
    language: Literal["c"] = "c"
    code: AttributedText
    explanation: AttributedText
    execution_status: Literal["not_run"] = "not_run"

    @model_validator(mode="after")
    def limits(self):
        _regular_text(self.explanation, "代码解释")
        return self


class CodeBlockWrite(Contract):
    """Write DTO: execution_status is server-owned and absent here."""

    id: StableId
    type: Literal["code"] = "code"
    language: Literal["c"] = "c"
    code: AttributedText
    explanation: AttributedText

    @model_validator(mode="after")
    def limits(self):
        _regular_text(self.explanation, "代码解释")
        return self


class PitfallBlock(Contract):
    id: StableId
    type: Literal["pitfall"] = "pitfall"
    mistake: AttributedText
    correction: AttributedText
    counterexample: AttributedText | None = None

    @model_validator(mode="after")
    def limits(self):
        _regular_text(self.mistake, "易错点")
        _regular_text(self.correction, "纠正说明")
        if self.counterexample is not None:
            _regular_text(self.counterexample, "反例")
        return self


class CheckBlock(Contract):
    id: StableId
    type: Literal["check"] = "check"
    activity_id: StableId
    mode: Literal["open_response"] = "open_response"
    prompt: AttributedText
    teacher_notes: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def limits(self):
        _regular_text(self.prompt, "理解检查")
        return self


class VisualizationBlock(Contract):
    id: StableId
    type: Literal["visualization"] = "visualization"
    title: str = Field(min_length=1, max_length=120)
    caption: AttributedText
    spec: VisualizationSpec

    @model_validator(mode="after")
    def limits(self):
        if not self.title.strip():
            raise ValueError("可视化标题不能为空")
        _regular_text(self.caption, "演示说明")
        return self


ReadBlock = Annotated[
    ObjectiveBlock | ExplanationBlock | CodeBlock | PitfallBlock | CheckBlock | VisualizationBlock,
    Field(discriminator="type"),
]
WriteBlock = Annotated[
    ObjectiveBlock | ExplanationBlock | CodeBlockWrite | PitfallBlock | CheckBlock | VisualizationBlock,
    Field(discriminator="type"),
]


def block_texts(blocks):
    for block in blocks:
        label = getattr(block, "id", None) or getattr(block, "key", "block")
        for name in (
            "body", "code", "explanation", "mistake", "correction", "counterexample", "prompt", "caption"
        ):
            value = getattr(block, name, None)
            if isinstance(value, AttributedText):
                yield f"{label}.{name}", value


class Citation(Contract):
    id: StableId
    source: SourceRef

    @model_validator(mode="after")
    def i3_source(self):
        source = self.source
        if (
            source.kind != "document"
            or not source.reference_id
            or not source.revision
            or not source.chunk_id
            or source.char_start is None
            or source.char_end is None
        ):
            raise ValueError("小节引用必须定位到本课程真实文档分块与字符区间")
        if not 2 <= len(source.quote) <= 500:
            raise ValueError("小节引文须为2至500字符")
        if source.char_end != source.char_start + len(source.quote):
            raise ValueError("小节引文字符区间不匹配")
        return self


class RelationRef(Contract):
    source: StableId
    target: StableId
    kind: Literal["PREREQUISITE_OF", "SIMILAR_TO", "INDICATES_GAP_IN"]


class ResourceRef(Contract):
    kind: Literal["problem", "project", "card", "document"]
    target_id: StableId


class Gap(Contract):
    kind: Literal["exercise", "video", "file", "material"]
    reason: str = Field(min_length=1, max_length=500)


class LastEdit(Contract):
    actor_id: StableId
    at: str = Field(min_length=1, max_length=100)
    reason: str = Field(min_length=1, max_length=1000)
    edition_revision: int = Field(ge=0)


class GenerationInput(Contract):
    document_id: StableId
    document_revision: str = Field(min_length=1, max_length=100)
    chunk_ids: list[StableId] = Field(min_length=1, max_length=8)

    @model_validator(mode="after")
    def unique_chunks(self):
        _unique(self.chunk_ids, "资料片段")
        return self


class GenerationResourceRef(Contract):
    kind: Literal["problem", "project", "card", "document"]
    target_id: StableId
    revision: str = Field(default="", max_length=100)


class GenerationCandidate(Contract):
    title: str = Field(min_length=1, max_length=200)
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=10)
    relation_refs: list[RelationRef] = Field(default_factory=list, max_length=20)
    citations: list[Citation] = Field(default_factory=list, max_length=32)
    blocks: list[ReadBlock] = Field(default_factory=list, max_length=18)
    resource_links: list[ResourceRef] = Field(default_factory=list, max_length=12)
    warnings: list[str] = Field(default_factory=list, max_length=8)

    @model_validator(mode="after")
    def unique_content(self):
        _unique(self.knowledge_ids, "知识点")
        _unique([c.id for c in self.citations], "引文")
        _unique([b.id for b in self.blocks], "内容块")
        _unique([(r.kind, r.target_id) for r in self.resource_links], "关联资源")
        if any(len(warning) > 500 for warning in self.warnings):
            raise ValueError("每条警告最多500字符")
        return self


class GenerationRecord(Contract):
    id: StableId
    request_id: StableId
    request_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    version: Literal["lesson-generation.v1"] = "lesson-generation.v1"
    edition_id: StableId
    section_id: StableId
    input_edition_revision: int = Field(ge=0)
    base_edition_id: StableId
    previous_content_revision: int = Field(ge=0)
    created_by: StableId
    created_at: str = Field(min_length=1, max_length=100)
    model: str = Field(min_length=1, max_length=150)
    prompt_version: str = Field(min_length=1, max_length=100)
    inputs: list[GenerationInput] = Field(min_length=1, max_length=2)
    context_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    materials_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    teaching_focus: str = Field(default="", max_length=500)
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=10)
    resource_refs: list[GenerationResourceRef] = Field(default_factory=list, max_length=12)
    candidate: GenerationCandidate
    disposition: Literal["pending", "adopted", "discarded"] = "pending"
    decided_by: StableId | None = None
    decided_at: str | None = None
    reason: str = Field(default="", max_length=1000)

    @model_validator(mode="after")
    def unique_scope(self):
        _unique([i.document_id for i in self.inputs], "输入文档")
        _unique(self.knowledge_ids, "知识点")
        _unique([(r.kind, r.target_id) for r in self.resource_refs], "资源")
        if self.disposition != "pending" and (not self.decided_by or not self.decided_at):
            raise ValueError("已处置的生成记录必须保留处置人和时间")
        return self


class Lesson(Contract):
    version: Literal["lesson-content.v1"] = "lesson-content.v1"
    authoring_mode: Literal["ai_assisted", "teacher"] = "ai_assisted"
    section_id: StableId
    content_revision: int = Field(ge=0)
    active_generation_id: StableId | None = None
    title: str = Field(min_length=1, max_length=200)
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=10)
    relation_refs: list[RelationRef] = Field(default_factory=list, max_length=20)
    citations: list[Citation] = Field(default_factory=list, max_length=32)
    blocks: list[ReadBlock] = Field(default_factory=list, max_length=18)
    resource_links: list[ResourceRef] = Field(default_factory=list, max_length=12)
    resource_gaps: list[Gap] = Field(default_factory=list, max_length=12)
    generations: list[GenerationRecord] = Field(default_factory=list, max_length=8)
    last_edit: LastEdit | None = None

    @model_validator(mode="after")
    def consistent(self):
        _unique(self.knowledge_ids, "知识点")
        _unique([c.id for c in self.citations], "引文")
        _unique([b.id for b in self.blocks], "内容块")
        _unique([b.activity_id for b in self.blocks if isinstance(b, CheckBlock)], "活动")
        _unique([(r.kind, r.target_id) for r in self.resource_links], "关联资源")
        _unique([g.id for g in self.generations], "生成记录")
        _unique([(g.edition_id, g.request_id) for g in self.generations], "版本内请求 ID")
        pending = [g for g in self.generations if g.disposition == "pending"]
        if len(pending) > 1:
            raise ValueError("每节至多一个待确认提案")
        if any(g.section_id != self.section_id for g in self.generations):
            raise ValueError("生成记录必须属于本小节")
        if self.content_revision == 0:
            if self.blocks or self.active_generation_id is not None:
                raise ValueError("尚未采纳正文时不能携带内容块或活动生成记录")
        else:
            if not self.blocks:
                raise ValueError("已采纳正文不得为空")
            if self.authoring_mode == "teacher":
                if self.active_generation_id or any(g.disposition == "adopted" for g in self.generations) or not self.last_edit:
                    raise ValueError("教师自编正文必须保留教师修订记录，不得携带模型生成记录")
                if any(text.origin not in {"teacher", "textbook_quote"} for _, text in block_texts(self.blocks)):
                    raise ValueError("教师自编正文只能标注教师编写或逐字教材引用")
            elif not self.active_generation_id:
                raise ValueError("已采纳正文必须保留活动生成记录")
            active = next((g for g in self.generations if g.id == self.active_generation_id), None)
            if self.authoring_mode != "teacher" and (not active or active.disposition != "adopted"):
                raise ValueError("活动生成记录不存在或未被采纳")
        return self


class CurriculumV2(Curriculum):
    version: Literal["course-ontology.v2"] = "course-ontology.v2"
    lessons: list[Lesson] = Field(max_length=1000)

    @model_validator(mode="after")
    def reference_integrity(self):
        sections = {n.id for n in self.nodes if n.kind == "Section"}
        knowledge = {n.id for n in self.nodes if n.kind == "KnowledgePoint"}
        relations = {(e.source, e.target, e.kind) for e in self.relations}
        resources = {(r.kind, r.target_id) for r in self.resources}
        _unique([lesson.section_id for lesson in self.lessons], "小节内容")
        for lesson in self.lessons:
            if lesson.section_id not in sections:
                raise ValueError("小节内容必须指向本版真实 Section")
            if not set(lesson.knowledge_ids) <= knowledge:
                raise ValueError("小节知识点必须属于本版课程")
            for ref in lesson.relation_refs:
                if (ref.source, ref.target, ref.kind) not in relations:
                    raise ValueError("小节关系引用必须逐项存在于本版关系")
                if ref.source not in lesson.knowledge_ids or ref.target not in lesson.knowledge_ids:
                    raise ValueError("小节关系端点必须属于本节知识点")
            for link in lesson.resource_links:
                if (link.kind, link.target_id) not in resources:
                    raise ValueError("小节关联资源必须存在于本版资源")
            for generation in lesson.generations:
                if not set(generation.knowledge_ids) <= knowledge:
                    raise ValueError("生成记录知识点必须属于本版课程")
                for ref in generation.candidate.relation_refs:
                    if (ref.source, ref.target, ref.kind) not in relations:
                        raise ValueError("生成提案关系必须存在于本版关系")
                for link in generation.candidate.resource_links:
                    if (link.kind, link.target_id) not in resources:
                        raise ValueError("生成提案资源必须存在于本版资源")
        return self


class LessonMaterialSelection(Contract):
    document_id: StableId
    document_revision: str = Field(min_length=1, max_length=100)
    chunk_ids: list[StableId] = Field(min_length=1, max_length=8)

    @model_validator(mode="after")
    def unique_chunks(self):
        _unique(self.chunk_ids, "资料片段")
        return self


class GenerateLessonRequest(Contract):
    revision: int = Field(ge=0)
    expected_edition_id: StableId
    request_id: StableId
    materials: list[LessonMaterialSelection] = Field(min_length=1, max_length=2)
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=10)
    resource_refs: list[ResourceRef] = Field(default_factory=list, max_length=12)
    teaching_focus: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def unique_scope(self):
        _unique([m.document_id for m in self.materials], "资料")
        _unique(self.knowledge_ids, "知识点")
        _unique([(r.kind, r.target_id) for r in self.resource_refs], "资源")
        if sum(len(m.chunk_ids) for m in self.materials) > 8:
            raise ValueError("资料片段合计最多8块")
        return self


class ResolveLessonRequest(Contract):
    revision: int = Field(ge=0)
    action: Literal["adopt", "discard"]
    reason: str = Field(min_length=1, max_length=1000)


class LessonContentWrite(Contract):
    title: str = Field(min_length=1, max_length=200)
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=10)
    relation_refs: list[RelationRef] = Field(max_length=20)
    citations: list[Citation] = Field(max_length=32)
    blocks: list[WriteBlock] = Field(max_length=18)
    resource_links: list[ResourceRef] = Field(max_length=12)


class SaveLessonRequest(Contract):
    revision: int = Field(ge=0)
    content_revision: int = Field(ge=0)
    reason: str = Field(min_length=1, max_length=1000)
    content: LessonContentWrite
    add_resources: list[ResourceRef] = Field(default_factory=list, max_length=12)

    @model_validator(mode="after")
    def explicit_resource_additions(self):
        additions = [(ref.kind, ref.target_id) for ref in self.add_resources]
        _unique(additions, "新增课程资源")
        linked = {(ref.kind, ref.target_id) for ref in self.content.resource_links}
        if not set(additions) <= linked:
            raise ValueError("新增课程资源必须同时出现在本次小节关联资源中")
        return self


class GenerationCitation(Contract):
    key: StableId
    chunk_id: StableId
    quote: str = Field(min_length=2, max_length=500)


class GenObjectiveBlock(Contract):
    key: StableId
    type: Literal["objective"] = "objective"
    body: AttributedText

    @model_validator(mode="after")
    def limits(self):
        _regular_text(self.body, "学习目标")
        return self


class GenExplanationBlock(Contract):
    key: StableId
    type: Literal["explanation"] = "explanation"
    body: AttributedText


class GenCodeBlock(Contract):
    key: StableId
    type: Literal["code"] = "code"
    language: Literal["c"] = "c"
    code: AttributedText
    explanation: AttributedText

    @model_validator(mode="after")
    def limits(self):
        _regular_text(self.explanation, "代码解释")
        return self


class GenPitfallBlock(Contract):
    key: StableId
    type: Literal["pitfall"] = "pitfall"
    mistake: AttributedText
    correction: AttributedText
    counterexample: AttributedText | None = None

    @model_validator(mode="after")
    def limits(self):
        _regular_text(self.mistake, "易错点")
        _regular_text(self.correction, "纠正说明")
        if self.counterexample is not None:
            _regular_text(self.counterexample, "反例")
        return self


class GenCheckBlock(Contract):
    key: StableId
    type: Literal["check"] = "check"
    mode: Literal["open_response"] = "open_response"
    prompt: AttributedText
    teacher_notes: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def limits(self):
        _regular_text(self.prompt, "理解检查")
        return self


GenBlock = Annotated[
    GenObjectiveBlock | GenExplanationBlock | GenCodeBlock | GenPitfallBlock | GenCheckBlock,
    Field(discriminator="type"),
]


class GenerationOutput(Contract):
    version: Literal["lesson-generation.v1"]
    title: str = Field(min_length=1, max_length=200)
    knowledge_ids: list[StableId] = Field(min_length=1, max_length=10)
    relation_refs: list[RelationRef] = Field(max_length=20)
    citations: list[GenerationCitation] = Field(max_length=32)
    blocks: list[GenBlock] = Field(max_length=18)
    resource_links: list[ResourceRef] = Field(max_length=12)
    warnings: list[str] = Field(max_length=8)

    @model_validator(mode="after")
    def local_keys_and_minimum(self):
        _unique([c.key for c in self.citations], "引文 key")
        _unique([b.key for b in self.blocks], "内容块 key")
        _unique(self.knowledge_ids, "知识点")
        _unique([(r.kind, r.target_id) for r in self.resource_links], "关联资源")
        if not self.blocks:
            raise ValueError("生成提案正文不得为空")
        if any(len(warning) > 500 for warning in self.warnings):
            raise ValueError("每条警告最多500字符")
        quotes = {c.key: c.quote for c in self.citations}
        for _, text in block_texts(self.blocks):
            for key in text.citation_ids:
                if key not in quotes:
                    raise ValueError("生成内容引用悬空")
            if text.origin == "textbook_quote" and not any(
                quotes.get(key) == text.text for key in text.citation_ids
            ):
                raise ValueError("教材逐字引文必须与至少一条引用原文完全一致")
        for ref in self.relation_refs:
            if ref.source not in self.knowledge_ids or ref.target not in self.knowledge_ids:
                raise ValueError("生成提案关系端点必须属于选定知识点")
        return self
