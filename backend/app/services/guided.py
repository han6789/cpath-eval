"""Small, auditable formative activities attached to the existing tutor chat.

Nothing here writes grades, knowledge states, mastery evidence, or paths.
Only the normal grading transaction can attach objective follow-up results.
"""

from copy import deepcopy
from datetime import timedelta, timezone
import hashlib
import json

from fastapi import HTTPException
from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError

from app.models import (
    ChatMessage,
    ChatSession,
    MasteryEvidence,
    Problem,
    ProblemKnowledge,
    Submission,
    TeachingActivity,
    TeachingStep,
    TestCase,
    now,
    uid,
)
from app.repositories.catalog import knowledge_ids
from .materials import Retrieval, course_ids, sources_current
from .tutor_contract import ContractViolation


PROMPT = """
本轮启用持续引导式调试，必须填写 guidance（guided-step.v1）。你负责选择教学策略，不按错误次数机械套模板。
feedback必须包含level和text，不能另加text_note、question、reason等字段；教学问题放在guidance.question。
可选直接解释、引导提问、分级提示、针对性补学、理解检查。简单语法/编译问题或学生要求直接解释时，
应直接给相关解释，不必强迫追问。逻辑错误可以请学生预测输出、跟踪变量或解释原因。
Judge0已明确指出缺分号等具体编译位置时，先解释该语法原因，不要要求学生预测未成功编译的程序。
直接解释编译器含义与1级提示兼容，不等于给出整题代码答案；之后可建议重新运行验证。
学生未理解上一提示时，换一种具体讲法、最小反例或手工跟踪，不重复原问题。最多问一个聚焦问题。
feedback.level 不得超过学生本轮 hint_level；1级不给答案代码，详细解释可在学生允许的更高等级提供。
guidance.evidence_ids 只能来自当前适用的公开评测结果ID，或 self_test.run_id（仅调试证据）。
知识ID来自 knowledge。错误类型只是当前代码的可能问题，不能视作已证实的学生弱点。
理解判断是形成性反馈，不是正式成绩。只有本轮 teaching_action=answer 且存在上一轮问题时，
才能根据学生实际回答给 partial/understood；answer_quote 必须逐字引用本轮回答，check_reason 解释依据。
answer_quote不能整理、改写、添加省略号或引用history里的旧回答；可以直接复制本轮student_answer的一段原文。
其他回合沿用已有 understanding 或 not_checked，不得根据“懂了”、看到讲解或程序通过就认定理解。
若有问题，next_action=answer；否则 question=null。学生已理解且有效评测通过，结束追问并继续，
但当前题在提示后通过不代表独立迁移。迁移建议只能使用 transfer_options 中 ready=true 的真实题目。
targeted_review 需要引用实际存在的 resource_ids 或 course_citations，并根据实际评测与学生回答解释必要性。
资源缺失、被先修阻挡和未知必须区分。不杜撰题目、讲义、页码或先修关系。
course_materials.resource_gaps只是映射提示，不代表实际资源可用性；补学以真实非空resources与本轮检索来源为准。
guidance.resource_ids 只引用 resources 中非空知识卡；课程引文仍严格遵循原输出合同。
学生修改代码后旧结果仅是历史。activity_history 是有界的形成性记录，不是掌握度证据。
不修改分数、掌握度或路径；不要声称独立迁移已经完成。反馈和check_reason简洁，整体输出不超过1600 tokens。
"""


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def own(db, user, activity_id):
    row = db.get(TeachingActivity, activity_id)
    problem = db.get(Problem, row.problem_id) if row else None
    if not row or row.user_id != user.id or not problem or problem.course_id not in course_ids(db, user):
        raise HTTPException(404, "教学活动不存在或无访问权限")
    return row


def session_for(db, user, payload):
    row = own(db, user, payload.activity_id)
    if row.problem_id != payload.problem_id or (payload.session_id and payload.session_id != row.session_id):
        raise HTTPException(409, "教学活动不属于当前题目或会话")
    return db.get(ChatSession, row.session_id)


