"""test_mock: operator provisioning and lossless backup of real-format records."""

import sqlite3

import pytest
from sqlalchemy import func, select

from app.models import Enrollment, User
from app.security import verify_password
from tools.accounts import enroll, save_account
from tools.database_backup import copy_database


def test_mock_accounts_and_enrollment_are_explicit_and_idempotent(factory):
    with factory() as db:
        user_id = save_account(db, "real-student", "真实学生测试", "student", "test_mock-long-password")
        assert verify_password("test_mock-long-password", db.get(User, user_id).password_hash)
        with pytest.raises(ValueError, match="已存在"):
            save_account(db, "real-student", "不能覆盖", "admin", "test_mock-long-password")
        enroll(db, "real-student", "class-demo")
        enroll(db, "real-student", "class-demo")
        assert db.scalar(select(func.count()).select_from(Enrollment).where(Enrollment.user_id == user_id)) == 1
        with pytest.raises(ValueError):
            enroll(db, "teacher", "class-demo")


def test_mock_backup_and_restore_keep_wal_rows_and_original_bytes_without_overwrite(tmp_path):
    source, backup, restored = (tmp_path / name for name in ("source.db", "backup.db", "restore.db"))
    with sqlite3.connect(source) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE TABLE materials (id INTEGER PRIMARY KEY, original BLOB)")
        db.execute("INSERT INTO materials VALUES (?, ?)", (1, b"test_mock original PDF bytes"))
        db.commit()
        copy_database(source, backup)
    copy_database(backup, restored)
    with sqlite3.connect(restored) as db:
        assert db.execute("SELECT original FROM materials").fetchone()[0] == b"test_mock original PDF bytes"
    with pytest.raises(ValueError, match="不覆盖"):
        copy_database(backup, source)
    with pytest.raises(ValueError, match="不存在"):
        copy_database(tmp_path / "missing.db", tmp_path / "new.db")
