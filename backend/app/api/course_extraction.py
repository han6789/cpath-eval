from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.extraction_contract import ExtractRequest, ResolveRequest
from app.models import User
from app.security import teacher
from app.services import course_extraction, curriculum
from .routes import ok

router = APIRouter(prefix="/api/v1/teacher")


@router.get("/materials/{id}/curriculum-chunks")
def chunks(id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_extraction.chunks(db, user, id))


@router.post("/materials/{id}/extract-curriculum", status_code=201)
def extract(id: str, payload: ExtractRequest, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_extraction.extract(db, user, id, payload))


@router.post("/course-editions/{id}/resolve-candidates")
def resolve(id: str, payload: ResolveRequest, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_extraction.resolve(db, user, curriculum.own(db, user, id), payload))
