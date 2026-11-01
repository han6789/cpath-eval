"""Serve only the marked Stage 2 DB, with the existing real worker in this process.

Keeping API and worker together shares the CNY 3 ledger across model calls.
Never run this alongside the builder, and never run a second demo worker.
No migrations, account creation, .env edits, or service mocks occur here.
"""

import argparse
import json
import os
from pathlib import Path
import sys
from threading import Thread

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=ROOT / "outputs" / "stage2-c-demo-20261030")
    parser.add_argument("--port", type=int, default=18092)
    parser.add_argument("--web-port", type=int, default=5175)
    args = parser.parse_args()
    directory = args.directory.resolve()
    if not directory.is_relative_to(ROOT / "outputs") or directory == ROOT / "outputs":
        raise ValueError("演示目录必须在 outputs 的独立子目录")
    database = directory / "demo.db"
    marker = json.loads((directory / "stage2-demo.private.json").read_text(encoding="utf-8"))
    if (marker.get("kind") != "cpatheval-stage2.v1" or marker.get("database") != str(database)
            or not database.is_file() or database.is_symlink() or database.stat().st_nlink > 1):
        raise ValueError("演示数据库隔离标记不匹配")
    os.chdir(ROOT / "backend")
    os.environ.update(DATABASE_URL="sqlite:///" + database.as_posix(), GRAPH_BACKEND="sql",
                      LLM_MODEL="deepseek-flash",
                      CORS_ORIGINS=f"http://127.0.0.1:{args.web_port},http://localhost:{args.web_port}")
    from app.config import get_settings
    get_settings.cache_clear()
    from tools.stage2_demo_runtime import install
    install(directory, get_settings())
    from app.db import SessionLocal
    from app.schema_readiness import require_schema
    with SessionLocal() as db:
        require_schema(db.connection(), columns=True)
    from app.main import app
    from app.worker import main as worker
    import uvicorn
    Thread(target=worker, daemon=True, name="stage2-real-worker").start()
    uvicorn.run(app, host="127.0.0.1", port=args.port, access_log=False)


if __name__ == "__main__":
    main()
