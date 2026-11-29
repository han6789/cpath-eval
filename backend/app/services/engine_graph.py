"""Derived LightRAG graph browsing and durable, explicitly queued construction."""
from datetime import timedelta
import importlib.util

from fastapi import HTTPException
from sqlalchemy import select, update

from app.config import get_settings
from app.models import EngineGraphJob, User, now, uid
from app.adapters.knowledge_engine import EngineUnavailable
from . import curriculum, engine_retrieval as er, engine_budget


def corpus(db, user, course_id, scope):
    curriculum.access(db, user, course_id, manage=scope == "staff")
    docs = er.student_documents(db, course_id) if scope == "student" else er.eligible_documents(db, user, course_scope=[course_id])[1]
    chunks = er._chunks_for(db, docs)
    settings = get_settings()
    manifest = er.scope_manifest(db, settings, course_id, docs, chunks=chunks, graph=True)
    manifest["key"] = er.scope_key(manifest)
    return settings, docs, chunks, manifest, er.index_path(settings, manifest["key"])


def snapshot(db, user, course_id, scope="student", query="", *, depth=1, max_nodes=200):
    settings, docs, chunks, manifest, path = corpus(db, user, course_id, scope)
    job = db.scalar(select(EngineGraphJob).where(EngineGraphJob.course_id == course_id,
                    EngineGraphJob.scope_key == manifest["key"]).order_by(EngineGraphJob.created_at.desc()).limit(1))
    data = dict(nodes=[], edges=[], total_nodes=0, total_edges=0, truncated=False)
    state, message = "missing", "尚未建立实体关系图；已有向量索引不会自动生成图数据。"
    if not docs:
        state, message = "waiting", "请先完成资料索引与发布，以及课程学生访问绑定。"
    else:
        try:
            er.engine.validate_index_cached(settings, str(path), manifest)
            data = er.engine.read_graph(str(path), [c.id for c in chunks], query=query, depth=depth, max_nodes=max_nodes)
            state = "ready" if data["total_nodes"] else "empty"
            message = "这是模型抽取的派生图，不是教师审核后的课程事实。" if data["total_nodes"] else "抽取已完成，但没有可追溯的实体；不补造节点。"
            if query and data["total_nodes"] and not data["nodes"]:
                message = "没有匹配的实体，请更换关键词；已建图数据仍保留。"
        except EngineUnavailable as exc:
            if exc.code != "engine_missing_index":
                state, message = "stale", str(exc)
    return dict(**data, state=state, message=message, scope=scope, course_id=course_id,
                key=manifest["key"], edition_id=manifest["edition_id"],
                sources=[dict(chunk_id=c.id, document_id=c.document_id,
                              document_name=next(d.filename for d in docs if d.id == c.document_id),
                              page=c.page, locator=c.locator, excerpt=c.content[:1200],
                              parse_method=next(d.parse_method for d in docs if d.id == c.document_id)) for c in chunks],
                job=dict(id=job.id, status=job.status, error=job.error) if job else None)


def queue(db, user, course_id, scope, acknowledge_retry=False):
    curriculum.access(db, user, course_id, manage=True)
    settings, docs, _, manifest, path = corpus(db, user, course_id, scope)
    if not settings.knowledge_engine_enabled or not settings.knowledge_graph_enabled:
        raise HTTPException(409, "当前部署未启用图谱功能")
    if not docs:
        raise HTTPException(422, "没有当前范围可用的已发布、已索引资料")
    if not settings.llm_model or not settings.llm_api_key:
        raise HTTPException(409, "请先配置文本模型")
    # Reuse a ready graph and queued/running work. Creating a task never calls a model.
    if er.engine.read_ready(str(path)):
        try:
            er.engine.validate_index_cached(settings, str(path), manifest)
            return dict(status="ready", reused=True)
        except EngineUnavailable:
            pass
    curriculum.lock(db, course_id)
    existing = db.scalar(select(EngineGraphJob).where(EngineGraphJob.scope_key == manifest["key"])
                         .order_by(EngineGraphJob.created_at.desc()).limit(1))
    if existing and existing.status in {"queued", "running"}:
        db.commit()
        return dict(id=existing.id, status=existing.status, reused=True)
    if existing and existing.status == "failed" and not acknowledge_retry:
        raise HTTPException(409, "上次任务可能已产生费用，核对账本后明确同意重试")
    if engine_budget.status(db, settings)["remaining_estimate_cny"] <= 0:
        raise HTTPException(409, "知识引擎预算已用尽")
    job = EngineGraphJob(id=uid(), course_id=course_id, created_by=user.id, scope=scope, scope_key=manifest["key"])
    db.add(job)
    db.commit()
    return dict(id=job.id, status=job.status, reused=False)


def process_next(factory):
    with factory() as db:
        db.execute(update(EngineGraphJob).where(EngineGraphJob.status == "running",
                   EngineGraphJob.updated_at < now() - timedelta(seconds=get_settings().worker_stale_seconds))
                   .values(status="failed", error="任务中断；原调用费用预留保留，请核对后重试。"))
        job_id = db.scalar(select(EngineGraphJob.id).where(EngineGraphJob.status == "queued")
                           .order_by(EngineGraphJob.created_at).limit(1))
        if not job_id:
            db.commit()
            return False
        claim = db.execute(update(EngineGraphJob).where(EngineGraphJob.id == job_id, EngineGraphJob.status == "queued")
                           .values(status="running", updated_at=now()))
        db.commit()
        if claim.rowcount != 1:
            return False
        job = db.get(EngineGraphJob, job_id)
        try:
            settings, docs, _, manifest, _ = corpus(db, db.get(User, job.created_by), job.course_id, job.scope)
            if manifest["key"] != job.scope_key:
                raise EngineUnavailable("资料或发布版已变化，请基于当前范围重新排队。", code="engine_scope_changed")
            with engine_budget.bind(db, job_id):
                er.build_course_index(db, job.course_id, docs, graph=True)
            status, error = "succeeded", ""
        except Exception as exc:
            db.rollback()
            status = "failed"
            error = str(exc)[:280] if isinstance(exc, (EngineUnavailable, HTTPException)) else "图谱任务失败，请检查服务日志与费用记录。"
        # The same job is never requeued after recovery; a retry has a new id.
        # Late success or failure cannot overwrite another worker's terminal state.
        db.execute(update(EngineGraphJob).where(EngineGraphJob.id == job_id, EngineGraphJob.status == "running")
                   .values(status=status, error=error))
        db.commit()
    return True


def capabilities(db):
    settings = get_settings()
    return dict(graph_enabled=settings.knowledge_graph_enabled,
                vision_model=settings.vision_model, vision_configured=bool(settings.vision_model and
                    (settings.vision_api_key or settings.llm_api_key) and (settings.vision_base_url or settings.llm_base_url)),
                pdf_renderer=importlib.util.find_spec("pypdfium2") is not None,
                max_vision_pages=settings.vision_max_pages, budget=engine_budget.status(db, settings))
