from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.course_plan_contract import ConfirmPlan, ContinueCourseDraft, GeneratePlan, ReviewCourseDraft, SavePlan
from app.db import get_db
from app.models import CoursePlan, User
from app.security import teacher
from app.services import book_analysis, course_drafts, course_plans, curriculum
from .routes import ok

router = APIRouter(prefix="/api/v1/teacher")


@router.post("/book-analyses/{analysis_id}/course-plans", status_code=201)
def generate(analysis_id: str, payload: GeneratePlan, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_plans.create(db, user, analysis_id, payload))


@router.get("/courses/{course_id}/course-plans")
def listing(
    course_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    curriculum.access(db, user, course_id, manage=True)
    rows = db.scalars(
        select(CoursePlan)
        .where(CoursePlan.course_id == course_id)
        .order_by(CoursePlan.created_at.desc(), CoursePlan.id)
        .offset(offset)
        .limit(limit)
    )
    return ok(
        [
            dict(
                id=r.id,
                analysis_id=r.analysis_id,
                title=(r.outline or {}).get("title", "待生成目录"),
                status=r.status,
                revision=r.revision,
                teacher_edits=r.teacher_edits,
                parent_plan_id=r.parent_plan_id,
            )
            for r in rows
        ]
    )


@router.get("/course-plans/{id}")
def read(id: str, response: Response, user: User = Depends(teacher), db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return ok(course_plans.public(db, course_plans.own(db, user, id)))


@router.put("/course-plans/{id}")
def save(id: str, payload: SavePlan, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_plans.save(db, user, id, payload))


@router.post("/course-plans/{id}/confirm")
def confirm(id: str, payload: ConfirmPlan, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_plans.confirm(db, user, id, payload))


@router.put("/course-plans/{id}/whole-course-outline")
def save_whole_outline(id: str, payload: SavePlan, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_drafts.save_outline(db, user, id, payload))


@router.post("/course-plans/{id}/draft-body")
def continue_draft(id: str, payload: ContinueCourseDraft, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_drafts.continue_body(db, user, id, payload))


@router.post("/course-plans/{id}/review-course")
def review_course(id: str, payload: ReviewCourseDraft, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_drafts.review(db, user, id, payload))


@router.get("/course-plans/{id}/export")
def export(id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_plans.export(db, user, id))


@router.get("/course-plans/{id}/chunks/{chunk_id}")
def source(id: str, chunk_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    row = course_plans.own(db, user, id)
    course_plans.verify(db, row)
    return ok(book_analysis.source_preview(db, user, row.analysis_id, chunk_id))