def transfer_options(db, user, row):
    """Real, unattempted problems; enforce necessary prerequisites, not posterior cutoffs."""
    from . import course_scope
    from .route_catalog import admitted_knowledge, ancestors, require_problem_admission

    problem = db.get(Problem, row.problem_id)
    tags = set(knowledge_ids(db, "problem", row.problem_id))
    edges = [
        dict(source=e.source, target=e.target)
        for e in course_scope.prerequisites(db, user, [problem.course_id])
    ]
    established = admitted_knowledge(db, user.id)
    result = []
    candidates = db.scalars(
        select(Problem)
        .join(ProblemKnowledge)
        .where(
            Problem.course_id == problem.course_id,
            Problem.id.in_(course_scope.resource_ids(db, user, "problem", [problem.course_id])),
            Problem.id != problem.id,
            ProblemKnowledge.knowledge_id.in_(tags),
        )
        .distinct()
        .order_by(Problem.difficulty, Problem.id)
    )
    for p in candidates:
        if db.scalar(select(Submission.id).where(Submission.user_id == user.id, Submission.problem_id == p.id)):
            continue
        if not db.scalar(select(TestCase.id).where(TestCase.problem_id == p.id)):
            continue
        if assistance(db, user.id, p.id)["recorded"]:
            continue
        required = ancestors(edges, knowledge_ids(db, "problem", p.id)) - set(knowledge_ids(db, "problem", p.id))
        ready = required <= established
        try:
            require_problem_admission(db, user.id, p.id)
        except HTTPException:
            ready = False
        result.append(
            dict(
                problem_id=p.id,
                title=p.title,
                ready=ready,
                message="可进行未记录提示的独立迁移检查" if ready else "真实题目存在，必要先修尚未满足",
                knowledge_ids=sorted(knowledge_ids(db, "problem", p.id)),
                source_type=p.source_type,
                is_demo=p.is_demo,
            )
        )
        if len(result) == 4:
            break
    return result


def public(db, user, row):
    state = deepcopy(row.state)
    options = transfer_options(db, user, row)
    steps = list(
        db.scalars(select(TeachingStep).where(TeachingStep.activity_id == row.id).order_by(TeachingStep.revision))
    )
    problem = db.get(Problem, row.problem_id)
    return dict(
        version="guided-activity.v1",
        id=row.id,
        session_id=row.session_id,
        problem_id=row.problem_id,
        code_hash=row.code_hash,
        revision=row.revision,
        status=row.status,
        state=state,
        transfer_options=options,
        resource_gaps=[] if options else ["暂无未尝试且知识相关的独立迁移练习；不能由当前题通过推断迁移能力。"],
        steps=[
            dict(
                revision=s.revision,
                status=s.status,
                message=s.record["message"],
                code_hash=s.record["code_hash"],
                action=s.record["action"],
                content=s.reply["content"] if s.reply else None,
                guidance=(s.reply or {}).get("evidence", {}).get("validated_output", {}).get("guidance")
                if (s.reply or {}).get("evidence", {}).get("validated_output")
                else None,
            )
            for s in steps
        ],
        problem_title=problem.title,
        note="理解与迁移为形成性记录；仅记录站内可观测帮助，不证明学生没有使用站外帮助。",
    )


def replay(db, user, step):
    if not step.reply:
        raise HTTPException(409, "同一教学请求仍在处理或已中断，请刷新活动状态")
    result = deepcopy(step.reply)
    material = result["evidence"].get("course_materials")
    if material and not sources_current(db, user, Retrieval.model_validate(material)):
        raise HTTPException(409, "历史反馈的课程资料已变化，请恢复活动后重新请求帮助")
    row = own(db, user, step.activity_id)
    result["evidence"]["activity"] = public(db, user, row)
    if row.revision != step.revision:
        result["warning"] = "本条是该代码事件的历史教学反馈；最新理解与正式评测状态见活动记录。"
    return result


