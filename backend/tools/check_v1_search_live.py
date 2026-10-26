"""V1 search acceptance against a copy of the marked I3 isolated database.

prepare adds the existing demo catalog for pagination, not student evidence.
serve runs real API + built frontend; audit uses HTTP without response mocks.
Never runs migrations or connects to the developer database.
"""

import argparse
import json
import os
from pathlib import Path
import secrets
import sqlite3
from uuid import uuid4


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--step", choices=["prepare", "serve", "audit"], required=True)
    parser.add_argument("--port", type=int, default=18082)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    directory = args.directory.resolve()
    if not directory.is_relative_to(root / "outputs"):
        parser.error("Only project outputs may contain the isolated copy")
    database = directory / "search-live.db"
    marker = directory / "isolated-v1-search.json"
    expected = {"kind": "isolated-v1-search", "database": str(database)}

    def save(name, value):
        (directory / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if args.step == "prepare":
        if database.exists() or marker.exists():
            parser.error("Refusing to overwrite an existing acceptance copy")
        original = root / "outputs/i3-live-20261025/i3-live.db"
        prior = json.loads((original.parent / "isolated-i3.json").read_text(encoding="utf-8"))
        if prior != {"kind": "isolated-i3-live", "database": str(original)}:
            parser.error("Prior I3 isolation marker does not match")
        directory.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(original.as_uri() + "?mode=ro", uri=True) as source:
            with sqlite3.connect(database) as target:
                source.backup(target)
        save(marker.name, expected)
    elif json.loads(marker.read_text(encoding="utf-8")) != expected:
        parser.error("Isolation marker does not match")
    os.environ["DATABASE_URL"] = "sqlite:///" + database.as_posix()
    os.environ["GRAPH_BACKEND"] = "sql"

    from sqlalchemy import func, select
    from app.db import SessionLocal, engine
    from app.models import (
        Classroom, Course, Enrollment, GraphEdge, GraphNode, KnowledgeState,
        MasteryEvidence, Problem, ProblemKnowledge, Submission, TestCase, User,
    )
    from app.security import hash_password

    assert Path(engine.url.database).resolve() == database
    if args.step == "prepare":
        from seed.build import build_seed
        password = secrets.token_urlsafe(24)
        with SessionLocal() as db:
            teacher = db.scalar(select(User).where(User.username == "i3-teacher"))
            student = db.scalar(select(User).where(User.username == "i3-student"))
            for user in (teacher, student):
                user.password_hash = hash_password(password)
            if not db.get(Course, "course-c"):
                db.add(Course(id="course-c", title="演示目录（搜索验收）", description="既有通用 C 演示内容，无预置成绩"))
            db.flush()
            data = build_seed()
            for row in data["nodes"]:
                if not db.get(GraphNode, row["id"]):
                    db.add(GraphNode(**row))
            db.flush()
            for row in data["edges"]:
                if not db.scalar(select(GraphEdge).where(GraphEdge.source == row["source"],
                        GraphEdge.target == row["target"], GraphEdge.kind == row["kind"])):
                    db.add(GraphEdge(**{**row, "id": uuid4().hex}))
            for row in data["problems"]:
                if db.get(Problem, row["id"]):
                    continue
                db.add(Problem(**{k: v for k, v in row.items() if k not in {"tests", "knowledge_ids"}}))
                db.flush()
                for kid in row["knowledge_ids"]:
                    db.add(ProblemKnowledge(problem_id=row["id"], knowledge_id=kid))
                for case in row["tests"]:
                    db.add(TestCase(problem_id=row["id"], **case))
            db.add(Classroom(id="v1-search-demo-class", course_id="course-c", teacher_id=teacher.id, title="搜索演示，无成绩"))
            db.flush()
            db.add(Enrollment(class_id="v1-search-demo-class", user_id=student.id))
            db.add(Problem(id="v1-private-problem", course_id="i2-live-course", title="隔离私有目录样例",
                           description="V1_PRIVATE_SEARCH_ONLY", input_description="", output_description="", starter_code="",
                           difficulty=1, is_demo=True))
            db.flush()
            db.add(ProblemKnowledge(problem_id="v1-private-problem", knowledge_id="kp-02-06"))
            db.add(TestCase(problem_id="problem-005", stdin="V1_HIDDEN_SEARCH_ONLY", expected_output="0", hidden=True))
            db.commit()
        save("credentials.json", {"teacher": "i3-teacher", "student": "i3-student", "password": password})
        print("Prepared isolated I3 copy + existing demo catalog; no migrations/evidence/provider calls")
        return
    if args.step == "serve":
        import uvicorn
        from fastapi import HTTPException
        from fastapi.responses import FileResponse
        from fastapi.staticfiles import StaticFiles
        from app.main import app
        dist = root / "frontend/dist"
        app.mount("/assets", StaticFiles(directory=dist / "assets"))

        @app.get("/{path:path}")
        def spa(path: str):
            if path.startswith("api/"):
                raise HTTPException(404, "接口不存在")
            return FileResponse(dist / "index.html")

        uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")
        return

    import httpx
    credentials = json.loads((directory / "credentials.json").read_text(encoding="utf-8"))
    checks = []
    with httpx.Client(base_url=f"http://127.0.0.1:{args.port}/api/v1", timeout=30) as client:
        def value(response):
            assert response.is_success, (response.status_code, response.text)
            return response.json()["data"]

        def auth(role):
            row = value(client.post("/auth/login", json={"username": credentials[role], "password": credentials["password"]}))
            return {"Authorization": "Bearer " + row["token"]}

        teacher, student = auth("teacher"), auth("student")

        def get(path, header=student, **params):
            return value(client.get(path, headers=header, params=params))

        def check(name, condition):
            assert condition, name
            checks.append({"check": name, "passed": True})

        for path in ("/knowledge", "/problems"):
            check(path + " legacy arrays", isinstance(get(path), list))
            first = get(path, page=1, page_size=20, course_id="course-c")
            second = get(path, page=2, page_size=20, course_id="course-c")
            check(path + " real pagination", first["total"] > 20 and bool(second["items"]) and not
                  ({n["id"] for n in first["items"]} & {n["id"] for n in second["items"]}))
            for status, header, params in (
                (401, {}, {"page": 1}),
                (404, student, {"page": 1, "course_id": "i3-other-course"}),
                (422, student, {"page": 0}),
            ):
                check(f"{path} HTTP {status}", client.get(path, headers=header, params=params).status_code == status)
        courses = get("/teacher/curriculum/courses", teacher)
        head = next(c["published_id"] for c in courses if c["id"] == "i2-live-course")
        draft = value(client.post("/teacher/courses/i2-live-course/editions", headers=teacher,
                                  json={"expected_edition_id": head}))
        section = next(n for n in draft["curriculum"]["nodes"] if n["kind"] == "Section" and "while" in n["name"])
        draft["curriculum"]["nodes"].append({"id": "v1-search-draft-kp", "kind": "KnowledgePoint", "name": "V1 草稿定位样例",
            "description": "仅用于隔离搜索验收", "parent_id": section["id"], "position": 9,
            "source": {"kind": "manual", "locator": "隔离搜索验收"}})
        draft = value(client.put("/teacher/course-editions/" + draft["id"], headers=teacher,
                                 json={"revision": draft["revision"], "curriculum": draft["curriculum"]}))
        scope = {"page": 1, "course_id": "i2-live-course", "edition_id": draft["id"], "expected_revision": draft["revision"]}
        row = get("/knowledge", teacher, **scope, ids="v1-search-draft-kp")["items"]
        check("unpersisted draft ID readback", len(row) == 1 and not row[0]["persisted"])
        check("chapter/section filter", bool(get("/knowledge", teacher, **scope, chapter_id=section["parent_id"], section_id=section["id"])["items"]))
        for path in ("/knowledge", "/problems"):
            check(path + " student draft 403", client.get(path, headers=student, params=scope).status_code == 403)
            check(path + " stale draft 409", client.get(path, headers=teacher, params={**scope, "expected_revision": draft["revision"] + 1}).status_code == 409)
        check("private formal problem teacher", get("/problems", teacher, page=1, q="V1_PRIVATE_SEARCH_ONLY")["total"] == 1)
        for keyword in ("V1_PRIVATE_SEARCH_ONLY", "V1_HIDDEN_SEARCH_ONLY", "v1-search-draft-kp"):
            check("student cannot search " + keyword, get("/problems", page=1, q=keyword)["total"] == 0)
        result = get("/problems", page=1, course_id="i2-live-course", section_id=section["id"], difficulty=1, knowledge_ids="kp-02-06")
        check("section/difficulty/knowledge filters", [p["id"] for p in result["items"]] == ["problem-005"])
        check("safe problem projection", all(not {"tests", "reference_code", "expected_output", "code"} & p.keys() for p in result["items"]))
        check("honest student state", result["items"][0]["latest_status"] is None and not result["items"][0]["has_accepted"])
        check("no SQL-visible draft for student", get("/knowledge", page=1, ids="v1-search-draft-kp")["total"] == 0)
        save("browser-ids.json", {"draft": draft["id"], "revision": draft["revision"], "section": section["id"], "head": head})
    with SessionLocal() as db:
        for model in (Submission, MasteryEvidence, KnowledgeState):
            check("no fake evidence: " + model.__name__, db.scalar(select(func.count()).select_from(model)) == 0)
    save("api-acceptance.json", checks)
    print(f"PASS: {len(checks)} real HTTP/SQL checks; no provider calls or response mocks")


if __name__ == "__main__":
    main()
