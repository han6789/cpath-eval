from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.security import current_user
from app.services import student_learning
from app.student_learning_contract import CoursePositionWrite
from .routes import ok

router = APIRouter(prefix="/api/v1")


def no_store(response):
    response.headers["Cache-Control"] = "no-store"


@router.get("/courses/{course_id}/learning")
def learning_summary(
    course_id: str,
    response: Response,
    expected_edition_id: str | None = Query(default=None, max_length=80),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    no_store(response)
    return ok(student_learning.summary(db, user, course_id, expected_edition_id))


@router.put("/courses/{course_id}/learning-position")
def save_learning_position(
    course_id: str,
    payload: CoursePositionWrite,
    response: Response,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    no_store(response)
    return ok(student_learning.write_position(db, user, course_id, payload))