def prepare(db, user, session, payload, context):
    request_hash = digest(payload.model_dump(exclude={"session_id"}))
    previous = db.scalar(
        select(TeachingStep).where(TeachingStep.user_id == user.id, TeachingStep.request_id == payload.request_id)
    )
    if previous:
        if previous.request_hash != request_hash:
            raise HTTPException(409, "同一请求ID不能用于不同教学内容")
        return None, None, replay(db, user, previous)
    event_key = digest(
        dict(
            problem=context.problem.id,
            code=context.code.sha256,
            assessment=dict(
                status=context.assessment.status,
                pass_ratio=context.assessment.pass_ratio,
                results=[r.model_dump(exclude={"id"}) for r in context.assessment.public_results],
            )
            if context.assessment and context.assessment.applicability == "current"
            else None,
            run=context.self_test.model_dump(exclude={"run_id", "time"}) if context.self_test else None,
        )
    )
    row = (
        own(db, user, payload.activity_id)
        if payload.activity_id
        else db.scalar(
            select(TeachingActivity).where(TeachingActivity.user_id == user.id, TeachingActivity.event_key == event_key)
        )
    )
    if row and not payload.activity_id:
        last = db.scalar(
            select(TeachingStep)
            .where(TeachingStep.activity_id == row.id)
            .order_by(TeachingStep.revision.desc())
            .limit(1)
        )
        if last and last.reply:
            return None, None, replay(db, user, last)
        raise HTTPException(409, "此代码和错误事件已有教学活动正在处理，请稍后恢复")
    if row:
        if row.code_hash != context.code.sha256:
            raise HTTPException(409, "草稿版本已改变，请为新代码启动活动；原活动及评测会保留")
        if row.revision != payload.activity_revision:
            raise HTTPException(409, "教学活动版本已变化，请刷新后继续")
        if row.status == "resolved":
            last = db.scalar(
                select(TeachingStep)
                .where(TeachingStep.activity_id == row.id, TeachingStep.reply.is_not(None))
                .order_by(TeachingStep.revision.desc())
                .limit(1)
            )
            return None, None, replay(db, user, last)
        if payload.teaching_action == "answer" and not row.state.get("question"):
            raise HTTPException(409, "当前没有待回答的理解检查问题")
        if row.revision >= 30:
            raise HTTPException(409, "本活动已达到30轮，请先修改并评测代码，或联系教师")
    else:
        if payload.teaching_action != "start":
            raise HTTPException(422, "请先启动教学活动")
        db.add(session)
        db.flush()
        row = TeachingActivity(
            id=uid(),
            user_id=user.id,
            problem_id=context.problem.id,
            session_id=session.id,
            event_key=event_key,
            code_hash=context.code.sha256,
            revision=0,
            status="active",
            state=dict(
                understanding="not_checked",
                question=None,
                max_hint_level=0,
                origin_submission_id=context.assessment.submission_id if context.assessment else None,
                origin_run_id=context.self_test.run_id if context.self_test else None,
                self_test_snapshot=context.self_test.model_dump() if context.self_test else None,
                knowledge_ids=context.problem.knowledge_ids,
                assessment_followups=[],
                independent_transfer={"status": "not_checked"},
            ),
        )
        db.add(row)
        if (
            context.assessment
            and context.assessment.applicability == "current"
            and (context.assessment.effective_mastery_evidence_id)
        ):
            row.state["assessment_followups"] = [
                dict(
                    submission_id=context.assessment.submission_id,
                    code_hash=context.assessment.code_hash,
                    status=context.assessment.status,
                    judge_mode=context.assessment.judge_mode,
                    assisted=assistance(db, user.id, row.problem_id)["recorded"],
                    mastery_evidence_id=context.assessment.effective_mastery_evidence_id,
                    role="current_problem",
                )
            ]
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "同一事件已有教学活动，请刷新后恢复") from None
    old_revision = row.revision
    claimed = db.execute(
        update(TeachingActivity)
        .where(
            TeachingActivity.id == row.id,
            TeachingActivity.revision == old_revision,
            or_(TeachingActivity.busy_until.is_(None), TeachingActivity.busy_until < now()),
        )
        .values(revision=old_revision + 1, busy_until=now() + timedelta(seconds=180))
    )
    if not claimed.rowcount:
        db.rollback()
        raise HTTPException(409, "教学活动正在处理另一请求，请稍后继续")
    step = TeachingStep(
        id=uid(),
        user_id=user.id,
        activity_id=row.id,
        request_id=payload.request_id,
        request_hash=request_hash,
        revision=old_revision + 1,
        status="processing",
        record=dict(
            message=payload.message,
            code_hash=context.code.sha256,
            code=context.code.text,
            action=payload.teaching_action,
            hint_ceiling=payload.hint_level,
        ),
        reply=None,
    )
    db.add(step)
    db.commit()  # Release the lease transaction before embedding/model network I/O.
    payload._claimed_step_id = step.id
    return db.get(TeachingActivity, row.id), step, None


