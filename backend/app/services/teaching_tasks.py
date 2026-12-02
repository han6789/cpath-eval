"""Teaching tasks project existing facts; they do not write learning evidence."""

from collections import defaultdict
from datetime import timezone

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.course_contract import parse_curriculum
from app.models import (
    CourseEdition, Enrollment, ObjectiveAttempt, ObjectiveQuestion, Problem,
    Submission, TeachingTask, TeachingTaskRecipient, User, now,
)
from app.services import adaptive_learning, course_scope, curriculum, teaching_followups, teaching_scope

ACTIVITY_NOTE = "任务完成仅表示发布后完成指定知识点练习，不等于知识掌握、独立能力验证或课程目标达成；不改变自主学习路线的进度与先修规则。"


def _utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _owned(db, user, task_id):
    task = db.get(TeachingTask, task_id)
    if task is None:
        raise HTTPException(404, "教学任务不存在或没有权限")
    teaching_scope.classes(db, user, task.course_id, task.class_id)
    return task


def _snapshot(db, head, knowledge_ids, context=None):
    data = context["data"] if context is not None else parse_curriculum(head.payload)
    nodes = {n.id: n for n in data.nodes if n.kind == "KnowledgePoint"}
    if not set(knowledge_ids) <= nodes.keys():
        raise HTTPException(422, "任务知识点必须属于当前发布课程")
    pool, questions, problems = ((context["tasks"], context["questions"], context["problems"])
                                if context is not None else adaptive_learning._task_pool(db, head, data))
    items = []
    for kid in knowledge_ids:
        checks = []
        for check in pool:
            if kid not in check["knowledge_ids"]:
                continue
            revision = (str(questions[check["id"]][0].revision) if check["kind"] == "objective"
                        else _utc(problems[check["id"]].updated_at).isoformat())
            checks.append(dict(kind=check["kind"], target_id=check["id"], revision=revision))
        if not checks:
            raise HTTPException(422, "所选知识点缺少已发布练习，请先补题后发布任务")
        items.append(dict(knowledge_id=kid, name=nodes[kid].name, checks=checks))
    return items


def create(db, user, course_id, payload):
    curriculum.access(db, user, course_id, manage=True)
    curriculum.lock(db, course_id)
    classroom = teaching_scope.classes(db, user, course_id, payload.class_id)[0]
    request_data = payload.model_dump(mode="json")
    if not payload.follow_ups:
        # Preserve idempotent retries of ordinary tasks published before 0021.
        request_data.pop("follow_ups")
    fingerprint = curriculum.fingerprint(dict(course_id=course_id, **request_data))
    existing = db.scalar(select(TeachingTask).where(
        TeachingTask.created_by == user.id, TeachingTask.request_id == payload.request_id))
    if existing:
        if existing.request_hash != fingerprint:
            raise HTTPException(409, "该任务发布请求已处理且内容不同，请核对任务列表")
        return detail(db, user, existing.id)
    head = course_scope.published(db, course_id)
    if head is None or head.id != payload.expected_edition_id:
        raise HTTPException(409, "课程发布版本已变化，请重新读取后发布任务")
    members = {row.user_id: row for row in db.scalars(select(Enrollment).join(User, User.id == Enrollment.user_id).where(
        Enrollment.class_id == classroom.id, Enrollment.user_id.in_(payload.student_ids), User.role == "student"))}
    if set(payload.student_ids) != members.keys():
        raise HTTPException(422, "任务接收人必须是所选教学班的在班学生")
    context = adaptive_learning._context(db, head) if payload.follow_ups else None
    knowledge = _snapshot(db, head, payload.knowledge_ids, context)
    follow_ups = teaching_followups.prepare(db, head, knowledge, payload.follow_ups, now(), context)
    task = TeachingTask(course_id=course_id, edition_id=head.id, class_id=classroom.id, created_by=user.id,
        title=payload.title, instruction=payload.instruction, kind=payload.kind,
        knowledge=knowledge, due_at=payload.due_at,
        request_id=payload.request_id, request_hash=fingerprint)
    db.add(task)
    try:
        db.flush()
        recipients = {sid: TeachingTaskRecipient(task_id=task.id, user_id=sid, enrollment_id=members[sid].id)
                      for sid in payload.student_ids}
        db.add_all(recipients.values())
        db.flush()
        for sid, follow_up in follow_ups:
            follow_up.recipient_id = recipients[sid].id
            db.add(follow_up)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "任务或班级名单已变化，请重新读取后核对") from None
    return detail(db, user, task.id)


def _bounded_events(db, query):
    # At most one failure and one success per learner/item crosses the SQL boundary.
    cols = query.selected_columns
    ranked = query.add_columns(func.row_number().over(
        partition_by=[cols.user_id, cols.target_id, cols.passed],
        order_by=[cols.at, cols.event_id]).label("event_rank")).subquery()
    return db.execute(select(ranked.c.event_id, ranked.c.user_id, ranked.c.target_id,
        ranked.c.at, ranked.c.passed).where(ranked.c.event_rank == 1).order_by(ranked.c.at, ranked.c.event_id))


