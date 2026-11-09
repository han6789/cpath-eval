"""Versioned, task-scoped data contracts. No model output executes business actions."""

import hashlib
import json
import re
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, ValidationError, model_validator
from sqlalchemy import select

from app.config import get_settings
from app.models import (
    ChatMessage,
    LearningPath,
    MasteryEvidence,
    PathItem,
    Problem,
    ProblemKnowledge,
    Resource,
    Submission,
    TestCase,
    TestResult,
)
from .learning import states
from .materials import Retrieval, sources_current
from .run_receipts import verify


_LEARNER = r"(?:你|学生|该学生|这名学生|同学)"
_MASTERY = r"(?:掌握|学会|薄弱|不会|不理解|没有理解|没理解|未掌握|没有掌握|已经具备)"
_CERTAINTY = r"(?:肯定|一定|必然|确实|已经证实|证明了|毫无疑问|完全可以确定)"


def unsupported_certainty(text: str) -> bool:
    """Reject claims about *this learner's* mastery, not textbook objectives.

    "教材要求学生掌握 while 循环" is a course objective; "你已经掌握 while 循环"
    is an unsupported diagnosis. The distinction must survive wording like
    "学习目标要求…学生…掌握…".
    """
    for match in re.finditer(
        rf"{_CERTAINTY}[^。；\n]{{0,8}}{_LEARNER}[^。；\n]{{0,12}}{_MASTERY}", text
    ):
        return True
    for match in re.finditer(
        rf"{_LEARNER}[^。；\n]{{0,8}}(?:已经|已|{_CERTAINTY}|明显)[^。；\n]{{0,4}}{_MASTERY}", text
    ):
        span = match.group(0)
        if re.search(r"(?:应|需要|要求|目标|希望|帮助)", span):
            continue
        prefix = text[max(0, match.start() - 20) : match.start()]
        if re.search(
            r"(?:教材|课程|本章|本节|学习目标|教学目标|目标|要求|希望|帮助|使学生)[^。；\n]{0,12}$",
            prefix,
        ):
            continue
        return True
    if re.search(
        r"\b(?:definitely|certainly|proven)\b[^.\n]{0,20}\b(?:you|student|mastered|weak|proficient)\b",
        text,
        re.I,
    ):
        return True
    return False


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Task(Contract):
    id: str
    title: str
    requirements: str
    input_description: str
    output_description: str
    knowledge_ids: list[str]


class Code(Contract):
    source: Literal["draft", "submission", "self_test", "starter", "missing"]
    sha256: str | None
    text: str | None


class EvaluationEvidence(Contract):
    id: str
    status: str
    passed: bool
    compile_error: str
    runtime_error: str
    stdin: str = ""
    expected_output: str = ""
    stdout: str = ""


class Assessment(Contract):
    submission_id: str
    code_hash: str
    status: str
    judge_mode: str
    pass_ratio: float | None
    updated_at: str
    applicability: Literal["current", "stale_code", "pending", "unavailable"]
    effective_mastery_evidence_id: str | None
    public_results: list[EvaluationEvidence]


class Knowledge(Contract):
    id: str
    name: str
    mastery: float
    observations: int
    knowledge_status: str
    confidence_interval: list[float]
    confidence_method: str
    reading_completed: bool


class PathTask(Contract):
    id: str
    position: int
    task_type: str
    target_id: str
    knowledge_ids: list[str]
    completed: bool


class ActivePath(Contract):
    id: str
    version: str  # Existing immutable path record ID is the version identifier.
    goals: list[str]
    semantic_signature: str | None
    tasks: list[PathTask]


class Prerequisite(Contract):
    source: str
    target: str


class LearningResource(Contract):
    id: str
    knowledge_id: str
    title: str
    excerpt: str
    source_type: str
    is_demo: bool = True


class Turn(Contract):
    role: Literal["user", "assistant"]
    content: str


class SelectedCode(Contract):
    start: int
    end: int
    text: str


