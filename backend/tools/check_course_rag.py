"""Explicit live smoke test using synthetic data in a disposable DB; never seed or touch the developer DB.

Run from backend: python -m tools.check_course_rag --live [--with-judge]
External embeddings and chat calls can incur configured provider charges.
"""

import argparse
import json
import os
from pathlib import Path
import tempfile
import time
from urllib.parse import urlsplit


def run(with_judge=False):
    with tempfile.TemporaryDirectory(prefix="cpatheval-rag-live-") as directory:
        os.environ["DATABASE_URL"] = "sqlite:///" + str(Path(directory) / "live.db")
        # Import only after isolating the global engine and settings.
        import httpx
        from fastapi.testclient import TestClient
        from sqlalchemy import func, select
        from app.config import get_settings
        from app.db import Base, SessionLocal, engine
        from app.main import app
        from app.models import (
            ChatMessage,
            Classroom,
            Course,
            CourseDocument,
            DocumentChunk,
            Enrollment,
            GraphEdge,
            GraphNode,
            MasteryEvidence,
            Problem,
            ProblemKnowledge,
            Resource,
            TestCase,
            User,
        )
        from app.security import hash_password

        settings = get_settings()
        if (
            not settings.embedding_api_key
            or not settings.llm_base_url
            or not settings.llm_model
            or not settings.llm_api_key
        ):
            print(json.dumps({"status": "BLOCKED", "reason": "需要已配置的 Embedding 和 LLM 服务"}, ensure_ascii=False))
            return 2
        Base.metadata.create_all(engine)
        password = "Isolated-RAG-Smoke-Only!"
        with SessionLocal() as db:
            db.add(Course(id="rag-course", title="RAG 功能自测课程", description="人工自测资料，不是正式教材"))
            for name, role in [("rag-teacher", "teacher"), ("rag-student", "student")]:
                db.add(
                    User(id=name, username=name, display_name=name, role=role, password_hash=hash_password(password))
                )
            db.add_all(
                [
                    GraphNode(id=k, kind="KnowledgePoint", name=n, description="隔离功能自测", chapter="输入输出")
                    for k, n in [("rag-io", "整数输入输出"), ("rag-combined", "输入输出综合应用")]
                ]
            )
            db.flush()
            db.add(Classroom(id="rag-class", title="自测班级", teacher_id="rag-teacher", course_id="rag-course"))
            db.flush()
            db.add(Enrollment(user_id="rag-student", class_id="rag-class"))
            db.add(GraphEdge(source="rag-io", target="rag-combined", kind="PREREQUISITE_OF"))
            db.add(
                Resource(
                    knowledge_id="rag-io",
                    title="自测复习卡",
                    content="输入整数后输出两倍值。",
                    source_type="manual_test",
                    is_demo=True,
                )
            )
            for id, kid, difficulty in [("rag-problem", "rag-io", 1), ("rag-next", "rag-combined", 2)]:
                db.add(
                    Problem(
                        id=id,
                        course_id="rag-course",
                        title="读取整数并输出两倍值",
                        description="读取一个整数 n，输出 n 的两倍。",
                        input_description="一个整数",
                        output_description="两倍值",
                        starter_code="int main(void){return 0;}",
                        difficulty=difficulty,
                    )
                )
                db.flush()
                db.add(ProblemKnowledge(problem_id=id, knowledge_id=kid))
                for i in (1, 2, 3):
                    db.add(
                        TestCase(
                            problem_id=id,
                            stdin=f"{i}\n",
                            expected_output=f"{i * 2}\n",
                            hidden=i != 1,
                            knowledge_ids=[kid],
                        )
                    )
            db.commit()
        calls = []
        original_post = httpx.post

        def tracked_post(url, **kwargs):
            started = time.monotonic()
            try:
                response = original_post(url, **kwargs)
                calls.append(
                    {
                        "host": urlsplit(url).hostname,
                        "path": urlsplit(url).path,
                        "http_status": response.status_code,
                        "seconds": round(time.monotonic() - started, 2),
                    }
                )
                return response
            except httpx.HTTPError:
                calls.append({"host": urlsplit(url).hostname, "status": "NETWORK_ERROR"})
                raise

        httpx.post = tracked_post
        try:
            with TestClient(app) as client:

                def value(response):
                    if response.status_code >= 400:
                        raise RuntimeError(
                            f"本地 API HTTP {response.status_code}: {response.json().get('error', {}).get('message')}"
                        )
                    return response.json()["data"]

                def login(name):
                    return {
                        "Authorization": "Bearer "
                        + value(client.post("/api/v1/auth/login", json={"username": name, "password": password}))[
                            "token"
                        ]
                    }

                teacher, student = login("rag-teacher"), login("rag-student")
                text = (
                    "# 整数输入输出\n本资料是人工编写的功能自测样例，非正式教材。\n"
                    "使用 scanf 读取整数时，%d 对应 int 类型变量，读取目标需要使用地址运算符 &。\n"
                    "使用 printf 输出整数时，%d 对应整数值；输出两倍值应先计算 n * 2。\n"
                    "排查时先对照题目要求、输入变量与实际计算表达式，再比较公开样例的输出。\n"
                )
                doc = value(
                    client.post(
                        "/api/v1/teacher/materials",
                        headers=teacher,
                        data={"course_id": "rag-course", "knowledge_ids": '["rag-io"]'},
                        files={"file": ("RAG功能自测讲义.txt", text.encode(), "text/plain")},
                    )
                )
                value(client.post(f"/api/v1/teacher/materials/{doc['id']}/index", headers=teacher))
                value(
                    client.put(
                        f"/api/v1/teacher/materials/{doc['id']}",
                        headers=teacher,
                        json={"published": True, "knowledge_ids": ["rag-io"]},
                    )
                )
                initial = value(client.post("/api/v1/learning/path", headers=student, json={"goals": ["rag-combined"]}))
                wrong = None
                if with_judge:
                    from app.adapters.judge0 import Judge0
                    from app.services.judging import process_one

                    judge = Judge0(settings)
                    code = '#include <stdio.h>\nint main(void){int n;scanf("%d",&n);printf("%d\\n",n);return 0;}\n'
                    submission = value(
                        client.post(
                            "/api/v1/submissions", headers=student, json={"problem_id": "rag-problem", "code": code}
                        )
                    )
                    process_one(SessionLocal, judge)
                    wrong = value(client.get(f"/api/v1/submissions/{submission['id']}", headers=student))
                    if wrong["status"] != "wrong_answer" or wrong["judge_mode"] != "judge0":
                        raise RuntimeError("真实 Judge0 未得到预期逻辑错误结果")
                    print(
                        json.dumps({"judge": "PASS", "submission_id": wrong["id"], "status": wrong["status"]}),
                        flush=True,
                    )
                reply = value(
                    client.post(
                        "/api/v1/chat",
                        headers=student,
                        json={
                            "problem_id": "rag-problem",
                            "message": "请依据课程讲义提示我 scanf 和 printf 的类型与地址应如何核对，并引用课程原文。不要给完整代码。",
                            "hint_level": 2,
                        },
                    )
                )
                if reply["mode"] != "llm" or not reply["evidence"]["course_citations"]:
                    print(
                        json.dumps(
                            {
                                "status": "FAIL",
                                "mode": reply["mode"],
                                "model_error": reply["evidence"]["model_error"],
                                "retrieval_status": reply["evidence"]["course_materials"]["status"],
                                "calls": calls,
                            },
                            ensure_ascii=False,
                        )
                    )
                    return 1
                for source in reply["evidence"]["course_citations"]:
                    assert source["document_name"] == "RAG功能自测讲义.txt" and source["quote"] in text
                history = value(client.get(f"/api/v1/chat/sessions/{reply['session_id']}", headers=student))
                assert history[-1]["evidence"]["course_citations"] == reply["evidence"]["course_citations"]
                path_before_correct = value(client.get("/api/v1/learning/path", headers=student))
                correct = None
                if with_judge:
                    code = '#include <stdio.h>\nint main(void){int n;scanf("%d",&n);printf("%d\\n",n*2);return 0;}\n'
                    submission = value(
                        client.post(
                            "/api/v1/submissions", headers=student, json={"problem_id": "rag-problem", "code": code}
                        )
                    )
                    process_one(SessionLocal, judge)
                    correct = value(client.get(f"/api/v1/submissions/{submission['id']}", headers=student))
                    if correct["status"] != "accepted":
                        raise RuntimeError("真实 Judge0 未得到预期通过结果")
                    judge.client.close()
                final = value(client.get("/api/v1/learning/path", headers=student))
                with SessionLocal() as db:
                    print(
                        json.dumps(
                            {
                                "status": "PASS",
                                "database": "disposable SQLite only",
                                "embedding_model": settings.embedding_model,
                                "documents": db.scalar(select(func.count()).select_from(CourseDocument)),
                                "chunks": db.scalar(select(func.count()).select_from(DocumentChunk)),
                                "saved_chat_messages": db.scalar(select(func.count()).select_from(ChatMessage)),
                                "citations": len(reply["evidence"]["course_citations"]),
                                "mode": reply["mode"],
                                "mastery_evidence": db.scalar(select(func.count()).select_from(MasteryEvidence)),
                                "initial_path_id": initial["id"],
                                "before_correct_path_id": path_before_correct["id"],
                                "final_path_id": final["id"],
                                "wrong_submission_id": wrong["id"] if wrong else None,
                                "correct_submission_id": correct["id"] if correct else None,
                                "calls": calls,
                            },
                            ensure_ascii=False,
                        ),
                        flush=True,
                    )
        finally:
            httpx.post = original_post
            engine.dispose()
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True)
    parser.add_argument("--with-judge", action="store_true")
    args = parser.parse_args()
    raise SystemExit(run(args.with_judge))
