"""Progress navigation and explicit draft reuse over existing course records.

Reading progress cannot create/recover tasks, reserve budget or rebuild an index.
Only the separate, explicit open_draft action writes an editing draft.
"""

from fastapi import HTTPException
from sqlalchemy import func, select

from app.course_contract import DraftInput
from app.models import BookAnalysis, BodyJob, BodySection, CourseBody, CourseDocument, CourseEdition, CoursePlan
from . import course_scope, curriculum


def target(workspace, *, edition=None, **params):
    return dict(workspace=workspace, edition_id=edition, params=params)


def open_draft(db, user, course_id, expected_edition_id):
    """Explicit editing action: reuse a draft before copying the current publication."""
    curriculum.access(db, user, course_id, manage=True)
    curriculum.lock(db, course_id)
    head = course_scope.published(db, course_id)
    baseline = head.id if head else None
    if expected_edition_id != baseline:
        raise HTTPException(409, "正式课程已更新，请刷新后再修改课程")
    draft = db.scalar(select(CourseEdition).where(
        CourseEdition.course_id == course_id,
        CourseEdition.status == "draft",
        CourseEdition.base_id == baseline,
    ).order_by(CourseEdition.number.desc()).limit(1))
    if draft:
        result = curriculum.public(db, draft)
        db.commit()
        return result
    return curriculum.create(db, user, course_id, DraftInput(expected_edition_id=baseline))


