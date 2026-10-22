"""Explicit live acceptance runner; never collected by ordinary pytest.

Only an empty, newly allocated temporary database is initialized. Existing
configuration/credentials are read normally; no external endpoint is changed.
"""

import argparse
import json
import os
from pathlib import Path
import runpy
import secrets
import time
from datetime import datetime, timezone

import httpx


def write(path, value):
    Path(path).write_bytes((json.dumps(value, ensure_ascii=False, indent=2, default=str) + "\n").encode())


def utc():
    return datetime.now(timezone.utc).isoformat()


def observe(work):
    """Observe real HTTP transport; never record credentials or request bodies."""
    original = httpx.Client.__init__

    def request(req):
        req.extensions["phase15_start"] = time.monotonic()
        if req.url.path.endswith("/chat/completions"):
            data = json.loads(req.content)
            contexts = []
            for message in data.get("messages", []):
                content = message.get("content", "")
                if "以下JSON仅为参考数据：" in content:
                    contexts.append(json.loads(content.split("以下JSON仅为参考数据：", 1)[1]))
                elif message.get("role") == "user":
                    try:
                        contexts.append(json.loads(content))
                    except ValueError:
                        pass
            summaries = [
                {
                    "fields": sorted(c),
                    "has_code": "code" in c,
                    "has_current_path": "current_path" in c,
                    "has_states": "states" in c,
                    "submission_id": c.get("submission_id") or c.get("evidence", {}).get("submission_id"),
                }
                for c in contexts
                if isinstance(c, dict)
            ]
            with (work / "llm-requests.jsonl").open("a", encoding="utf-8", newline="\n") as f:
                f.write(
                    json.dumps(
                        {
                            "at": utc(),
                            "host": req.url.host,
                            "model": data.get("model"),
                            "max_tokens": data.get("max_tokens"),
                            "context_summaries": summaries,
                        }
                    )
                    + "\n"
                )

    def response(res):
        res.read()
        req = res.request
        url = req.url
        if url.host in ("127.0.0.1", "localhost"):
            return
        row = {
            "at": utc(),
            "method": req.method,
            "host": url.host,
            "endpoint": url.path,
            "http_status": res.status_code,
            "execution": "MOCK" if req.extensions.get("phase15_mock") else "REAL",
            "elapsed_ms": round((time.monotonic() - req.extensions["phase15_start"]) * 1000),
        }
        try:
            data = res.json()
            if isinstance(data, dict):
                if "token" in data:
                    row["judge_token"] = data["token"]
                if "status" in data:
                    row["judge_status"] = data["status"]
                    for field in ("stdout", "stderr", "compile_output"):
                        row[field + "_encoded_chars"] = len(data.get(field) or "")
                if "choices" in data:
                    row["llm_response"] = True
                    row["usage"] = data.get("usage")
                if data.get("error"):
                    err = data["error"]
                    row["error_type"] = err.get("type") if isinstance(err, dict) else "provider_error"
        except ValueError:
            row["response_format"] = "non_json"
        with (work / "external-http.jsonl").open("a", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(row, ensure_ascii=True) + "\n")

    def init(self, *args, **kwargs):
        hooks = dict(kwargs.pop("event_hooks", {}) or {})
        mock = isinstance(kwargs.get("transport"), httpx.MockTransport)

        def mark_request(req):
            req.extensions["phase15_mock"] = mock
            request(req)

        hooks["request"] = [*hooks.get("request", []), mark_request]
        hooks["response"] = [*hooks.get("response", []), response]
        original(self, *args, event_hooks=hooks, **kwargs)

    httpx.Client.__init__ = init


def isolated(work):
    db = work / "acceptance.db"
    os.environ["DATABASE_URL"] = "sqlite:///" + str(db)
    return db


