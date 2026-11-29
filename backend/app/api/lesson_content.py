from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Response
from sqlalchemy.orm import Session

from app.db import get_db
from app.lesson_contract import GenerateLessonRequest, ResolveLessonRequest, SaveLessonRequest
from app.lesson_working_draft_contract import DeleteWorkingDraft, PutWorkingDraft
from app.models import User
from app.security import current_user, teacher
from app.services import lesson_content, lesson_resources, lesson_working_drafts
from .routes import ok

router = APIRouter(prefix="/api/v1")
WorkingDraftPathId = Annotated[str, Path(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.:-]*$")]


@router.get("/teacher/course-editions/{edition_id}/sections/{section_id}/lesson-working-draft")
def read_working_draft(
    edition_id: WorkingDraftPathId, section_id: WorkingDraftPathId, response: Response,
    user: User = Depends(teacher), db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    return ok(lesson_working_drafts.read(db, user, edition_id, section_id))


@router.put("/teacher/course-editions/{edition_id}/sections/{section_id}/lesson-working-draft")
def put_working_draft(
    edition_id: WorkingDraftPathId, section_id: WorkingDraftPathId, payload: PutWorkingDraft, response: Response,
    user: User = Depends(teacher), db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    return ok(lesson_working_drafts.put(db, user, edition_id, section_id, payload))


@router.delete("/teacher/course-editions/{edition_id}/sections/{section_id}/lesson-working-draft")
def delete_working_draft(
    edition_id: WorkingDraftPathId, section_id: WorkingDraftPathId, payload: DeleteWorkingDraft, response: Response,
    user: User = Depends(teacher), db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    return ok(lesson_working_drafts.delete(db, user, edition_id, section_id, payload))


@router.get("/teacher/course-editions/{edition_id}/sections/{section_id}/resource-options")
def resource_options(
    edition_id: str, section_id: str, response: Response,
    expected_revision: int = Query(..., ge=0),
    page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
    q: str = Query("", max_length=100), kind: lesson_resources.ResourceKind | None = Query(None),
    knowledge_ids: list[str] | None = Query(None),
    user: User = Depends(teacher), db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    return ok(lesson_resources.options(
        db, user, edition_id, section_id, expected_revision, page=page, page_size=page_size,
        q=q, kind=kind, knowledge_ids=knowledge_ids,
    ))


@router.get("/teacher/course-editions/{edition_id}/sections/{section_id}/resource-options/{kind}/{resource_id}")
def resource_preview(
    edition_id: str, section_id: str, kind: lesson_resources.ResourceKind, resource_id: str, response: Response,
    expected_revision: int = Query(..., ge=0), knowledge_ids: list[str] | None = Query(None),
    user: User = Depends(teacher), db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    return ok(lesson_resources.preview(
        db, user, edition_id, section_id, kind, resource_id, expected_revision, knowledge_ids=knowledge_ids,
    ))


@router.post("/teacher/course-editions/{edition_id}/sections/{section_id}/generate-lesson")
def generate(
    edition_id: str,
    section_id: str,
    payload: GenerateLessonRequest,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    return ok(lesson_content.generate(db, user, edition_id, section_id, payload))


@router.post(
    "/teacher/course-editions/{edition_id}/sections/{section_id}/lesson-generations/{generation_id}/resolve"
)
def resolve(
    edition_id: str,
    section_id: str,
    generation_id: str,
    payload: ResolveLessonRequest,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    return ok(lesson_content.resolve(db, user, edition_id, section_id, generation_id, payload))


@router.put("/teacher/course-editions/{edition_id}/sections/{section_id}/lesson")
def save(
    edition_id: str,
    section_id: str,
    payload: SaveLessonRequest,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    return ok(lesson_content.save(db, user, edition_id, section_id, payload))


@router.post("/teacher/course-editions/{edition_id}/sections/{section_id}/teacher-lesson", status_code=201)
def create_teacher_lesson(
    edition_id: str, section_id: str, payload: SaveLessonRequest,
    user: User = Depends(teacher), db: Session = Depends(get_db),
):
    return ok(lesson_content.create_teacher_lesson(db, user, edition_id, section_id, payload))


@router.get("/courses/{course_id}/sections/{section_id}/lesson")
def read(
    course_id: str,
    section_id: str,
    response: Response,
    expected_edition_id: str | None = Query(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    return ok(lesson_content.student_read(db, user, course_id, section_id, expected_edition_id))
