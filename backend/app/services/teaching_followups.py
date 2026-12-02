"""Teaching workflow around fixed source events; never an assessment store."""

from collections import defaultdict
from datetime import timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import Integer, and_, func, literal, or_, select, union_all, update

from app.algorithms import adaptive as learner_model
from app.algorithms.follow_up import evaluate_episode, position, reference
from app.models import (
    CourseEdition, Enrollment, ObjectiveAttempt, ObjectiveQuestion, Problem, Submission,
    TeachingTask, TeachingTaskFollowUp, TeachingTaskRecipient, User, now, uid,
)
from app.services import adaptive_learning, course_scope, curriculum

POLICY_VERSION = "fixed-error-follow-up.v1"

def _utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _trigger(row):
    return dict(key=row.trigger_kind + ":" + row.trigger_target_id,
                event_id=row.trigger_event_id, at=_utc(row.trigger_at))


def _sources(db, references, context, at):
    """Fetch scalar source identities only, never answers, code or feedback."""
    result = {}
    objective = [event_id for kind, event_id in references if kind == "objective"]
    if objective:
        query = select(ObjectiveAttempt.id, ObjectiveAttempt.user_id, ObjectiveAttempt.question_id,
            ObjectiveAttempt.created_at, ObjectiveAttempt.question_revision,
            ObjectiveAttempt.result["correct"].as_boolean()).join(
                ObjectiveQuestion, ObjectiveQuestion.id == ObjectiveAttempt.question_id).where(
                    ObjectiveAttempt.id.in_(objective), ObjectiveAttempt.question_id.in_(context["questions"]),
                    ObjectiveAttempt.question_revision == ObjectiveQuestion.revision,
                    ObjectiveAttempt.created_at <= at)
        for event_id, sid, target, stamp, revision, passed in db.execute(query):
            result[("objective", event_id)] = dict(user_id=sid, target_id=target,
                revision=str(revision), failed=passed is False,
                event=dict(key="objective:" + target, event_id=event_id, at=_utc(stamp)))
    programming = [event_id for kind, event_id in references if kind == "programming"]
    if programming:
        query = select(Submission.id, Submission.user_id, Submission.problem_id, Submission.created_at,
            Problem.updated_at, and_(Submission.status == "accepted", Submission.pass_ratio == 1)).join(
                Problem, Problem.id == Submission.problem_id).where(
                    Submission.id.in_(programming), Submission.problem_id.in_(context["problems"]),
                    Submission.judge_mode == "judge0", Submission.status.in_(["accepted", "wrong_answer", "runtime_error"]),
                    Submission.created_at >= Problem.updated_at, Submission.created_at <= at)
        for event_id, sid, target, stamp, revision, passed in db.execute(query):
            result[("programming", event_id)] = dict(user_id=sid, target_id=target,
                revision=_utc(revision).isoformat(), failed=passed is not True,
                event=dict(key="programming:" + target, event_id=event_id, at=_utc(stamp)))
    return result


