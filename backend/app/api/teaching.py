from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session, sessionmaker
from app.db import get_db
from app.models import TeachingDecision, User
from app.security import current_user
from app.services.teaching_contract import DecisionRequest
from app.services import teaching
from app.services import goal_routes
from app.services.route_contract import RouteRequest, ConfirmRoute
from app.models import LearningPath, RouteProposal, RouteAdjustment, TeachingActivity, Problem
from app.services import route_adjustments
from sqlalchemy import select
from .routes import ok

router = APIRouter(prefix="/api/v1/teaching")


@router.get("/activities")
def latest_activity(
    problem_id: str = Query(max_length=80), user: User = Depends(current_user), db: Session = Depends(get_db)
):
    from app.services import guided
    from app.services.materials import course_ids

    problem = db.get(Problem, problem_id)
    if not problem or problem.course_id not in course_ids(db, user):
        raise HTTPException(404, "题目不存在或无访问权限")
    row = db.scalar(
        select(TeachingActivity)
        .where(
            TeachingActivity.user_id == user.id,
            TeachingActivity.problem_id == problem_id,
        )
        .order_by(TeachingActivity.created_at.desc(), TeachingActivity.id)
        .limit(1)
    )
    return ok(guided.public(db, user, row) if row else None)


@router.get("/activities/{id}")
def read_activity(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.services import guided

    return ok(guided.public(db, user, guided.own(db, user, id)))


class TransferRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    problem_id: str = Field(min_length=1, max_length=80)
    revision: int = Field(ge=0)


@router.post("/activities/{id}/transfer")
def begin_transfer(
    id: str, payload: TransferRequest, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    from app.services import guided

    return ok(guided.begin_transfer(db, user, guided.own(db, user, id), payload.problem_id, payload.revision))


def own_adjustment(db, user, id):
    row = db.get(RouteAdjustment, id)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "路线调整不存在")
    return row


@router.get("/adjustments")
def latest_adjustment(user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.scalar(
        select(RouteAdjustment)
        .where(RouteAdjustment.user_id == user.id)
        .order_by(RouteAdjustment.created_at.desc(), RouteAdjustment.id)
        .limit(1)
    )
    path = route_adjustments.active_path(db, user.id)
    base = db.get(LearningPath, row.base_path_id) if row else None
    if not path or not base or (base.planning or {}).get("proposal_id") != (path.planning or {}).get("proposal_id"):
        return ok(None)
    return ok(route_adjustments.public(db, user, row))


@router.post("/adjustments/{id}/confirm")
def confirm_adjustment(
    id: str, payload: ConfirmRoute, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    return ok(route_adjustments.confirm(db, user, own_adjustment(db, user, id), payload.state_revision))


@router.post("/adjustments/{id}/dismiss")
def dismiss_adjustment(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(route_adjustments.dismiss(db, user, own_adjustment(db, user, id)))


@router.post("/adjustments/{id}/retry", status_code=202)
def retry_adjustment(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(route_adjustments.retry(db, user, own_adjustment(db, user, id)))


def own_route(db, user, id):
    row = db.get(RouteProposal, id)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "路线预览不存在")
    return row


def dispatch_route(db, user, row, background):
    data = goal_routes.public(db, user, row)
    if row.status == "queued" and data["status"] == "queued":
        background.add_task(goal_routes.process, sessionmaker(bind=db.get_bind(), expire_on_commit=False), row.id)
    return ok(data)


@router.post("/routes", status_code=202)
def route_preview(
    payload: RouteRequest,
    background: BackgroundTasks,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    return dispatch_route(db, user, goal_routes.enqueue(db, user, payload), background)


@router.get("/routes/{id}")
def get_route(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(goal_routes.public(db, user, own_route(db, user, id)))


@router.post("/routes/{id}/confirm")
def confirm_route(id: str, payload: ConfirmRoute, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(goal_routes.confirm(db, user, own_route(db, user, id), payload.state_revision))


@router.post("/routes/{id}/retry", status_code=202)
def retry_route(
    id: str, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    row = goal_routes.retry(db, user, own_route(db, user, id))
    return dispatch_route(db, user, row, background)


@router.post("/decisions", status_code=202)
def decide(
    payload: DecisionRequest,
    background: BackgroundTasks,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    row = teaching.enqueue(db, user, payload)
    data = teaching.public(db, user, row)
    if row.status == "queued" and data["status"] == "queued":
        background.add_task(teaching.process, sessionmaker(bind=db.get_bind(), expire_on_commit=False), row.id)
    return ok(data)


@router.get("/decisions/{id}")
def read(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(TeachingDecision, id)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "教学建议不存在")
    return ok(teaching.public(db, user, row))


@router.post("/decisions/{id}/retry", status_code=202)
def retry(id: str, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(TeachingDecision, id)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "教学建议不存在")
    row = teaching.retry(db, user, row)
    data = teaching.public(db, user, row)
    if row.status == "queued":
        background.add_task(teaching.process, sessionmaker(bind=db.get_bind(), expire_on_commit=False), row.id)
    return ok(data)