def interrupt(db, step_id):
    db.rollback()
    step = db.get(TeachingStep, step_id)
    if step and step.status == "processing":
        step.status = "interrupted"
        db.execute(
            update(TeachingActivity)
            .where(
                TeachingActivity.id == step.activity_id,
                TeachingActivity.revision == step.revision,
            )
            .values(busy_until=None)
        )
        db.commit()


def context_for(db, user, row, payload):
    from .teaching_context import assessment_history

    steps = list(
        db.scalars(
            select(TeachingStep)
            .where(TeachingStep.activity_id == row.id, TeachingStep.status == "ready")
            .order_by(TeachingStep.revision.desc())
            .limit(4)
        )
    )[::-1]
    p = db.get(Problem, row.problem_id)
    return dict(
        version="guided-context.v1",
        activity_id=row.id,
        revision=row.revision,
        teaching_action=payload.teaching_action,
        student_answer=payload.message,
        state=deepcopy(row.state),
        transfer_options=transfer_options(db, user, row),
        recent_assessments=assessment_history(db, user.id, [p.course_id], set(row.state["knowledge_ids"])),
        activity_history=[
            dict(
                student=s.record["message"],
                feedback=s.reply["content"],
                guidance=s.reply["evidence"]["validated_output"]["guidance"],
            )
            for s in steps
            if s.reply["evidence"].get("validated_output")
        ],
    )


def bind_saved_run(context, row):
    """The saved summary came from a verified receipt, never from client result fields."""
    from .tutor_contract import SelfTestContext

    saved = row.state.get("self_test_snapshot")
    if saved and context.focus == "draft" and not context.self_test and context.code.sha256 == saved["code_hash"]:
        context.self_test = SelfTestContext.model_validate(saved)
        context.limitations.append("自测摘要来自本活动启动时已验证的运行，仅适用原代码和当时自定义输入")


def validate_guidance(output, context):
    g, c = output.guidance, context.guidance
    if not g:
        raise ContractViolation("guided_output_required")
    allowed = (
        {r.id for r in context.assessment.public_results}
        if context.assessment and (context.assessment.applicability == "current")
        else set()
    )
    if context.self_test:
        allowed.add(context.self_test.run_id)
    if not set(g.evidence_ids) <= allowed or not set(g.knowledge_ids) <= {k.id for k in context.knowledge}:
        raise ContractViolation("invalid_guided_reference")
    if g.error_kind != "unknown" and not g.evidence_ids:
        raise ContractViolation("unsupported_error_kind")
    if g.understanding in {"partial", "understood"} and g.understanding != c["state"]["understanding"]:
        if c["teaching_action"] != "answer" or not c["state"].get("question") or not g.answer_quote:
            raise ContractViolation("understanding_requires_answer")
        if g.answer_quote not in c["student_answer"]:
            raise ContractViolation("invalid_answer_evidence")
        if c["student_answer"].strip().strip("。！.! ").lower() in {"懂了", "明白了", "知道了", "ok", "yes", "我懂了"}:
            raise ContractViolation("acknowledgement_is_not_understanding_evidence")
    if g.answer_quote and g.answer_quote not in c["student_answer"]:
        raise ContractViolation("invalid_answer_quote")
    if bool(g.question) != (g.next_action == "answer"):
        raise ContractViolation("question_action_mismatch")
    available = {r.id for r in context.resources if r.excerpt.strip()}
    if not set(g.resource_ids) <= available:
        raise ContractViolation("invalid_guided_resource")
    if g.strategy == "targeted_review" and (not g.evidence_ids or not (g.resource_ids or output.course_citations)):
        raise ContractViolation("review_requires_evidence_and_resource")
    if g.next_action == "review" and not (g.resource_ids or output.course_citations):
        raise ContractViolation("review_resource_missing")
    if g.transfer_problem_id and g.transfer_problem_id not in {
        o["problem_id"] for o in c["transfer_options"] if o["ready"]
    }:
        raise ContractViolation("invalid_transfer_problem")
    if g.next_action == "transfer" and not g.transfer_problem_id:
        raise ContractViolation("transfer_resource_missing")