def _project(db, task, recipients):
    """Two bounded scalar fact queries per task, not one model calculation per student."""
    head = course_scope.published(db, task.course_id)
    # Published rows retain their original publication timestamp after the pointer advances.
    # Find the first replacement, not the latest head: later publications or cancellation
    # must never extend the old task's assessment window.
    replaced_at = db.scalar(select(func.min(CourseEdition.published_at)).where(
        CourseEdition.course_id == task.course_id, CourseEdition.id != task.edition_id,
        CourseEdition.status == "published", CourseEdition.published_at >= task.created_at))
    version_changed = replaced_at is not None or head is None or head.id != task.edition_id
    status = "cancelled" if task.cancelled_at else "version_changed" if version_changed else "active"
    member_ids = {row.user_id: row.id for row in db.scalars(select(Enrollment).where(
        Enrollment.class_id == task.class_id, Enrollment.user_id.in_([r.user_id for r in recipients])))}
    names = dict(db.execute(select(User.id, User.display_name).where(User.id.in_([r.user_id for r in recipients]))).all())
    active_ids = {r.user_id for r in recipients if member_ids.get(r.user_id) == r.enrollment_id}
    cutoffs = [_utc(value) for value in (task.cancelled_at, replaced_at) if value is not None]
    if version_changed and replaced_at is None:
        # An inconsistent/legacy history with a changed pointer has no provable end.
        # Fail closed rather than crediting work performed under another edition.
        cutoffs.append(_utc(task.created_at))
    end_at = min(cutoffs) if cutoffs else None
    edition = db.get(CourseEdition, task.edition_id)
    data = parse_curriculum(edition.payload)
    pool, questions, problems = adaptive_learning._task_pool(db, edition, data)
    current = {}
    for check in pool:
        revision = (str(questions[check["id"]][0].revision) if check["kind"] == "objective"
                    else _utc(problems[check["id"]].updated_at).isoformat())
        current[(check["kind"], check["id"], revision)] = check
    eligible = {}
    by_check = defaultdict(set)
    for knowledge in task.knowledge:
        choices = []
        for check in knowledge["checks"]:
            key = (check["kind"], check["target_id"], check["revision"])
            if key in current:
                choices.append(current[key])
                eligible[key[:2]] = key[2]
                by_check[key[:2]].add(knowledge["knowledge_id"])
        knowledge_key = knowledge["knowledge_id"]
        if choices:
            eligible[("href", knowledge_key)] = choices[0]["href"]
    facts, attempted = {}, set()

    def record(kind, rows):
        for event_id, sid, target_id, at, passed in rows:
            attempted.add(sid)
            if passed is not True:
                continue
            for kid in by_check[(kind, target_id)]:
                facts.setdefault((sid, kid), dict(kind=kind, target_id=target_id, event_id=event_id, at=_utc(at)))

    objective_ids = [key[1] for key in eligible if key[0] == "objective"]
    if active_ids and objective_ids:
        query = select(ObjectiveAttempt.id.label("event_id"), ObjectiveAttempt.user_id.label("user_id"),
            ObjectiveAttempt.question_id.label("target_id"), ObjectiveAttempt.created_at.label("at"),
            ObjectiveAttempt.result["correct"].as_boolean().label("passed")).join(
                ObjectiveQuestion, ObjectiveQuestion.id == ObjectiveAttempt.question_id).where(
            ObjectiveAttempt.user_id.in_(active_ids), ObjectiveAttempt.question_id.in_(objective_ids),
            ObjectiveAttempt.question_revision == ObjectiveQuestion.revision,
            ObjectiveAttempt.created_at > task.created_at)
        if end_at:
            query = query.where(ObjectiveAttempt.created_at < end_at)
        record("objective", _bounded_events(db, query))
    problem_ids = [key[1] for key in eligible if key[0] == "programming"]
    if active_ids and problem_ids:
        query = select(Submission.id.label("event_id"), Submission.user_id.label("user_id"),
            Submission.problem_id.label("target_id"), Submission.created_at.label("at"),
            ((Submission.status == "accepted") & (Submission.pass_ratio == 1)).label("passed")).join(Problem, Problem.id == Submission.problem_id).where(
            Submission.user_id.in_(active_ids), Submission.problem_id.in_(problem_ids), Submission.judge_mode == "judge0",
            Submission.status.in_(["accepted", "wrong_answer", "compile_error", "runtime_error"]),
            Submission.created_at > task.created_at, Submission.created_at >= Problem.updated_at)
        if end_at:
            query = query.where(Submission.created_at < end_at)
        record("programming", _bounded_events(db, query))
    changed = any((check["kind"], check["target_id"], check["revision"]) not in current
                  for knowledge in task.knowledge for check in knowledge["checks"])
    if status == "active" and changed:
        status = "needs_review"
    progress = []
    follow_up_summaries = teaching_followups.summaries(db, recipients)
    for recipient in recipients:
        withdrawn = recipient.user_id not in active_ids
        knowledge = [dict(knowledge_id=k["knowledge_id"], name=k["name"],
            status="needs_review" if status == "needs_review" else "completed" if (recipient.user_id, k["knowledge_id"]) in facts else
                   "pending" if ("href", k["knowledge_id"]) in eligible else "needs_content",
            evidence=facts.get((recipient.user_id, k["knowledge_id"])),
            href=eligible.get(("href", k["knowledge_id"])) if status == "active" and not withdrawn else None)
            for k in task.knowledge]
        completed = [k["knowledge_id"] for k in knowledge if k["status"] == "completed"]
        state = "withdrawn" if withdrawn else "needs_review" if status == "needs_review" else "completed" if len(completed) == len(knowledge) else (
            "needs_content" if any(k["status"] == "needs_content" for k in knowledge) else
            "in_progress" if recipient.user_id in attempted else "pending")
        if withdrawn:
            knowledge = [{**k, "status": "withdrawn", "evidence": None} for k in knowledge]
            completed = []
        progress.append(dict(student_id=recipient.user_id, display_name=names.get(recipient.user_id, "学生"),
            status=state, completed_knowledge_ids=completed, knowledge=knowledge,
            follow_up_summary=follow_up_summaries.get(recipient.id, dict(total=0, closed=0)),
            completed_count=len(completed), total_count=len(knowledge)))
    return dict(id=task.id, course_id=task.course_id, edition_id=task.edition_id, class_id=task.class_id,
        title=task.title, instruction=task.instruction, kind=task.kind,
        knowledge_ids=[k["knowledge_id"] for k in task.knowledge], due_at=task.due_at,
        created_at=task.created_at, cancelled_at=task.cancelled_at, revision=task.revision, status=status,
        overdue=status == "active" and task.due_at is not None and _utc(task.due_at) < now(),
        activity_note=ACTIVITY_NOTE, recipients=progress)