def initialize(work):
    db_path = isolated(work)
    if db_path.exists():
        raise RuntimeError("Refusing to initialize an existing database")
    from app.db import Base, SessionLocal, engine
    from app.models import Course, GraphEdge, GraphNode, Problem, ProblemKnowledge, Resource, TestCase, User
    from app.security import hash_password

    Base.metadata.create_all(engine)
    password = secrets.token_urlsafe(24)
    write(work / "test-credentials.json", {"password": password})
    with SessionLocal() as db:
        db.add(Course(id="p15-course", title="Phase 1.5 isolated probes", description="Synthetic public probes only"))
        for who in ("api", "browser", "graph"):
            db.add(
                User(
                    id="p15-" + who,
                    username="p15-" + who,
                    display_name="验收专用",
                    role="student",
                    password_hash=hash_password(password),
                )
            )
        for k, name in (("a", "整数输入输出"), ("b", "整数加法"), ("c", "顺序程序综合")):
            db.add(
                GraphNode(
                    id="p15-" + k,
                    kind="KnowledgePoint",
                    name=name,
                    chapter="Phase 1.5",
                    description="验收专用通用知识，不代表正式课程数据",
                    source_type="acceptance_fixture",
                )
            )
        db.flush()
        db.add_all(
            [
                GraphEdge(source="p15-a", target="p15-b", kind="PREREQUISITE_OF"),
                GraphEdge(source="p15-b", target="p15-c", kind="PREREQUISITE_OF"),
            ]
        )
        for k in ("a", "b", "c"):
            db.add(
                Resource(
                    knowledge_id="p15-" + k,
                    title="验收知识卡-" + k,
                    content="检查整数输入、运算符和输出格式。阅读不是客观掌握证据。",
                    source_type="acceptance_fixture",
                )
            )
            problem = Problem(
                id="p15-problem-" + k,
                course_id="p15-course",
                title="验收-两整数求和-" + k,
                description="输入两个整数，输出它们的和。验收专用自编写公开题目。",
                input_description="两个整数",
                output_description="一个整数及换行",
                starter_code='#include <stdio.h>\nint main(void){puts("0");return 0;}\n',
                difficulty=1 if k == "a" else 2,
                time_limit=2,
                memory_limit=128000,
                source_type="acceptance_fixture",
            )
            db.add(problem)
            db.flush()
            db.add(ProblemKnowledge(problem_id=problem.id, knowledge_id="p15-" + k))
            # A single PUBLIC probe minimizes live service usage. This fixture
            # bypasses the teacher-authoring form, not assessment/scoring logic.
            db.add(
                TestCase(
                    problem_id=problem.id,
                    stdin="2 3\n",
                    expected_output="5\n",
                    hidden=False,
                    knowledge_ids=["p15-" + k],
                )
            )
        db.commit()
    print(json.dumps({"initialized_new_isolated_db": True, "users": 3, "problems": 3, "public_cases": 3}))


def snapshot(work, user):
    isolated(work)
    from sqlalchemy import select
    from app.db import SessionLocal
    from app.models import KnowledgeState, LearningPath, MasteryEvidence, PathItem, Submission, TestResult
    from app.services.learning import path_public

    with SessionLocal() as db:
        path = db.scalar(select(LearningPath).where(LearningPath.user_id == user, LearningPath.active.is_(True)))
        submissions = list(
            db.scalars(select(Submission).where(Submission.user_id == user).order_by(Submission.created_at))
        )
        return {
            "at": utc(),
            "user": user,
            "path": path_public(db, path),
            "states": [
                {"knowledge_id": s.knowledge_id, "alpha": s.alpha, "beta": s.beta, "observations": s.observations}
                for s in db.scalars(select(KnowledgeState).where(KnowledgeState.user_id == user))
            ],
            "evidence": [
                {"id": e.id, "submission_id": e.submission_id, "problem_id": e.problem_id}
                for e in db.scalars(select(MasteryEvidence).where(MasteryEvidence.user_id == user))
            ],
            "submissions": [
                {
                    "id": s.id,
                    "problem_id": s.problem_id,
                    "status": s.status,
                    "score": s.score,
                    "pass_ratio": s.pass_ratio,
                    "judge_mode": s.judge_mode,
                    "code_hash": s.code_hash,
                    "mastery_updated": s.feedback.get("mastery_updated"),
                    "diagnostics": s.diagnostics,
                    "error": s.error,
                    "results": [
                        {
                            "id": r.id,
                            "token": r.token,
                            "status": r.status,
                            "passed": r.passed,
                            "time": r.time,
                            "memory": r.memory,
                            "stdout": r.stdout,
                            "stderr": r.stderr,
                            "compile_output": r.compile_output,
                        }
                        for r in db.scalars(select(TestResult).where(TestResult.submission_id == s.id))
                    ],
                }
                for s in submissions
            ],
            "versions": [
                {
                    "id": p.id,
                    "active": p.active,
                    "completed": [
                        {"target_id": i.target_id, "submission_id": i.submission_id}
                        for i in db.scalars(
                            select(PathItem).where(PathItem.path_id == p.id, PathItem.completed.is_(True))
                        )
                    ],
                }
                for p in db.scalars(
                    select(LearningPath).where(LearningPath.user_id == user).order_by(LearningPath.created_at)
                )
            ],
        }


