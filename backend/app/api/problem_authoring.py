from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response
from sqlalchemy.orm import Session, sessionmaker

from app.db import get_db
from app.models import User
from app.problem_authoring_contract import (
    DraftCreate,
    DraftStatus,
    DraftUpdate,
    PublishRequest,
    ValidationRequest,
)
from app.security import teacher
from app.services import problem_authoring
from app.services.execution import require_runtime, runtime_status
from .routes import ok

router = APIRouter(prefix="/api/v1/teacher", dependencies=[Depends(teacher)])


def no_store(response):
    response.headers["Cache-Control"] = "no-store"


@router.post("/problem-drafts", status_code=201)
def create_draft(
    payload: DraftCreate,
    response: Response,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    row, created = problem_authoring.create(db, user, payload)
    response.status_code = 201 if created else 200
    no_store(response)
    return ok(problem_authoring.draft_public(row))


@router.get("/problem-drafts")
def list_drafts(
    response: Response,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    q: str = Query(default="", max_length=100),
    course_id: str | None = Query(default=None, max_length=80),
    difficulty: int | None = Query(default=None, ge=1, le=5),
    knowledge_ids: list[str] | None = Query(default=None),
    status: DraftStatus | None = Query(default=None),
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    no_store(response)
    return ok(
        problem_authoring.list_drafts(
            db,
            user,
            page=page,
            page_size=page_size,
            q=q,
            course_id=course_id,
            difficulty=difficulty,
            knowledge_ids=problem_authoring.clean_knowledge_filter(knowledge_ids),
            status=status,
        )
    )


@router.get("/problem-drafts/{draft_id}")
def read_draft(
    draft_id: str,
    response: Response,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    no_store(response)
    return ok(problem_authoring.draft_public(problem_authoring.own_draft(db, user, draft_id)))


@router.put("/problem-drafts/{draft_id}")
def update_draft(
    draft_id: str,
    payload: DraftUpdate,
    response: Response,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    no_store(response)
    row = problem_authoring.own_draft(db, user, draft_id)
    return ok(problem_authoring.draft_public(problem_authoring.update_draft(db, user, row, payload)))


def validation_snapshot(
    draft_id: str,
    payload: ValidationRequest,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    return problem_authoring.validation_snapshot(db, user, draft_id, payload)


@router.post("/problem-drafts/{draft_id}/validate", status_code=202)
def validate_draft(
    draft_id: str,
    payload: ValidationRequest,
    background: BackgroundTasks,
    response: Response,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
    row=Depends(validation_snapshot),
    runtime=Depends(runtime_status),
):
    no_store(response)
    existing = problem_authoring.replay_validation(db, row, payload)
    if existing:
        return ok(problem_authoring.validation_public(existing))
    require_runtime(runtime)
    validation, created = problem_authoring.enqueue_validation(db, user, row, payload, runtime)
    if created:
        background.add_task(
            problem_authoring.process_validation,
            sessionmaker(bind=db.get_bind(), expire_on_commit=False),
            validation.id,
        )
    return ok(problem_authoring.validation_public(validation))


@router.get("/problem-drafts/{draft_id}/validations/{validation_id}")
def read_validation(
    draft_id: str,
    validation_id: str,
    response: Response,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    no_store(response)
    row = problem_authoring.own_draft(db, user, draft_id)
    return ok(problem_authoring.validation_public(problem_authoring.get_validation(db, user, row, validation_id)))


@router.post("/problem-drafts/{draft_id}/publish")
def publish_draft(
    draft_id: str,
    payload: PublishRequest,
    response: Response,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
    runtime=Depends(runtime_status),
):
    no_store(response)
    row = problem_authoring.own_draft(db, user, draft_id)
    # A repeated successful publication is a read of the existing materialization.
    if row.status != "published":
        require_runtime(runtime)
    row, problem_id = problem_authoring.publish(db, user, row, payload, runtime)
    return ok(
        {
            "draft": problem_authoring.draft_public(row),
            "problem_id": problem_id,
            "course_id": row.course_id,
            "student_visible": problem_authoring.student_visible(db, row.course_id, problem_id),
        }
    )
