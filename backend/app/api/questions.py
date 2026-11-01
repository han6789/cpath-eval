from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.course_contract import Transition
from app.db import get_db
from app.models import User
from app.question_contract import (
    ObjectiveImport, ObjectiveImportConfirm, QuestionCreate, QuestionKind, QuestionUpdate,
    StudentAnswer, TestImportConfirm, TestImportPreview,
)
from app.security import current_user, teacher
from app.schema_readiness import require_schema
from app.services import questions
from .routes import ok


def no_store(response: Response):
    response.headers["Cache-Control"] = "no-store"


def question_schema(db: Session = Depends(get_db)):
    require_schema(db.connection(), columns=True)


router = APIRouter(prefix="/api/v1", dependencies=[Depends(no_store), Depends(question_schema)])


@router.get("/teacher/courses/{course_id}/questions")
def teacher_list(course_id: str, kind: QuestionKind | None = None, status: str | None = None,
                 q: str = Query("", max_length=100), page: int = Query(1, ge=1),
                 page_size: int = Query(20, ge=1, le=100), user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(questions.listing(db, user, course_id, teacher_view=True, kind=kind, status=status, q=q,
                                page=page, page_size=page_size))


@router.post("/teacher/courses/{course_id}/questions", status_code=201)
def create(course_id: str, payload: QuestionCreate, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(questions.create(db, user, course_id, payload))


@router.get("/teacher/questions/{question_id}")
def read(question_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(questions.private(questions.own(db, user, question_id)))


@router.put("/teacher/questions/{question_id}")
def change(question_id: str, payload: QuestionUpdate, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(questions.change(db, user, question_id, payload))


@router.post("/teacher/questions/{question_id}/publish")
def publish(question_id: str, payload: Transition, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(questions.publish(db, user, question_id, payload))


@router.post("/teacher/courses/{course_id}/question-import/preview")
def preview_import(course_id: str, payload: ObjectiveImport, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(questions.objective_preview(db, user, course_id, payload))


@router.post("/teacher/courses/{course_id}/question-import/confirm", status_code=201)
def confirm_import(course_id: str, payload: ObjectiveImportConfirm,
                   user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(questions.objective_confirm(db, user, course_id, payload))


@router.post("/teacher/problem-drafts/{draft_id}/test-import/preview")
def preview_tests(draft_id: str, payload: TestImportPreview,
                  user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(questions.test_preview(db, user, draft_id, payload))


@router.post("/teacher/problem-drafts/{draft_id}/test-import/confirm")
def confirm_tests(draft_id: str, payload: TestImportConfirm,
                  user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(questions.test_confirm(db, user, draft_id, payload))


@router.get("/courses/{course_id}/questions")
def student_list(course_id: str, kind: QuestionKind | None = None,
                 section_id: str | None = None, expected_edition_id: str | None = None,
                 q: str = Query("", max_length=100), page: int = Query(1, ge=1),
                 page_size: int = Query(20, ge=1, le=100),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(questions.listing(db, user, course_id, kind=kind, section_id=section_id,
                                expected=expected_edition_id, q=q, page=page, page_size=page_size))


@router.get("/questions/{question_id}")
def student_read(question_id: str, expected_edition_id: str | None = None,
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = questions.readable(db, user, question_id, expected_edition_id)
    return ok(questions.public(db, row))


@router.post("/questions/{question_id}/answers", status_code=201)
def answer(question_id: str, payload: StudentAnswer,
           user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(questions.answer_question(db, user, question_id, payload))


@router.get("/question-attempts/{attempt_id}")
def attempt(attempt_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(questions.read_attempt(db, user, attempt_id))
