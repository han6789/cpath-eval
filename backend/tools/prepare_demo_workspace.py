"""Create a clean-account demo from an existing, migrated isolated copy. No migrations or fake evidence."""

import argparse
import json
from pathlib import Path
import secrets
import sqlite3
import sys

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.models import Classroom, Course, CourseEdition, CoursePublication, Enrollment, User  # noqa: E402
from app.security import hash_password  # noqa: E402


def prepare(source: Path, destination: Path, course_id: str):
    root = Path(__file__).resolve().parents[2]
    source, destination = source.resolve(), destination.resolve()
    if not source.is_relative_to(root / "outputs") or not destination.is_relative_to(root / "outputs"):
        raise ValueError("Only explicitly selected databases inside outputs/ are allowed")
    if not source.is_file() or destination.exists() or destination.parent.exists():
        raise ValueError("Source must exist; destination must use a new, separate output directory")
    with sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as original:
        if original.execute("SELECT version_num FROM alembic_version").fetchone() != ("0010",):
            raise ValueError("The source must already be at 0010; this tool never migrates")
        # Validate the fixture before creating any destination files.
        if not original.execute("SELECT 1 FROM course_publications WHERE course_id=?", (course_id,)).fetchone():
            raise ValueError("Select an existing reviewed, published course")
        destination.parent.mkdir(parents=True)
        with sqlite3.connect(destination) as copy:
            original.backup(copy)
    engine = create_engine("sqlite:///" + destination.as_posix())
    password = secrets.token_urlsafe(18)
    try:
        with Session(engine) as db:
            if db.scalar(select(User).where(User.username.in_(["demo-teacher", "demo-student"]))):
                raise ValueError("Demo names already exist; no existing account will be overwritten")
            course = db.get(Course, course_id)
            head = db.get(CoursePublication, course_id)
            edition = db.get(CourseEdition, head.edition_id)
            course.title = "C 语言程序设计 · 循环结构"
            course.description = "真实 DOCX 教材试点：重点演示 4.2 while。保留教材引用、AI 补充和教师修订标记；其他未编写小节不冒充已完成。"
            teacher = User(username="demo-teacher", display_name="演示教师", role="teacher", password_hash=hash_password(password))
            student = User(username="demo-student", display_name="演示学生", role="student", password_hash=hash_password(password))
            db.add_all([teacher, student])
            db.flush()
            classroom = Classroom(title="C 语言 · 循环结构演示班", teacher_id=teacher.id, course_id=course_id)
            db.add(classroom)
            db.flush()
            db.add(Enrollment(user_id=student.id, class_id=classroom.id))
            details = {"kind": "isolated-demo", "database": str(destination), "source": str(source),
                       "course_id": course_id, "edition_id": edition.id,
                       "teacher": teacher.username, "student": student.username, "password": password,
                       "note": "Original content/reviews/AI history preserved. New accounts have no invented learning records."}
            db.commit()
        (destination.parent / "credentials.private.json").write_text(json.dumps(details, ensure_ascii=False, indent=2), encoding="utf-8")
        with sqlite3.connect(destination) as check:
            if check.execute("PRAGMA integrity_check").fetchone() != ("ok",) or check.execute("PRAGMA foreign_key_check").fetchall():
                raise ValueError("Isolated copy failed integrity/foreign-key checks")
    finally:
        engine.dispose()
    print(f"Prepared isolated demo: {destination}; credentials are in credentials.private.json. No migration or grading.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--destination", type=Path, required=True)
    parser.add_argument("--course", required=True)
    args = parser.parse_args()
    prepare(args.source, args.destination, args.course)