def finish(db, user, row_id, step_id, reply, output):
    row = own(db, user, row_id)
    step = db.get(TeachingStep, step_id)
    if row.revision != step.revision or step.status != "processing":
        raise HTTPException(409, "教学活动在生成期间变化，请恢复最新活动")
    state = deepcopy(row.state)
    if output:
        g = output.guidance
        state.update(
            understanding=g.understanding,
            question=g.question,
            strategy=g.strategy,
            check_reason=g.check_reason,
            next_action=g.next_action,
            error_kind=g.error_kind,
            evidence_ids=g.evidence_ids,
            max_hint_level=max(state["max_hint_level"], output.feedback.level),
        )
        if g.understanding == "understood" and any(
            a["status"] == "accepted" and a["role"] == "current_problem" for a in state["assessment_followups"]
        ):
            row.status = "resolved"
            state.update(question=None, next_action="continue")
    else:
        state["last_error"] = reply["evidence"]["model_error"] or {"code": "model_not_configured"}
        # Rule feedback also provides assistance, but cannot pass an understanding check.
        state["max_hint_level"] = max(state["max_hint_level"], 1)
    claimed = db.execute(
        update(TeachingActivity)
        .where(
            TeachingActivity.id == row.id,
            TeachingActivity.revision == step.revision,
        )
        .values(state=state, status=row.status, busy_until=None)
    )
    if not claimed.rowcount:
        raise HTTPException(409, "教学活动已更新，请恢复最新状态")
    step.status = "ready"
    step.reply = deepcopy(reply)
    db.flush()
    reply["evidence"]["activity"] = public(db, user, row)
    step.reply = deepcopy(reply)
    return reply


def assistance(db, user_id, problem_id):
    """Conservative observed assistance, including the pre-existing non-guided tutor."""
    rows = db.execute(
        select(ChatMessage.evidence)
        .join(ChatSession)
        .where(ChatSession.user_id == user_id, ChatSession.problem_id == problem_id, ChatMessage.role == "assistant")
    )
    levels = [int(e.get("hint_level", 1)) for (e,) in rows]
    activities = list(
        db.scalars(
            select(TeachingActivity).where(
                TeachingActivity.user_id == user_id, TeachingActivity.problem_id == problem_id
            )
        )
    )
    return dict(
        recorded=bool(levels) or any(a.state.get("max_hint_level", 0) for a in activities),
        max_hint_level=max([0, *levels, *[a.state.get("max_hint_level", 0) for a in activities]]),
        activity_ids=[a.id for a in activities],
        independence="not_established"
        if levels or any(a.state.get("max_hint_level", 0) for a in activities)
        else "no_help_recorded",
        note="仅反映站内可观测帮助；未记录不代表未使用站外帮助，当前题通过不代表独立迁移",
    )


