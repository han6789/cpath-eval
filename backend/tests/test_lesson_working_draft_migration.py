"""test_mock 0018 upgrade preserves every old business row and creates no private drafts."""

from sqlalchemy import inspect, text
from sqlalchemy.orm import sessionmaker

from app.config import get_settings
from app.db import make_engine
from app.schema_readiness import schema_status
from seed.import_data import import_seed


def test_0018_to_head_adds_empty_working_drafts_and_preserves_existing_rows(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config

    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(tmp_path / "working-draft-migration.db"))
    get_settings.cache_clear()
    config = Config("alembic.ini")
    command.upgrade(config, "0018")
    engine = make_engine(get_settings().database_url)
    with sessionmaker(engine)() as db:
        import_seed(db, demo=True, password="test_mock-password")
    with engine.connect() as connection:
        old_tables = sorted(set(inspect(connection).get_table_names()) - {"alembic_version"})
        before = {table: sorted(tuple(map(str, row)) for row in connection.execute(text(f'SELECT * FROM "{table}"')))
                  for table in old_tables}
        assert "lesson_working_drafts" not in old_tables
        assert not schema_status(connection)["ready"]
    command.upgrade(config, "head")
    with engine.connect() as connection:
        assert schema_status(connection)["ready"]
        assert connection.scalar(text("SELECT count(*) FROM lesson_working_drafts")) == 0
        for table, rows in before.items():
            assert sorted(tuple(map(str, row)) for row in connection.execute(text(f'SELECT * FROM "{table}"'))) == rows
        inspector = inspect(connection)
        columns = {column["name"] for column in inspector.get_columns("lesson_working_drafts")}
        assert {"revision", "deleted", "editor_state", "last_write_id", "last_write_hash", "author_id"} <= columns
        unique = inspector.get_unique_constraints("lesson_working_drafts")
        assert any(item["column_names"] == ["course_id", "edition_id", "section_id", "author_id"] for item in unique)
    command.downgrade(config, "0018")
    with engine.connect() as connection:
        assert "lesson_working_drafts" not in inspect(connection).get_table_names()
        for table, rows in before.items():
            assert sorted(tuple(map(str, row)) for row in connection.execute(text(f'SELECT * FROM "{table}"'))) == rows
    engine.dispose()