def _corrections(db, rows, user_ids, at):
    """At most one first-success scalar per episode crosses the SQL boundary."""
    result = {}
    for kind, model, target_column in (("objective", ObjectiveAttempt, ObjectiveAttempt.question_id),
                                       ("programming", Submission, Submission.problem_id)):
        selected = [row for row in rows if row.trigger_kind == kind]
        if not selected:
            continue
        anchors = union_all(*(select(literal(row.id).label("episode_id"),
            literal(user_ids[row.id]).label("user_id"), literal(row.trigger_target_id).label("target_id"),
            literal(_utc(row.trigger_at)).label("at"), literal(row.trigger_event_id).label("event_id"),
            literal(row.trigger_revision).label("revision")) for row in selected)).cte("episode_anchors")
        query = select(anchors.c.episode_id, model.id.label("event_id"), target_column.label("target_id"),
            model.created_at.label("at"), func.row_number().over(partition_by=anchors.c.episode_id,
                order_by=[model.created_at, model.id]).label("rank")).join(model,
                    and_(target_column == anchors.c.target_id, model.user_id == anchors.c.user_id)).where(
                        model.created_at <= at, or_(model.created_at > anchors.c.at,
                            and_(model.created_at == anchors.c.at, model.id > anchors.c.event_id)))
        if kind == "objective":
            query = query.where(model.question_revision == anchors.c.revision.cast(Integer),
                                model.result["correct"].as_boolean().is_(True))
        else:
            query = query.join(Problem, Problem.id == model.problem_id).where(
                model.judge_mode == "judge0", model.status == "accepted", model.pass_ratio == 1,
                model.created_at >= Problem.updated_at)
        ranked = query.subquery()
        for episode_id, event_id, target, stamp, _ in db.execute(select(ranked).where(ranked.c.rank == 1)):
            result[episode_id] = dict(key=kind + ":" + target, event_id=event_id, at=_utc(stamp))
    return result


def prepare(db, head, knowledge, specifications, at, context):
    """Validate immutable episodes before adding any task/recipient rows."""
    if not specifications:
        return []
    checks = {item["knowledge_id"]: {(check["kind"], check["target_id"], check["revision"])
              for check in item["checks"]} for item in knowledge}
    sources = _sources(db, {(s.trigger.kind, s.trigger.id) for s in specifications}, context, at)
    prepared, users = [], {}
    for spec in specifications:
        source = sources.get((spec.trigger.kind, spec.trigger.id))
        if source is None or source["user_id"] != spec.student_id or not source["failed"] or (
                spec.trigger.kind, source["target_id"], source["revision"]) not in checks[spec.knowledge_id]:
            raise HTTPException(422, "跟进依据必须是该学生、所选知识点当前题目修订的正式错误记录")
        row = TeachingTaskFollowUp(id=uid(), knowledge_id=spec.knowledge_id,
            trigger_kind=spec.trigger.kind, trigger_event_id=spec.trigger.id,
            trigger_target_id=source["target_id"], trigger_at=source["event"]["at"],
            trigger_revision=source["revision"])
        prepared.append((spec.student_id, row))
        users[row.id] = spec.student_id
    corrections = _corrections(db, [row for _, row in prepared], users, at)
    by_user = defaultdict(list)
    for sid, row in prepared:
        by_user[sid].append(row)
    for sid, rows in by_user.items():
        observations = adaptive_learning._model_evidence(db, sid, context, at)
        for row in rows:
            tasks = [task for task in context["tasks"] if row.knowledge_id in task["knowledge_ids"]]
            ability = learner_model.estimate(tasks, observations, at)
            state, _ = evaluate_episode(_trigger(row), corrections.get(row.id), ability["_retained_events"])
            if state == "independently_checked":
                raise HTTPException(409, "该错误已通过独立检查，请刷新学生画像后选择仍需跟进的依据")
    return prepared


def summaries(db, recipients):
    ids = [recipient.id for recipient in recipients]
    return {rid: dict(total=total, closed=closed) for rid, total, closed in db.execute(select(
        TeachingTaskFollowUp.recipient_id, func.count(),
        func.sum(TeachingTaskFollowUp.reviewed_at.is_not(None).cast(Integer))).where(
            TeachingTaskFollowUp.recipient_id.in_(ids)).group_by(TeachingTaskFollowUp.recipient_id))} if ids else {}


def _action(kind="none", href=None, reason="", available_at=None):
    return dict(kind=kind, href=href, reason=reason,
                available_at=available_at.isoformat() if available_at else None)


