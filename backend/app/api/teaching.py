from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.orm import Session, sessionmaker
from app.db import get_db
from app.models import TeachingDecision, User
from app.security import current_user
from app.services.teaching_contract import DecisionRequest
from app.services import teaching
from .routes import ok

router = APIRouter(prefix="/api/v1/teaching")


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
