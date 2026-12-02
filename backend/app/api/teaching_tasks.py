"""Directed tasks share course scope and original assessment facts."""

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.course_contract import StableId
from app.db import get_db
from app.models import User
from app.security import current_user, teacher
from app.services import teaching_followups, teaching_tasks
from app.teaching_task_contract import TeachingFollowUpReview, TeachingTaskCancel, TeachingTaskCreate
from .routes import ok

router = APIRouter(prefix="/api/v1")


def no_store(response: Response):
    response.headers["Cache-Control"] = "no-store"


@router.post("/teacher/courses/{course_id}/teaching-tasks", status_code=201, dependencies=[Depends(no_store)])
def create_task(course_id: StableId, payload: TeachingTaskCreate,
                user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(teaching_tasks.create(db, user, course_id, payload))


@router.get("/teacher/courses/{course_id}/teaching-tasks", dependencies=[Depends(no_store)])
def teacher_tasks(course_id: StableId, class_id: StableId | None = None,
                  limit: int = Query(default=20, ge=1, le=50), offset: int = Query(default=0, ge=0),
                  user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(teaching_tasks.teacher_list(db, user, course_id, class_id, limit, offset))


@router.get("/teacher/teaching-tasks/{task_id}", dependencies=[Depends(no_store)])
def task_detail(task_id: StableId, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(teaching_tasks.detail(db, user, task_id))


@router.post("/teacher/teaching-tasks/{task_id}/cancel", dependencies=[Depends(no_store)])
def cancel_task(task_id: StableId, payload: TeachingTaskCancel,
                user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(teaching_tasks.cancel(db, user, task_id, payload))


@router.get("/courses/{course_id}/teaching-tasks", dependencies=[Depends(no_store)])
def student_tasks(course_id: StableId, limit: int = Query(default=20, ge=1, le=50), offset: int = Query(default=0, ge=0),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(teaching_tasks.student_list(db, user, course_id, limit, offset))


@router.get("/teacher/teaching-tasks/{task_id}/follow-ups", dependencies=[Depends(no_store)])
def teacher_follow_ups(task_id: StableId, student_id: StableId,
                      user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(teaching_followups.teacher_read(db, user, task_id, student_id))


@router.get("/courses/{course_id}/teaching-tasks/{task_id}/follow-ups", dependencies=[Depends(no_store)])
def student_follow_ups(course_id: StableId, task_id: StableId,
                      user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(teaching_followups.student_read(db, user, course_id, task_id))


@router.post("/teacher/teaching-tasks/{task_id}/follow-ups/{follow_up_id}/review", dependencies=[Depends(no_store)])
def review_follow_up(task_id: StableId, follow_up_id: StableId, payload: TeachingFollowUpReview,
                     user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(teaching_followups.review(db, user, task_id, follow_up_id, payload))
