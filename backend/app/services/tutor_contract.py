"""Versioned, task-scoped data contracts. No model output executes business actions."""

import hashlib
import json
import re
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select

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
from .materials import Retrieval
from .run_receipts import verify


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

    def revision(self):
        # Dialogue is not a learner-state revision; never cache state across turns.
        data = self.model_dump(exclude={"history", "guidance"})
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
    text: str = Field(min_length=1, max_length=2000)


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


def build_context(db, user, session, payload) -> TutorContext:
    """All IDs originate in authenticated SQL queries; hidden cases never enter context."""
    if session.user_id != user.id:
        raise HTTPException(404, "会话不存在")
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

    edges = course_scope.prerequisites(db, user)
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
    if not path:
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
            goals=path.goals,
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


def validate_output(raw: str, context: TutorContext) -> TutorOutput:
    output = TutorOutput.model_validate_json(raw, strict=True)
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
            *(
                [output.guidance.question or "", output.guidance.check_reason, output.guidance.strategy_reason]
                if output.guidance
                else []
            ),
        ]
    )
    if output.feedback.level == 1 and re.search(r"```|#include|int\s+main\s*\(", text):
        raise ContractViolation("hint_policy_solution_disclosure")
    known = {k.id for k in context.knowledge}
    assessment = context.assessment
    allowed = (
        {r.id for r in assessment.public_results} if assessment and assessment.applicability == "current" else set()
    )
    for hypothesis in output.hypotheses:
        if not set(hypothesis.knowledge_ids) <= known or not set(hypothesis.evidence_ids) <= allowed:
            raise ContractViolation("out_of_context_reference")
    # Reject explicit factual learner diagnoses even if a model labels them 'hypothesis'.
    if re.search(
        r"(?:确定|肯定|必然|证明|一定|已经证实).{0,12}(?:你|学生|掌握|薄弱)|(?:你|学生).{0,12}(?:肯定|一定|必然|完全没有掌握)|\b(?:definitely|certainly|proven)\b",
        text,
        re.I,
    ):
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
    return output