def _public(row, state, reason, correction=None, resolved=None, action=None):
    review = None
    if row.reviewed_at is not None:
        snapshot = row.review_snapshot
        review = dict(reviewer_id=row.reviewed_by, reviewed_at=_utc(row.reviewed_at).isoformat(),
                      feedback=row.feedback, **snapshot)
        correction, resolved = snapshot["correction"], snapshot["resolved_by"]
    return dict(id=row.id, knowledge_id=row.knowledge_id, revision=row.revision, state=state,
        reason=reason, trigger=reference(_trigger(row)), correction=correction, resolved_by=resolved,
        review=review, can_review=state == "awaiting_teacher_feedback",
        next_action=action or _action(reason=reason))


def _stopped_reason(db, task, recipient, at):
    enrollment = db.get(Enrollment, recipient.enrollment_id)
    if enrollment is None or enrollment.class_id != task.class_id or enrollment.user_id != recipient.user_id:
        return "学生已退出原教学班；原入班时代的干预停止，重新入班不会恢复旧任务。"
    head = course_scope.published(db, task.course_id)
    replaced = db.scalar(select(CourseEdition.id).where(CourseEdition.course_id == task.course_id,
        CourseEdition.id != task.edition_id, CourseEdition.status == "published",
        CourseEdition.published_at >= task.created_at, CourseEdition.published_at <= at).limit(1))
    if task.cancelled_at is not None or head is None or head.id != task.edition_id or replaced is not None:
        return "任务已取消或课程首次换版；原干预停止，不能使用停止后的作答结案，请教师重新安排。"
    return None


def _next_action(row, state, correction, retained, unit, at, plan_href):
    if state == "awaiting_teacher_feedback":
        return _action("teacher_feedback", reason="已有订正后的独立检查依据，等待教师核对并反馈；不代表知识掌握或课程目标达成。")
    if unit is None or unit["status"] in {"locked", "needs_content"}:
        return _action("needs_content", plan_href,
            (unit["reason"] if unit else "知识点已不在当前路线，请教师核对。") + " 请先按原学习路线处理先修与内容要求。")
    tasks = [{**task, "key": task["kind"] + ":" + task["id"]} for task in unit["tasks"]]
    if state == "needs_correction":
        task = next((task for task in tasks if task["key"] == _trigger(row)["key"]), None)
        return _action("correction", task["href"] if task else plan_href,
                       "先订正本次固定错误题；其他题答对不能代替该题订正，也不直接完成独立复评。")
    # Unexposed checks are preferred; a recommendation is not proof of success.
    fresh = next((task for task in tasks if task["key"] != _trigger(row)["key"] and
                  task["latest_status"] == "unattempted"), None)
    if fresh:
        return _action("independent_check", fresh["href"],
                       "尝试该知识点尚未接触的检查；只有订正后正式成功且被原能力模型保留，才形成独立复评依据。")
    available = []
    for task in tasks:
        last = next((event for event in reversed(retained) if event["key"] == task["key"]), None)
        boundary = _utc(last["at"]) + timedelta(days=1) if last else at
        if task["key"] == _trigger(row)["key"]:
            boundary = max(boundary, correction["at"] + timedelta(days=1))
        # First-daily-response SQL can exclude another response on the same UTC day.
        # A future check is still subject to unique-code and the full retained filter.
        available.append((boundary, task))
    if available:
        boundary, task = min(available, key=lambda item: (item[0], item[1]["id"]))
        reason = "同题至少距首次订正完整24小时；复评仍须满足每日首答、同代码去重和原Bayes保留规则，跨日不等于24小时。"
        if boundary > at:
            return _action("wait", plan_href, reason, boundary)
        return _action("independent_check", task["href"], reason + " 若本日已作答或代码已提交，继续原路线并等待新的合格检查。")
    return _action("needs_content", plan_href, "暂无可用于复评的当前检查题，请教师补充；不降低独立证据要求。")


