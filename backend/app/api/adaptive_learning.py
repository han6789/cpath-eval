"""Evidence-bounded plans; reading never creates an assessment fact."""

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.adaptive_contract import AdaptivePlanWrite
from app.course_contract import StableId
from app.db import get_db
from app.models import User
from app.security import current_user, teacher
from app.services import adaptive_learning
from .routes import ok

router = APIRouter(prefix="/api/v1")


@router.get("/courses/{course_id}/adaptive-plan")
def read_plan(
    course_id: StableId, response: Response,
    expected_edition_id: StableId | None = None,
    user: User = Depends(current_user), db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    return ok(adaptive_learning.read(db, user, course_id, expected_edition_id))


@router.put("/courses/{course_id}/adaptive-plan")
def write_plan(
    course_id: StableId, payload: AdaptivePlanWrite, response: Response,
    user: User = Depends(current_user), db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    return ok(adaptive_learning.write(db, user, course_id, payload))


@router.get("/teacher/courses/{course_id}/adaptive-overview")
def overview(
    course_id: StableId, response: Response,
    class_id: str | None = Query(default=None, max_length=80),
    expected_edition_id: StableId | None = None,
    user: User = Depends(teacher), db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    return ok(adaptive_learning.overview(db, user, course_id, class_id, expected_edition_id))


@router.get("/teacher/courses/{course_id}/students/{student_id}/adaptive-plan")
def read_learner_plan(
    course_id: StableId, student_id: StableId, response: Response,
    class_id: str | None = Query(default=None, max_length=80),
    expected_edition_id: StableId | None = None,
    user: User = Depends(teacher), db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    return ok(adaptive_learning.read_learner(db, user, course_id, student_id, class_id, expected_edition_id))
