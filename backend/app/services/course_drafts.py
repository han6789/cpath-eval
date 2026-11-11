"""Whole-course draft coordination over existing plan/body SQL workflows.

No extra queue, agent, publication state machine or model transport.
"""
from copy import deepcopy

from fastapi import HTTPException
from sqlalchemy import select

from app.body_contract import CreateBody, QueueBody, ReviewBody
from app.course_plan_contract import ConfirmPlan
from app.models import BodyGeneration, BodyJob, CourseBody, CoursePlan, User, now, uid
from . import course_bodies as bodies, course_plans as plans, curriculum


def mark(db, plan, state, error=""):
    plan.snapshot = {**plan.snapshot, "whole_course": {"state": state, "error": error}}
    db.commit()


def continue_plan(db, plan):
    """Durable, idempotent continuation authorized by GeneratePlan.whole_course."""
    flow = plan.snapshot.get("whole_course") or {}
    if plan.status != "draft" or flow.get("state") not in {"pending", "starting"}:
        return False
    user = db.get(User, plan.created_by)
    try:
        # No auto-confirmation. The resulting body remains an unreviewed proposal.
        body = bodies.create(db, user, plan.id, CreateBody(allow_unconfirmed=True))
        bodies.queue(db, user, body["id"], QueueBody(request_id="whole-" + plan.id, scope="course"))
        mark(db, plan, "body_queued")
    except HTTPException as exc:
        db.rollback()
        mark(db, plan, "attention", str(exc.detail)[:400])
    return True


def continue_pending(db):
    pending = select(CoursePlan).where(CoursePlan.status == "draft",
        CoursePlan.snapshot["whole_course"]["state"].as_string().in_(["pending", "starting"]))
    for plan in list(db.scalars(pending.order_by(CoursePlan.created_at).limit(1))):
        if continue_plan(db, plan):
            return True
    return False


def continue_body(db, user, plan_id, request):
    plan = plans.own(db, user, plan_id)
    curriculum.lock(db, plan.course_id)
    db.refresh(plan)
    if plan.revision != request.revision:
        raise HTTPException(409, "目录已变化，请刷新后生成正文")
    body = bodies.create(db, user, plan_id, CreateBody(allow_unconfirmed=True))
    result = bodies.queue(db, user, body["id"], QueueBody(request_id=request.request_id, scope="course",
                          acknowledge_uncertain=request.acknowledge_uncertain))
    mark(db, plan, "body_queued")
    return result