class SelfTestContext(Contract):
    run_id: str
    code_hash: str
    status: str
    judge_mode: str
    stdin: str
    stdout: str
    stderr: str
    compile_output: str
    time: float | None
    summary_truncated: bool


class LessonBinding(Contract):
    course_id: str
    edition_id: str
    section_id: str
    content_revision: int
    block_id: str


class LessonCitation(Contract):
    id: str
    document_name: str
    locator: str
    quote: str


class LessonBlock(Contract):
    id: str
    type: str
    content: dict
    citation_ids: list[str]


class LessonContext(Contract):
    course_id: str
    edition_id: str
    section_id: str
    content_revision: int
    block_id: str
    section_title: str
    block: LessonBlock
    knowledge_ids: list[str]
    citations: list[LessonCitation]

    def binding(self):
        return LessonBinding(
            course_id=self.course_id,
            edition_id=self.edition_id,
            section_id=self.section_id,
            content_revision=self.content_revision,
            block_id=self.block_id,
        ).model_dump()

    def canonical(self):
        return json.dumps(
            self.model_dump(),
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        )

    def retrieval_text(self):
        return json.dumps(self.block.content, ensure_ascii=False)[:2000]


def ensure_lesson_context_size(context: LessonContext):
    canonical = context.canonical()
    if len(canonical) > 16000:
        raise HTTPException(422, "小节上下文超过16000字符，请选择更小的内容块")
    return canonical


class TutorContext(Contract):
    version: Literal["tutor-context.v1"] = "tutor-context.v1"
    user_id: str
    session_id: str
    problem: Task | None
    code: Code
    assessment: Assessment | None
    knowledge: list[Knowledge]
    path: ActivePath | None
    prerequisites: list[Prerequisite]
    resources: list[LearningResource]
    hint_level: int
    history: list[Turn]
    limitations: list[str]
    course_materials: Retrieval | None = None
    focus: Literal["draft", "submission", "self_test"] = "draft"
    selection: SelectedCode | None = None
    self_test: SelfTestContext | None = None
    guidance: dict | None = None
    lesson_context: LessonContext | None = Field(default=None, exclude=True)
    _lesson_document_scope: list[str] = PrivateAttr(default_factory=list)

    def revision(self):
        # Dialogue is not a learner-state revision; never cache state across turns.
        data = self.model_dump(exclude={"history", "guidance"})
        # Keep old tutor-context revisions byte-for-byte stable. Only lesson
        # sessions add a canonical projection to the revision input.
        if self.lesson_context is not None:
            data["lesson_context"] = self.lesson_context.canonical()
        return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


class Hypothesis(Contract):
    # The server renders this as a hypothesis, never as a confirmed learner trait.
    statement: str = Field(min_length=1, max_length=500)
    certainty: Literal["hypothesis"]
    confidence: float = Field(ge=0, lt=1, allow_inf_nan=False)
    evidence_ids: list[str] = Field(
        min_length=1,
        max_length=10,
        description="Only IDs from assessment.public_results[].id. Never submission_id or effective_mastery_evidence_id.",
    )
    knowledge_ids: list[str] = Field(min_length=1, max_length=10, description="Only IDs from knowledge[].id.")


class Feedback(Contract):
    level: int = Field(ge=1, le=3)
    text: str = Field(min_length=1, max_length=16000)


class Suggestion(Contract):
    action: Literal["review_resource", "retry_problem", "request_replan"]
    target_id: str = Field(
        description="review_resource: resources[].id; retry_problem: problem.id; request_replan: path.id"
    )


class CourseCitation(Contract):
    chunk_id: str
    quote: str = Field(
        min_length=8, max_length=400, description="Exact continuous quotation from the retrieved excerpt."
    )


class CodeEdit(Contract):
    base_code_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    proposed_code: str = Field(min_length=1, max_length=30000)
    explanation: str = Field(min_length=1, max_length=500)