def _project(db, task, recipient, rows, at):
    results, opened = {}, [row for row in rows if row.reviewed_at is None]
    for row in rows:
        if row.reviewed_at is not None:
            results[row.id] = _public(row, "closed", "教师已依据当时的独立复评证据完成反馈；历史结案保留，新错误另行跟进。")
    if not opened:
        return results
    stopped = _stopped_reason(db, task, recipient, at)
    if stopped:
        results.update({row.id: _public(row, "needs_review", stopped) for row in opened})
        return results
    edition = db.get(CourseEdition, task.edition_id)
    try:
        context = adaptive_learning._context(db, edition)
    except HTTPException:
        results.update({row.id: _public(row, "needs_review", "课程内容不可读，请教师复核原干预。") for row in opened})
        return results
    current = {(check["kind"], check["id"], str(context["questions"][check["id"]][0].revision)
                if check["kind"] == "objective" else _utc(context["problems"][check["id"]].updated_at).isoformat())
               for check in context["tasks"]}
    changed = any((check["kind"], check["target_id"], check["revision"]) not in current
                  for point in task.knowledge for check in point["checks"])
    if changed:
        results.update({row.id: _public(row, "needs_review", "原任务题目修订或范围已变化，请教师复核；不会自动替换依据。") for row in opened})
        return results
    sources = _sources(db, {(row.trigger_kind, row.trigger_event_id) for row in opened}, context, at)
    valid = []
    for row in opened:
        source = sources.get((row.trigger_kind, row.trigger_event_id))
        if source is None or not source["failed"] or source["user_id"] != recipient.user_id or (
                source["target_id"], source["revision"], position(source["event"])) != (
                    row.trigger_target_id, row.trigger_revision, position(_trigger(row))):
            results[row.id] = _public(row, "needs_review", "原错误依据已失效，请教师复核；不以其他错误代替。")
        else:
            valid.append(row)
    if not valid:
        return results
    observations = adaptive_learning._model_evidence(db, recipient.user_id, context, at)
    learner = db.get(User, recipient.user_id)
    abilities = {}
    plan = adaptive_learning._build(db, learner, task.course_id, edition,
        adaptive_learning._row(db, learner.id, task.course_id, edition.id), context,
        model_events=observations, at=at, ability_cache=abilities)
    units = {unit["id"]: unit for unit in plan["units"]}
    corrections = _corrections(db, valid, {row.id: recipient.user_id for row in valid}, at)
    for row in valid:
        ability = abilities[row.knowledge_id]
        correction = corrections.get(row.id)
        # Keep the complete posterior; only workflow resolution has this extra boundary.
        retained_after_release = [event for event in ability["_retained_events"]
                                  if event["at"] > _utc(task.created_at)]
        state, resolved = evaluate_episode(_trigger(row), correction, retained_after_release)
        state = "awaiting_teacher_feedback" if state == "independently_checked" else state
        reason = {"needs_correction": "本次固定错误仍需订正；其他检查的成功不能代替订正。",
                  "awaiting_independent_check": "订正已完成，仍需订正后的独立检查；活动完成不等于独立能力或知识掌握。",
                  "awaiting_teacher_feedback": "已获得订正后的独立检查，等待教师核对并反馈。"}[state]
        action = _next_action(row, state, correction, ability["_retained_events"], units.get(row.knowledge_id), at,
                              f"/courses/{task.course_id}/plan?edition={task.edition_id}")
        results[row.id] = _public(row, state, reason, reference(correction), reference(resolved), action)
    return results


def teacher_read(db, user, task_id, student_id):
    from app.services import teaching_tasks
    task = teaching_tasks._owned(db, user, task_id)
    recipient = db.scalar(select(TeachingTaskRecipient).where(
        TeachingTaskRecipient.task_id == task.id, TeachingTaskRecipient.user_id == student_id))
    if recipient is None:
        raise HTTPException(404, "学生不在原任务接收名单")
    return _read(db, task, recipient)