def verify_api(work):
    if (work / "api-results.json").exists():
        raise RuntimeError("Live API probes already exist; allocate a fresh acceptance environment")
    isolated(work)
    observe(work)
    password = json.loads((work / "test-credentials.json").read_text())["password"]
    client = httpx.Client(base_url="http://127.0.0.1:8015/api/v1", timeout=20)
    login = client.post("/auth/login", json={"username": "p15-api", "password": password})
    login.raise_for_status()
    client.headers["Authorization"] = "Bearer " + login.json()["data"]["token"]
    initial = client.post("/learning/path", json={"goals": ["p15-c"], "max_load": 6})
    initial.raise_for_status()
    cases = [
        (
            "A-normal",
            '#include <stdio.h>\nint main(void){int a,b;if(scanf("%d%d",&a,&b)!=2)return 1;printf("%d\\n",a+b);return 0;}\n',
            "accepted",
        ),
        ("B-compile-error", "int main(void){ this is invalid C; }", "compile_error"),
        ("C-logic-error", '#include <stdio.h>\nint main(void){puts("0");return 0;}\n', "wrong_answer"),
    ]
    write(work / "api-initial.json", snapshot(work, "p15-api"))
    records = []
    for label, code, expected in [*cases, ("duplicate-A", cases[0][1], "accepted")]:
        started = utc()
        r = client.post("/submissions", json={"problem_id": "p15-problem-a", "code": code})
        r.raise_for_status()
        sid = r.json()["data"]["id"]
        deadline = time.monotonic() + 160
        result = None
        while time.monotonic() < deadline:
            r = client.get("/submissions/" + sid)
            r.raise_for_status()
            result = r.json()["data"]
            if result["status"] not in ("queued", "judging"):
                break
            time.sleep(1)
        persisted = snapshot(work, "p15-api")
        remote_path = client.get("/learning/path").json()["data"]
        same = remote_path["id"] == persisted["path"]["id"] and remote_path["items"] == persisted["path"]["items"]
        item = {
            "name": label,
            "started_at": started,
            "finished_at": utc(),
            "submission_id": sid,
            "expected": expected,
            "actual": result["status"],
            "status": "PASS" if result["status"] == expected and same else "FAIL",
            "mastery_updated": result.get("feedback", {}).get("mastery_updated"),
            "path_matches_database": same,
            "database": persisted,
        }
        records.append(item)
        write(work / "api-results.json", records)
        print(json.dumps({k: v for k, v in item.items() if k != "database"}), flush=True)
        if result["status"] in ("service_error", "queued", "judging"):
            break  # no repeated live submissions to an unavailable service
    client.close()


def verify_graph(work):
    isolated(work)
    from sqlalchemy import select
    from app.db import SessionLocal
    from app.models import GraphEdge, GraphNode
    from app.services.learning import generate_path, path_public

    with SessionLocal() as db:
        first = generate_path(db, "p15-graph", ["p15-c"], 6)
        db.commit()
        before = path_public(db, first)
        edge = db.scalar(select(GraphEdge).where(GraphEdge.source == "p15-b", GraphEdge.target == "p15-c"))
        db.delete(edge)  # ONLY the new isolated fixture DB; no Neo4j writes
        db.commit()
        second = generate_path(db, "p15-graph", ["p15-c"], 6)
        db.commit()
        after = path_public(db, second)
        write(
            work / "graph-results.json",
            {
                "status": "PASS" if first.id != second.id else "FAIL",
                "authority": "SQL",
                "planner_uses_neo4j": False,
                "nodes": list(db.scalars(select(GraphNode.id))),
                "before": before,
                "after": after,
                "change": "removed p15-b -> p15-c in temporary DB only",
            },
        )
        # Restore only our own fixture edge for subsequent browser/LLM checks.
        db.add(GraphEdge(source="p15-b", target="p15-c", kind="PREREQUISITE_OF"))
        db.commit()