class GuidedOutput(Contract):
    version: Literal["guided-step.v1"]
    strategy: Literal["direct_explanation", "guided_question", "graded_hint", "targeted_review", "understanding_check"]
    strategy_reason: str = Field(min_length=1, max_length=400)
    error_kind: Literal["compile", "logic", "runtime", "concept", "unknown"]
    evidence_ids: list[str] = Field(max_length=8)
    knowledge_ids: list[str] = Field(min_length=1, max_length=8)
    understanding: Literal["not_checked", "uncertain", "partial", "understood"]
    check_reason: str = Field(min_length=1, max_length=500)
    answer_quote: str | None = Field(default=None, min_length=1, max_length=500)
    question: str | None = Field(default=None, min_length=4, max_length=600)
    next_action: Literal["answer", "revise_code", "continue", "review", "transfer"]
    resource_ids: list[str] = Field(max_length=3)
    transfer_problem_id: str | None = None


class TutorOutput(Contract):
    version: Literal["tutor-feedback.v1"]
    status: Literal["hypotheses", "insufficient_evidence"]
    hypotheses: list[Hypothesis] = Field(max_length=3)
    feedback: Feedback
    suggested_actions: list[Suggestion] = Field(max_length=3)
    course_answer_status: Literal["used", "insufficient", "not_requested"] = "not_requested"
    course_citations: list[CourseCitation] = Field(default_factory=list, max_length=5)
    code_edit: CodeEdit | None = None
    guidance: GuidedOutput | None = None

    @model_validator(mode="after")
    def coherent_status(self):
        if bool(self.hypotheses) != (self.status == "hypotheses"):
            raise ValueError("status does not match hypotheses")
        return self


class UnverifiedCourseCitation(Contract):
    chunk_id: str
    quote: str = Field(max_length=16000)


class TutorDraftOutput(TutorOutput):
    # Input-only attribution: oversized/empty quotes may be rejected separately
    # without losing a valid answer. Never used as the verified output schema.
    course_citations: list[UnverifiedCourseCitation] = Field(default_factory=list, max_length=5)


def stored_lesson_context(db, session_id):
    if not session_id:
        return None
    for message in db.scalars(
        select(ChatMessage)
        .where(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.created_at, ChatMessage.id)
    ):
        raw = (message.evidence or {}).get("lesson_context")
        if raw:
            try:
                return LessonBinding.model_validate(raw)
            except ValidationError:
                raise HTTPException(409, "会话小节定位不可读，请新建小节会话") from None
    return None


def lesson_context_map(db, session_ids):
    ids = [session_id for session_id in session_ids if session_id]
    result = {}
    if not ids:
        return result
    for message in db.scalars(
        select(ChatMessage)
        .where(ChatMessage.session_id.in_(ids))
        .order_by(ChatMessage.created_at, ChatMessage.id)
    ):
        if message.session_id in result:
            continue
        raw = (message.evidence or {}).get("lesson_context")
        if not raw:
            continue
        try:
            result[message.session_id] = LessonBinding.model_validate(raw).model_dump()
        except ValidationError:
            continue
    return result


def _lesson_citation_ids(block):
    found = set()

    def walk(value):
        if isinstance(value, dict):
            citation_ids = value.get("citation_ids")
            if isinstance(citation_ids, list):
                found.update(item for item in citation_ids if isinstance(item, str))
            for item in value.values():
                walk(item)
        elif isinstance(value, list):
            for item in value:
                walk(item)

    walk(block)
    return found


