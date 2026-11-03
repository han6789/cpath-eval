from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.body_contract import AdoptBody, BodyTransition, CreateBody, ImportBody, QueueBody, ReviewBody, SaveBody
from app.db import get_db
from app.models import CourseBody, User
from app.security import teacher
from app.services import course_bodies as service, course_plans
from .routes import ok

router = APIRouter(prefix="/api/v1/teacher")


@router.get("/course-plans/{plan_id}/body")
def current(plan_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    course_plans.own(db, user, plan_id)
    row = db.scalar(select(CourseBody).where(CourseBody.plan_id == plan_id))
    return ok(service.public(db, row) if row else None)


@router.post("/course-plans/{plan_id}/body", status_code=201)
def create(plan_id: str, payload: CreateBody, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.create(db, user, plan_id, payload))


@router.get("/course-bodies/{id}")
def read(id: str, response: Response, user: User = Depends(teacher), db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return ok(service.public(db, service.own(db, user, id)))


@router.post("/course-bodies/{id}/jobs", status_code=201)
def queue(id: str, payload: QueueBody, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.queue(db, user, id, payload))


@router.post("/course-bodies/{id}/jobs/{job_id}/{action}")
def control(
    id: str,
    job_id: str,
    action: str,
    payload: BodyTransition,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    if action not in {"pause", "resume"}:
        from fastapi import HTTPException

        raise HTTPException(404, "未知控制操作")
    return ok(service.control(db, user, id, job_id, action, payload.revision))


@router.get("/course-bodies/{id}/sections/{section_id}")
def detail(id: str, section_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    row = service.own(db, user, id)
    return ok(service.detail(db, row, service.section_own(db, row, section_id)))


@router.post("/course-bodies/{id}/sections/{section_id}/adopt")
def adopt(id: str, section_id: str, payload: AdoptBody, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.adopt(db, user, id, section_id, payload))


@router.put("/course-bodies/{id}/sections/{section_id}")
def save(id: str, section_id: str, payload: SaveBody, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.save(db, user, id, section_id, payload))


@router.post("/course-bodies/{id}/sections/{section_id}/verify-code")
def code(
    id: str,
    section_id: str,
    payload: BodyTransition,
    generation_id: str | None = Query(None),
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    return ok(
        service.verify_examples(
            sessionmaker(db.get_bind(), expire_on_commit=False), user, id, section_id, payload.revision, generation_id
        )
    )


@router.get("/course-bodies/{id}/sections/{section_id}/preview")
def preview(
    id: str,
    section_id: str,
    generation_id: str | None = Query(None),
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    return ok(service.preview(db, user, id, section_id, generation_id))


@router.post("/course-bodies/{id}/review")
def review(id: str, payload: ReviewBody, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.review(db, user, id, payload))


@router.get("/course-bodies/{id}/export")
def export(id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.export(db, user, id))


@router.post("/course-bodies/{id}/import-edition", status_code=201)
def import_edition(
    id: str, payload: ImportBody, user: User = Depends(teacher), db: Session = Depends(get_db)
):
    return ok(service.import_edition(db, user, id, payload))


@router.post("/course-bodies/{id}/generations/{generation_id}/recover-response")
def recover_response(
    id: str, generation_id: str, payload: BodyTransition, user: User = Depends(teacher), db: Session = Depends(get_db)
):
    return ok(service.recover_response(db, user, id, generation_id, payload))
