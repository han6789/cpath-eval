"""Teacher-owned roster management without copying or deleting learning facts."""

import hashlib
import json

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from app.models import Classroom, Enrollment, User
from app.security import hash_password
from app.services import curriculum, teaching_scope


def _students(db, user):
    query = select(User).where(User.role == "student")
    if user.role != "admin":
        own = select(Classroom.id).where(Classroom.teacher_id == user.id)
        query = query.where(User.id.in_(select(Enrollment.user_id).where(Enrollment.class_id.in_(own))))
    return list(db.scalars(query.order_by(User.display_name, User.id)))


def _public(user):
    return dict(id=user.id, username=user.username, display_name=user.display_name)


def _memberships(db, classroom_id):
    return list(db.scalars(select(Enrollment).where(Enrollment.class_id == classroom_id).order_by(Enrollment.user_id)))


def roster_token(classroom_id, memberships):
    value = [classroom_id, sorted((row.user_id, row.id) for row in memberships)]
    return hashlib.sha256(json.dumps(value, separators=(",", ":")).encode()).hexdigest()


def snapshot(db, classroom):
    memberships = _memberships(db, classroom.id)
    users = {user.id: user for user in db.scalars(select(User).where(User.id.in_([m.user_id for m in memberships])))}
    return dict(
        id=classroom.id, course_id=classroom.course_id, title=classroom.title,
        roster_token=roster_token(classroom.id, memberships),
        members=[_public(users[m.user_id]) for m in memberships if m.user_id in users],
    )


def list_classes(db, user, course_id):
    curriculum.access(db, user, course_id, manage=True)
    return dict(
        course_id=course_id,
        classes=[snapshot(db, row) for row in teaching_scope.classes(db, user, course_id=course_id)],
        eligible_students=[_public(row) for row in _students(db, user)],
    )


def create(db, user, course_id, payload):
    curriculum.access(db, user, course_id, manage=True)
    curriculum.lock(db, course_id)
    existing = db.get(Classroom, payload.id)
    if existing:
        if existing.course_id != course_id or existing.teacher_id != user.id or existing.title != payload.title:
            raise HTTPException(409, "创建标识已使用，请核对教学班列表")
        return snapshot(db, existing)
    row = Classroom(id=payload.id, title=payload.title, teacher_id=user.id, course_id=course_id)
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "教学班列表已变化，请重新读取后核对") from None
    return snapshot(db, row)


def _locked(db, user, class_id):
    classroom = teaching_scope.classes(db, user, class_id=class_id)[0]
    curriculum.lock(db, classroom.course_id)
    # Resolve the actor's scope again after acquiring the shared course write lock.
    return teaching_scope.classes(db, user, class_id=class_id)[0]


def replace_members(db, user, class_id, payload):
    classroom = _locked(db, user, class_id)
    members = _memberships(db, classroom.id)
    requested = set(payload.student_ids)
    current = {row.user_id for row in members}
    # A lost successful response can be retried without changing enrollment epochs.
    if current == requested:
        return snapshot(db, classroom)
    if roster_token(classroom.id, members) != payload.expected_roster_token:
        raise HTTPException(409, "班级名单已变化，请重新读取并核对后保存")
    eligible = {row.id for row in _students(db, user)}
    if not requested <= eligible:
        raise HTTPException(422, "只能选择自己现有班级中的学生")
    db.execute(delete(Enrollment).where(Enrollment.class_id == classroom.id, Enrollment.user_id.in_(current - requested)))
    db.add_all(Enrollment(class_id=classroom.id, user_id=student_id) for student_id in requested - current)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "班级名单已变化，请重新读取并核对后保存") from None
    return snapshot(db, classroom)


def create_student(db, user, class_id, payload):
    classroom = _locked(db, user, class_id)
    memberships = _memberships(db, classroom.id)
    existing = db.get(User, payload.id)
    if existing:
        if (existing.role == "student" and existing.username == payload.username
                and existing.display_name == payload.display_name
                and any(row.user_id == existing.id for row in memberships)):
            # Never reset or compare a student's password on a repeated request.
            return snapshot(db, classroom)
        raise HTTPException(409, "开户标识已使用，请核对班级名单")
    if roster_token(classroom.id, memberships) != payload.expected_roster_token:
        raise HTTPException(409, "班级名单已变化，请重新读取并核对后开户")
    if len(memberships) >= 200:
        raise HTTPException(422, "每个教学班最多200位学生，请另建教学班")
    if db.scalar(select(User.id).where(User.username == payload.username)):
        # Do not disclose another teacher's account identity or claim that account.
        raise HTTPException(409, "用户名不可用，请使用另一个用户名")
    student = User(id=payload.id, username=payload.username, display_name=payload.display_name,
                   role="student", password_hash=hash_password(payload.initial_password.get_secret_value()))
    db.add(student)
    try:
        db.flush()
        db.add(Enrollment(class_id=classroom.id, user_id=student.id))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "开户或名单已变化，请核对班级名单") from None
    return snapshot(db, classroom)