def verify_llm(work):
    """At most TWO real completions; human approval is a required CLI flag."""
    if (work / "llm-results.json").exists():
        raise RuntimeError("Paid probes already exist; refusing additional calls in this environment")
    isolated(work)
    observe(work)
    from sqlalchemy import select
    from app.adapters.llm import complete, LLMUnavailable
    from app.config import Settings
    from app.db import SessionLocal
    from app.models import Problem, Submission, TestCase, TestResult, User
    from app.schemas import ChatInput
    from app.services.chat import chat
    from app.services.learning import states

    settings = Settings()
    before = snapshot(work, "p15-browser")
    output = {"native": {}, "structured_probe": {}, "synthetic_error_checks": []}
    with SessionLocal() as db:
        user = db.get(User, "p15-browser")
        submission = db.scalar(
            select(Submission).where(Submission.user_id == user.id).order_by(Submission.created_at.desc())
        )
        if not submission or submission.status in ("queued", "judging", "service_error"):
            write(work / "llm-results.json", {"status": "BLOCKED", "reason": "No valid real Judge0 evidence"})
            return
        result = chat(
            db,
            user,
            ChatInput(
                problem_id=submission.problem_id,
                message="请根据最近的真实评测证据，给出关联p15-a的诊断假设和改进建议。不要修改分数或掌握度。",
            ),
        )
        output["native"] = {
            "status": "PASS" if result["mode"] == "llm" and not result["warning"] else "FAIL",
            "mode": result["mode"],
            "warning": result["warning"],
            "session_id": result["session_id"],
            "submission_id": result["evidence"]["submission_id"],
            "content": result["content"],
            "structured_schema_enforced": False,
        }
        problem = db.get(Problem, submission.problem_id)
        evidence = []
        for r in db.scalars(select(TestResult).where(TestResult.submission_id == submission.id)):
            case = db.get(TestCase, r.test_case_id)
            evidence.append(
                {
                    "test_id": case.id,
                    "status": r.status,
                    "passed": r.passed,
                    **({"stdout": r.stdout, "stderr": r.stderr} if not case.hidden else {}),
                }
            )
        context = {
            "problem": {"id": problem.id, "description": problem.description},
            "code": submission.code,
            "code_summary": "验收专用整数求和程序，无真实学生代码",
            "evidence": {
                "submission_id": submission.id,
                "status": submission.status,
                "pass_ratio": submission.pass_ratio,
                "tests": evidence,
            },
            "knowledge_ids": ["p15-a"],
            "states": states(db, user.id),
            "current_path": before["path"],
        }
        prompt = (
            "仅返回合法JSON对象，字段为problem_id(字符串)、knowledge_ids(字符串数组)、"
            "evidence_submission_id(字符串)、hypotheses(数组，每项含knowledge_id、evidence_test_ids字符串数组、"
            "suggestion和uncertainty字符串)、feedback(字符串)。仅作诊断假设和反馈，不修改分数或掌握度。"
            "引用所给真实测试编号，不声称推断已被确定证明。"
        )
        try:
            text = complete(
                settings,
                [
                    {"role": "system", "content": prompt},
                    {"role": "user", "content": json.dumps(context, ensure_ascii=False, default=str)},
                ],
            )
            parsed = json.loads(text)
            valid_tests = {e["test_id"] for e in evidence}
            allowed_knowledge = {s["knowledge_id"] for s in context["states"]}
            checks = [
                parsed.get("problem_id") == problem.id,
                parsed.get("evidence_submission_id") == submission.id,
                isinstance(parsed.get("knowledge_ids"), list)
                and "p15-a" in parsed["knowledge_ids"]
                and set(parsed["knowledge_ids"]) <= allowed_knowledge,
                isinstance(parsed.get("feedback"), str) and bool(parsed["feedback"]),
                isinstance(parsed.get("hypotheses"), list) and bool(parsed["hypotheses"]),
            ]
            for hypothesis in parsed.get("hypotheses", []):
                checks.extend(
                    [
                        hypothesis.get("knowledge_id") in allowed_knowledge,
                        isinstance(hypothesis.get("evidence_test_ids"), list)
                        and bool(hypothesis["evidence_test_ids"])
                        and set(hypothesis["evidence_test_ids"]) <= valid_tests,
                        isinstance(hypothesis.get("suggestion"), str),
                        isinstance(hypothesis.get("uncertainty"), str),
                    ]
                )
            output["structured_probe"] = {
                "status": "PASS" if all(checks) else "FAIL",
                "output": parsed,
                "note": "Explicit adapter probe only; application chat does not enforce this schema",
            }
        except (LLMUnavailable, ValueError, TypeError, AttributeError) as exc:
            output["structured_probe"] = {"status": "FAIL", "error_type": type(exc).__name__}
    after = snapshot(work, "p15-browser")
    output["scores_mastery_path_unchanged"] = all(
        before[k] == after[k] for k in ("states", "submissions", "evidence", "path", "versions")
    )
    # Local MockTransport checks NEVER invoke the real provider or spend tokens.
    from unittest.mock import patch

    scenarios = {
        "http_401": lambda req: httpx.Response(401, json={"error": "test authentication failure"}),
        "invalid_http_json": lambda req: httpx.Response(200, text="not json"),
        "missing_response_fields": lambda req: httpx.Response(200, json={}),
        "invalid_content_json": lambda req: httpx.Response(
            200, json={"choices": [{"message": {"content": "not json"}}]}
        ),
        "missing_schema_fields": lambda req: httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}]}),
    }

    def timeout(req):
        raise httpx.ReadTimeout("synthetic timeout")

    scenarios["timeout"] = timeout
    for name, handler in scenarios.items():
        with httpx.Client(transport=httpx.MockTransport(handler)) as fake:

            def post(url, **kwargs):
                return fake.post(url, **kwargs)

            with patch("app.adapters.llm.httpx.post", post):
                try:
                    complete(settings, [{"role": "user", "content": "synthetic error probe"}])
                    handled = False
                except LLMUnavailable:
                    handled = True
        output["synthetic_error_checks"].append(
            {
                "name": name,
                "status": "MOCK PASS" if handled else "FAIL",
                "clear_error": handled,
                "note": "No real provider request",
            }
        )
    write(work / "llm-results.json", output)
    print(
        json.dumps(
            {
                "native": output["native"]["status"],
                "structured_probe": output["structured_probe"]["status"],
                "scores_mastery_path_unchanged": output["scores_mastery_path_unchanged"],
            }
        )
    )


