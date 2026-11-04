from collections.abc import Generator
from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from .config import get_settings


class Base(DeclarativeBase):
    pass


def make_engine(url: str):
    engine = create_engine(
        url, connect_args={"check_same_thread": False} if url.startswith("sqlite") else {}, pool_pre_ping=True
    )
    if url.startswith("sqlite"):

        @event.listens_for(engine, "connect")
        def sqlite_pragmas(connection, _):
            # API 进程、worker 进程与 worker 内调整线程并发写同一 SQLite 文件；
            # 没有 busy_timeout 时任何写锁冲突都会立即抛 database is locked。
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("PRAGMA busy_timeout=5000")

    return engine


engine = make_engine(get_settings().database_url)
SessionLocal = sessionmaker(engine, expire_on_commit=False)


_schema_checked: set[int] = set()


def get_db() -> Generator[Session, None, None]:
    from .schema_readiness import require_schema

    with SessionLocal() as session:
        # 结构检查每个数据库引擎只做一次：原先每个请求都会遍历全部表和列
        # （并建立 Alembic MigrationContext），在真实数据库上是明显的固定开销。
        key = id(session.get_bind())
        if key not in _schema_checked:
            require_schema(session.connection())
            _schema_checked.add(key)
        yield session
