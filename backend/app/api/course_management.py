"""Small teaching workspace API, using existing courses, classes and publications."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.course_contract import StableId, DraftInput
from app.db import get_db
from app.models import Classroom, Course, CourseDocument, CourseEdition, Enrollment, Problem, User
from app.security import teacher
from app.services import course_scope, course_preparation, curriculum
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


class CourseSettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str = Field(max_length=6000)
    expected_description: str = Field(max_length=6000)
    class_id: StableId | None = None
    add_student_ids: list[StableId] = Field(default_factory=list, max_length=200)


def managed_classes(course_id, user):
    query = select(Classroom).where(Classroom.course_id == course_id)
    return query if user.role == "admin" else query.where(Classroom.teacher_id == user.id)


def course_settings_snapshot(db, course, user):
    classes = list(db.scalars(managed_classes(course.id, user).order_by(Classroom.title, Classroom.id)))
    members = {row.id: [] for row in classes}
    for class_id, student_id in db.execute(
        select(Enrollment.class_id, Enrollment.user_id).where(Enrollment.class_id.in_(members))
    ):
        members[class_id].append(student_id)
    eligible = select(User.id, User.display_name).where(User.role == "student")
    if user.role != "admin":
        eligible = eligible.where(User.id.in_(allowed_students(db, user)))
    return {
        "description": course.description,
        "classes": [dict(id=row.id, title=row.title, student_ids=sorted(members[row.id])) for row in classes],
        "students": [dict(id=sid, display_name=name) for sid, name in db.execute(eligible.order_by(User.display_name, User.id))],
    }


def summary(db, course, user):
    edition = course_scope.published(db, course.id)
    classes = select(Classroom.id).where(Classroom.course_id == course.id)
    if user.role != "admin":
        classes = classes.where(Classroom.teacher_id == user.id)
    document_count = db.scalar(select(func.count()).select_from(CourseDocument).where(CourseDocument.course_id == course.id)) or 0
    indexed_count = db.scalar(select(func.count()).select_from(CourseDocument).where(
        CourseDocument.course_id == course.id, CourseDocument.status == "indexed")) or 0
    problem_count = db.scalar(select(func.count()).select_from(Problem).where(Problem.course_id == course.id)) or 0
    draft_count = db.scalar(select(func.count()).select_from(CourseEdition).where(
        CourseEdition.course_id == course.id, CourseEdition.status.in_(["draft", "in_review", "approved"]))) or 0
    if draft_count:
        workflow = {"stage": "curriculum", "label": "继续课程准备", "detail": f"已有 {draft_count} 个未发布版本，进入工作区核对正文与发布进度。"}
    elif not document_count:
        workflow = {"stage": "materials", "label": "上传教学资料", "detail": "先上传教材、讲义或课件，开始课程知识构建。"}
    elif not draft_count and not edition:
        workflow = {"stage": "materials", "label": "继续资料分析与课程准备", "detail": "进入工作区读取真实进度；资料分析无需先付费建立检索索引。"}
    elif not edition:
        workflow = {"stage": "curriculum", "label": "继续课程编排", "detail": f"已有 {draft_count} 个版本，完成正文后送审发布。"}
    else:
        workflow = {"stage": "overview", "label": "查看学生学情", "detail": f"第 {edition.number} 版已发布，可根据真实学习数据调整教学。"}
    return dict(
        id=course.id, title=course.title, description=course.description,
        published_id=edition.id if edition else None,
        number=edition.number if edition else None,
        section_count=sum(n["kind"] == "Section" for n in edition.payload["nodes"]) if edition else 0,
        lesson_count=len(edition.payload.get("lessons", [])) if edition else 0,
        document_count=document_count,
        indexed_count=indexed_count,
        problem_count=problem_count,
        student_count=db.scalar(select(func.count(func.distinct(Enrollment.user_id))).where(Enrollment.class_id.in_(classes))),
        draft_count=draft_count,
        workflow=workflow,
    )


@router.get("/course-management")
def list_courses(user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok([summary(db, c, user) for c in db.scalars(
        select(Course).where(Course.id.in_(course_scope.course_ids(db, user))).order_by(Course.created_at.desc()))])


@router.get("/course-management/{course_id}/preparation")
def preparation(course_id: str, edition_id: str | None = None,
                user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(course_preparation.progress(db, user, course_id, edition_id))


@router.post("/course-management/{course_id}/editing-draft")
def editing_draft(course_id: str, payload: DraftInput,
                  user: User = Depends(teacher), db: Session = Depends(get_db)):
    if payload.curriculum is not None or payload.origin != "teacher":
        raise HTTPException(422, "此入口仅用于继续草稿或修改当前正式课程")
    return ok(course_preparation.open_draft(db, user, course_id, payload.expected_edition_id))


@router.get("/course-management/{course_id}/settings")
def course_settings(course_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    course = curriculum.access(db, user, course_id, manage=True)
    return ok(course_settings_snapshot(db, course, user))


@router.put("/course-management/{course_id}/settings")
def update_course_settings(course_id: str, payload: CourseSettingsUpdate,
                           user: User = Depends(teacher), db: Session = Depends(get_db)):
    course = curriculum.access(db, user, course_id, manage=True)
    curriculum.lock(db, course_id)
    db.refresh(course)
    if course.description not in {payload.expected_description, payload.description}:
        raise HTTPException(409, "课程介绍已被修改，请重新读取后核对")
    if payload.add_student_ids:
        classroom = db.scalar(managed_classes(course_id, user).where(Classroom.id == payload.class_id))
        if not classroom:
            raise HTTPException(422, "请选择本课程中可管理的教学班")
        requested = set(payload.add_student_ids)
        eligible = select(User.id).where(User.role == "student", User.id.in_(requested))
        if user.role != "admin":
            eligible = eligible.where(User.id.in_(allowed_students(db, user)))
        if requested != set(db.scalars(eligible)):
            raise HTTPException(422, "只能添加自己现有班级中的学生")
        existing = set(db.scalars(select(Enrollment.user_id).where(Enrollment.class_id == classroom.id)))
        db.add_all([Enrollment(user_id=sid, class_id=classroom.id) for sid in requested - existing])
    course.description = payload.description
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "名单已变化，请重新读取后核对") from None
    return ok(course_settings_snapshot(db, course, user))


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