def save_outline(db, user, plan_id, request):
    """Fork when bodies exist. Preserve old drafts, reuse unchanged content, carry cost."""
    plan = plans.own(db, user, plan_id)
    curriculum.lock(db, plan.course_id)
    db.refresh(plan)
    if plan.revision != request.revision:
        raise HTTPException(409, "目录已变化；本地修改保留，请刷新核对")
    plans.verify(db, plan)
    if plan.status not in {"draft", "confirmed"}:
        raise HTTPException(409, "请等待目录生成完成再修改")
    outline = request.outline.model_dump()
    digest = curriculum.fingerprint(dict(parent=plan.id, revision=request.revision, outline=outline))
    request_id = "edit-" + digest[:60]
    prior = db.scalar(select(CoursePlan).where(CoursePlan.created_by == user.id, CoursePlan.request_id == request_id))
    if prior:
        return plans.public(db, prior)
    issues = plans.inspect_outline(outline, plan.snapshot["source"])
    if any(i["code"] in {"foreign_knowledge", "duplicate_structure_id"} for i in issues["errors"]):
        raise HTTPException(422, "目录含无效知识或结构ID，未保存")
    old = db.scalar(select(CourseBody).where(CourseBody.plan_id == plan.id))
    if not old and plan.status == "draft":
        return plans.save(db, user, plan_id, request)
    if old:
        history = bodies.generations(db, old)
        jobs = {j.id: j for j in db.scalars(select(BodyJob).where(BodyJob.body_id == old.id))}
        if any(g.status in {"running", "uncertain"} or
               (g.status == "queued" and jobs[g.job_id].status in {"queued", "running"}) for g in history):
            raise HTTPException(409, "请先暂停生成并等待在途调用落盘、核对未知结果，再修改目录；旧稿仍保留")
    snapshot = deepcopy(plan.snapshot)
    snapshot["whole_course"] = {"state": "editing", "error": ""}
    snapshot["previous_outline"] = deepcopy(plan.outline)
    snapshot["previous_diagnostics"] = plans.inspect_outline(plan.outline, plan.snapshot["source"])
    if old:
        snapshot["carried_body_cost_cny"] = bodies.charge(db, old)
        snapshot["inherited_body_id"] = old.id
    next_plan = CoursePlan(id=uid(), analysis_id=plan.analysis_id, course_id=plan.course_id, created_by=user.id,
        request_id=request_id, request_hash=digest, parent_plan_id=plan.id,
        status="draft", revision=0, snapshot=snapshot, outline=outline, model=plan.model,
        provider=plan.provider, pricing=deepcopy(plan.pricing), teacher_edits=plan.teacher_edits + 1)
    db.add(next_plan)
    db.flush()
    if old and not issues["errors"]:
        body = bodies.create(db, user, next_plan.id, CreateBody(allow_unconfirmed=True), commit=False)
        new = db.get(CourseBody, body["id"])
        new.snapshot = {**new.snapshot, "carried_cost_cny": bodies.charge(db, old), "copied_from_body_id": old.id}
        old_sections = {s.section_id: s for s in bodies.sections(db, old)}
        old_specs = {s["id"]: s for s in old.snapshot["source"]["sections"]}
        new_specs = {s["id"]: s for s in new.snapshot["source"]["sections"]}
        reuse_job = BodyJob(id=uid(), body_id=new.id, created_by=user.id, request_id="reuse-" + uid(),
            request_hash=curriculum.fingerprint(dict(old=old.id, new=new.id)), status="completed",
            selection=dict(scope="course", targets=[], skipped=[], regenerate=False, reused_from_body_id=old.id))
        db.add(reuse_job)
        db.flush()
        for section in bodies.sections(db, new):
            previous = old_sections.get(section.section_id)
            # Chapter position/order may change without invalidating an unchanged lesson.
            def signature(s):
                return {k: v for k, v in s.items() if k != "chapter_id"}
            if not previous or signature(old_specs[section.section_id]) != signature(new_specs[section.section_id]):
                continue
            if previous.content:
                section.content = deepcopy(previous.content)
                section.coverage, section.example_tests = deepcopy(previous.coverage), deepcopy(previous.example_tests)
                section.code_checks, section.teacher_edits = deepcopy(previous.code_checks), previous.teacher_edits
                section.active_generation_id = previous.active_generation_id
                section.last_edit = dict(actor_id=user.id, at=now().isoformat(), kind="draft_copy",
                    reason="目录另存草稿，保留未受影响的教师正文", source_body_id=old.id)
            else:
                candidate = next((g for g in reversed(history) if g.section_row_id == previous.id
                                  and g.status in {"succeeded", "adopted"} and g.candidate), None)
                if candidate:
                    copied = deepcopy(candidate.candidate)
                    copied["warnings"] = [*copied.get("warnings", []), "复用旧草稿提案，未重新调用模型。"]
                    db.add(BodyGeneration(job_id=reuse_job.id, section_row_id=section.id,
                        base_revision=section.revision, status="succeeded", candidate=copied,
                        usage_status="reused", reserved_cny=0, estimated_cny=0))
    db.commit()
    return plans.public(db, next_plan)


def review(db, user, plan_id, request):
    """One explicit teacher decision; directory/body confirmation is atomic."""
    plan = plans.own(db, user, plan_id)
    curriculum.lock(db, plan.course_id)
    db.refresh(plan)
    body = db.scalar(select(CourseBody).where(CourseBody.plan_id == plan.id))
    if not body:
        raise HTTPException(422, "正文尚未生成，不能通过整课审核")
    if plan.revision != request.revision or body.revision != request.body_revision:
        raise HTTPException(409, "整课草稿已变化，请刷新后审核")
    try:
        if plan.status == "draft":
            plans.confirm(db, user, plan_id, ConfirmPlan(revision=request.revision, reason=request.reason,
                acknowledge_warnings=request.acknowledge_warnings,
                acknowledge_unassigned=request.acknowledge_unassigned), commit=False)
        elif plan.status != "confirmed":
            raise HTTPException(409, "目录尚未生成完成")
        result = bodies.review(db, user, body.id, ReviewBody(revision=request.body_revision, reason=request.reason,
            adopt_unedited=True, acknowledge_duplicates=request.acknowledge_duplicates), commit=False)
        plan.snapshot = {**plan.snapshot, "whole_course": {"state": "reviewed", "error": ""}}
        db.commit()
        return dict(plan=plans.public(db, plan), body=result)
    except Exception:
        db.rollback()
        raise