def build_lesson_context(db, user, session, payload, binding) -> TutorContext:
    """Read the current I3 student projection and bind one public block."""
    request = payload.lesson_context
    if request is None:
        raise HTTPException(409, "小节会话必须提供相同的小节定位")
    if binding is not None:
        for field in ("course_id", "edition_id", "section_id", "content_revision"):
            if getattr(request, field) != getattr(binding, field):
                raise HTTPException(409, "小节会话定位已变化，请新建小节会话")
    elif payload.session_id is not None:
        raise HTTPException(409, "普通会话不能转为小节会话")
    if payload.guided or payload.problem_id is not None or payload.current_code is not None:
        raise HTTPException(422, "小节问答只接受无题目的公开正文上下文")
    if payload.focus != "draft" or payload.analysis_submission_id or payload.self_test_receipt:
        raise HTTPException(422, "小节问答不支持正式评测或自测分析")

    from . import course_scope, lesson_content, route_catalog

    result = lesson_content.student_read(
        db, user, request.course_id, request.section_id, request.edition_id
    )
    if result.get("availability") != "available" or not result.get("lesson"):
        raise HTTPException(409, "小节正文或依赖资料当前不可用，请刷新后重试")
    if result.get("content_revision") != request.content_revision:
        raise HTTPException(409, "小节正文版本已变化，请刷新后重试")
    lesson = result["lesson"]
    block_ids = {item.get("id") for item in lesson["blocks"]}
    if binding is not None and binding.block_id not in block_ids:
        raise HTTPException(409, "会话绑定的内容块已不可用，请刷新后重试")
    block = next((item for item in lesson["blocks"] if item.get("id") == request.block_id), None)
    if block is None:
        raise HTTPException(422, "选中的小节内容块不存在")

    head = course_scope.published(db, request.course_id)
    if not head or head.id != request.edition_id:
        raise HTTPException(409, "课程发布版本已变化，请刷新后重试")
    document_scope = {
        row["target_id"]
        for row in head.payload["resources"]
        if row["kind"] == "document" and row["visibility"] == "student"
    }

    citation_ids = _lesson_citation_ids(block)
    citations_by_id = {citation["id"]: citation for citation in lesson["citations"]}
    if not citation_ids <= set(citations_by_id):
        raise HTTPException(409, "选中内容块的引用已不可用，请刷新后重试")
    citations = [
        LessonCitation(
            id=citation["id"],
            document_name=citation["document_name"],
            locator=citation["locator"],
            quote=citation["quote"],
        )
        for citation in citations_by_id.values()
        if citation["id"] in citation_ids
    ]

    lesson_ids = list(lesson["knowledge_ids"])
    allowed = course_scope.knowledge_ids(db, user, [request.course_id])
    if not set(lesson_ids) <= allowed:
        raise HTTPException(409, "本节知识点或课程权限已变化")
    edges = [
        {"source": edge.source, "target": edge.target}
        for edge in course_scope.prerequisites(db, user, [request.course_id])
    ]
    related = set(lesson_ids) | route_catalog.ancestors(edges, lesson_ids)
    if len(related) > 40:
        raise HTTPException(422, "本节相关知识点超过上下文上限，请缩小课程范围")
    state_map = {row["knowledge_id"]: row for row in states(db, user.id)}
    if not set(lesson_ids) <= set(state_map):
        raise HTTPException(409, "本节知识点当前不可用")
    knowledge = [
        Knowledge(
            id=row["knowledge_id"],
            name=row["name"],
            mastery=float(row["mastery"]),
            observations=row["observations"],
            knowledge_status=row["knowledge_status"],
            confidence_interval=list(row["confidence_interval"]),
            confidence_method=row["confidence_method"],
            reading_completed=row["reading_completed"],
        )
        for row in state_map.values()
        if row["knowledge_id"] in related
    ]
    prerequisites = [
        Prerequisite(source=edge["source"], target=edge["target"])
        for edge in edges
        if edge["source"] in related and edge["target"] in related
    ]
    if not get_settings().legacy_learning_enabled:
        path = None
    if get_settings().legacy_learning_enabled and "expected_path_id" in payload.model_fields_set:
        path = db.scalar(
            select(LearningPath)
            .where(LearningPath.user_id == user.id, LearningPath.active.is_(True))
            .order_by(LearningPath.created_at.desc(), LearningPath.id)
        )
        if payload.expected_path_id != (path.id if path else None):
            raise HTTPException(409, "学习路径版本已变化，请刷新后重试")
    history = list(
        db.scalars(
            select(ChatMessage)
            .where(ChatMessage.session_id == session.id)
            .order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc())
            .limit(6)
        )
    )[::-1]
    for message in history:
        if message.role != "assistant":
            continue
        material = (message.evidence or {}).get("course_materials")
        if not isinstance(material, dict):
            raise HTTPException(409, "会话资料依赖不可核对，请重新发起小节问答")
        try:
            retrieval = Retrieval.model_validate(material)
        except ValidationError:
            raise HTTPException(409, "会话资料依赖不可核对，请重新发起小节问答") from None
        if not sources_current(db, user, retrieval, document_scope=document_scope):
            raise HTTPException(409, "会话引用的课程资料已变化，请重新发起小节问答")
    lesson_context = LessonContext(
        course_id=request.course_id,
        edition_id=request.edition_id,
        section_id=request.section_id,
        content_revision=request.content_revision,
        block_id=request.block_id,
        section_title=lesson["title"],
        block=LessonBlock(
            id=block["id"],
            type=block["type"],
            content=block,
            citation_ids=sorted(citation_ids),
        ),
        knowledge_ids=lesson_ids,
        citations=citations,
    )
    ensure_lesson_context_size(lesson_context)
    context = TutorContext(
        user_id=user.id,
        session_id=session.id,
        problem=None,
        code=Code(source="missing", text=None, sha256=None),
        assessment=None,
        knowledge=knowledge,
        path=None,
        prerequisites=prerequisites,
        resources=[],
        hint_level=payload.hint_level,
        history=[Turn(role=m.role, content=m.content[:1500]) for m in history if m.role in {"user", "assistant"}],
        limitations=[
            "小节问答只依据当前已发布正文与公开课程资料，不自动判分、不更新掌握度或认证。",
            "只发送选中的公开内容块及其引用，不发送整节正文、教师批注或隐藏数据。",
            "无当前适用评测证据时，不得推断学生薄弱知识。",
            "全局自主学习路线不是本课认证路线。",
        ],
        focus="draft",
        lesson_context=lesson_context,
    )
    context._lesson_document_scope = sorted(document_scope)
    return context