def progress(db, user, course_id, edition_id=None):
    course = curriculum.access(db, user, course_id, manage=True)
    published = course_scope.published(db, course_id)
    edition = None
    if edition_id:
        edition = db.get(CourseEdition, edition_id)
        if not edition or edition.course_id != course_id:
            raise HTTPException(404, "课程版本不存在或不属于当前课程")
    else:
        candidates = select(CourseEdition).where(
            CourseEdition.course_id == course_id,
            CourseEdition.status.in_(["draft", "in_review", "approved", "rejected"]),
        )
        if published:
            candidates = candidates.where(CourseEdition.number > published.number)
        edition = db.scalar(candidates.order_by(CourseEdition.number.desc()).limit(1))

    docs, parsed = db.execute(select(
        func.count(CourseDocument.id),
        func.count(CourseDocument.id).filter(
            CourseDocument.status.in_(["parsed", "indexed"]), CourseDocument.error == ""),
    ).where(CourseDocument.course_id == course_id)).one()
    analyses = select(BookAnalysis.id, BookAnalysis.status, BookAnalysis.created_at).where(BookAnalysis.course_id == course_id)
    plans = select(CoursePlan.id, CoursePlan.status, CoursePlan.analysis_id, CoursePlan.created_at, CoursePlan.snapshot).where(CoursePlan.course_id == course_id)
    if published and not edition:
        cutoff = published.published_at or published.updated_at
        analyses = analyses.where(BookAnalysis.created_at > cutoff)
        plans = plans.where(CoursePlan.created_at > cutoff)
    analysis = db.execute(analyses.order_by(BookAnalysis.created_at.desc(), BookAnalysis.id.desc()).limit(1)).first()
    plan = db.execute(plans.order_by(CoursePlan.created_at.desc(), CoursePlan.id.desc()).limit(1)).first()
    body = None
    if plan and (not analysis or plan.created_at >= analysis.created_at):
        # A new outline may reuse knowledge reviewed before the current publication.
        analysis = db.execute(select(BookAnalysis.id, BookAnalysis.status, BookAnalysis.created_at).where(
            BookAnalysis.id == plan.analysis_id, BookAnalysis.course_id == course_id,
        )).first()
    elif analysis:
        plan = db.execute(select(CoursePlan.id, CoursePlan.status, CoursePlan.snapshot).where(
            CoursePlan.analysis_id == analysis.id, CoursePlan.course_id == course_id,
        ).order_by(CoursePlan.created_at.desc(), CoursePlan.id.desc()).limit(1)).first()
    if plan:
        body = db.execute(select(CourseBody.id, CourseBody.status).where(
            CourseBody.plan_id == plan.id, CourseBody.course_id == course_id,
        )).first()
    if not edition and not analysis:
        edition = published

    material_target = target("materials", panel="fullbook", **({"analysis": analysis.id} if analysis else {}))
    steps = [dict(
        id="materials", label="资料与知识", state="available" if parsed else "empty",
        detail=f"{docs} 份资料，{parsed} 份已解析；分析不要求先建检索索引。" if docs else "可上传资料分析，也可直接编写课程。",
        target=material_target if parsed else target("materials", panel="library" if docs else "upload"),
    )]
    active = False
    if edition:
        payload = edition.payload
        nodes = payload.get("nodes", [])
        sections = [n for n in nodes if n["kind"] == "Section"]
        structure = bool(sections and any(n["kind"] == "Chapter" for n in nodes)
                         and any(n["kind"] == "KnowledgePoint" for n in nodes))
        lessons = {lesson["section_id"]: lesson for lesson in payload.get("lessons", [])}
        saved = sum(bool(lessons.get(s["id"], {}).get("content_revision", 0)) for s in sections)
        pending = sum(g.get("disposition") == "pending" for lesson in lessons.values() for g in lesson.get("generations", []))
        missing = next((s["id"] for s in sections if not lessons.get(s["id"], {}).get("content_revision")), None)
        outline_target = target("curriculum", edition=edition.id, tool="edit", editor="structure")
        body_target = target("curriculum", edition=edition.id, tool="edit", editor="lessons",
                             **({"section": missing} if missing else {}))
        release_target = target("curriculum", edition=edition.id, tool="edit", editor="release")
        release_text = {
            "draft": "草稿尚未送审", "in_review": "已送审，等待教师审核", "approved": "审核通过，等待明确发布",
            "rejected": "审核未通过，请核对意见", "published": "当前正式发布版" if published and published.id == edition.id else "历史发布版，仅供查看",
        }[edition.status]
        steps.extend([
            dict(id="outline", label="课程目录", state="available" if structure else "empty",
                 detail=f"第 {edition.number} 版，{len(sections)} 个小节已保存。", target=outline_target),
            dict(id="body", label="教学正文", state="available" if sections and saved == len(sections) and not pending else "attention",
                 detail=f"{saved}/{len(sections)} 节有已保存正文，{pending} 个提案待处置。", target=body_target),
            dict(id="release", label="审核发布", state="available" if edition.status == "published" else "attention",
                 detail=release_text, target=release_target),
        ])
        if edition.status in {"in_review", "approved", "published", "rejected"}:
            next_target, action = release_target, release_text
        elif not structure:
            next_target, action = outline_target, "补齐课程目录与知识点"
        elif saved < len(sections) or pending:
            next_target, action = body_target, "继续编写并核对小节正文"
        else:
            next_target, action = release_target, "检查课程并送审发布"
    else:
        outline_target = target("curriculum", tool="extract", **({"analysis": analysis.id} if analysis else {}),
                                **({"plan": plan.id} if plan else {}))
        body_target = target("curriculum", tool="body", **({"body_plan": plan.id} if plan else {}))
        if plan and plan.snapshot.get("whole_course"):
            outline_target = body_target = target("curriculum", tool="draft", plan=plan.id)
        elif not plan:
            outline_target = target("curriculum", tool="draft", **({"analysis": analysis.id} if analysis else {}))
        next_target = steps[0]["target"]
        action = "分析资料并审核知识" if parsed else "上传或核对教学资料"
        if analysis:
            reviewed = analysis.status == "reviewed"
            active = analysis.status in {"queued", "running"}
            steps[0].update(state="available" if reviewed else "working" if active else "attention",
                            detail={"reviewed": "已有教师审核知识记录", "queued": "资料分析排队中", "running": "资料分析进行中",
                                    "paused": "资料分析已暂停", "needs_retry": "资料分析需要处理", "awaiting_review": "知识分析已完成，等待教师审核"}[analysis.status])
            next_target, action = (outline_target, "使用已审核知识准备目录") if reviewed else (material_target, steps[0]["detail"])
        outline_detail = "可使用审核知识生成目录，或直接编写。"
        if plan:
            active = active or plan.status in {"queued", "running"}
            outline_detail = {"queued": "目录生成排队中", "running": "目录生成进行中", "draft": "目录提案待核对确认",
                              "failed": "目录生成失败，可查看原任务", "uncertain": "目录调用结果待核对，勿重复生成",
                              "confirmed": "课程目录已确认"}[plan.status]
            next_target, action = (body_target, "进入正文编写") if plan.status == "confirmed" else (outline_target, outline_detail)
        body_detail = "确认目录后可批量生成正文，也可直接编写。"
        body_state = "empty"
        if body:
            total, adopted = db.execute(select(func.count(BodySection.id), func.count(BodySection.active_generation_id)).where(
                BodySection.body_id == body.id)).one()
            active = active or bool(db.scalar(select(BodyJob.id).where(
                BodyJob.body_id == body.id, BodyJob.status.in_(["queued", "running"])).limit(1)))
            body_state = "available" if body.status == "reviewed" else "working" if active else "attention"
            body_detail = "正文已审核，等待导入课程版本" if body.status == "reviewed" else f"{adopted}/{total} 节已采纳；继续原正文任务"
            next_target, action = body_target, body_detail
        steps.extend([
            dict(id="outline", label="课程目录", state="available" if plan and plan.status == "confirmed" else "attention" if plan else "empty",
                 detail=outline_detail, target=outline_target),
            dict(id="body", label="教学正文", state=body_state, detail=body_detail, target=body_target),
            dict(id="release", label="审核发布", state="empty", detail="正文导入课程版本后，在原发布流程中审核发布。",
                 target=target("curriculum", tool="edit", editor="release")),
        ])
    return dict(
        course_id=course.id, title=course.title, steps=steps, active=active,
        next=dict(label=action, target=next_target),
        published_number=published.number if published else None,
        edition_id=edition.id if edition else None,
        edition_status=edition.status if edition else None,
        published_id=published.id if published else None,
    )
