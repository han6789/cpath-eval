"""Opt-in real acceptance. Uses a copy of Phase 1.5's synthetic DB, never seeds/migrates."""

import argparse
import json
import logging
import os
from pathlib import Path
import runpy
import shutil
import sqlite3
import time
from datetime import datetime, timezone

import httpx


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, default=str) + "\n", encoding="utf-8")


def isolated(work):
    assert work.parent == Path(os.environ["TEMP"]).resolve() and work.name.startswith("cpatheval-phase16-")
    os.environ["DATABASE_URL"] = "sqlite:///" + str(work / "acceptance.db")


def observe(work):
    original = httpx.Client.__init__

    def request(req):
        if req.url.path.endswith("/chat/completions"):
            body = json.loads(req.content)
            context = json.loads(
                next(
                    m["content"] for m in body["messages"] if m["content"].startswith("当前学习上下文 JSON（仅数据）：")
                ).split("：", 1)[1]
            )
            req.extensions["tutor_context"] = context
            attempt = 2 if (work / "llm-request-summary.json").exists() else 1
            if attempt == 2 and (work / "llm-request-2-summary.json").exists():
                raise RuntimeError("Real call limit reached")
            req.extensions["attempt"] = attempt
            write(
                work / ("llm-request-summary.json" if attempt == 1 else "llm-request-2-summary.json"),
                {
                    "at": datetime.now(timezone.utc).isoformat(),
                    "host": req.url.host,
                    "model": body["model"],
                    "max_tokens": body["max_tokens"],
                    "response_format": body.get("response_format"),
                    "context_version": context["version"],
                    "context_fields": sorted(context),
                    "problem_id": context["problem"]["id"],
                    "user_id": context["user_id"],
                    "session_id": context["session_id"],
                    "code_chars": len(context["code"]["text"]),
                    "code_hash": context["code"]["sha256"],
                    "assessment": context["assessment"],
                    "knowledge": context["knowledge"],
                    "path": context["path"],
                    "prerequisites": context["prerequisites"],
                    "resource_ids": [r["id"] for r in context["resources"]],
                    "history_turns": len(context["history"]),
                },
            )

    def response(res):
        if res.request.url.path.endswith("/chat/completions"):
            res.read()
            data = res.json()
            from app.services.tutor_contract import TutorContext, validate_output, ContractViolation
            from pydantic import ValidationError

            validation = {"status": "NOT RUN"}
            try:
                output = validate_output(
                    data["choices"][0]["message"]["content"],
                    TutorContext.model_validate(req_context := res.request.extensions["tutor_context"]),
                )
                validation = {
                    "status": "PASS",
                    "output_status": output.status,
                    "hypotheses": len(output.hypotheses),
                    "context_version": req_context["version"],
                }
            except (ValueError, KeyError, IndexError) as exc:
                validation = {
                    "status": "FAIL",
                    "error_code": exc.code if isinstance(exc, ContractViolation) else "invalid_schema",
                }
                if isinstance(exc, ValidationError):
                    validation["issue_types"] = sorted({e["type"] for e in exc.errors(include_input=False)})
            write(
                work
                / (
                    "llm-response-summary.json"
                    if res.request.extensions["attempt"] == 1
                    else "llm-response-2-summary.json"
                ),
                {
                    "at": datetime.now(timezone.utc).isoformat(),
                    "http_status": res.status_code,
                    "usage": data.get("usage"),
                    "finish_reason": (data.get("choices") or [{}])[0].get("finish_reason"),
                    "independent_contract_validation": validation,
                },
            )

    def init(self, *args, **kwargs):
        hooks = kwargs.setdefault("event_hooks", {})
        hooks.setdefault("request", []).append(request)
        hooks.setdefault("response", []).append(response)
        return original(self, *args, **kwargs)

    httpx.Client.__init__ = init


def initialize(work):
    target = work / "acceptance.db"
    if target.exists():
        raise RuntimeError("Refusing to overwrite an existing acceptance DB")
    source_work = Path((work.parent / "cpatheval-phase15-location.txt").read_text().strip()).resolve()
    assert source_work.parent == work.parent and source_work.name.startswith("cpatheval-phase15-")
    source = source_work / "acceptance.db"
    with sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as db:
        names = {r[0] for r in db.execute("SELECT username FROM users")}
        assert names == {"p15-api", "p15-browser", "p15-graph"}
        with sqlite3.connect(target) as destination:
            db.backup(destination)
    shutil.copyfile(source_work / "test-credentials.json", work / "test-credentials.json")
    write(
        work / "fixture.json",
        {
            "source": "Phase 1.5 synthetic-only fixture copy",
            "users": sorted(names),
            "schema_created": False,
            "seed_imported": False,
        },
    )


