"""SQL-backed, atomic pre-call reservations. Unknown/crashed calls stay charged/reserved.

Amounts are conservative configured-rate estimates, not the provider's invoice.
The pool covers engine LLM/embedding/vision calls, not other teacher/assessment jobs.
"""
from contextlib import contextmanager
from contextvars import ContextVar
from math import ceil

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

from app.models import EngineBudget, EngineCall, EngineGraphJob, uid, now

_factory = ContextVar("engine_budget_factory", default=None)
_job = ContextVar("engine_budget_job", default=None)


@contextmanager
def bind(db, job_id=None):
    token = _factory.set(sessionmaker(db.get_bind(), expire_on_commit=False))
    job_token = _job.set(job_id or _job.get())
    try:
        yield
    finally:
        _factory.reset(token)
        _job.reset(job_token)


def factory():
    from app.db import SessionLocal
    return _factory.get() or SessionLocal


def amount(settings, kind, inputs, outputs=0):
    rate = settings.engine_embedding_per_million_cny if kind == "embedding" else settings.engine_input_per_million_cny
    output_rate = settings.engine_output_per_million_cny
    if kind == "vision":
        rate, output_rate = settings.engine_vision_input_per_million_cny, settings.engine_vision_output_per_million_cny
    return max(1, ceil(inputs * rate + outputs * output_rate))


def _require_active_job(db, job_id):
    if job_id is None:
        return
    renewed = db.execute(update(EngineGraphJob).where(
        EngineGraphJob.id == job_id, EngineGraphJob.status == "running",
    ).values(updated_at=now()))
    if renewed.rowcount != 1:
        db.rollback()
        from app.adapters.knowledge_engine import EngineUnavailable
        raise EngineUnavailable("图谱任务已中断，已停止后续调用；请核对原任务与费用记录。", code="engine_job_inactive")


def reserve(settings, kind, model, inputs, outputs=0):
    job_id = _job.get()
    if not settings.knowledge_engine_budget_enabled and job_id is None:
        return None
    cost = amount(settings, kind, inputs, outputs)
    make = factory()
    with make() as db:
        _require_active_job(db, job_id)
        if not settings.knowledge_engine_budget_enabled:
            db.commit()
            return None
        if not db.get(EngineBudget, settings.knowledge_engine_budget_id):
            db.add(EngineBudget(id=settings.knowledge_engine_budget_id,
                               limit_micro=int(settings.knowledge_engine_budget_cny * 1_000_000)))
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
            # Pool bootstrap commits (or rolls back); reacquire the job fence.
            _require_active_job(db, job_id)
        limit = min(10_000_000, int(settings.knowledge_engine_budget_cny * 1_000_000))
        result = db.execute(update(EngineBudget).where(
            EngineBudget.id == settings.knowledge_engine_budget_id,
            EngineBudget.charged_micro + EngineBudget.reserved_micro + cost <= EngineBudget.limit_micro,
            EngineBudget.charged_micro + EngineBudget.reserved_micro + cost <= limit,
        ).values(reserved_micro=EngineBudget.reserved_micro + cost))
        if result.rowcount != 1:
            db.rollback()
            from app.adapters.knowledge_engine import EngineUnavailable
            raise EngineUnavailable("知识引擎预算不足，已停止新调用；请核对费用记录。", code="engine_budget_exhausted")
        call_id = uid()
        db.add(EngineCall(id=call_id, budget_id=settings.knowledge_engine_budget_id, kind=kind, model=model,
                          reserved_micro=cost))
        db.commit()
    return make, call_id


def settle(ticket, settings, usage=None, *, success=False):
    if ticket is None:
        return
    make, call_id = ticket
    with make() as db:
        call = db.get(EngineCall, call_id)
        if call.status != "reserved":
            return
        clean = {k: v for k, v in (usage if isinstance(usage, dict) else {}).items()
                 if k in {"prompt_tokens", "completion_tokens", "total_tokens"} and type(v) is int and v >= 0}
        known = "prompt_tokens" in clean and (call.kind == "embedding" or "completion_tokens" in clean)
        charged = amount(settings, call.kind, clean["prompt_tokens"], clean.get("completion_tokens", 0)) if known else call.reserved_micro
        claimed = db.execute(update(EngineCall).where(EngineCall.id == call_id, EngineCall.status == "reserved").values(
            status="succeeded" if success else "unknown", charged_micro=charged, usage=clean))
        if claimed.rowcount != 1:
            db.rollback()
            return
        db.execute(update(EngineBudget).where(EngineBudget.id == call.budget_id).values(
            reserved_micro=EngineBudget.reserved_micro - call.reserved_micro,
            charged_micro=EngineBudget.charged_micro + charged))
        db.commit()


def status(db, settings):
    row = db.get(EngineBudget, settings.knowledge_engine_budget_id)
    limit = min(10, settings.knowledge_engine_budget_cny, row.limit_micro / 1e6 if row else 10)
    charged, reserved = (row.charged_micro / 1e6, row.reserved_micro / 1e6) if row else (0, 0)
    calls = list(db.scalars(select(EngineCall).where(EngineCall.budget_id == settings.knowledge_engine_budget_id)
                           .order_by(EngineCall.created_at.desc()).limit(20)))
    return dict(limit_cny=limit, charged_estimate_cny=charged, reserved_cny=reserved,
                remaining_estimate_cny=max(0, limit - charged - reserved),
                calls=[dict(id=c.id, kind=c.kind, model=c.model, status=c.status,
                            reserved_cny=c.reserved_micro / 1e6, charged_estimate_cny=c.charged_micro / 1e6,
                            usage=c.usage) for c in calls])


def reconcile_known_receipts(db, settings, *, model, reason):
    """Operator-only rate correction, no API endpoint. Never refunds unknown usage.

    Require an idle pool, preserve original receipts/estimates and record why rates
    changed. This is a revision of estimates, not a claim about provider deductions.
    """
    locked = db.execute(update(EngineBudget).where(
        EngineBudget.id == settings.knowledge_engine_budget_id, EngineBudget.reserved_micro == 0,
    ).values(charged_micro=EngineBudget.charged_micro))
    if locked.rowcount != 1:
        db.rollback()
        raise ValueError("预算池仍有在途或未知预留，不能校准")
    pool = db.get(EngineBudget, settings.knowledge_engine_budget_id)
    changed = 0
    calls = list(db.scalars(select(EngineCall).where(EngineCall.budget_id == pool.id)))
    for call in calls:
        usage = dict(call.usage)
        if call.model != model or call.kind not in {"llm", "answer"} or not all(type(usage.get(k)) is int for k in ("prompt_tokens", "completion_tokens")):
            continue
        corrected = amount(settings, call.kind, usage["prompt_tokens"], usage["completion_tokens"])
        if corrected != call.charged_micro:
            usage["estimate_revisions"] = [*usage.get("estimate_revisions", []), dict(
                at=now().isoformat(), old_micro=call.charged_micro, new_micro=corrected,
                input_rate=settings.engine_input_per_million_cny, output_rate=settings.engine_output_per_million_cny,
                reason=reason)]
            call.usage, call.charged_micro = usage, corrected
            changed += 1
    pool.charged_micro = sum(c.charged_micro for c in calls)
    db.commit()
    return changed