def build_context(db, user, session, payload) -> TutorContext:
    """All IDs originate in authenticated SQL queries; hidden cases never enter context."""
    if session.user_id != user.id:
        raise HTTPException(404, "会话不存在")
    binding = stored_lesson_context(db, session.id)
    if payload.lesson_context is not None or binding is not None:
        return build_lesson_context(db, user, session, payload, binding)
    problem = db.get(Problem, session.problem_id) if session.problem_id else None
    if session.problem_id and not problem:
        raise HTTPException(404, "当前会话题目已不可用")
    if problem:
        from .materials import course_ids
        from .course_scope import require_resource

        require_resource(db, user, "problem", problem.id)
        if problem.course_id not in course_ids(db, user):
            raise HTTPException(404, "当前课程题目不可用或无访问权限")
    if payload.current_code is not None and not problem:
        raise HTTPException(422, "代码上下文必须关联当前题目")
    path = db.scalar(
        select(LearningPath)
        .where(LearningPath.user_id == user.id, LearningPath.active.is_(True))
        .order_by(LearningPath.created_at.desc(), LearningPath.id)
    )
    if not get_settings().legacy_learning_enabled:
        path = None
    if "expected_path_id" in payload.model_fields_set and payload.expected_path_id != (path.id if path else None):
        raise HTTPException(409, "学习路径版本已变化，请刷新后重试")
    recent = (
        db.scalar(
            select(Submission)
            .where(Submission.user_id == user.id, Submission.problem_id == problem.id)
            .order_by(Submission.created_at.desc(), Submission.id)
        )
        if problem
        else None
    )
    if payload.focus == "submission":
        selected = db.get(Submission, payload.analysis_submission_id)
        if not selected or selected.user_id != user.id or not problem or selected.problem_id != problem.id:
            raise HTTPException(404, "评测记录不属于当前学生和题目")
        if selected.status in {"queued", "judging", "service_error"}:
            raise HTTPException(409, "该正式评测尚无有效终态，暂不能分析")
        if (
            payload.current_code is not None
            and hashlib.sha256(payload.current_code.encode()).hexdigest() != selected.code_hash
        ):
            raise HTTPException(409, "分析代码与正式提交版本不符")
        recent = selected
    if "expected_submission_id" in payload.model_fields_set and payload.expected_submission_id != (
        recent.id if recent else None
    ):
        raise HTTPException(409, "评测版本已变化，请刷新后重试")
    limitations = []
    direct_ids = (
        set(db.scalars(select(ProblemKnowledge.knowledge_id).where(ProblemKnowledge.problem_id == problem.id)))
        if problem
        else set(path.goals if path else [])
    )
    related = set(direct_ids)
    from . import course_scope

    selected_course = payload.course_id
    if selected_course is None:
        first = db.scalar(select(ChatMessage).where(ChatMessage.session_id == session.id)
                          .order_by(ChatMessage.created_at).limit(1))
        selected_course = (first.evidence or {}).get("course_id") if first else None
    scoped_knowledge = (
        course_scope.knowledge_ids(db, user, [selected_course]) if selected_course else None
    )
    if scoped_knowledge is not None:
        # An active path may belong to another enrolled course. Filter only the
        # tutoring projection; never alter the stored path, mastery or scoring.
        direct_ids &= scoped_knowledge
        related = set(direct_ids)
    edges = course_scope.prerequisites(db, user, [selected_course] if selected_course else None)
    while True:
        expanded = related | {e.source for e in edges if e.target in related}
        if expanded == related:
            break
        related = expanded
    if len(related) > 40:
        raise HTTPException(422, "当前任务关联知识超过上下文上限，请选择更具体的题目")
    text = (
        payload.current_code
        if payload.current_code is not None
        else recent.code
        if recent
        else problem.starter_code
        if problem
        else None
    )
    if payload.focus == "submission":
        text = recent.code
    source = (
        "draft" if payload.current_code is not None else "submission" if recent else "starter" if problem else "missing"
    )
    code = Code(
        source=source, text=text, sha256=hashlib.sha256(text.encode()).hexdigest() if text is not None else None
    )
    if payload.focus == "submission":
        code.source = "submission"
    self_test = None
    if payload.focus == "self_test":
        if not problem or payload.current_code is None:
            raise HTTPException(422, "自测分析需要当前题目及对应代码")
        verified = verify(payload.self_test_receipt, user.id, problem.id, code.sha256)
        self_test = SelfTestContext(**{k: verified[k] for k in SelfTestContext.model_fields})
        code.source = "self_test"
        recent = None  # A self-test must never borrow formal learning evidence.
        limitations.append("自测只有自定义输入的运行结果，不能判定题目通过或推断掌握度；摘要可能被截断")
    selection = None
    if payload.selection:
        if not text or not 0 <= payload.selection.start < payload.selection.end <= len(text.encode("utf-16-le")) // 2:
            raise HTTPException(422, "代码选区超出当前代码版本")
        try:
            excerpt = text.encode("utf-16-le")[payload.selection.start * 2 : payload.selection.end * 2].decode(
                "utf-16-le"
            )
        except UnicodeError:
            raise HTTPException(422, "代码选区边界无效") from None
        if len(excerpt) > 6000:
            raise HTTPException(422, "请将选区缩小到6000字以内")
        selection = SelectedCode(**payload.selection.model_dump(), text=excerpt)
    assessment = None
    if recent:
        applicability = "current"
        if recent.code_hash != code.sha256:
            applicability = "stale_code"
        elif recent.status in {"queued", "judging"}:
            applicability = "pending"
        elif recent.status == "service_error":
            applicability = "unavailable"
        results = list(
            db.execute(
                select(TestResult, TestCase)
                .join(TestCase, TestCase.id == TestResult.test_case_id)
                .where(
                    TestResult.submission_id == recent.id, TestCase.problem_id == problem.id, TestCase.hidden.is_(False)
                )
                .order_by(TestResult.id)
            )
        )
        effective = db.scalar(
            select(MasteryEvidence.id).where(
                MasteryEvidence.user_id == user.id,
                MasteryEvidence.problem_id == problem.id,
                MasteryEvidence.submission_id == recent.id,
            )
        )
        assessment = Assessment(
            submission_id=recent.id,
            code_hash=recent.code_hash,
            status=recent.status,
            judge_mode=recent.judge_mode,
            pass_ratio=recent.pass_ratio,
            updated_at=recent.updated_at.isoformat(),
            applicability=applicability,
            effective_mastery_evidence_id=effective,
            public_results=[
                EvaluationEvidence(
                    id=r.id,
                    status=r.status,
                    passed=r.passed,
                    compile_error=r.compile_output[:1500],
                    runtime_error=r.stderr[:1000],
                    stdin=t.stdin[:1500],
                    expected_output=t.expected_output[:1500],
                    stdout=r.stdout[:1500],
                )
                for r, t in results
            ],
        )
        if applicability != "current":
            limitations.append("评测未完成、不可用或对应旧代码，不得用于诊断当前代码")
        if recent.judge_mode != "judge0":
            limitations.append("test_mock：此评测来自隔离测试，不是真实 Judge0")
    else:
        limitations.append("尚无当前题目的评测证据，不得推断薄弱知识")
    all_items = (
        list(db.scalars(select(PathItem).where(PathItem.path_id == path.id).order_by(PathItem.position)))
        if path
        else []
    )
    items = [i for i in all_items if set(i.knowledge_ids) & related or (problem and i.target_id == problem.id)]
    if len(items) > 40:
        raise HTTPException(422, "相关路径任务过多，请缩小学习目标")
    planning = all_items[0].evidence.get("_planning", {}) if all_items else {}
    if not path and get_settings().legacy_learning_enabled:
        limitations.append("尚无有效学习路径")
    if not problem:
        limitations.append("课程会话未选择题目，不发送其他题目的代码或评测")
    history = list(
        db.scalars(
            select(ChatMessage)
            .where(ChatMessage.session_id == session.id)
            .order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc())
            .limit(6)
        )
    )[::-1]
    from .materials import validate_history_sources
    validate_history_sources(db, user, history)
    return TutorContext(
        user_id=user.id,
        session_id=session.id,
        problem=Task(
            id=problem.id,
            title=problem.title,
            requirements=problem.description,
            input_description=problem.input_description,
            output_description=problem.output_description,
            knowledge_ids=sorted(direct_ids),
        )
        if problem
        else None,
        code=code,
        assessment=assessment,
        knowledge=[
            Knowledge(
                id=s["knowledge_id"],
                name=s["name"],
                mastery=float(s["mastery"]),
                observations=s["observations"],
                knowledge_status=s["knowledge_status"],
                confidence_interval=list(s["confidence_interval"]),
                confidence_method=s["confidence_method"],
                reading_completed=s["reading_completed"],
            )
            for s in states(db, user.id)
            if s["knowledge_id"] in related
        ],
        path=ActivePath(
            id=path.id,
            version=path.id,
            goals=[k for k in path.goals if scoped_knowledge is None or k in scoped_knowledge],
            semantic_signature=planning.get("signature"),
            tasks=[
                PathTask(
                    id=i.id,
                    position=i.position,
                    task_type=i.task_type,
                    target_id=i.target_id,
                    knowledge_ids=i.knowledge_ids,
                    completed=i.completed,
                )
                for i in items
            ],
        )
        if path
        else None,
        prerequisites=[
            Prerequisite(source=e.source, target=e.target) for e in edges if e.source in related and e.target in related
        ],
        resources=[
            LearningResource(
                id=r.id,
                knowledge_id=r.knowledge_id,
                title=r.title,
                excerpt=r.content[:1000],
                source_type=r.source_type,
                is_demo=r.is_demo,
            )
            for r in db.scalars(
                select(Resource)
                .where(Resource.knowledge_id.in_(related), Resource.id.in_(course_scope.resource_ids(db, user, "card")))
                .order_by(Resource.knowledge_id.in_(direct_ids).desc(), Resource.id)
                .limit(6)
            )
        ],
        hint_level=payload.hint_level,
        history=[Turn(role=m.role, content=m.content[:1500]) for m in history if m.role in {"user", "assistant"}],
        limitations=limitations,
        focus=payload.focus,
        selection=selection,
        self_test=self_test,
    )