def detail(db, user, task_id):
    task = _owned(db, user, task_id)
    recipients = list(db.scalars(select(TeachingTaskRecipient).where(
        TeachingTaskRecipient.task_id == task.id).order_by(TeachingTaskRecipient.user_id)))
    return dict(**_project(db, task, recipients), request_id=task.request_id)


def teacher_list(db, user, course_id, class_id=None, limit=20, offset=0):
    curriculum.access(db, user, course_id, manage=True)
    classrooms = teaching_scope.classes(db, user, course_id, class_id)
    query = select(TeachingTask).where(TeachingTask.course_id == course_id,
                                     TeachingTask.class_id.in_([row.id for row in classrooms]))
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    tasks = list(db.scalars(query.order_by(TeachingTask.created_at.desc(), TeachingTask.id).limit(limit).offset(offset)))
    recipients = defaultdict(list)
    for recipient in db.scalars(select(TeachingTaskRecipient).where(TeachingTaskRecipient.task_id.in_([t.id for t in tasks]))):
        recipients[recipient.task_id].append(recipient)
    return dict(items=[dict(**_project(db, task, recipients[task.id]), request_id=task.request_id) for task in tasks], total=total, limit=limit, offset=offset)


def student_list(db, user, course_id, limit=20, offset=0):
    if user.role != "student":
        raise HTTPException(403, "此入口仅用于学生任务")
    curriculum.access(db, user, course_id)
    query = select(TeachingTask).join(TeachingTaskRecipient, TeachingTaskRecipient.task_id == TeachingTask.id).join(
        Enrollment, (Enrollment.id == TeachingTaskRecipient.enrollment_id) &
        (Enrollment.class_id == TeachingTask.class_id) & (Enrollment.user_id == user.id)).where(
            TeachingTask.course_id == course_id, TeachingTaskRecipient.user_id == user.id)
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    items = []
    plan = adaptive_learning.read(db, user, course_id)
    units = {unit["id"]: unit for unit in plan["units"]}
    for task in db.scalars(query.order_by(TeachingTask.created_at.desc(), TeachingTask.id).limit(limit).offset(offset)):
        recipient = db.scalar(select(TeachingTaskRecipient).where(
            TeachingTaskRecipient.task_id == task.id, TeachingTaskRecipient.user_id == user.id))
        value = _project(db, task, [recipient])
        value["progress"] = value.pop("recipients")[0]
        for knowledge in value["progress"]["knowledge"]:
            unit = units.get(knowledge["knowledge_id"])
            if value["status"] == "active" and unit and unit["status"] in {"locked", "needs_content"}:
                knowledge["status"] = unit["status"] if knowledge["status"] != "completed" else "completed"
                knowledge["href"] = f"/courses/{course_id}/plan?edition={task.edition_id}"
                knowledge["reason"] = unit["reason"]
            else:
                knowledge["reason"] = "" if value["status"] == "active" else "任务已停止；请教师核对任务状态与课程版本。"
        items.append(value)
    return dict(items=items, total=total, limit=limit, offset=offset)


def cancel(db, user, task_id, payload):
    task = _owned(db, user, task_id)
    curriculum.lock(db, task.course_id)
    db.refresh(task)
    if task.cancelled_at is None:
        if task.revision != payload.expected_revision:
            raise HTTPException(409, "任务状态已变化，请重新读取")
        task.cancelled_at = now()
        task.revision += 1
        db.commit()
    return detail(db, user, task.id)
