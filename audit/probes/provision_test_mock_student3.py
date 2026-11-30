"""Provision one empty audit learner in the explicitly named disposable DB."""

from __future__ import annotations

import json
import os
from pathlib import Path
import secrets
import sys


ROOT = Path(__file__).resolve().parents[2]
DATABASE = (ROOT / "output/playwright/audit-20261130/session.db").resolve()
CREDENTIALS = DATABASE.with_suffix(".credentials.json")
assert DATABASE == Path("D:/CPathEval/output/playwright/audit-20261130/session.db").resolve()
assert DATABASE.is_file() and CREDENTIALS.is_file()
os.environ["DATABASE_URL"] = f"sqlite:///{DATABASE.as_posix()}"
sys.path.insert(0, str(ROOT / "backend"))

from sqlalchemy import select  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.models import Classroom, Enrollment, User  # noqa: E402
from app.schema_readiness import require_schema  # noqa: E402
from tools.accounts import enroll, save_account  # noqa: E402


def main() -> None:
    credentials = json.loads(CREDENTIALS.read_text(encoding="utf-8"))
    username = "test_mock_student3"
    with SessionLocal() as db:
        resolved_db = Path(db.connection().exec_driver_sql("PRAGMA database_list").one()[2]).resolve()
        assert resolved_db == DATABASE
        require_schema(db.connection(), columns=True)
        classroom = db.get(Classroom, "test_mock_class")
        assert classroom is not None and classroom.id.startswith("test_mock_")
        existing = db.scalar(select(User).where(User.username == username))
        if existing is not None:
            assert credentials.get("student3", {}).get("username") == username
            assert existing.role == "student"
            assert db.scalar(select(Enrollment.id).where(
                Enrollment.user_id == existing.id, Enrollment.class_id == classroom.id,
            )) is not None
            print("test_mock student3 already provisioned; no changes")
            return
        assert "student3" not in credentials
        password = secrets.token_urlsafe(30)
        save_account(db, username, "test_mock 普通学生3", "student", password)
        enroll(db, username, classroom.id)
    credentials["student3"] = {"username": username, "password": password}
    temporary = CREDENTIALS.with_suffix(".credentials.pending.json")
    temporary.write_text(json.dumps(credentials, ensure_ascii=False), encoding="utf-8")
    temporary.replace(CREDENTIALS)
    print("test_mock student3 provisioned in isolated audit DB; only User and Enrollment added")


if __name__ == "__main__":
    main()
