"""Explicit teacher class/roster actions, scoped on every request."""

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.classroom_contract import ClassroomInput, ClassroomMembersInput, ClassroomStudentInput
from app.db import get_db
from app.models import User
from app.security import teacher
from app.services import classrooms
from .routes import ok


def no_store(response: Response):
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(prefix="/api/v1/teacher", dependencies=[Depends(no_store)])


@router.get("/courses/{course_id}/classes")
def list_classes(course_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(classrooms.list_classes(db, user, course_id))


@router.post("/courses/{course_id}/classes", status_code=201)
def create_class(course_id: str, payload: ClassroomInput,
                 user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(classrooms.create(db, user, course_id, payload))


@router.put("/classes/{class_id}/members")
def replace_members(class_id: str, payload: ClassroomMembersInput,
                    user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(classrooms.replace_members(db, user, class_id, payload))


@router.post("/classes/{class_id}/students", status_code=201)
def create_student(class_id: str, payload: ClassroomStudentInput,
                   user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(classrooms.create_student(db, user, class_id, payload))
