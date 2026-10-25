"""Explicit live I2 acceptance in a fresh directory, never the developer database.

Run from backend with --live --directory ../outputs/<new-run> --step prepare.
Then select real chunk IDs and run extract; inspect the saved candidate before
providing a decisions JSON to resolve. Other steps reuse the normal HTTP APIs.
Provider responses are recorded unmodified; no fake adapters or student scores.
"""

import argparse
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import secrets
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--step", choices=["prepare", "extract", "resolve", "index", "student", "retrieve", "audit", "serve"], required=True)
    parser.add_argument("--document", choices=["syllabus", "chapter"], default="syllabus")
    parser.add_argument("--chunks", nargs="+")
    parser.add_argument("--decisions", type=Path)
    parser.add_argument("--port", type=int, default=18080)
    args = parser.parse_args()
    if not args.live:
        parser.error("真实服务会计费，必须显式提供 --live")
    directory = args.directory.resolve()
    marker = directory / "isolated-i2.json"
    database = directory / "i2-live.db"
    if args.step == "prepare":
        directory.mkdir(parents=True, exist_ok=False)
        marker.write_text(json.dumps({"database": str(database), "kind": "isolated-i2-live"}), encoding="utf-8")
    else:
        saved = json.loads(marker.read_text(encoding="utf-8"))
        if saved != {"database": str(database), "kind": "isolated-i2-live"} or not database.is_file():
            parser.error("验收目录标记或独立数据库不匹配")
    os.environ["DATABASE_URL"] = "sqlite:///" + database.as_posix()
    os.environ["GRAPH_BACKEND"] = "sql"

    # Import application/engine only after isolating DATABASE_URL.
    from app.config import get_settings
    from app.db import SessionLocal, engine
    from app.main import app
    from app.models import (
        Classroom, Course, DocumentChunk, Enrollment, GraphEdge, GraphNode,
        MasteryEvidence, KnowledgeState, Submission, Problem, ProblemKnowledge, TestCase, User,
    )
    from app.security import hash_password
    from sqlalchemy import func, select
    from fastapi.testclient import TestClient

    settings = get_settings()
    if not (settings.llm_api_key and settings.llm_base_url and settings.llm_model
            and settings.embedding_api_key and settings.embedding_model and settings.embedding_base_url):
        raise SystemExit("BLOCKED: 缺少真实LLM/Embedding配置；未使用mock")
    assert Path(engine.url.database).resolve() == database
    report_path = directory / "report.json"
    report = json.loads(report_path.read_text(encoding="utf-8")) if report_path.exists() else {"events": [], "calls": []}
    report["llm_model"], report["embedding_model"] = settings.llm_model, settings.embedding_model

    def save(name, value):
        (directory / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def event(name, **detail):
        entry = {"step": name, **detail}
        report["events"].append(entry)
        print(json.dumps(entry, ensure_ascii=False), flush=True)
        save("report.json", report)

    if args.step == "prepare":
        from alembic import command
        from alembic.config import Config
        command.upgrade(Config("alembic.ini"), "head")  # New independent file only.
        credentials = {"password": secrets.token_urlsafe(24)}
        save("credentials.json", credentials)
        from seed.build import build_seed
        seed = build_seed()
        problem = next(p for p in seed["problems"] if p["id"] == "problem-005")
        kids = set(problem["knowledge_ids"])
        with SessionLocal() as db:
            db.add(Course(id="i2-live-course", title="I2 真实原件隔离验收", description="用户教学样例；非课堂实验"))
            for role in ("teacher", "student"):
                db.add(User(id="i2-" + role, username="i2-" + role, role=role,
                            display_name="I2隔离验收" + role, password_hash=hash_password(credentials["password"])))
            db.flush()
            db.add(Classroom(id="i2-class", course_id="i2-live-course", teacher_id="i2-teacher", title="隔离验收班"))
            db.flush()
            db.add(Enrollment(user_id="i2-student", class_id="i2-class"))
            db.add(GraphNode(id="i2-live-course", kind="Course", name="I2真实原件验收", description="隔离"))
            db.add(GraphNode(id="i2-catalog-chapter", kind="Chapter", name="既有演示练习", description="现有目录复用"))
            for node in seed["nodes"]:
                if node["id"] in kids:
                    db.add(GraphNode(**node))
            db.flush()
            db.add(GraphEdge(source="i2-catalog-chapter", target="i2-live-course", kind="PART_OF"))
            for kid in kids:
                db.add(GraphEdge(source=kid, target="i2-catalog-chapter", kind="PART_OF"))
            fields = {k: v for k, v in problem.items() if k not in {"knowledge_ids", "tests", "course_id"}}
            db.add(Problem(course_id="i2-live-course", **fields))
            db.flush()
            for kid in kids:
                db.add(ProblemKnowledge(problem_id=problem["id"], knowledge_id=kid))
            for case in problem["tests"]:
                db.add(TestCase(problem_id=problem["id"], **case))
            db.commit()
        event("isolated_schema", database="new isolated SQLite", problem=problem["id"], problem_is_demo=True,
              note="复用既有演示题及测试，不构造正式新题或学生成绩；未运行Judge0")
    credentials = json.loads((directory / "credentials.json").read_text(encoding="utf-8"))

    # Transparent recording: real requests and original provider responses only.
    import httpx
    real_post = httpx.post

    def observed_post(url, **kwargs):
        start = time.monotonic()
        response = real_post(url, **kwargs)
        kind = "embedding" if url.endswith("/embeddings") else "llm"
        call = {"kind": kind, "http_status": response.status_code, "seconds": round(time.monotonic() - start, 3)}
        try:
            body = response.json()
            if "usage" in body:
                call["usage"] = body["usage"]
            if kind == "llm" and response.is_success:
                save(f"llm-response-{len(report['calls']) + 1}.json", body)
        except ValueError:
            pass
        report["calls"].append(call)
        save("report.json", report)
        return response

    httpx.post = observed_post
    try:
        if args.step == "serve":
            import uvicorn
            from fastapi.responses import FileResponse
            from fastapi.staticfiles import StaticFiles
            dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
            app.mount("/assets", StaticFiles(directory=dist / "assets"))

            @app.get("/{path:path}")
            def frontend(path: str):
                return FileResponse(dist / "index.html")

            uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")
            return
        with TestClient(app) as client:
            def value(response):
                if response.status_code >= 400:
                    event("api_failure", status=response.status_code, body=response.json())
                    raise RuntimeError(f"HTTP {response.status_code}; see report.json")
                return response.json()["data"]

            def auth(role):
                result = value(client.post("/api/v1/auth/login", json={"username": "i2-" + role, "password": credentials["password"]}))
                return {"Authorization": "Bearer " + result["token"]}

            teacher, student = auth("teacher"), auth("student")

            def get(path, headers=teacher):
                return value(client.get("/api/v1" + path, headers=headers))

            def post(path, body, headers=teacher):
                return value(client.post("/api/v1" + path, headers=headers, json=body))

            def put(path, body):
                return value(client.put("/api/v1" + path, headers=teacher, json=body))

            def head():
                return next(c["published_id"] for c in get("/teacher/curriculum/courses") if c["id"] == "i2-live-course")

            def publish(row):
                row = post(f"/teacher/course-editions/{row['id']}/submit", {"revision": row["revision"]})
                row = post(f"/teacher/course-editions/{row['id']}/review", {"revision": row["revision"], "approved": True,
                    "reason": "Codex隔离教师账号核对实际原文、候选决策、课程归属及资源；非真人课堂验收"})
                return post(f"/teacher/course-editions/{row['id']}/publish", {"revision": row["revision"]})

            docs_path = directory / "documents.json"
            docs = json.loads(docs_path.read_text(encoding="utf-8")) if docs_path.exists() else {}
            if args.step == "prepare":
                materials = Path(__file__).resolve().parents[2] / "test_materials" / "i2"
                for label, name in (("syllabus", "C_Programming_Syllabus.docx"), ("chapter", "C_Programming_Loops_Chapter.docx")):
                    raw = (materials / name).read_bytes()
                    doc = value(client.post("/api/v1/teacher/materials", headers=teacher,
                        data={"course_id": "i2-live-course", "knowledge_ids": "[]"}, files={"file": (name, raw)}))
                    docs[label] = doc
                    chunks = get(f"/teacher/materials/{doc['id']}/curriculum-chunks")
                    save(f"{label}-chunks.json", chunks)
                    assert chunks["document_revision"] == hashlib.sha256(raw).hexdigest()
                    assert all(c["page"] is None for c in chunks["chunks"])
                    duplicate = client.post("/api/v1/teacher/materials", headers=teacher,
                        data={"course_id": "i2-live-course", "knowledge_ids": "[]"}, files={"file": (name, raw)})
                    assert duplicate.status_code == 201 and duplicate.json()["meta"]["duplicate"]
                    event("parse", document=label, sha256=chunks["document_revision"], chunks=len(chunks["chunks"]))
                save("documents.json", docs)
            elif args.step == "extract":
                if not args.chunks:
                    parser.error("extract须明确指定实际 --chunks")
                doc = docs[args.document]
                chunks = get(f"/teacher/materials/{doc['id']}/curriculum-chunks")
                request = {"document_revision": chunks["document_revision"], "expected_edition_id": head(),
                           "chunk_ids": args.chunks, "intent": "concepts"}
                row = post(f"/teacher/materials/{doc['id']}/extract-curriculum", request)
                save(f"{args.document}-candidate.json", row)
                again = post(f"/teacher/materials/{doc['id']}/extract-curriculum", request)
                assert again["id"] == row["id"]
                trace = row["curriculum"]["extraction"]
                event("extract", document=args.document, edition=row["id"], nodes=len(trace["nodes"]), relations=len(trace["relations"]))
            elif args.step == "resolve":
                if not args.decisions:
                    parser.error("resolve须提供人工核对后生成的 --decisions")
                row = json.loads((directory / f"{args.document}-candidate.json").read_text(encoding="utf-8"))
                decisions = json.loads(args.decisions.read_text(encoding="utf-8"))
                row = post(f"/teacher/course-editions/{row['id']}/resolve-candidates", {"revision": row["revision"], **decisions})
                save(f"{args.document}-resolved.json", row)
                row = publish(row)
                save(f"{args.document}-published.json", row)
                event("teacher_publish", document=args.document, edition=row["id"], current=row["current"])
            elif args.step == "index":
                for label, doc in docs.items():
                    assert client.get(f"/api/v1/materials/{doc['id']}/source", headers=student).status_code == 404
                    post(f"/teacher/materials/{doc['id']}/index", {})
                    current = next(d for d in get("/teacher/materials?course_id=i2-live-course") if d["id"] == doc["id"])
                    put(f"/teacher/materials/{doc['id']}", {"published": True, "knowledge_ids": current["knowledge_ids"]})
                    assert client.get(f"/api/v1/materials/{doc['id']}/source", headers=student).status_code == 404
                    event("index_private_binding", document=label, student_download=404)
                from app.services.materials import retrieve
                with SessionLocal() as db:
                    result = retrieve(db, db.get(User, "i2-student"), query="while循环", course_scope=["i2-live-course"])
                    assert result.status == "insufficient" and not result.sources
            elif args.step == "student":
                row = post("/teacher/courses/i2-live-course/editions", {"expected_edition_id": head()})
                content = deepcopy(row["curriculum"])
                for binding in content["resources"]:
                    if binding["kind"] == "document":
                        binding["visibility"] = "student"
                row = put(f"/teacher/course-editions/{row['id']}", {"revision": row["revision"], "curriculum": content})
                row = publish(row)
                save("student-published.json", row)
                for doc in docs.values():
                    assert client.get(f"/api/v1/materials/{doc['id']}/source", headers=student).status_code == 200
                event("student_publish", edition=row["id"], student_download=200)
            elif args.step == "retrieve":
                reply = post("/chat", {"message": "请依据第四章原文解释 while 和 for 的判断时机，它们是否相互构成必要先修？请引用原文。"}, student)
                save("student-chat.json", reply)
                retrieval = reply["evidence"]["course_materials"]
                assert retrieval["status"] == "available" and retrieval["sources"]
                from app.services.materials import sources_current, Retrieval
                with SessionLocal() as db:
                    assert sources_current(db, db.get(User, "i2-student"), Retrieval.model_validate(retrieval))
                    for source in retrieval["sources"]:
                        chunk = db.get(DocumentChunk, source["chunk_id"])
                        assert chunk.content == source["excerpt"] and chunk.locator == source["locator"]
                event("student_retrieval", status=retrieval["status"], sources=len(retrieval["sources"]),
                      chat_mode=reply["mode"], citations=len(reply["evidence"].get("course_citations", [])))
            elif args.step == "audit":
                from app.services.materials import sources_current, retrieve, Retrieval
                current_id = head()
                structure = get("/courses/i2-live-course/structure", student)
                assert structure["edition_id"] == current_id
                assert client.get("/api/v1/teacher/materials", headers=student).status_code == 403
                syllabus = get("/teacher/course-editions/" + json.loads(
                    (directory / "syllabus-candidate.json").read_text(encoding="utf-8"))["id"])
                save("syllabus-browser-published.json", syllabus)
                assert syllabus["status"] == "published" and not syllabus["current"]
                resolutions = {n["resolution"] for n in syllabus["curriculum"]["extraction"]["nodes"]}
                assert resolutions == {"keep", "merge", "drop"}
                repeated = post(f"/teacher/course-editions/{syllabus['id']}/publish", {"revision": syllabus["revision"]})
                assert not repeated["current"] and repeated["revision"] == syllabus["revision"]
                assert head() == current_id
                reply = json.loads((directory / "student-chat.json").read_text(encoding="utf-8"))
                old_sources = Retrieval.model_validate(reply["evidence"]["course_materials"])
                latest_docs = get("/teacher/materials?course_id=i2-live-course")
                for doc in latest_docs:
                    put(f"/teacher/materials/{doc['id']}", {"published": False, "knowledge_ids": doc["knowledge_ids"]})
                    assert client.get(f"/api/v1/materials/{doc['id']}/source", headers=student).status_code == 404
                with SessionLocal() as db:
                    user = db.get(User, "i2-student")
                    result = retrieve(db, user, query="while循环", course_scope=["i2-live-course"])
                    assert result.status == "insufficient" and not result.sources
                    assert not sources_current(db, user, old_sources)
                event("withdrawal", student_download=404, retrieval="insufficient", old_sources_current=False)
                for doc in latest_docs:
                    put(f"/teacher/materials/{doc['id']}", {"published": True, "knowledge_ids": doc["knowledge_ids"]})
                assert get("/courses/i2-live-course/structure", student)["edition_id"] == current_id
                event("audit", student_teacher_api=403, historical_republish="200 read-only; no reactivation", preserved_current=current_id,
                      candidate_decisions=sorted(resolutions), restored_materials=True)
            with SessionLocal() as db:
                evidence = {m.__tablename__: db.scalar(select(func.count()).select_from(m))
                            for m in (MasteryEvidence, KnowledgeState, Submission)}
                assert not any(evidence.values())
                event("evidence_unchanged", **evidence)
    finally:
        httpx.post = real_post
        save("report.json", report)
        engine.dispose()


if __name__ == "__main__":
    main()