def student_read(db, user, course_id, task_id):
    if user.role != "student":
        raise HTTPException(403, "此入口仅供学生本人使用")
    task = db.get(TeachingTask, task_id)
    recipient = db.scalar(select(TeachingTaskRecipient).join(Enrollment,
        Enrollment.id == TeachingTaskRecipient.enrollment_id).where(
            TeachingTaskRecipient.task_id == task_id, TeachingTaskRecipient.user_id == user.id,
            Enrollment.user_id == user.id, Enrollment.class_id == task.class_id)) if task else None
    if task is None or task.course_id != course_id or recipient is None:
        raise HTTPException(404, "教学任务不存在或没有权限")
    curriculum.access(db, user, course_id)
    return _read(db, task, recipient)


def _read(db, task, recipient):
    rows = list(db.scalars(select(TeachingTaskFollowUp).where(
        TeachingTaskFollowUp.recipient_id == recipient.id).order_by(TeachingTaskFollowUp.knowledge_id)))
    projections = _project(db, task, recipient, rows, now())
    return dict(task_id=task.id, student_id=recipient.user_id, items=[projections[row.id] for row in rows])


def review(db, user, task_id, follow_up_id, payload):
    from app.services import teaching_tasks
    task = teaching_tasks._owned(db, user, task_id)
    curriculum.lock(db, task.course_id)
    db.expire_all()
    task = teaching_tasks._owned(db, user, task_id)
    row = db.scalar(select(TeachingTaskFollowUp).join(TeachingTaskRecipient).where(
        TeachingTaskFollowUp.id == follow_up_id, TeachingTaskRecipient.task_id == task.id))
    if row is None:
        raise HTTPException(404, "跟进记录不存在或没有权限")
    fingerprint = curriculum.fingerprint(payload.model_dump(mode="json"))
    if row.review_request_id == payload.request_id:
        if row.review_request_hash != fingerprint or row.reviewed_by != user.id:
            raise HTTPException(409, "该反馈请求已处理且内容不同，请重新核对")
        return _public(row, "closed", "教师已完成反馈；返回原请求的持久结果。")
    if row.reviewed_at is not None or row.revision != payload.expected_revision:
        raise HTTPException(409, "跟进已结案或修订已变化，请重新读取")
    recipient = db.get(TeachingTaskRecipient, row.recipient_id)
    at = now()
    value = _project(db, task, recipient, [row], at)[row.id]
    if not value["can_review"]:
        raise HTTPException(409, "尚无可结案的独立复评依据，或任务已停止，请重新读取")
    row_id = row.id
    snapshot = dict(checked_at=_utc(at).isoformat(), model=learner_model.MODEL_VERSION,
        policy=POLICY_VERSION, source_revision=row.trigger_revision,
        trigger=value["trigger"], correction=value["correction"], resolved_by=value["resolved_by"])
    # Safe policy/source version metadata, not another learner model or answer snapshot.
    values = dict(revision=row.revision + 1, reviewed_by=user.id, reviewed_at=at,
        feedback=payload.feedback, review_snapshot=snapshot, review_request_id=payload.request_id,
        review_request_hash=fingerprint, updated_at=at)
    changed = db.execute(update(TeachingTaskFollowUp).where(
        TeachingTaskFollowUp.id == row.id, TeachingTaskFollowUp.revision == payload.expected_revision,
        TeachingTaskFollowUp.reviewed_at.is_(None)).values(**values))
    if changed.rowcount != 1:
        db.rollback()
        # Under READ COMMITTED another request may have won the CAS after our
        # initial idempotency read. Re-read in the new transaction and recover
        # only an exact retry of that committed request.
        current = db.get(TeachingTaskFollowUp, row_id)
        if current is not None and current.review_request_id == payload.request_id \
                and current.review_request_hash == fingerprint and current.reviewed_by == user.id:
            return _public(current, "closed", "教师已完成反馈；返回并发原请求的持久结果。")
        raise HTTPException(409, "教师反馈并发冲突，请重新读取")
    db.commit()
    db.refresh(row)
    return _public(row, "closed", "教师已依据独立复评完成反馈；这不代表知识掌握或课程目标达成。")
