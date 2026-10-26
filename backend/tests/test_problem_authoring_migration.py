"""Alembic 0009 adds authoring tables without changing existing formal problems."""

from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

from app.config import get_settings
from app.db import make_engine
from app.schema_readiness import schema_status
from seed.import_data import import_seed


def test_migration_0009_preserves_existing_data_and_adds_empty_authoring_tables(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config

    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(tmp_path / "authoring-migration.db"))
    get_settings.cache_clear()
    config = Config("alembic.ini")
    command.upgrade(config, "0008")
    engine = make_engine(get_settings().database_url)
    with sessionmaker(engine)() as db:
        import_seed(db)
    with engine.connect() as connection:
        before = {
            table: connection.scalar(text(f'SELECT count(*) FROM "{table}"'))
            for table in ("graph_nodes", "problems", "test_cases", "projects")
        }
        assert not schema_status(connection)["ready"]
    command.upgrade(config, "head")
    with engine.connect() as connection:
        assert schema_status(connection)["ready"]
        assert connection.scalar(text("SELECT count(*) FROM problem_drafts")) == 0
        assert connection.scalar(text("SELECT count(*) FROM problem_validations")) == 0
        for table, count in before.items():
            assert connection.scalar(text(f'SELECT count(*) FROM "{table}"')) == count
    engine.dispose()
