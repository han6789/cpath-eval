"""Small teaching workspace API, using existing courses, classes and publications."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.course_contract import StableId
from app.db import get_db
from app.models import Classroom, Course, CourseDocument, CourseEdition, Enrollment, Problem, User
from app.security import teacher
from app.services import course_scope
from .routes import ok
from .teacher import allowed_students

router = APIRouter(prefix="/api/v1/teacher")


class NewCourse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: StableId
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=6000)
    student_ids: list[StableId] = Field(default_factory=list, max_length=200)

    @field_validator("title")
    @classmethod
    def title_not_blank(cls, value):
        if not value.strip():
            raise ValueError("请填写课程名称")
        return value.strip()


def summary(db, course, user):
    edition = course_scope.published(db, course.id)
    classes = select(Classroom.id).where(Classroom.course_id == course.id)
    if user.role != "admin":
        classes = classes.where(Classroom.teacher_id == user.id)
    return dict(
        id=course.id, title=course.title, description=course.description,
        published_id=edition.id if edition else None,
        number=edition.number if edition else None,
        section_count=sum(n["kind"] == "Section" for n in edition.payload["nodes"]) if edition else 0,
        lesson_count=len(edition.payload.get("lessons", [])) if edition else 0,
        document_count=db.scalar(select(func.count()).select_from(CourseDocument).where(CourseDocument.course_id == course.id)),
        indexed_count=db.scalar(select(func.count()).select_from(CourseDocument).where(
            CourseDocument.course_id == course.id, CourseDocument.status == "indexed")),
        problem_count=db.scalar(select(func.count()).select_from(Problem).where(Problem.course_id == course.id)),
        student_count=db.scalar(select(func.count(func.distinct(Enrollment.user_id))).where(Enrollment.class_id.in_(classes))),
        draft_count=db.scalar(select(func.count()).select_from(CourseEdition).where(
            CourseEdition.course_id == course.id, CourseEdition.status.in_(["draft", "in_review", "approved"]))),
    )


@router.get("/course-management")
def list_courses(user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok([summary(db, c, user) for c in db.scalars(
        select(Course).where(Course.id.in_(course_scope.course_ids(db, user))).order_by(Course.created_at.desc()))])


@router.post("/course-management", status_code=201)
def create_course(payload: NewCourse, user: User = Depends(teacher), db: Session = Depends(get_db)):
    # Client-generated stable ID permits read/retry after a lost response without duplicating courses.
    existing = db.get(Course, payload.id)
    if existing:
        if existing.id not in course_scope.course_ids(db, user):
            raise HTTPException(409, "课程标识已被占用，请刷新后重试")
        if existing.title != payload.title or existing.description != payload.description:
            raise HTTPException(409, "该创建请求已处理，内容不一致，请核对课程列表")
        return ok(summary(db, existing, user), reused=True)
    students = set(payload.student_ids)
    available = allowed_students(db, user) if user.role != "admin" else set(db.scalars(
        select(User.id).where(User.role == "student")))
    if not students <= available:
        raise HTTPException(422, "只能选择自己现有班级中的学生")
    course = Course(id=payload.id, title=payload.title, description=payload.description)
    db.add(course)
    try:
        db.flush()
        classroom = Classroom(title=f"{course.title[:180]} · 教学班", teacher_id=user.id, course_id=course.id)
        db.add(classroom)
        db.flush()
        db.add_all([Enrollment(user_id=student, class_id=classroom.id) for student in students])
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "课程已由另一个请求创建，请核对课程列表") from None
    return ok(summary(db, course, user))