def business_snapshot(work):
    with sqlite3.connect((work / "acceptance.db").as_uri() + "?mode=ro", uri=True) as db:
        return {
            table: db.execute("SELECT * FROM " + table + " ORDER BY id").fetchall()
            for table in ("learner_knowledge_states", "mastery_evidence", "learning_paths", "learning_path_items")
        }


def live_llm(work, *, retry=False):
    result_file = work / ("retry-live-result.json" if retry else "live-result.json")
    if (
        result_file.exists()
        or (work / ("llm-request-2-summary.json" if retry else "llm-request-summary.json")).exists()
    ):
        raise RuntimeError("Refusing to repeat a chargeable call")
    credentials = json.loads((work / "test-credentials.json").read_text(encoding="utf-8"))
    with httpx.Client(base_url="http://127.0.0.1:8016/api/v1", timeout=60) as client:
        login = client.post("/auth/login", json={"username": "p15-api", "password": credentials["password"]})
        login.raise_for_status()
        client.headers["Authorization"] = "Bearer " + login.json()["data"]["token"]
        # A new synthetic wrong program, processed by the real existing worker/Judge0.
        code = '#include <stdio.h>\nint main(void){int a,b;scanf("%d %d",&a,&b);printf("%d\\n",a-b);return 0;}\n/* phase16 */'
        if retry:
            previous = json.loads((work / "live-result.json").read_text(encoding="utf-8"))
            assert previous["status"] == "FAIL"
            sid = previous["submission_id"]
        else:
            submitted = client.post("/submissions", json={"problem_id": "p15-problem-a", "code": code})
            submitted.raise_for_status()
            sid = submitted.json()["data"]["id"]
        for _ in range(120):
            assessment = client.get("/submissions/" + sid).json()["data"]
            if assessment["status"] not in {"queued", "judging"}:
                break
            time.sleep(1)
        assert assessment["status"] == "wrong_answer" and assessment["judge_mode"] == "judge0"
        path = client.get("/learning/path").json()["data"]
        before = business_snapshot(work)
        response = client.post(
            "/chat",
            json={
                "context_version": "tutor-context.v1",
                "problem_id": "p15-problem-a",
                "current_code": code,
                "expected_path_id": path["id"],
                "expected_submission_id": sid,
                "hint_level": 1,
                "message": "请根据当前代码和真实评测证据给出可能的问题方向与下一步建议。不要把假设说成事实。",
            },
        )
        response.raise_for_status()
        result = response.json()["data"]
        saved = client.get("/chat/sessions/" + result["session_id"]).json()["data"]
        unchanged = before == business_snapshot(work)
        record = {
            "status": "PASS" if result["mode"] == "llm" and unchanged else "FAIL",
            "submission_id": sid,
            "judge_status": assessment["status"],
            "judge_mode": assessment["judge_mode"],
            "path_id": path["id"],
            "session_id": result["session_id"],
            "response": result,
            "business_state_unchanged_by_chat": unchanged,
            "saved_response_matches": saved[-1]["evidence"] == result["evidence"],
        }
        write(result_file, record)
        print(
            json.dumps(
                {
                    k: record[k]
                    for k in (
                        "status",
                        "submission_id",
                        "session_id",
                        "business_state_unchanged_by_chat",
                        "saved_response_matches",
                    )
                }
            )
        )


