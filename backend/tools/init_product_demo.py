"""Create/reuse a marked isolated demonstration workspace, never the development DB.

Default is offline. --index-materials explicitly calls the configured Embedding
provider, then publishes real document bindings. No mock vectors or student scores.
"""

import argparse
import json
import os
from pathlib import Path
import secrets
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))


def initialize(directory: Path, *, index_materials=False):
    directory = directory.resolve()
    if not directory.is_relative_to(ROOT / "outputs") or directory == ROOT / "outputs":
        raise ValueError("演示目录必须是仓库 outputs/ 下的独立子目录")
    marker = directory / "product-demo.private.json"
    database = directory / "demo.db"
    if database.resolve() != database or (database.exists() and database.stat().st_nlink > 1):
        raise ValueError("数据库不得为符号链接、目录联接或硬链接")
    if directory.exists() and not marker.exists():
        raise ValueError("已有目录没有演示标记，拒绝覆盖；请选择全新目录")
    directory.mkdir(parents=True, exist_ok=True)
    if marker.exists():
        info = json.loads(marker.read_text(encoding="utf-8"))
        if info.get("kind") != "cpatheval-product-demo.v1" or info.get("database") != str(database):
            raise ValueError("隔离标记不匹配")
    else:
        info = dict(kind="cpatheval-product-demo.v1", database=str(database), password=secrets.token_urlsafe(18),
                    teacher="demo-teacher", students=["demo-student", "demo-student2"])
        marker.write_text(json.dumps(info, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.environ["DATABASE_URL"] = "sqlite:///" + database.as_posix()
    os.environ["GRAPH_BACKEND"] = "sql"
    from alembic import command
    from alembic.config import Config
    from app.config import get_settings
    get_settings.cache_clear()
    config = Config(str(ROOT / "backend" / "alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "backend" / "alembic"))
    command.upgrade(config, "head")
    from app.db import SessionLocal, engine
    from seed.product_demo import COURSE_ID, demo_materials, install_demo
    with SessionLocal() as db:
        report = install_demo(db, info["password"])
    material_dir = directory / "materials"
    material_dir.mkdir(exist_ok=True)
    for filename, text in demo_materials().items():
        path = material_dir / filename
        if not path.exists():
            path.write_text(text, encoding="utf-8", newline="\n")
    if index_materials:
        from sqlalchemy import select
        from app.api.materials import index, publication, Publication
        from app.course_contract import DraftInput, EditDraft
        from app.models import CourseDocument, CoursePublication, User
        from app.services import curriculum
        from seed.product_demo import publish_demo
        with SessionLocal() as db:
            teacher = db.get(User, "demo-teacher")
            for doc in db.scalars(select(CourseDocument).where(CourseDocument.course_id == COURSE_ID)):
                index(doc.id, user=teacher, db=db)
                if not doc.published:
                    publication(doc.id, Publication(published=True), user=teacher, db=db)
            head = db.get(CoursePublication, COURSE_ID)
            current = curriculum.own(db, teacher, head.edition_id)
            if any(r["kind"] == "document" and r["visibility"] != "student" for r in current.payload["resources"]):
                draft = curriculum.create(db, teacher, COURSE_ID, DraftInput(expected_edition_id=head.edition_id))
                payload = draft["curriculum"]
                for binding in payload["resources"]:
                    if binding["kind"] == "document":
                        binding["visibility"] = "student"
                row = curriculum.own(db, teacher, draft["id"])
                curriculum.change(db, teacher, row, EditDraft(revision=row.revision, curriculum=payload), "edit")
                publish_demo(db, teacher, row.id)
    engine.dispose()
    with sqlite3.connect(database) as check:
        if check.execute("PRAGMA integrity_check").fetchone() != ("ok",) or check.execute("PRAGMA foreign_key_check").fetchall():
            raise ValueError("演示数据库完整性检查失败")
        report.update(version=check.execute("SELECT version_num FROM alembic_version").fetchone()[0],
                      submissions=check.execute("SELECT count(*) FROM submissions").fetchone()[0],
                      evidence=check.execute("SELECT count(*) FROM mastery_evidence").fetchone()[0])
    (directory / "initialization.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(dict(database=str(database), credentials_file=str(marker), **report), ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=ROOT / "outputs" / "final-product-demo")
    parser.add_argument("--index-materials", action="store_true", help="显式调用已有Embedding服务并发布真实索引")
    args = parser.parse_args()
    initialize(args.directory, index_materials=args.index_materials)