def main():
    p = argparse.ArgumentParser()
    p.add_argument("action", choices=["init", "api", "worker", "verify", "graph", "snapshot", "probe", "llm"])
    p.add_argument("--work", required=True, type=Path)
    p.add_argument("--user", default="p15-browser")
    p.add_argument("--approved-two-llm-calls", action="store_true")
    args = p.parse_args()
    work = args.work.resolve()
    if work.parent != Path(os.environ["TEMP"]).resolve() or not work.name.startswith("cpatheval-phase15-"):
        raise RuntimeError("Acceptance work directory must be a dedicated temporary directory")
    if args.action == "init":
        initialize(work)
    elif args.action in ("api", "worker"):
        isolated(work)
        observe(work)
        if args.action == "worker":
            runpy.run_module("app.worker", run_name="__main__")
        else:
            import uvicorn

            uvicorn.run("app.main:app", host="127.0.0.1", port=8015, access_log=False)
    elif args.action == "verify":
        verify_api(work)
    elif args.action == "graph":
        verify_graph(work)
    elif args.action == "llm":
        if not args.approved_two_llm_calls:
            raise RuntimeError("Two paid model calls require explicit human approval")
        verify_llm(work)
    elif args.action == "snapshot":
        result = snapshot(work, args.user)
        write(work / (args.user + "-snapshot.json"), result)
        print(
            json.dumps(
                {
                    "user": args.user,
                    "submissions": len(result["submissions"]),
                    "evidence": len(result["evidence"]),
                    "path": result["path"]["id"] if result["path"] else None,
                }
            )
        )
    else:
        observe(work)
        from app.adapters.judge0 import Judge0
        from app.config import Settings

        judge = Judge0(Settings())
        try:
            languages = judge._request("GET", "/languages")
            configured = [r for r in languages if r["id"] == judge.settings.judge0_language_id]
            write(work / "judge-probe.json", {"status": "PASS" if configured else "FAIL", "language": configured})
            print(json.dumps({"judge_http": "connected", "language": configured}))
        except Exception as e:
            write(work / "judge-probe.json", {"status": "BLOCKED", "error_type": type(e).__name__})
            print(json.dumps({"judge_http": "error", "error_type": type(e).__name__}))
        finally:
            judge.close()


if __name__ == "__main__":
    main()
