"""Read-only teaching-class scope shared by reports and learner projections."""

from fastapi import HTTPException
from sqlalchemy import select

from app.models import Classroom, Enrollment


def classes(db, user, course_id=None, class_id=None):
    if user.role not in {"teacher", "admin"}:
        raise HTTPException(403, "需要教师权限")
    query = select(Classroom)
    if user.role != "admin":
        query = query.where(Classroom.teacher_id == user.id)
    if course_id is not None:
        query = query.where(Classroom.course_id == course_id)
    if class_id is not None:
        query = query.where(Classroom.id == class_id)
    rows = list(db.scalars(query.order_by(Classroom.id)))
    if class_id is not None and not rows:
        raise HTTPException(404, "教学班不存在或没有权限")
    return rows


def student_ids(db, classrooms):
    ids = [row.id for row in classrooms]
    return set(db.scalars(select(Enrollment.user_id).where(Enrollment.class_id.in_(ids)))) if ids else set()
