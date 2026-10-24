"""Read-only schema checks. Never create, stamp or migrate an application database."""

from pathlib import Path
from functools import lru_cache

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from fastapi import HTTPException
from sqlalchemy import inspect

from app.db import Base


@lru_cache(maxsize=1)
def expected_heads():
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    return sorted(ScriptDirectory.from_config(config).get_heads())


def schema_status(connection, *, columns=True):
    inspector = inspect(connection)
    tables = set(inspector.get_table_names())
    current = sorted(MigrationContext.configure(connection).get_current_heads())
    missing = sorted(set(Base.metadata.tables) - tables)
    absent_columns = {}
    if columns:
        for name, table in Base.metadata.tables.items():
            if name in tables:
                absent = sorted(set(table.columns.keys()) - {c["name"] for c in inspector.get_columns(name)})
                if absent:
                    absent_columns[name] = absent
    expected = expected_heads()
    ready = current == expected and not missing and not absent_columns
    return dict(
        ready=ready,
        current=current,
        expected=expected,
        missing_tables=missing,
        missing_columns=absent_columns,
        message="数据库结构就绪" if ready else "数据库结构未就绪；请管理员备份并审核迁移后升级，应用不会自动迁移。",
    )


def require_schema(connection, *, columns=False):
    status = schema_status(connection, columns=columns)
    if not status["ready"]:
        raise HTTPException(503, status["message"])
