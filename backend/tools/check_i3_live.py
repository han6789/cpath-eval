"""Explicit I3 live acceptance in a fresh copy of the prior isolated I2 trial.

No developer database or migration is used. Providers are real; the observer
records original outputs without replacing responses. Browser work uses serve.
"""

import argparse
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
import time
import uuid


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--step", choices=["prepare", "serve", "parse", "check", "enable", "audit", "touch"], required=True)
    parser.add_argument("--port", type=int, default=18081)
    args = parser.parse_args()
    if not args.live:
        parser.error("真实服务会计费，须显式指定 --live")
    root = Path(__file__).resolve().parents[2]
    directory = args.directory.resolve()
    if not directory.is_relative_to(root / "outputs"):
        parser.error("验收目录必须位于项目 outputs 中")
    database = directory / "i3-live.db"
    marker = directory / "isolated-i3.json"
    expected_marker = {"kind": "isolated-i3-live", "database": str(database)}
    if args.step == "prepare":
        original = root / "outputs/i2-live-20261025/i2-live.db"
        original_marker = json.loads((original.parent / "isolated-i2.json").read_text(encoding="utf-8"))
        if original_marker != {"database": str(original), "kind": "isolated-i2-live"}:
            parser.error("I2 隔离库标记不匹配；不连接开发库")
        directory.mkdir(parents=True, exist_ok=False)
        with sqlite3.connect(original.as_uri() + "?mode=ro", uri=True) as source:
            with sqlite3.connect(database) as target:
                source.backup(target)
        marker.write_text(json.dumps(expected_marker), encoding="utf-8")
    elif json.loads(marker.read_text(encoding="utf-8")) != expected_marker:
        parser.error("独立数据库标记不匹配")
    os.environ["DATABASE_URL"] = "sqlite:///" + database.as_posix()
    os.environ["GRAPH_BACKEND"] = "sql"

    from fastapi.testclient import TestClient
    from sqlalchemy import func, select
    from app.config import get_settings
    from app.db import SessionLocal, engine
    from app.main import app
    from app.models import (
        Classroom, Course, DocumentChunk, Enrollment,
        KnowledgeState, MasteryEvidence, Submission, User,
    )
    from app.security import hash_password

    assert Path(engine.url.database).resolve() == database
    settings = get_settings()
    if not (settings.llm_api_key and settings.llm_base_url and settings.llm_model
            and settings.embedding_api_key and settings.embedding_base_url and settings.embedding_model):
        raise SystemExit("BLOCKED: 缺少真实 DeepSeek/Embedding 配置，未使用 mock")

    def save(name, value):
        (directory / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def record(kind, **value):
        row = {"kind": kind, **value}
        with (directory / "events.jsonl").open("a", encoding="utf-8") as file:
            file.write(json.dumps(row, ensure_ascii=False) + "\n")
        print(json.dumps(row, ensure_ascii=False), flush=True)

    import httpx
    actual_post = httpx.post
    provider_calls = []

    def observed_post(url, **kwargs):
        started = time.monotonic()
        response = actual_post(url, **kwargs)
        kind = "embedding" if url.endswith("/embeddings") else "llm"
        call = {"service": kind, "status": response.status_code, "seconds": round(time.monotonic() - started, 3)}
        body = response.json()
        call["usage"] = body.get("usage")
        provider_calls.append(kind)
        if kind == "llm":
            call["artifact"] = "provider-" + uuid.uuid4().hex + ".json"
            save(call["artifact"], {"request": kwargs.get("json"), "response": body})
        record("provider", **call)
        return response

    httpx.post = observed_post
    try:
        if args.step == "serve":
            import uvicorn
            from fastapi import HTTPException
            from fastapi.responses import FileResponse
            from fastapi.staticfiles import StaticFiles
            dist = root / "frontend/dist"
            app.mount("/assets", StaticFiles(directory=dist / "assets"))

            @app.get("/{path:path}")
            def spa(path: str):
                if path.startswith("api/"):
                    raise HTTPException(404, "接口不存在")
                return FileResponse(dist / "index.html")

            uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")
            return
        if args.step == "prepare":
            credentials = {"password": secrets.token_urlsafe(24)}
            save("credentials.json", credentials)
            with SessionLocal() as db:
                for role in ("teacher", "student"):
                    user = db.get(User, "i2-" + role)
                    user.username, user.display_name = "i3-" + role, "I3隔离验收" + role
                    user.password_hash = hash_password(credentials["password"])
                db.add(Course(id="i3-other-course", title="I3权限隔离", description="无成绩的权限测试课"))
                for role in ("teacher", "student"):
                    db.add(User(id="i3-other-" + role, username="i3-other-" + role, role=role,
                                display_name="I3外课" + role, password_hash=hash_password(credentials["password"])))
                db.flush()
                db.add(Classroom(id="i3-other-class", course_id="i3-other-course", teacher_id="i3-other-teacher", title="权限隔离班"))
                db.flush()
                db.add(Enrollment(user_id="i3-other-student", class_id="i3-other-class"))
                db.commit()
            record("isolated_copy", source="prior isolated I2 acceptance only", migration="not run")

        credentials = json.loads((directory / "credentials.json").read_text(encoding="utf-8"))
        with TestClient(app) as client:
            def value(response):
                if response.status_code >= 400:
                    record("api_failure", status=response.status_code, body=response.json())
                    raise RuntimeError(f"HTTP {response.status_code}; see events.jsonl")
                return response.json()["data"]

            def auth(username):
                return {"Authorization": "Bearer " + value(client.post("/api/v1/auth/login",
                    json={"username": username, "password": credentials["password"]}))["token"]}

            teacher, student = auth("i3-teacher"), auth("i3-student")

            def get(path, header=teacher):
                return value(client.get("/api/v1" + path, headers=header))

            def post(path, body):
                return value(client.post("/api/v1" + path, headers=teacher, json=body))

            def put(path, body):
                return value(client.put("/api/v1" + path, headers=teacher, json=body))

            ids_path = directory / "ids.json"
            ids = json.loads(ids_path.read_text(encoding="utf-8")) if ids_path.exists() else {}
            if args.step == "parse":
                from app.services.document_parser import parse_document
                documents = get("/teacher/materials?course_id=" + ids["course"])
                for filename in ("C_Programming_Syllabus.docx", "C_Programming_Loops_Chapter.docx"):
                    raw = (root / "test_materials/i2" / filename).read_bytes()
                    parsed, warnings = parse_document(filename, raw)
                    doc = next(d for d in documents if d["filename"] == filename)
                    stored = get(f"/teacher/materials/{doc['id']}/curriculum-chunks")
                    assert hashlib.sha256(raw).hexdigest() == stored["document_revision"]
                    assert parsed == [{k: c[k] for k in ("page", "chapter", "locator", "content")} for c in stored["chunks"]]
                    record("parse_original", filename=filename, chunks=len(parsed),
                           sha256=stored["document_revision"], warnings=warnings, matches_stored_chunks=True)
            elif args.step == "prepare":
                course = "i2-live-course"
                head = next(c["published_id"] for c in get("/teacher/curriculum/courses") if c["id"] == course)
                documents = get("/teacher/materials?course_id=" + course)
                doc = next(d for d in documents if d["filename"] == "C_Programming_Loops_Chapter.docx")
                chunks = get(f"/teacher/materials/{doc['id']}/curriculum-chunks")
                raw = (root / "test_materials/i2" / doc["filename"]).read_bytes()
                assert hashlib.sha256(raw).hexdigest() == chunks["document_revision"]
                positions = {"正文第 22 段", "正文第 23 段", "正文表 5 第 1 行", "正文表 6 第 1 行", "正文第 29 段", "正文表 8 第 1 行"}
                selected = [c for c in chunks["chunks"] if c["locator"] in positions]
                assert len(selected) == 6 and all(c["page"] is None for c in selected)
                row = post(f"/teacher/courses/{course}/editions", {"expected_edition_id": head})
                content = deepcopy(row["curriculum"])
                section = next(n for n in content["nodes"] if n["kind"] == "Section" and "while" in n["name"])
                title = next(c for c in selected if c["locator"] == "正文第 22 段")
                section["name"] = title["content"]
                section["source"] = {"kind": "document", "reference_id": doc["id"], "revision": chunks["document_revision"],
                    "locator": title["locator"], "quote": title["content"], "chunk_id": title["id"],
                    "char_start": 0, "char_end": len(title["content"])}
                row = put(f"/teacher/course-editions/{row['id']}", {"revision": row["revision"], "curriculum": content})
                while_id = next(n["id"] for n in content["nodes"] if n["kind"] == "KnowledgePoint" and n["name"] == "while")
                problem = next(r for r in content["resources"] if r["kind"] == "problem")
                ids = dict(course=course, baseline=head, edition=row["id"], section=section["id"], document=doc["id"],
                    revision=chunks["document_revision"], chunks=[c["id"] for c in selected],
                    knowledge_ids=sorted({while_id, *problem["knowledge_ids"]}), problem=problem["target_id"])
                save("ids.json", ids)
                save("selected-chunks.json", selected)
                put(f"/teacher/materials/{doc['id']}", {"published": False, "knowledge_ids": doc["knowledge_ids"]})
                assert client.get(f"/api/v1/materials/{doc['id']}/source", headers=student).status_code == 404
                record("prepared", **ids, characters=sum(len(c["content"]) for c in selected))
            elif args.step == "enable":
                post(f"/teacher/materials/{ids['document']}/index", {})
                index_reused = "embedding" not in provider_calls
                from app.adapters.embedding import embed
                vector = embed(settings, ["while 条件最初为假时循环体执行几次？"])[0]
                assert vector
                doc = next(d for d in get("/teacher/materials?course_id=" + ids["course"]) if d["id"] == ids["document"])
                put(f"/teacher/materials/{doc['id']}", {"published": True, "knowledge_ids": doc["knowledge_ids"]})
                record("material_public", document=doc["id"], indexed=True, index_reused=index_reused,
                       real_embedding_probe=True, dimensions=len(vector))
            elif args.step == "touch":
                draft_id = json.loads((directory / "audit-draft.json").read_text(encoding="utf-8"))["id"]
                draft = get("/teacher/course-editions/" + draft_id)
                touched = put("/teacher/course-editions/" + draft_id,
                    {"revision": draft["revision"], "curriculum": draft["curriculum"]})
                record("concurrent_write", edition=draft_id, before=draft["revision"], after=touched["revision"])
            else:
                row = get("/teacher/course-editions/" + ids["edition"])
                lesson = next((item for item in row["curriculum"].get("lessons", []) if item["section_id"] == ids["section"]), None)
                save("teacher-latest.json", row)
                path = f"/api/v1/courses/{ids['course']}/sections/{ids['section']}/lesson"
                response = client.get(path, headers=student)
                record("state", status=row["status"], revision=row["revision"], content_revision=lesson["content_revision"] if lesson else 0,
                    dispositions=[g["disposition"] for g in lesson["generations"]] if lesson else [], student_status=response.status_code)
                if args.step == "audit":
                    assert row["status"] == "published" and response.status_code == 200
                    result = response.json()["data"]
                    assert result["availability"] == "available"
                    serialized = json.dumps(result, ensure_ascii=False)
                    assert all(key not in serialized for key in ("teacher_notes", "generations", "last_edit", "I3_TEACHER_ONLY"))
                    assert response.headers["Cache-Control"] == "no-store"
                    save("student-published.json", result)
                    for citation in result["lesson"]["citations"]:
                        with SessionLocal() as db:
                            source = citation["source"]
                            chunk = db.get(DocumentChunk, source["chunk_id"])
                            assert chunk.content[source["char_start"]:source["char_end"]] == source["quote"]
                    for username, expected in (("i3-other-student", 404), ("i3-other-teacher", 404)):
                        assert client.get(path, headers=auth(username)).status_code == expected
                    assert client.get("/api/v1/teacher/course-editions/" + row["id"], headers=student).status_code == 403
                    assert client.get(path + "?expected_edition_id=" + ids["baseline"], headers=student).status_code == 409
                    doc = next(d for d in get("/teacher/materials?course_id=" + ids["course"]) if d["id"] == ids["document"])
                    put(f"/teacher/materials/{doc['id']}", {"published": False, "knowledge_ids": doc["knowledge_ids"]})
                    for header in (student, teacher):
                        unavailable = value(client.get(path, headers=header))
                        assert unavailable["availability"] == "unavailable" and unavailable["lesson"] is None
                    put(f"/teacher/materials/{doc['id']}", {"published": True, "knowledge_ids": doc["knowledge_ids"]})
                    assert value(client.get(path, headers=student))["availability"] == "available"
                    # Source corruption is injected only into this marked isolated DB, then restored.
                    chunk_id = ids["chunks"][1]
                    with SessionLocal() as db:
                        chunk = db.get(DocumentChunk, chunk_id)
                        original_content = chunk.content
                        chunk.content += "\nI3_SOURCE_CHANGED"
                        db.commit()
                    try:
                        invalid = value(client.get(path, headers=student))
                        assert invalid["availability"] == "unavailable" and invalid["lesson"] is None
                    finally:
                        with SessionLocal() as db:
                            db.get(DocumentChunk, chunk_id).content = original_content
                            db.commit()
                    assert value(client.get(path, headers=student))["availability"] == "available"
                    draft = post(f"/teacher/courses/{ids['course']}/editions", {"expected_edition_id": row["id"]})
                    save("audit-draft.json", draft)
                    active = next(item for item in draft["curriculum"]["lessons"] if item["section_id"] == ids["section"])
                    body = {k: deepcopy(active[k]) for k in ("title", "knowledge_ids", "relation_refs", "citations", "blocks", "resource_links")}
                    for block in body["blocks"]:
                        block.pop("execution_status", None)
                    invalid = deepcopy(body)
                    invalid["citations"][0]["source"]["char_start"] += 1
                    invalid["citations"][0]["source"]["char_end"] += 1
                    assert client.put(f"/api/v1/teacher/course-editions/{draft['id']}/sections/{ids['section']}/lesson",
                        headers=teacher, json={"revision": draft["revision"], "content_revision": active["content_revision"],
                            "reason": "隔离失效引用拒绝测试", "content": invalid}).status_code == 422
                    next(b for b in body["blocks"] if b["type"] == "explanation")["body"] = {
                        "text": "I3_UNREVIEWED_MARKER", "origin": "teacher", "citation_ids": [], "note": "仅隔离未审核草稿"}
                    put(f"/teacher/course-editions/{draft['id']}/sections/{ids['section']}/lesson",
                        {"revision": draft["revision"], "content_revision": active["content_revision"], "reason": "隔离未审核内容隔离测试", "content": body})
                    assert "I3_UNREVIEWED_MARKER" not in client.get(path, headers=student).text
                    assert client.get(path).status_code == 401
                    record("audit_pass", private_withdrawal=True, stale_citation=422, corrupted_source_hidden=True,
                        unauthenticated=401, unpublished_isolated=True)
            with SessionLocal() as db:
                counts = {model.__tablename__: db.scalar(select(func.count()).select_from(model))
                          for model in (Submission, MasteryEvidence, KnowledgeState)}
                assert not any(counts.values())
                record("evidence_unchanged", **counts)
    finally:
        httpx.post = actual_post
        engine.dispose()


if __name__ == "__main__":
    main()
