"""Build the explicitly approved, isolated real-service C course, one resumable phase at a time.

No application dependency overrides, fake vectors, fake Judge or seeded mastery.
Only account provisioning/enrolment use SQL because no such API exists.
The 'extract' and 'generate' phases stop before teacher review. Inspect their JSON
artifacts, then explicitly run the matching review phase. Existing files outside
this marked output directory are never written.
"""

import argparse
from copy import deepcopy
import hashlib
import json
import logging
import os
from pathlib import Path
import secrets
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from tools.stage2_demo_content import COURSE, ORIGIN, TOPICS, materials  # noqa: E402
from tools.stage2_demo_runtime import install, save  # noqa: E402


class Demo:
    def __init__(self, directory):
        self.directory = directory.resolve()
        if (not self.directory.is_relative_to(ROOT / "outputs") or self.directory == ROOT / "outputs"
                or self.directory.is_symlink()):
            raise ValueError("请选择 outputs 下的独立真实目录")
        self.marker = self.directory / "stage2-demo.private.json"
        if self.directory.exists() and not self.marker.exists():
            raise ValueError("已有目录没有 Stage 2 标记，拒绝覆盖")
        self.directory.mkdir(parents=True, exist_ok=True)
        database = self.directory / "demo.db"
        if database.is_symlink() or (database.exists() and database.stat().st_nlink > 1):
            raise ValueError("不允许数据库链接")
        if self.marker.exists():
            self.state = json.loads(self.marker.read_text(encoding="utf-8"))
            if self.state.get("kind") != "cpatheval-stage2.v1" or self.state.get("database") != str(database):
                raise ValueError("隔离标记不匹配")
        else:
            self.state = dict(kind="cpatheval-stage2.v1", database=str(database), course_id=COURSE,
                              accounts=[dict(username=name, password=secrets.token_urlsafe(15), role=role)
                                        for name, role in [("stage2-teacher", "teacher"),
                                                           ("stage2-student1", "student"),
                                                           ("stage2-student2", "student")]],
                              documents=[], extraction=[], problems=[], lessons=[])
            self.persist()
        os.chdir(ROOT / "backend")
        os.environ.update(DATABASE_URL="sqlite:///" + database.as_posix(), GRAPH_BACKEND="sql",
                          LLM_MODEL="deepseek-flash", PYTHONDONTWRITEBYTECODE="1")
        from app.config import get_settings
        get_settings.cache_clear()
        self.settings = get_settings()
        self.ledger = install(self.directory, self.settings)
        from alembic import command
        from alembic.config import Config
        config = Config(str(ROOT / "backend" / "alembic.ini"))
        config.set_main_option("script_location", str(ROOT / "backend" / "alembic"))
        command.upgrade(config, "head")
        from app.db import SessionLocal
        from app.models import User
        from app.security import hash_password
        with SessionLocal() as db:
            for account in self.state["accounts"]:
                if not db.get(User, account["username"]):
                    db.add(User(id=account["username"], username=account["username"], role=account["role"],
                                display_name="演示教师" if account["role"] == "teacher" else account["username"],
                                password_hash=hash_password(account["password"])))
            db.commit()
        from fastapi.testclient import TestClient
        from app.main import app
        logging.getLogger("alembic").setLevel(logging.WARNING)
        self.client = TestClient(app, raise_server_exceptions=False)
        self.tokens = {}
        self.audit = []
        self.audit_path = self.directory / "api-checks.jsonl"
        for account in self.state["accounts"]:
            data = self.api("POST", "/auth/login", auth=None,
                            json={k: account[k] for k in ("username", "password")})
            self.tokens[account["username"]] = data["token"]

    def persist(self):
        save(self.marker, self.state)

    def api(self, method, path, *, auth="stage2-teacher", **kwargs):
        headers = {"Authorization": "Bearer " + self.tokens[auth]} if auth else {}
        response = self.client.request(method, "/api/v1" + path, headers=headers, **kwargs)
        data = response.json()
        record = dict(method=method, path=path, actor=auth, status=response.status_code,
                      error=data.get("error"))
        with self.audit_path.open("a", encoding="utf-8", newline="\n") as out:
            out.write(json.dumps(record, ensure_ascii=False) + "\n")
        if response.status_code >= 400:
            raise RuntimeError(json.dumps(record, ensure_ascii=False))
        return data["data"]

    def prepare(self):
        self.api("POST", "/teacher/course-management", json=dict(
            id=COURSE, title="C 语言程序设计 · 真实链路演示课",
            description="隔离演示：6章6节，教师自编资料与练习；知识候选、正文经真实AI生成并由演示教师审核。学生由自动化脚本模拟操作，成绩仅来自真实Judge0。"))
        from app.db import SessionLocal
        from app.models import Classroom, Enrollment
        from sqlalchemy import select
        with SessionLocal() as db:
            classroom = db.scalar(select(Classroom).where(Classroom.course_id == COURSE))
            for account in self.state["accounts"][1:]:
                if not db.scalar(select(Enrollment).where(Enrollment.user_id == account["username"],
                                                          Enrollment.class_id == classroom.id)):
                    db.add(Enrollment(user_id=account["username"], class_id=classroom.id))
            db.commit()
        folder = self.directory / "materials"
        folder.mkdir(exist_ok=True)
        for name, text in materials().items():
            path = folder / name
            if path.exists() and path.read_text(encoding="utf-8") != text:
                raise ValueError("已存在资料与本次输入不同，拒绝覆盖")
            if not path.exists():
                path.write_text(text, encoding="utf-8", newline="\n")
            doc = self.api("POST", "/teacher/materials", data={"course_id": COURSE},
                           files={"file": (name, text.encode(), "text/markdown")})
            if doc["status"] != "indexed":
                doc = self.api("POST", f"/teacher/materials/{doc['id']}/index")
            if not doc["published"]:
                doc = self.api("PUT", f"/teacher/materials/{doc['id']}", json=dict(published=True))
            entry = dict(id=doc["id"], filename=name, content_revision=doc["content_revision"])
            if not any(d["id"] == doc["id"] for d in self.state["documents"]):
                self.state["documents"].append(entry)
                self.persist()
        from app.adapters.judge0 import Judge0
        judge = Judge0(self.settings)
        try:
            self.state["judge_runtime"] = judge.ensure_c()
        finally:
            judge.close()
        self.persist()
        print(json.dumps(dict(phase="prepare", documents=len(self.state["documents"]),
                              runtime=self.state["judge_runtime"]), ensure_ascii=False), flush=True)

    def head(self):
        course = next(c for c in self.api("GET", "/teacher/curriculum/courses") if c["id"] == COURSE)
        return course["published_id"]

    def edition(self, edition_id):
        return self.api("GET", f"/teacher/course-editions/{edition_id}")

    def publish(self, edition):
        base = f"/teacher/course-editions/{edition['id']}"
        if edition["status"] == "draft":
            edition = self.api("POST", base + "/submit", json=dict(revision=edition["revision"]))
        if edition["status"] == "in_review":
            edition = self.api("POST", base + "/review", json=dict(
                revision=edition["revision"], approved=True,
                reason="演示教师审核：已核对原文引用、必要依赖方向、手工来源及AI来源；不存在伪造成绩。"))
        if edition["status"] == "approved":
            edition = self.api("POST", base + "/publish", json=dict(revision=edition["revision"]))
        return edition

    def selection(self, index):
        doc = self.state["documents"][1 + index // 2]
        chunks = self.api("GET", f"/teacher/materials/{doc['id']}/curriculum-chunks")
        ids = [c["id"] for c in chunks["chunks"] if TOPICS[index][0] in c["chapter"]]
        if not ids:
            raise ValueError("未找到章节原文")
        return dict(document_id=doc["id"], document_revision=doc["content_revision"], chunk_ids=ids)

    def extract(self, index):
        if any(x["index"] == index for x in self.state["extraction"]):
            print("已存在抽取候选，不重复调用", flush=True)
            return
        selected = self.selection(index)
        doc_id = selected.pop("document_id")
        edition = self.api("POST", f"/teacher/materials/{doc_id}/extract-curriculum", json=dict(
            **selected, expected_edition_id=self.head(), intent="concepts"))
        save(self.directory / f"extraction-{index + 1}.json", edition)
        self.state["extraction"].append(dict(index=index, edition_id=edition["id"], reviewed=False))
        self.persist()
        trace = edition["curriculum"]["extraction"]
        print(json.dumps(dict(phase="extract", index=index, edition=edition["id"],
                              nodes=[dict(id=n["node_id"], name=n["name"], kind=n["kind"],
                                          quote=n["source"]["quote"]) for n in trace["nodes"]],
                              relations=trace["relations"]), ensure_ascii=False), flush=True)

    def review(self, index):
        entry = next(x for x in self.state["extraction"] if x["index"] == index)
        if entry["reviewed"]:
            print("该批已经审核发布，不重复写入", flush=True)
            return
        edition = self.edition(entry["edition_id"])
        trace = edition["curriculum"]["extraction"]
        if any(n["resolution"] == "pending" for n in trace["nodes"]):
            edition = self.api("POST", f"/teacher/course-editions/{edition['id']}/resolve-candidates", json=dict(
                revision=edition["revision"], nodes=[dict(node_id=n["node_id"], action="keep") for n in trace["nodes"]],
                relations=[dict(relation_id=r["id"], action="keep") for r in trace["relations"]]))
        # A manual, clearly attributed canonical six-section outline. AI knowledge IDs,
        # exact quotations and extraction traces remain intact; no invented AI nodes.
        data = deepcopy(edition["curriculum"])
        original_ids = {n["node_id"] for n in trace["nodes"]}
        kids = [n["id"] for n in data["nodes"] if n["id"] in original_ids and n["kind"] == "KnowledgePoint"]
        data["nodes"] = [n for n in data["nodes"] if n["id"] not in original_ids or n["kind"] == "KnowledgePoint"]
        for i, topic in enumerate(TOPICS):
            for kind, node_id, parent in [("Chapter", f"s2-ch-{i+1}", COURSE),
                                          ("Section", f"s2-sec-{i+1}", f"s2-ch-{i+1}")]:
                if not any(n["id"] == node_id for n in data["nodes"]):
                    data["nodes"].append(dict(id=node_id, kind=kind, name=topic[0], description="教师手工编排目录；" + ORIGIN,
                                               parent_id=parent, position=i, knowledge_type="概念", is_demo=True,
                                               source=dict(kind="manual", locator="教师手工编排目录")))
        for node in data["nodes"]:
            if node["id"] in kids:
                node.update(parent_id=f"s2-sec-{index+1}", is_demo=True)
        # Only reviewed, real indexed materials are made student visible.
        for resource in data["resources"]:
            if resource["kind"] == "document":
                resource["visibility"] = "student"
        edition = self.api("PUT", f"/teacher/course-editions/{edition['id']}", json=dict(
            revision=edition["revision"], curriculum=data))
        edition = self.publish(edition)
        entry.update(reviewed=True, knowledge_ids=kids)
        self.persist()
        print(json.dumps(dict(phase="review", index=index, status=edition["status"], knowledge=len(kids)),
                         ensure_ascii=False), flush=True)

    def integrity(self):
        with sqlite3.connect(self.state["database"]) as db:
            assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
            assert not db.execute("PRAGMA foreign_key_check").fetchall()
            print(json.dumps(dict(database_version=db.execute("select version_num from alembic_version").fetchone()[0],
                                  charged_upper_cny=self.ledger["charged_upper_cny"])), flush=True)

    def knowledge(self, section):
        return next(x["knowledge_ids"] for x in self.state["extraction"] if x["index"] == section and x["reviewed"])

    def problems(self):
        from tools.stage2_demo_content import EXERCISES, problem_content
        for index, exercise in enumerate(EXERCISES):
            if any(p["index"] == index for p in self.state["problems"]):
                continue
            draft = self.api("POST", "/teacher/problem-drafts", json=dict(
                course_id=COURSE, request_id=f"s2-problem-{index+1:02}"))
            path = f"/teacher/problem-drafts/{draft['id']}"
            if draft["status"] == "draft" and draft["revision"] == 0:
                draft = self.api("PUT", path, json=dict(revision=0,
                    content=problem_content(index, self.knowledge(exercise[0]))))
            if draft["status"] != "published":
                validation = self.api("POST", path + "/validate", json=dict(
                    revision=draft["revision"], request_id=f"s2-validate-{index+1:02}-r{draft['revision']}"))
                validation = self.api("GET", path + f"/validations/{validation['id']}")
                # Never persist or print private cases/reference output in acceptance logs.
                summary = {k: validation[k] for k in ("id", "status")}
                save(self.directory / f"problem-validation-{index+1:02}.json", summary)
                if validation["status"] != "passed":
                    raise RuntimeError(f"题目 {index+1} 真实 Judge0 校验未通过：{validation['status']}")
                draft = self.api("GET", path)
                published = self.api("POST", path + "/publish", json=dict(
                    revision=draft["revision"], validation_id=validation["id"]))
                problem_id = published["problem_id"]
            else:
                problem_id = draft["published_problem_id"]
            self.state["problems"].append(dict(index=index, section=exercise[0], title=exercise[1],
                                                draft_id=draft["id"], problem_id=problem_id))
            self.persist()
            print(json.dumps(dict(phase="problem", number=index+1, title=exercise[1], judge0="passed"),
                             ensure_ascii=False), flush=True)
        # One resumable resource-binding publication, no duplicate editions on repeat.
        if not self.state.get("problems_bound"):
            if not self.state.get("binding_edition"):
                edition = self.api("POST", f"/teacher/courses/{COURSE}/editions", json=dict(expected_edition_id=self.head()))
                self.state["binding_edition"] = edition["id"]
                self.persist()
            edition = self.edition(self.state["binding_edition"])
            if edition["status"] == "draft":
                data = deepcopy(edition["curriculum"])
                for problem in self.state["problems"]:
                    if not any(r["kind"] == "problem" and r["target_id"] == problem["problem_id"] for r in data["resources"]):
                        data["resources"].append(dict(kind="problem", target_id=problem["problem_id"],
                            knowledge_ids=self.knowledge(problem["section"]), visibility="student",
                            source=dict(kind="manual", locator="教师自编演示练习，已通过真实Judge0参考解验证")))
                # Include the manual outline, a fourth real uploaded/indexed document.
                outline = self.state["documents"][0]
                if not any(r["kind"] == "document" and r["target_id"] == outline["id"] for r in data["resources"]):
                    data["resources"].append(dict(kind="document", target_id=outline["id"],
                        knowledge_ids=[k for e in self.state["extraction"] for k in e["knowledge_ids"]],
                        visibility="student", source=dict(kind="manual", locator="教师手工关联课程大纲")))
                edition = self.api("PUT", f"/teacher/course-editions/{edition['id']}", json=dict(
                    revision=edition["revision"], curriculum=data))
            self.publish(edition)
            self.state["problems_bound"] = True
            self.persist()

    def generate(self, index):
        if any(x["index"] == index for x in self.state["lessons"]):
            print("已存在正文提案，不重复调用", flush=True)
            return
        if not self.state.get("lesson_edition"):
            edition = self.api("POST", f"/teacher/courses/{COURSE}/editions", json=dict(expected_edition_id=self.head()))
            self.state["lesson_edition"] = edition["id"]
            self.persist()
        edition = self.edition(self.state["lesson_edition"])
        section = f"s2-sec-{index+1}"
        refs = [dict(kind="problem", target_id=p["problem_id"]) for p in self.state["problems"] if p["section"] == index]
        refs.append(dict(kind="document", target_id=self.state["documents"][1 + index // 2]["id"]))
        edition = self.api("POST", f"/teacher/course-editions/{edition['id']}/sections/{section}/generate-lesson", json=dict(
            revision=edition["revision"], expected_edition_id=edition["base_id"], request_id=f"s2-lesson-{index+1}",
            materials=[self.selection(index)], knowledge_ids=self.knowledge(index), resource_refs=refs,
            teaching_focus="本科入门课，严格输出合同。仅5块：objective/explanation/code/pitfall/check各一块。正文简洁，每项100字以内，C示例15行内。citations最多3条，必须逐字摘自资料。所有转述及缩短原文使用textbook_based，禁止使用textbook_quote（去掉原文标签也属于转述）。补充代码用ai_supplement。必须关联全部3道授权练习和本节资料。不要声称代码已评测，不编造成绩。"))
        lesson = next(x for x in edition["curriculum"]["lessons"] if x["section_id"] == section)
        generation = lesson["generations"][-1]
        save(self.directory / f"lesson-proposal-{index+1}.json", generation)
        self.state["lessons"].append(dict(index=index, generation_id=generation["id"], reviewed=False))
        self.persist()
        print(json.dumps(generation["candidate"], ensure_ascii=False), flush=True)

    def adopt(self, index):
        entry = next(x for x in self.state["lessons"] if x["index"] == index)
        if entry["reviewed"]:
            print("已采纳正文，不重复写入", flush=True)
            return
        edition = self.edition(self.state["lesson_edition"])
        section = f"s2-sec-{index+1}"
        self.api("POST", f"/teacher/course-editions/{edition['id']}/sections/{section}/lesson-generations/{entry['generation_id']}/resolve", json=dict(
            revision=edition["revision"], action="adopt",
            reason="演示教师已核对五类正文、原文逐字引用、C语法与3道练习映射。示例仅阅读未执行；正式题参考解另有真实Judge0记录。"))
        entry["reviewed"] = True
        self.persist()
        print(f"第{index+1}节已由演示教师采纳", flush=True)

    def publish_lessons(self):
        if len(self.state["lessons"]) != 6 or not all(x["reviewed"] for x in self.state["lessons"]):
            raise ValueError("请先逐节生成、检查并采纳全部6节正文")
        edition = self.publish(self.edition(self.state["lesson_edition"]))
        self.state["published_edition"] = edition["id"]
        self.persist()
        print(json.dumps(dict(phase="publish_lessons", status=edition["status"], edition=edition["id"])), flush=True)

    def repair_intro(self):
        """Explicit teacher correction; original AI generation remains immutable."""
        if self.state.get("intro_zero_guard"):
            return
        edition = self.edition(self.state["lesson_edition"])
        lesson = next(x for x in edition["curriculum"]["lessons"] if x["section_id"] == "s2-sec-1")
        content = {k: deepcopy(lesson[k]) for k in
                   ("title", "knowledge_ids", "relation_refs", "citations", "blocks", "resource_links")}
        for block in content["blocks"]:
            if block["type"] == "code":
                block.pop("execution_status", None)
                block["code"] = dict(origin="teacher", citation_ids=[], note="教师修订AI示例：加入输入检查和除零保护，未运行。", text=(
                    '#include <stdio.h>\nint main(void) {\n    int a, b;\n'
                    '    if (scanf("%d %d", &a, &b) != 2) return 1;\n'
                    '    printf("%d\\n", a + b);\n    printf("%d\\n", a * b);\n'
                    '    if (b != 0) printf("%d %d\\n", a / b, a % b);\n'
                    '    else puts("除数不能为0");\n    return 0;\n}\n'))
                block["explanation"] = dict(origin="teacher", citation_ids=[], note="教师修订说明", text=(
                    "输入须为两个绝对值不超过1000的整数。先检查输入成功；只在除数非零时计算商和余数。示例未执行，不能作为评测结果。"))
        self.api("PUT", f"/teacher/course-editions/{edition['id']}/sections/s2-sec-1/lesson", json=dict(
            revision=edition["revision"], content_revision=lesson["content_revision"],
            reason="教师人工审核发现AI补充示例未检查除数为零；增加保护并明确标记teacher，保留原始AI提案。", content=content))
        self.state["intro_zero_guard"] = True
        self.persist()

    def review_sources(self):
        """Teacher adds the exact explanatory paragraph behind the AI paraphrases."""
        self.state.setdefault("source_reviews", [])
        for index in range(6):
            if index in self.state["source_reviews"]:
                continue
            edition = self.edition(self.state["lesson_edition"])
            lesson = next(x for x in edition["curriculum"]["lessons"] if x["section_id"] == f"s2-sec-{index+1}")
            content = {k: deepcopy(lesson[k]) for k in
                       ("title", "knowledge_ids", "relation_refs", "citations", "blocks", "resource_links")}
            doc = self.state["documents"][1 + index // 2]
            chunks = self.api("GET", f"/teacher/materials/{doc['id']}/curriculum-chunks")
            quote = TOPICS[index][2]
            chunk = next(c for c in chunks["chunks"] if quote in c["content"])
            start = chunk["content"].index(quote)
            citation_id = f"s2-teacher-source-{index+1}"
            content["citations"].append(dict(id=citation_id, source=dict(
                kind="document", reference_id=doc["id"], revision=doc["content_revision"],
                locator=chunk["locator"], quote=quote, chunk_id=chunk["id"], char_start=start, char_end=start+len(quote))))
            for block in content["blocks"]:
                block.pop("execution_status", None)
                for name in ("body", "code", "explanation", "mistake", "correction", "counterexample", "prompt"):
                    text = block.get(name)
                    if isinstance(text, dict) and text.get("origin") == "textbook_based":
                        text["citation_ids"] = list(dict.fromkeys([*text["citation_ids"], citation_id]))
            self.api("PUT", f"/teacher/course-editions/{edition['id']}/sections/s2-sec-{index+1}/lesson", json=dict(
                revision=edition["revision"], content_revision=lesson["content_revision"], content=content,
                reason="教师人工核对AI转述：补充同节的完整讲解原文引用，使算法说明、边界与代码来源可追溯；保留AI文本与原始提案。"))
            self.state["source_reviews"].append(index)
            self.persist()

    def students(self):
        """Simulate two named demo learners; all observations come from real APIs."""
        from app.adapters.judge0 import Judge0
        from app.db import SessionLocal
        from app.services.judging import process_one
        from tools.stage2_demo_content import problem_content
        self.state.setdefault("student_checks", {})
        edition_id = self.state["published_edition"]
        for number in (1, 2):
            user = f"stage2-student{number}"
            done = self.state["student_checks"].setdefault(user, {})
            structure = self.api("GET", f"/courses/{COURSE}/structure", auth=user)
            assert structure["edition_id"] == edition_id
            graph = self.api("GET", "/graph", auth=user)
            save(self.directory / f"student{number}-graph.json", graph)
            before = self.api("GET", "/learning/report", auth=user)
            lessons = []
            for index in range(6):
                lesson = self.api("GET", f"/courses/{COURSE}/sections/s2-sec-{index+1}/lesson", auth=user)
                assert lesson["availability"] == "available" and len(lesson["lesson"]["blocks"]) >= 5
                lessons.append(lesson)
                if not done.get("reading"):
                    position = self.api("GET", f"/courses/{COURSE}/learning", auth=user)
                    blocks = lesson["lesson"]["blocks"]
                    self.api("PUT", f"/courses/{COURSE}/learning-position", auth=user, json=dict(
                        version="course-position-write.v1", edition_id=edition_id,
                        revision=position["progress_revision"], write_id=f"s2-read-{number}-{index+1}",
                        section_id=lesson["section_id"], content_revision=lesson["content_revision"],
                        block_id=blocks[-1]["id"], offset_ratio=1.0,
                        read_block_ids=[b["id"] for b in blocks]))
            after = self.api("GET", "/learning/report", auth=user)
            assert before["states"] == after["states"], "阅读不得改变掌握度"
            done["reading"] = True
            self.persist()
            if not done.get("chat"):
                selected = lessons[0 if number == 1 else 3]
                block = next(b for b in selected["lesson"]["blocks"] if b["type"] == "explanation")
                question = ("依据本节教材，scanf 读取 int 变量时为什么要传入变量地址？请引用一条教材原文。" if number == 1 else
                            "依据本节教材，为什么数组最大值不能固定初始化为零？请引用一条教材原文。")
                chat = self.api("POST", "/chat", auth=user, json=dict(message=question, hint_level=3,
                    lesson_context={k: selected[k] for k in ("course_id", "edition_id", "section_id", "content_revision")}
                    | dict(block_id=block["id"])))
                save(self.directory / f"student{number}-tutor.json", chat)
                if chat["mode"] != "llm" or not chat["evidence"]["course_citations"]:
                    raise RuntimeError(f"{user} 学伴没有通过真实模型与引用验收，请检查保存的响应")
                done["chat"] = chat["session_id"]
                self.persist()
            # The second learner first makes a common max=0 mistake, then corrects it.
            exercise_index = 0 if number == 1 else 10
            problem = next(p for p in self.state["problems"] if p["index"] == exercise_index)
            correct = problem_content(exercise_index, self.knowledge(problem["section"]))["reference_code"]
            programs = [("accepted", correct)] if number == 1 else [
                ("wrong_answer", '#include <stdio.h>\nint main(void){int n,x,b=0;scanf("%d",&n);for(int i=0;i<n;i++){scanf("%d",&x);if(x>b)b=x;}printf("%d\\n",b);return 0;}\n'),
                ("accepted", correct)]
            done.setdefault("submissions", [])
            for expected, code in programs:
                existing = self.api("GET", "/submissions", auth=user)
                # Recovery after interrupted response without creating duplicate submissions.
                matching = next((s for s in existing if s["problem_id"] == problem["problem_id"] and s.get("code") == code), None)
                recorded = next((s for s in done["submissions"] if s["expected"] == expected), None)
                if recorded:
                    continue
                if matching is None:
                    matching = self.api("POST", "/submissions", auth=user,
                                        json=dict(problem_id=problem["problem_id"], code=code, language="c"))
                submission_id = matching["id"]
                # Existing real worker function, with the real Judge0 adapter.
                judge = Judge0(self.settings)
                try:
                    while process_one(SessionLocal, judge):
                        pass
                finally:
                    judge.close()
                result = self.api("GET", f"/submissions/{submission_id}", auth=user)
                save(self.directory / f"student{number}-submission-{expected}.json", result)
                assert result["status"] == expected and result["judge_mode"] == "judge0"
                done["submissions"].append(dict(id=submission_id, expected=expected))
                self.persist()
            report = self.api("GET", "/learning/report", auth=user)
            learning = self.api("GET", f"/courses/{COURSE}/learning", auth=user)
            assert len(report["trend"]) == len(programs)
            assert any(s["observations"] > 0 for s in report["states"])
            assert learning["totals"]["read_sections"] == 6
            history = self.api("GET", f"/learning/knowledge/{self.knowledge(problem['section'])[0]}/history", auth=user)
            assert history["submissions"]
            save(self.directory / f"student{number}-report.json", report)
            save(self.directory / f"student{number}-learning.json", learning)
            save(self.directory / f"student{number}-knowledge-history.json", history)
            print(json.dumps(dict(phase="student", account=user, submissions=len(report["trend"]),
                                  read_sections=learning["totals"]["read_sections"], tutor="llm_with_sources")), flush=True)

    def paths(self):
        self.state.setdefault("paths", {})
        for number, goal in [(1, "掌握循环不变式与累加器，完成累加到 N 练习"),
                             (2, "复习数组边界和序列聚合，正确处理数组最大值的全负数输入")]:
            user = f"stage2-student{number}"
            record = self.state["paths"].setdefault(user, {})
            if record.get("confirmed"):
                continue
            if not record.get("proposal_id"):
                active = self.api("GET", "/learning/path", auth=user)
                preview = self.api("POST", "/teaching/routes", auth=user, json=dict(
                    goal_text=goal, course_id=COURSE, max_load=6, expected_path_id=active["id"] if active else None))
                record["proposal_id"] = preview["id"]
                self.persist()
            preview = self.api("GET", f"/teaching/routes/{record['proposal_id']}", auth=user)
            save(self.directory / f"student{number}-route-preview.json", preview)
            if preview["status"] != "ready":
                raise RuntimeError(f"{user} 路线预览未就绪：{preview['status']}")
            path = self.api("POST", f"/teaching/routes/{record['proposal_id']}/confirm", auth=user,
                            json=dict(state_revision=preview["state_revision"]))
            save(self.directory / f"student{number}-path.json", path)
            record["confirmed"] = path["id"]
            self.persist()
            print(json.dumps(dict(phase="path", account=user, path=path["id"])), flush=True)

    def verify(self):
        """Read actual records and source bytes; do not infer PASS from a phase flag."""
        from app.db import SessionLocal
        from app.models import CourseDocument, DocumentChunk, MasteryEvidence, ProblemValidation, Submission
        from sqlalchemy import func, select
        health = self.api("GET", "/health", auth=None)
        assert health["status"] == "ok" and health["schema"]["ready"]
        edition = self.edition(self.head())
        data = edition["curriculum"]
        assert edition["status"] == "published" and data["version"] == "course-ontology.v2"
        assert sum(n["kind"] == "KnowledgePoint" for n in data["nodes"]) == 24
        assert sum(n["kind"] == "Section" for n in data["nodes"]) == 6
        assert len(data["lessons"]) == 6 and all(x["content_revision"] > 0 for x in data["lessons"])
        result = dict(kind="stage2-real-service-acceptance.v1", course_id=COURSE, edition_id=edition["id"],
                      api_transport="FastAPI ASGI routing, real authentication/dependencies and real external HTTP services",
                      health=health, chapters=6, sections=6, knowledge=24, relations=len(data["relations"]),
                      problems=len(self.state["problems"]), documents=[], students=[],
                      provenance="4 manual teacher documents / 18 manual exercises / 6 real AI extractions and lesson generations; explicit teacher edits")
        with SessionLocal() as db:
            for doc in db.scalars(select(CourseDocument).where(CourseDocument.course_id == COURSE)):
                chunks = list(db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == doc.id)))
                assert doc.published and doc.status == "indexed" and all(c.vector for c in chunks)
                result["documents"].append(dict(id=doc.id, filename=doc.filename, chunks=len(chunks),
                    vectors=len(chunks), dimensions=sorted({len(c.vector) for c in chunks}),
                    content_sha256=doc.content_hash, embedding_space=doc.embedding_space,
                    knowledge_mapping_ids=doc.knowledge_ids))
                response = self.client.get(f"/api/v1/materials/{doc.id}/source",
                    headers={"Authorization": "Bearer " + self.tokens["stage2-student1"]})
                assert response.status_code == 200 and hashlib.sha256(response.content).hexdigest() == doc.content_hash
            result["passed_problem_validations"] = db.scalar(select(func.count()).select_from(ProblemValidation).where(
                ProblemValidation.status == "passed"))
            assert result["passed_problem_validations"] == 18
            result["submissions"] = db.scalar(select(func.count()).select_from(Submission))
            result["mastery_evidence"] = db.scalar(select(func.count()).select_from(MasteryEvidence))
            assert result["submissions"] == 3 and result["mastery_evidence"] > 0
        for number in (1, 2):
            user = f"stage2-student{number}"
            report = self.api("GET", "/learning/report", auth=user)
            learning = self.api("GET", f"/courses/{COURSE}/learning", auth=user)
            path = self.api("GET", "/learning/path", auth=user)
            assert path and path["id"] == self.state["paths"][user]["confirmed"]
            tutor = json.loads((self.directory / f"student{number}-tutor.json").read_text(encoding="utf-8"))
            assert tutor["mode"] == "llm" and tutor["evidence"]["validated_output"]["course_answer_status"] == "used"
            assert learning["totals"]["read_sections"] == 6
            result["students"].append(dict(username=user, totals=learning["totals"],
                scores=[dict(status=s["status"], score=s["score"], submission_id=s["id"]) for s in report["trend"]],
                observed_knowledge=sum(s["observations"] > 0 for s in report["states"]),
                tutor_source_count=len(tutor["evidence"]["course_citations"]), path_id=path["id"]))
        teacher_report = self.api("GET", "/teacher/overview")
        assert teacher_report["submission_count"] == 3 and teacher_report["accepted_count"] == 2
        save(self.directory / "teacher-overview.json", teacher_report)
        result["providers"] = dict(
            cost_upper_cny=round(self.ledger["charged_upper_cny"], 6), budget_cny=3,
            llm_requests=sum(c["kind"] == "llm" for c in self.ledger["calls"]),
            embedding_requests=sum(c["kind"] == "embedding" for c in self.ledger["calls"]),
            judge0_submissions=sum(c["kind"] == "judge0" and c["method"] == "POST" and c.get("http_status") == 201
                                   for c in self.ledger["calls"]))
        with sqlite3.connect(self.state["database"]) as db:
            assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
            assert not db.execute("PRAGMA foreign_key_check").fetchall()
            result["database_version"] = db.execute("select version_num from alembic_version").fetchone()[0]
        save(self.directory / "acceptance.json", result)
        print(json.dumps(result, ensure_ascii=False), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=["prepare", "extract", "review", "integrity", "problems", "generate", "adopt", "publish_lessons", "repair_intro", "review_sources", "students", "paths", "verify"])
    parser.add_argument("--directory", type=Path, default=ROOT / "outputs" / "stage2-c-demo-20261030")
    parser.add_argument("--index", type=int, choices=range(6), default=0)
    args = parser.parse_args()
    demo = Demo(args.directory)
    if args.phase in {"extract", "review", "generate", "adopt"}:
        getattr(demo, args.phase)(args.index)
    else:
        getattr(demo, args.phase)()


if __name__ == "__main__":
    main()