class ContractViolation(ValueError):
    """Only a fixed error code may leave validation, never raw model text."""

    def __init__(self, code):
        self.code = code
        super().__init__(code)


def validate_output(raw: str, context: TutorContext, *, citation_audit: dict | None = None) -> TutorOutput:
    output = (TutorDraftOutput if citation_audit is not None else TutorOutput).model_validate_json(raw, strict=True)
    # Keep original quotes in all content/pedagogy checks, even when an invalid
    # attribution is removed from the list of verified source cards below.
    original_quotes = [c.quote for c in output.course_citations]
    if (not context.guidance and output.feedback.level != context.hint_level) or (
        context.guidance and output.feedback.level > context.hint_level
    ):
        raise ContractViolation("hint_policy_mismatch")
    if output.code_edit:
        if context.hint_level != 3 or output.feedback.level != 3 or output.code_edit.base_code_hash != context.code.sha256:
            raise ContractViolation("invalid_code_edit_base_or_level")
        if output.code_edit.proposed_code == context.code.text:
            raise ContractViolation("unchanged_code_edit")
    sources = {s.chunk_id: s for s in context.course_materials.sources} if context.course_materials else {}
    if citation_audit is not None:
        from .citation_policy import reconcile_citations

        citation_audit.clear()
        citation_audit.update(reconcile_citations(output, sources))
    for citation in output.course_citations:
        source = sources.get(citation.chunk_id)
        if not source or citation.quote not in source.excerpt:
            raise ContractViolation("invalid_course_citation")
    if output.course_answer_status == "used" and not output.course_citations:
        raise ContractViolation("course_citation_required")
    if output.course_citations and output.course_answer_status != "used":
        raise ContractViolation("course_citation_status_mismatch")
    if sources and output.course_answer_status == "not_requested":
        raise ContractViolation("course_evidence_decision_required")
    text = " ".join(
        [
            output.feedback.text,
            *[h.statement for h in output.hypotheses],
            *[c.quote for c in output.course_citations],
            *original_quotes,
            *(
                [output.guidance.question or "", output.guidance.check_reason, output.guidance.strategy_reason]
                if output.guidance
                else []
            ),
        ]
    )
    free_chat = context.problem is None and context.lesson_context is None and context.guidance is None
    if not free_chat and output.feedback.level == 1 and re.search(r"```|#include|int\s+main\s*\(", text):
        raise ContractViolation("hint_policy_solution_disclosure")
    known = {k.id for k in context.knowledge}
    assessment = context.assessment
    allowed = (
        {r.id for r in assessment.public_results} if assessment and assessment.applicability == "current" else set()
    )
    for hypothesis in output.hypotheses:
        if not set(hypothesis.knowledge_ids) <= known or not set(hypothesis.evidence_ids) <= allowed:
            raise ContractViolation("out_of_context_reference")
    # Reject explicit factual learner diagnoses even if a model labels them 'hypothesis';
    # textbook objectives ("要求学生掌握…") are not diagnoses.
    if unsupported_certainty(text):
        raise ContractViolation("unsupported_certainty_claim")
    targets = {
        "review_resource": {r.id for r in context.resources},
        "retry_problem": {context.problem.id} if context.problem else set(),
        "request_replan": {context.path.id} if context.path else set(),
    }
    for action in output.suggested_actions:
        if action.target_id not in targets[action.action]:
            raise ContractViolation("action_target_not_available")
    if context.guidance:
        from .guided import validate_guidance

        validate_guidance(output, context)
    elif output.guidance:
        raise ContractViolation("unexpected_teaching_activity")
    return TutorOutput.model_validate(output.model_dump(), strict=True)