def observe_assessment(db, submission):
    """Called inside the existing Judge0 transaction; never invokes a model."""
    if submission.status not in {"accepted", "wrong_answer", "compile_error", "runtime_error"}:
        return
    valid = db.scalar(select(MasteryEvidence.id).where(MasteryEvidence.submission_id == submission.id))
    if not valid:
        return  # Repeated code remains audited in submissions, not duplicate formative outcomes.
    helped = assistance(db, submission.user_id, submission.problem_id)
    submission.feedback = {**submission.feedback, "assistance": helped}
    for row in db.scalars(select(TeachingActivity).where(TeachingActivity.user_id == submission.user_id)):
        state = deepcopy(row.state)
        transfer = state["independent_transfer"]
        is_transfer = transfer.get("problem_id") == submission.problem_id and transfer.get("status") == "pending"
        if row.problem_id != submission.problem_id and not is_transfer:
            continue
        if row.created_at.replace(tzinfo=timezone.utc) > submission.created_at.replace(tzinfo=timezone.utc):
            continue
        followups = state["assessment_followups"]
        if any(a["submission_id"] == submission.id for a in followups):
            continue
        outcome = dict(
            submission_id=submission.id,
            problem_id=submission.problem_id,
            code_hash=submission.code_hash,
            status=submission.status,
            judge_mode=submission.judge_mode,
            assisted=helped["recorded"],
            mastery_evidence_id=valid,
            role="transfer" if is_transfer else "current_problem",
        )
        state["assessment_followups"] = [*followups, outcome][-12:]
        if is_transfer:
            # Registration precedes the submission; hints invalidate independence for this attempt.
            if submission.created_at.replace(tzinfo=timezone.utc).isoformat() < transfer["started_at"]:
                continue
            transfer.update(
                status="assisted"
                if helped["recorded"]
                else "passed"
                if submission.status == "accepted"
                else "not_passed",
                submission_id=submission.id,
            )
        elif submission.status == "accepted" and state["understanding"] == "understood":
            row.status = "resolved"
            state.update(question=None, next_action="continue")
        row.state = state
        row.revision += 1
        row.busy_until = None


def begin_transfer(db, user, row, problem_id, revision):
    if row.revision != revision:
        raise HTTPException(409, "活动版本已变化，请刷新")
    if row.busy_until and row.busy_until.replace(tzinfo=timezone.utc) > now():
        raise HTTPException(409, "请等待当前理解检查完成")
    if row.status != "resolved":
        raise HTTPException(409, "请先完成当前题的理解检查与有效正式评测")
    state = deepcopy(row.state)
    transfer = state["independent_transfer"]
    if transfer.get("status") == "pending" and transfer.get("problem_id") == problem_id:
        return public(db, user, row)
    if transfer.get("status") not in {"not_checked", "not_passed", "assisted"}:
        raise HTTPException(409, "迁移检查已登记或完成")
    if not any(o["problem_id"] == problem_id and o["ready"] for o in transfer_options(db, user, row)):
        raise HTTPException(409, "没有满足先修、未尝试且未记录帮助的真实迁移练习")
    state["independent_transfer"] = dict(problem_id=problem_id, status="pending", started_at=now().isoformat())
    claimed = db.execute(
        update(TeachingActivity)
        .where(
            TeachingActivity.id == row.id,
            TeachingActivity.revision == revision,
        )
        .values(state=state, revision=revision + 1)
    )
    if not claimed.rowcount:
        db.rollback()
        raise HTTPException(409, "活动版本已变化，请刷新")
    db.commit()
    return public(db, user, row)


def summaries(db, user_id, related):
    rows = db.scalars(
        select(TeachingActivity)
        .where(TeachingActivity.user_id == user_id)
        .order_by(TeachingActivity.updated_at.desc(), TeachingActivity.id)
        .limit(12)
    )
    return [
        dict(
            activity_id=r.id,
            problem_id=r.problem_id,
            code_hash=r.code_hash,
            revision=r.revision,
            status=r.status,
            **{
                k: v
                for k, v in r.state.items()
                if k
                in {
                    "knowledge_ids",
                    "understanding",
                    "check_reason",
                    "strategy",
                    "max_hint_level",
                    "assessment_followups",
                    "independent_transfer",
                }
            },
        )
        for r in rows
        if set(r.state["knowledge_ids"]) & set(related)
    ]
