"""Explicit real Judge0 acceptance in a migrated COPY of the prior search trial.

Requires a marked prior isolated DB. Never migrates/uses the developer DB or
changes .env. Reports/credentials remain in ignored outputs. Fault modes alter
only this server process, never replace Judge0 outcomes with mocks.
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
from uuid import uuid4

REFERENCE = '#include <stdio.h>\nint main(void){long long n,s=0,i=1;if(scanf("%lld",&n)!=1)return 1;while(i<=n)s+=i++;printf("%lld\\n",s);return 0;}'


def digests(database):
    with sqlite3.connect(database) as db:
        tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
                  if not r[0].startswith("sqlite_") and r[0] != "alembic_version"]
        result = {}
        for table in tables:
            rows = []
            for row in db.execute('SELECT * FROM "' + table.replace('"', '""') + '"'):
                rows.append(json.dumps([hashlib.sha256(v).hexdigest() if isinstance(v, bytes) else v
                                        for v in row], ensure_ascii=False, sort_keys=True))
            result[table] = {"rows": len(rows), "sha256": hashlib.sha256("\n".join(sorted(rows)).encode()).hexdigest()}
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--step", choices=["prepare", "serve", "run", "fault", "bind", "audit", "student"], required=True)
    parser.add_argument("--port", type=int, default=18083)
    parser.add_argument("--fault", choices=["none", "unavailable", "poll-timeout"], default="none")
    args = parser.parse_args()
    if not args.live:
        parser.error("Real sandbox requests require --live")
    root = Path(__file__).resolve().parents[2]
    directory = args.directory.resolve()
    if not directory.is_relative_to(root / "outputs"):
        parser.error("Only project outputs may contain acceptance databases")
    database = directory / "authoring-live.db"
    marker = directory / "isolated-v1-authoring.json"
    expected = {"kind": "isolated-v1-authoring", "database": str(database)}

    def save(name, value):
        (directory / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if args.step == "prepare":
        if database.exists() or marker.exists():
            parser.error("Refusing to overwrite an existing acceptance copy")
        original = root / "outputs/v1-search-20261026/live-r1/search-live.db"
        prior = json.loads((original.parent / "isolated-v1-search.json").read_text(encoding="utf-8"))
        if prior != {"kind": "isolated-v1-search", "database": str(original)}:
            parser.error("Prior isolation marker does not match")
        directory.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(original.as_uri() + "?mode=ro", uri=True) as source:
            with sqlite3.connect(database) as target:
                source.backup(target)
        save(marker.name, expected)
    elif json.loads(marker.read_text(encoding="utf-8")) != expected:
        parser.error("Isolation marker does not match")
    os.environ["DATABASE_URL"] = "sqlite:///" + database.as_posix()
    os.environ["GRAPH_BACKEND"] = "sql"
    if args.step == "serve" and args.fault == "unavailable":
        os.environ["JUDGE0_URL"] = "http://127.0.0.1:1"
    if args.step == "serve" and args.fault == "poll-timeout":
        os.environ["JUDGE0_POLL_LIMIT"] = "1"
        os.environ["JUDGE0_POLL_INTERVAL"] = "0"

    from sqlalchemy import func, select
    from app.db import SessionLocal, engine
    from app.models import KnowledgeState, MasteryEvidence, Submission, User
    assert Path(engine.url.database).resolve() == database
    if args.step == "prepare":
        from alembic import command
        from alembic.config import Config
        from app.security import hash_password
        before = digests(database)
        with sqlite3.connect(database) as db:
            assert db.execute("SELECT version_num FROM alembic_version").fetchone()[0] == "0008"
        command.upgrade(Config(str(root / "backend/alembic.ini")), "0009")
        after = digests(database)
        assert all(after[t] == rows for t, rows in before.items())
        assert set(after) - set(before) == {"problem_drafts", "problem_validations"}
        with sqlite3.connect(database) as db:
            assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            assert not db.execute("PRAGMA foreign_key_check").fetchall()
        save("migration.json", {"from": "0008", "to": "0009", "original_tables": before,
                                "all_original_rows_match": True, "integrity": "ok"})
        password = secrets.token_urlsafe(24)
        with SessionLocal() as db:
            for role in ("teacher", "student"):
                user = db.scalar(select(User).where(User.username == "i3-" + role))
                user.username = "v1-oj-" + role
                user.password_hash = hash_password(password)
            outsider = db.scalar(select(User).where(User.username == "i3-other-teacher"))
            outsider.password_hash = hash_password(password)
            db.commit()
        save("credentials.json", {"teacher": "v1-oj-teacher", "student": "v1-oj-student",
                                   "outsider": "i3-other-teacher", "password": password})
        print(f"PASS migration 0008 -> 0009: {len(before)} original tables retain every row; isolated copy only")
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
    ids_file = directory / "scenarios.json"
    scenarios = json.loads(ids_file.read_text(encoding="utf-8")) if ids_file.exists() else {}
    with httpx.Client(base_url=f"http://127.0.0.1:{args.port}/api/v1", timeout=45) as client:
        def value(response):
            if not response.is_success:
                raise RuntimeError(f"HTTP {response.status_code}: {response.json().get('error')}")
            return response.json()["data"]

        def auth(role):
            row = value(client.post("/auth/login", json={"username": credentials[role], "password": credentials["password"]}))
            return {"Authorization": "Bearer " + row["token"]}

        teacher, student, outsider = auth("teacher"), auth("student"), auth("outsider")
        course = "i2-live-course"
        structure = value(client.get(f"/courses/{course}/structure", headers=student))
        while_id = next(n["id"] for n in structure["nodes"] if n["kind"] == "KnowledgePoint" and n["name"] == "while")
        content = {
            "title": "隔离验收专用：while 累加", "description": "仅用于本机隔离教师OJ验收；计算1到n之和，不是正式教学成绩。",
            "input_description": "非负整数 n", "output_description": "整数和", "constraints_text": "0 <= n <= 10",
            "starter_code": "#include <stdio.h>\nint main(void){return 0;}", "reference_code": REFERENCE,
            "difficulty": 1, "time_limit": 1.0, "memory_limit": 128000, "weights": {"correctness": 1.0},
            "knowledge_ids": [while_id, "kp-02-15"],
            "tests": [{"id": "live-case-" + str(i), "stdin": n + "\n", "expected_output": answer + "\n",
                       "hidden": i > 0, "weight": 1, "knowledge_ids": [],
                       "explanation": "公开样例说明" if i == 0 else "隔离隐藏说明"}
                      for i, (n, answer) in enumerate((("5", "15"), ("0", "0"), ("10", "55")))],
        }

        def create(label, code=REFERENCE, limit=1):
            draft = value(client.post("/teacher/problem-drafts", headers=teacher,
                                     json={"course_id": course, "request_id": "live-create-" + uuid4().hex}))
            data = deepcopy(content)
            data.update(title=content["title"] + " " + label, reference_code=code, time_limit=limit)
            return value(client.put("/teacher/problem-drafts/" + draft["id"], headers=teacher,
                                    json={"revision": draft["revision"], "content": data}))

        def validate(label, code, limit, expected_status):
            if label in scenarios:
                previous = scenarios[label]
                assert previous["status"] == expected_status and previous["judge_mode"] == "judge0"
                return previous
            draft = create(label, code, limit)
            request_id = "live-validate-" + uuid4().hex
            response = client.post(f"/teacher/problem-drafts/{draft['id']}/validate", headers=teacher,
                                   json={"revision": draft["revision"], "request_id": request_id})
            assert response.status_code == 202
            report = value(response)
            endpoint = f"/teacher/problem-drafts/{draft['id']}/validations/{report['id']}"
            started = time.monotonic()
            while report["status"] in {"queued", "running"} and time.monotonic() - started < 180:
                time.sleep(2)
                report = value(client.get(endpoint, headers=teacher))
            save("private-report-" + label + ".json", report)
            summary = {"draft_id": draft["id"], "revision": draft["revision"], "request_id": request_id,
                       "validation_id": report["id"], "status": report["status"], "judge_mode": report["judge_mode"],
                       "case_statuses": [r["status"] for r in report["results"]], "progress": report["progress"],
                       "error_code": report["error_code"], "seconds": round(time.monotonic() - started, 2)}
            scenarios[label] = summary
            save(ids_file.name, scenarios)
            print(json.dumps({"scenario": label, **summary}, ensure_ascii=False), flush=True)
            assert report["status"] == expected_status and report["judge_mode"] == "judge0"
            return summary

        if args.step == "run":
            runtime = value(client.get("/judge/runtime", headers=teacher))
            save("runtime.json", runtime)
            if runtime["status"] != "ready":
                raise SystemExit("BLOCKED: real Judge0 runtime unavailable; no mock used")
            for label, code, limit, status in (
                ("correct", REFERENCE, 1, "passed"),
                ("wrong", '#include <stdio.h>\nint main(void){puts("0");}', 1, "failed"),
                ("compile", "int main( {", 1, "failed"),
                ("timeout", "int main(void){for(;;){}return 0;}", 0.2, "failed"),
            ):
                row = validate(label, code, limit, status)
                if status == "failed":
                    assert client.post(f"/teacher/problem-drafts/{row['draft_id']}/publish", headers=teacher,
                        json={"revision": row["revision"], "validation_id": row["validation_id"]}).status_code == 409
            good = scenarios["correct"]
            published = value(client.post(f"/teacher/problem-drafts/{good['draft_id']}/publish", headers=teacher,
                json={"revision": good["revision"], "validation_id": good["validation_id"]}))
            assert published["student_visible"] == (directory / "bound-course.json").exists()
            good["problem_id"] = published["problem_id"]
            save(ids_file.name, scenarios)
        elif args.step == "fault":
            if args.fault == "poll-timeout":
                validate("poll-timeout", "int main(void){for(;;){}return 0;}", 10, "service_error")
            elif args.fault == "unavailable":
                draft = create("unavailable")
                response = client.post(f"/teacher/problem-drafts/{draft['id']}/validate", headers=teacher,
                    json={"revision": draft["revision"], "request_id": "live-unavailable-" + uuid4().hex})
                assert response.status_code == 503
                current = value(client.get("/teacher/problem-drafts/" + draft["id"], headers=teacher))
                assert current["status"] == "draft" and current["last_validation_id"] is None
                save("unavailable.json", {"http_status": 503, "draft_unchanged": True,
                                           "fault": "per-process unreachable endpoint; not a real Judge0 outage"})
                print("PASS controlled unavailable configuration: HTTP503, no validation created")
            else:
                parser.error("fault step requires --fault")
        elif args.step == "bind":
            if (directory / "bound-course.json").exists():
                raise SystemExit("Existing course publication retained; refusing to bind twice")
            good = scenarios["correct"]
            pid = good["problem_id"]
            assert client.get("/problems/" + pid, headers=student).status_code == 404
            edition = value(client.post(f"/teacher/courses/{course}/editions", headers=teacher,
                                        json={"expected_edition_id": structure["edition_id"]}))
            data = edition["curriculum"]
            data["resources"].append({"kind": "problem", "target_id": pid, "knowledge_ids": content["knowledge_ids"],
                "visibility": "student", "source": {"kind": "manual", "locator": "隔离教师OJ真实验证后显式课程绑定"}})
            edition = value(client.put("/teacher/course-editions/" + edition["id"], headers=teacher,
                                        json={"revision": edition["revision"], "curriculum": data}))
            for action, extra in (("submit", {}), ("review", {"approved": True, "reason": "隔离验收：核对真实Judge0通过报告、知识映射与资源绑定"}), ("publish", {})):
                edition = value(client.post(f"/teacher/course-editions/{edition['id']}/{action}", headers=teacher,
                                            json={"revision": edition["revision"], **extra}))
            public = value(client.get("/problems/" + pid, headers=student))
            assert len(public["samples"]) == 1 and "reference_code" not in public and "tests" not in public
            save("bound-course.json", {"edition_id": edition["id"], "problem_id": pid, "student_read": 200})
            print("PASS explicit course save/review/publish -> student detail, one public sample only")
        elif args.step == "student":
            from app.adapters.judge0 import Judge0
            from app.config import get_settings
            from app.models import TestCase
            from app.services.judging import process_one
            if (directory / "student-submission.json").exists():
                raise SystemExit("Existing real student evidence retained; refusing to create a duplicate")
            pid = scenarios["correct"]["problem_id"]
            submitted = value(client.post("/submissions", headers=student, json={"problem_id": pid, "code": REFERENCE}))
            # Run only the existing Judge0 grading lane once; no model/outbox worker.
            judge = Judge0(get_settings())
            try:
                assert process_one(SessionLocal, judge)
            finally:
                judge.close()
            result = value(client.get("/submissions/" + submitted["id"], headers=student))
            assert result["status"] == "accepted" and result["judge_mode"] == "judge0" and result["pass_ratio"] == 1
            assert len(result["tests"]) == 1 and result["progress"] == {"completed": 1, "total": 1}
            with SessionLocal() as db:
                hidden = set(db.scalars(select(TestCase.id).where(TestCase.problem_id == pid, TestCase.hidden.is_(True))))
                assert not hidden & {row["test_case_id"] for row in result["tests"]}
                counts = {model.__name__: db.scalar(select(func.count()).select_from(model))
                          for model in (Submission, MasteryEvidence, KnowledgeState)}
            save("student-submission.json", {"id": result["id"], "problem_id": pid, "status": result["status"],
                "pass_ratio": result["pass_ratio"], "judge_mode": result["judge_mode"], "public_cases": 1,
                "hidden_cases_exposed": 0, "counts": counts, "feedback_mode": result["feedback"]["mode"]})
            print("PASS real student submission: accepted, pass_ratio=1; only one public case exposed; actual learning evidence recorded")
        elif args.step == "audit":
            good = scenarios["correct"]
            pid, did, vid = good["problem_id"], good["draft_id"], good["validation_id"]
            bound = (directory / "bound-course.json").exists()
            checks = []

            def check(name, condition):
                assert condition, name
                checks.append({"check": name, "passed": True})

            for path in ("/teacher/problem-drafts", f"/teacher/problem-drafts/{did}", f"/teacher/problem-drafts/{did}/validations/{vid}"):
                check(path + " student403", client.get(path, headers=student).status_code == 403)
                check(path + " anonymous401", client.get(path).status_code == 401)
            check("foreign teacher404", client.get("/teacher/problem-drafts/" + did, headers=outsider).status_code == 404)
            check("student private teacher detail403", client.get("/teacher/problems/" + pid, headers=student).status_code == 403)
            result = value(client.get("/problems", headers=student, params={"page": 1, "ids": pid}))
            check("search visibility matches course binding", result["total"] == int(bound))
            check("public search contains no private fields", all(not {"tests", "reference_code", "results", "published_case_map"} & r.keys() for r in result["items"]))
            if not bound:
                check("unbound detail404", client.get("/problems/" + pid, headers=student).status_code == 404)
                check("unbound submission404", client.post("/submissions", headers=student, json={"problem_id": pid, "code": REFERENCE}).status_code == 404)
                check("unbound selftest404", client.post("/runs", headers=student, json={"problem_id": pid, "code": REFERENCE, "stdin": "5"}).status_code == 404)
            else:
                public = value(client.get("/problems/" + pid, headers=student))
                check("bound detail public samples only", len(public["samples"]) == 1 and "隔离隐藏说明" not in public["description"])
            replay = value(client.post(f"/teacher/problem-drafts/{did}/publish", headers=teacher,
                                       json={"revision": good["revision"], "validation_id": vid}))
            check("publication idempotency and actual visibility", replay["problem_id"] == pid and replay["student_visible"] == bound)
            report = value(client.post(f"/teacher/problem-drafts/{did}/validate", headers=teacher,
                                      json={"revision": good["revision"], "request_id": good["request_id"]}))
            check("validation idempotency after publication", report["id"] == vid)
            # The existing OJ self-test uses real Judge0 but never creates learner evidence.
            run = value(client.post("/runs", headers=student,
                                   json={"problem_id": "problem-001", "code": '#include <stdio.h>\nint main(void){puts("3");}', "stdin": ""}))
            check("legacy real selftest", run["judge_mode"] == "judge0" and run["status"] == "Accepted" and run["stdout"].strip() == "3")
            save("legacy-selftest.json", {k: run[k] for k in ("status", "judge_mode", "time", "memory")})
            with SessionLocal() as db:
                student_record = directory / "student-submission.json"
                expected_counts = json.loads(student_record.read_text())["counts"] if student_record.exists() else {}
                for model in (Submission, MasteryEvidence, KnowledgeState):
                    check("teacher validation adds no student evidence: " + model.__name__,
                          db.scalar(select(func.count()).select_from(model)) == expected_counts.get(model.__name__, 0))
            save("audit-bound.json" if bound else "audit-private.json", checks)
            print(f"PASS {len(checks)} real HTTP/SQL safety/legacy checks; course bound={bound}")


if __name__ == "__main__":
    main()