def graph(work):
    from app.config import get_settings
    from app.adapters.graph import Neo4jGraph, GraphUnavailable

    settings = get_settings()
    graph = Neo4jGraph(settings)
    dev = Path(__file__).resolve().parent / "cpatheval.db"
    # Production SQL graph catalog is explicitly read-only, never an application DB session.
    with sqlite3.connect(dev.as_uri() + "?mode=ro", uri=True) as sql:
        sql_nodes = {r[0] for r in sql.execute("SELECT id FROM graph_nodes")}
        knowledge = {r[0] for r in sql.execute("SELECT id FROM graph_nodes WHERE kind='KnowledgePoint'")}
        sql_edges = {tuple(r) for r in sql.execute("SELECT source,target,kind FROM graph_edges")}
        mapped_problems = sql.execute("SELECT count(*) FROM problem_knowledge_mappings").fetchone()[0]
        mapped_projects = sql.execute("SELECT count(*) FROM project_knowledge_mappings").fetchone()[0]
    record = {
        "at": datetime.now(timezone.utc).isoformat(),
        "uri": settings.neo4j_uri,
        "database": settings.neo4j_database or "user home (neo4j)",
        "graph_backend": settings.graph_backend,
        "planner_authority": "SQL",
        "sql_nodes": len(sql_nodes),
        "sql_knowledge": len(knowledge),
        "sql_edges": len(sql_edges),
        "sql_problem_mappings": mapped_problems,
        "sql_project_mappings": mapped_projects,
    }
    try:
        graph.driver.verify_connectivity()
        record["connection"] = "PASS"
        try:
            from neo4j import GraphDatabase

            with GraphDatabase.driver(settings.neo4j_uri, auth=None, connection_timeout=5) as anonymous:
                anonymous.verify_connectivity()
            record["anonymous_rejected"] = False
        except Exception as exc:
            record["anonymous_rejected"] = getattr(exc, "code", "") == "Neo.ClientError.Security.Unauthorized"
        with graph.driver.session(default_access_mode="READ", **graph.session_options) as session:
            neo_nodes = [r["id"] for r in session.run("MATCH(n:Entity) RETURN n.id AS id")]
            neo_edges = [
                tuple(r.values())
                for r in session.run(
                    "MATCH(a:Entity)-[r]->(b:Entity) RETURN a.id AS source,b.id AS target,type(r) AS kind"
                )
            ]
            record["label_counts"] = [
                dict(r) for r in session.run("MATCH(n) RETURN labels(n) AS labels,count(*) AS count")
            ]
            record["other_label_property_keys"] = [
                dict(r) for r in session.run("MATCH(n:EntityNode) RETURN keys(n) AS property_keys,count(*) AS count")
            ]
            known = sorted(knowledge)[:5]
            record["known_nodes"] = [
                dict(r)
                for r in session.run("MATCH(n:Entity) WHERE n.id IN $ids RETURN n.id AS id,n.name AS name", ids=known)
            ]
            record["same_ids_on_any_label"] = [
                dict(r)
                for r in session.run(
                    "MATCH(n) WHERE n.id IN $ids RETURN n.id AS id,labels(n) AS labels", ids=sorted(sql_nodes)
                )
            ]
            record["matching_uid_on_other_label"] = [
                dict(r)
                for r in session.run(
                    "MATCH(n:EntityNode) WHERE n.uid IN $ids RETURN n.uid AS id", ids=sorted(sql_nodes)
                )
            ]
            record["relationship_type_counts"] = [
                dict(r) for r in session.run("MATCH()-[r]->() RETURN type(r) AS kind,count(*) AS count")
            ]
            record["prerequisites"] = [
                dict(r)
                for r in session.run(
                    "MATCH(a:Entity)-[:PREREQUISITE_OF]->(b:Entity) RETURN a.id AS source,b.id AS target"
                )
            ]
            record["problem_project_edges"] = [
                dict(r)
                for r in session.run(
                    "MATCH(a:Entity)-[r:TESTS|COVERS]->(b:Entity) RETURN a.id AS source,b.id AS target,type(r) AS kind"
                )
            ]
            record["multihop"] = [
                dict(r)
                for r in session.run(
                    "MATCH p=(a:Entity)-[:PREREQUISITE_OF*2..4]->(b:Entity) RETURN [n IN nodes(p)|n.id] AS ids LIMIT 5"
                )
            ]
        present = {n for n in neo_nodes if n is not None}
        record.update(
            neo_entity_count=len(neo_nodes),
            neo_missing_stable_ids=neo_nodes.count(None),
            missing_sql_ids=sorted(sql_nodes - present),
            missing_sql_edges=sorted(sql_edges - set(neo_edges)),
            duplicate_node_ids=len([n for n in neo_nodes if n is not None]) - len(present),
            duplicate_relations=len(neo_edges) - len(set(neo_edges)),
            consistency="PASS" if sql_nodes <= present and sql_edges <= set(neo_edges) else "FAIL",
        )
        try:
            graph.query(known)
            record["project_adapter_query"] = "PASS"
        except GraphUnavailable:
            record["project_adapter_query"] = "FAIL: CPathEval projection missing; no SQL fallback"
    except Exception as exc:
        record.update(connection="FAIL", error_type=type(exc).__name__, error_code=getattr(exc, "code", None))
    finally:
        graph.close()
    write(work / "graph-result.json", record)
    print(
        json.dumps(
            {
                k: record[k]
                for k in (
                    "connection",
                    "consistency",
                    "neo_entity_count",
                    "neo_missing_stable_ids",
                    "anonymous_rejected",
                )
                if k in record
            }
        )
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["initialize", "api", "worker", "live-llm", "retry-llm", "graph"])
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--approved-one-llm-call", action="store_true")
    args = parser.parse_args()
    work = args.work.resolve()
    isolated(work)
    logging.getLogger("neo4j").setLevel(logging.ERROR)
    if args.command == "initialize":
        initialize(work)
    elif args.command == "api":
        observe(work)
        import uvicorn

        uvicorn.run("app.main:app", host="127.0.0.1", port=8016, access_log=False)
    elif args.command == "worker":
        runpy.run_module("app.worker", run_name="__main__")
    elif args.command == "graph":
        graph(work)
    elif args.command in {"live-llm", "retry-llm"}:
        if not args.approved_one_llm_call:
            raise RuntimeError("Explicit real-call flag required")
        live_llm(work, retry=args.command == "retry-llm")


if __name__ == "__main__":
    main()
