"""Explicit test_mock browser fixture, isolated database and localhost API only.

Default does not read .env or call a model/Judge0. --judge0-live explicitly uses
the configured real Judge0; no mock, host execution, or prefilled results.
Generated local credentials are written beside the disposable DB, never logged.
"""

import argparse
from copy import deepcopy
import json
import os
from pathlib import Path
import secrets
import sys


# Direct script execution must use this checkout, even if the shared conda
# environment has another checkout installed in editable mode.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def teacher_profile_payload(payload, course_id):
    """Return a separate test_mock course; never share graph or resource identities."""
    from app.course_contract import parse_curriculum
    from app.services.lesson_content import compute_gaps

    result = deepcopy(payload)
    ids = {node["id"]: "test_mock_other_" + node["id"].removeprefix("test_mock_")
           for node in result["nodes"]}
    for node in result["nodes"]:
        node["id"] = ids[node["id"]]
        parent = node.get("parent_id")
        node["parent_id"] = course_id if node["kind"] == "Chapter" else ids.get(parent, parent)
    for relation in result["relations"]:
        relation["source"] = ids[relation["source"]]
        relation["target"] = ids[relation["target"]]
    result["resources"] = []
    for lesson in result["lessons"]:
        lesson["section_id"] = ids[lesson["section_id"]]
        lesson["knowledge_ids"] = [ids[kid] for kid in lesson["knowledge_ids"]]
        for relation in lesson["relation_refs"]:
            relation["source"] = ids[relation["source"]]
            relation["target"] = ids[relation["target"]]
        for block in lesson["blocks"]:
            block["id"] = "test_mock_other_" + block["id"].removeprefix("test_mock_")
        lesson["resource_links"] = []
        if lesson.get("last_edit"):
            lesson["last_edit"]["actor_id"] = "test_mock_teacher2"
    curriculum = parse_curriculum(result)
    for lesson in curriculum.lessons:
        lesson.resource_gaps = compute_gaps(curriculum, lesson.resource_links)
    return curriculum.model_dump()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True)
    parser.add_argument("--port", type=int, default=8017)
    parser.add_argument("--reuse", action="store_true")
    parser.add_argument("--lesson-resources", action="store_true", help="Seed explicit test_mock lesson-resource browser cases")
    parser.add_argument("--teacher-profiles", action="store_true", help="Seed test_mock multi-class profile permission cases")
    parser.add_argument("--remediation", action="store_true", help="Include test_mock published common-difficulty relations, no learner evidence")
    parser.add_argument("--judge0-live", action="store_true", help="Use configured real Judge0, in isolated DB only")
    parser.add_argument("--worker", action="store_true", help="Run the real worker against this fixture (requires --reuse)")
    args = parser.parse_args()
    database = Path(args.database).resolve()
    root = Path(__file__).resolve().parents[2] / "output" / "playwright"
    if not database.is_relative_to(root.resolve()) or database.suffix != ".db":
        parser.error("test_mock database must be a .db file under output/playwright")
    if database.exists() and not args.reuse:
        parser.error("refusing to overwrite an existing database")
    database.parent.mkdir(parents=True, exist_ok=True)
    from app.config import Settings, get_settings

    if args.worker and not (args.reuse and args.judge0_live):
        parser.error("worker requires --reuse and --judge0-live")
    judge_settings = {field.upper(): str(getattr(get_settings(), field))
                      for field in Settings.model_fields if field.startswith("judge0_")} if args.judge0_live else {}
    if args.judge0_live and not judge_settings.get("JUDGE0_URL"):
        parser.error("real Judge0 is not configured")
    for field in Settings.model_fields:
        os.environ.pop(field.upper(), None)
    Settings.model_config["env_file"] = None
    os.environ.update(DATABASE_URL="sqlite:///" + str(database), KNOWLEDGE_ENGINE_ENABLED="false",
                      JUDGE0_URL="", LLM_BASE_URL="", LLM_API_KEY="", EMBEDDING_API_KEY="",
                      GRAPH_BACKEND="sql", ALLOW_DEMO_ACCOUNTS="false")
    os.environ.update(judge_settings)
    get_settings.cache_clear()

    from alembic import command
    from alembic.config import Config
    from app.db import SessionLocal
    from app.models import (Classroom, Course, CourseDocument, CourseEdition, CoursePublication,
                            DocumentChunk, Enrollment, GraphNode, ObjectiveQuestion, Problem,
                            ProblemKnowledge, Project, ProjectKnowledge, Resource, TestCase, User, now)
    from app.security import hash_password
    from app.course_contract import parse_curriculum
    from app.services.lesson_content import compute_gaps

    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    command.upgrade(config, "head")
    course_id, edition_id = "test_mock_adaptive_course", "test_mock_edition_1"
    if args.reuse:
        with SessionLocal() as db:
            assert db.get(Course, course_id), "not this tool's test_mock fixture"
    else:
        password = secrets.token_urlsafe(20)
        credentials = {role: {"username": f"test_mock_{role}", "password": password}
                       for role in (("teacher", "student", "student2", "teacher2", "student3")
                                    if args.teacher_profiles else ("teacher", "student", "student2"))}
        titles = ["变量与表达式", "条件判断", "循环与累加"]
        explanations = [
            "## 先给数据一个名字\n\n变量保存程序需要的数据。`int count = 3;` 声明一个整数变量，并把初始值设为 3。\n\n### 想一想\n\n执行 `count = count + 1;` 后，count 的值变成多少？先在纸上写出你的推理，再用检查题验证。",
            "## 让程序作出选择\n\n`if` 根据条件是否成立选择执行分支。例如温度大于 30 时显示提醒，否则继续正常流程。\n\n### 小步骤\n\n先算出条件表达式，再判断走哪一条分支。注意 `=` 是赋值，`==` 才是判断是否相等。",
            "## 重复完成一件事\n\n循环由初始状态、继续条件和状态更新组成。计算 1 到 n 的和时，每一轮把当前数字加到 total，再更新数字。\n\n### 检查自己的理解\n\n当 n 为 3 时，total 依次变成 1、3、6。循环结束时，条件应当不再成立。",
        ]
        nodes = [dict(id="test_mock_chapter", kind="Chapter", name="第一章 · 建立编程思维", parent_id=course_id,
                      source=dict(kind="manual", locator="test_mock isolated teaching fixture"), is_demo=True)]
        lessons, relations = [], []
        source = dict(kind="manual", locator="test_mock isolated teaching fixture")
        for i, title in enumerate(titles, 1):
            kid, sid = f"test_mock_k{i}", f"test_mock_s{i}"
            nodes.extend([dict(id=sid, kind="Section", name=title, parent_id="test_mock_chapter", position=i, source=source, is_demo=True),
                          dict(id=kid, kind="KnowledgePoint", name=title, parent_id=sid, source=source, is_demo=True)])
            if i > 1:
                relations.append(dict(source=f"test_mock_k{i - 1}", target=kid, kind="PREREQUISITE_OF", reason="按基础概念逐步展开", provenance=source))
            lessons.append(dict(section_id=sid, authoring_mode="teacher", content_revision=1, title=title,
                knowledge_ids=[kid], blocks=[dict(id=f"test_mock_b{i}", type="explanation", body=dict(text=explanations[i - 1], origin="teacher"))],
                last_edit=dict(actor_id="test_mock_teacher", at=now().isoformat(), reason="test_mock browser fixture", edition_revision=1)))
        payload = dict(version="course-ontology.v2", nodes=nodes, lessons=lessons, relations=relations, resources=[
            dict(kind="problem", target_id="test_mock_sum", knowledge_ids=["test_mock_k3"], visibility="student", source=source)])
        payload["lessons"][2]["resource_links"] = [dict(kind="problem", target_id="test_mock_sum")]
        if args.remediation:
            payload["nodes"].append(dict(id="test_mock_loop_boundary", kind="ErrorPattern", name="循环边界核对（演示候选）",
                description="课程作者整理的常见困难，不是对学生错因的判定。", source=source, is_demo=True))
            payload["relations"].append(dict(source="test_mock_loop_boundary", target="test_mock_k3", kind="INDICATES_GAP_IN",
                reason="课程作者建议核对循环初值、条件与更新。", provenance=source))
        if args.lesson_resources:
            payload["resources"].append(dict(kind="card", target_id="test_mock_resource_teacher_card",
                knowledge_ids=["test_mock_k1"], visibility="teacher", source=source))
        curriculum = parse_curriculum(payload)
        # Direct fixture insertion must match the resource-gap facts a normal
        # lesson save computes; otherwise a typo-only edit changes those too.
        for lesson in curriculum.lessons:
            lesson.resource_gaps = compute_gaps(curriculum, lesson.resource_links)
        payload = curriculum.model_dump()
        with SessionLocal() as db:
            for role in credentials:
                db.add(User(id=f"test_mock_{role}", username=credentials[role]["username"],
                    display_name={"teacher": "演示教师", "student": "演示学生", "student2": "另一位演示学生",
                                  "teacher2": "另一班演示教师", "student3": "其他教师的演示学生"}[role],
                    role="teacher" if role.startswith("teacher") else "student", password_hash=hash_password(password)))
            db.add(Course(id=course_id, title="C 语言 · 从理解到实践（演示）", description="这是隔离的界面验收课程。通过变量、条件与循环，体验逐关理解和多轮深化；初始没有任何学生作答或成绩。"))
            db.flush()
            db.add(Classroom(id="test_mock_class", title="界面验收教学班（演示）", teacher_id="test_mock_teacher", course_id=course_id))
            db.add_all(GraphNode(id=f"test_mock_k{i}", kind="KnowledgePoint", name=title, description=explanations[i - 1], is_demo=True,
                                source_type="test_mock_fixture") for i, title in enumerate(titles, 1))
            db.flush()
            if args.teacher_profiles:
                db.add_all([
                    Classroom(id="test_mock_class2", title="第二教学班（演示）", teacher_id="test_mock_teacher", course_id=course_id),
                    Classroom(id="test_mock_empty_class", title="空教学班（演示）", teacher_id="test_mock_teacher", course_id=course_id),
                    Classroom(id="test_mock_foreign_class", title="其他教师教学班（演示）", teacher_id="test_mock_teacher2", course_id=course_id),
                ])
                db.flush()
                db.add_all(Enrollment(user_id=f"test_mock_{role}", class_id=class_id) for role, class_id in [
                    ("student", "test_mock_class"), ("student2", "test_mock_class2"),
                    ("student3", "test_mock_foreign_class"),
                ])
            else:
                db.add_all(Enrollment(user_id=f"test_mock_{role}", class_id="test_mock_class") for role in ("student", "student2"))
            db.add(Problem(id="test_mock_sum", course_id=course_id, title="把 1 到 n 加起来（演示）", description="读取一个整数 n，输出 1 到 n 的累加和。", input_description="一个整数 n，1 ≤ n ≤ 100。", output_description="输出累加和。", starter_code="#include <stdio.h>\nint main(void) {\n    // 在这里开始编写\n    return 0;\n}\n", difficulty=3, source_type="test_mock_fixture", is_demo=True))
            db.flush()
            db.add(ProblemKnowledge(problem_id="test_mock_sum", knowledge_id="test_mock_k3"))
            db.add(TestCase(id="test_mock_public_case", problem_id="test_mock_sum", stdin="3\n", expected_output="6\n", hidden=False))
            db.add(TestCase(id="test_mock_private_case", problem_id="test_mock_sum", stdin="8\n", expected_output="36\n", hidden=True))
            if args.lesson_resources:
                from app.adapters.embedding import space

                db.add(Problem(id="test_mock_resource_problem", course_id=course_id,
                    title="变量练习 · 小节资源验收", description="读取一个整数，输出加一后的值。",
                    input_description="一个整数。", output_description="该整数加一。",
                    starter_code="#include <stdio.h>\nint main(void) { return 0; }\n",
                    difficulty=1, source_type="test_mock_fixture", is_demo=True))
                db.add(Project(id="test_mock_resource_project", course_id=course_id,
                    title="变量项目 · 小节资源验收", description="设计一个变量交换方案并说明推理。",
                    difficulty=1, cognitive_load=2, skills=["变量跟踪"], recommendation_conditions={},
                    rubric={"test_mock_private_rubric": "test_mock_forbidden_rubric"},
                    source_type="test_mock_fixture", is_demo=True))
                for suffix, status, published in (("document", "indexed", True), ("processing_document", "parsing", False)):
                    db.add(CourseDocument(id=f"test_mock_resource_{suffix}", course_id=course_id,
                        owner_id="test_mock_teacher", filename="变量资料 · 小节资源验收.txt" if published else "待解析资料 · 小节资源验收.txt",
                        content_hash=f"test_mock_resource_{suffix}", original=b"test_mock_forbidden_original",
                        status=status, published=published, knowledge_ids=["test_mock_k1"],
                        embedding_space=space(get_settings()) if published else "",
                        warnings=["test_mock synthetic fixture index; no embedding service called"]))
                db.add_all(Resource(id=f"test_mock_resource_{suffix}", knowledge_id="test_mock_k1", title=title,
                    content="变量保存可更新的值。请逐步跟踪赋值前后的状态。", source_type="test_mock_fixture", is_demo=True)
                    for suffix, title in [("card", "变量卡片 · 小节资源验收"),
                        ("teacher_card", "教师专用卡片 · 小节资源验收"),
                        *[(f"card_{i:02d}", f"候选卡片 {i:02d} · 小节资源验收") for i in range(1, 23)]])
                db.add(Course(id="test_mock_foreign_course", title="其他课程（隔离验收）", description="test_mock forbidden scope"))
                db.flush()
                db.add(Problem(id="test_mock_resource_foreign_problem", course_id="test_mock_foreign_course",
                    title="其他课程练习 · 不应列出", description="test_mock foreign resource", input_description="", output_description="",
                    starter_code="", difficulty=1, source_type="test_mock_fixture", is_demo=True))
                db.add(ProblemKnowledge(problem_id="test_mock_resource_problem", knowledge_id="test_mock_k1"))
                db.add(ProjectKnowledge(project_id="test_mock_resource_project", knowledge_id="test_mock_k1"))
                db.add(TestCase(id="test_mock_resource_public_case", problem_id="test_mock_resource_problem", stdin="3\n", expected_output="4\n", hidden=False))
                db.add(TestCase(id="test_mock_resource_private_case", problem_id="test_mock_resource_problem", stdin="test_mock_forbidden_stdin", expected_output="test_mock_forbidden_answer", hidden=True))
                db.add(DocumentChunk(id="test_mock_resource_chunk", document_id="test_mock_resource_document", position=0,
                    page=1, chapter="变量", locator="test_mock 第1段", content="变量保存数据。赋值会更新已有变量的值。",
                    vector=[1.0, 0.0]))
            db.add(CourseEdition(id=edition_id, course_id=course_id, number=1, author_id="test_mock_teacher", revision=1, status="published", payload=payload))
            db.flush()
            db.add(CoursePublication(course_id=course_id, edition_id=edition_id))
            if args.teacher_profiles:
                # No seeded results: the browser answers this course's question
                # to check the (course, learner) reporting permission boundary.
                other_course, other_edition = "test_mock_other_course", "test_mock_other_edition"
                other_payload = teacher_profile_payload(payload, other_course)
                db.add(Course(id=other_course, title="另一课程（test_mock 权限验收）", description="test_mock no initial attempts"))
                db.flush()
                db.add_all([
                    Classroom(id="test_mock_other_empty", title="本教师另一课空班（演示）", teacher_id="test_mock_teacher", course_id=other_course),
                    Classroom(id="test_mock_other_foreign", title="另一教师授课班（演示）", teacher_id="test_mock_teacher2", course_id=other_course),
                    CourseEdition(id=other_edition, course_id=other_course, number=1, author_id="test_mock_teacher2",
                                  revision=1, status="published", payload=other_payload),
                ])
                db.add_all(GraphNode(id=node["id"], kind=node["kind"], name=node["name"],
                    description=node["description"], is_demo=True, source_type="test_mock_fixture")
                    for node in other_payload["nodes"] if node["kind"] == "KnowledgePoint")
                db.flush()
                db.add(Enrollment(user_id="test_mock_student", class_id="test_mock_other_foreign"))
                db.add(CoursePublication(course_id=other_course, edition_id=other_edition))
                db.add(ObjectiveQuestion(id="test_mock_other_question", course_id=other_course,
                    created_by="test_mock_teacher2", question_type="true_false", status="published", revision=1,
                    create_request_id="test_mock_other_question", create_hash="test_mock", source_type="test_mock_fixture",
                    content=dict(kind="true_false", title="另一教师课程的检查（test_mock）", prompt="int count=1; count++; 后 count 为 2。",
                                 correct_boolean=True, knowledge_ids=["test_mock_other_k1"], section_id="test_mock_other_s1",
                                 difficulty=1, explanation="test_mock 权限检查题")))
            for i, title in enumerate(titles, 1):
                for difficulty in (1, 2, 4):
                    base = dict(title=f"{title} · { {1: '基础理解', 2: '情境判断', 4: '进阶应用'}[difficulty] }",
                        knowledge_ids=[f"test_mock_k{i}"], section_id=f"test_mock_s{i}", difficulty=difficulty,
                        explanation="教师自编验收题；难度为教师标注，未做实证标定。请逐步跟踪程序状态。")
                    if difficulty == 1:
                        base.update(kind="true_false", prompt=["int count = 3; 执行 count = count + 1; 后 count 为 4。", "if 的条件成立时，会执行对应的分支。", "从 1 累加到 3，累加结果是 6。"][i - 1], correct_boolean=True)
                    elif difficulty == 2:
                        prompts = ["int x = 7, y = 2; x = x / y; x 的值是多少？", "int x = 0; if (x = 2) x++; 执行后 x 是多少？", "int s = 0; for(int i=1; i<4; i++) s+=i; s 是多少？"]
                        values = [("3", "3.5", "2"), ("3", "0", "2"), ("6", "10", "3")][i - 1]
                        base.update(kind="single_choice", prompt=prompts[i - 1], correct_option_ids=["A"],
                            options=[dict(id=key, text=value) for key, value in zip("ABC", values)])
                    else:
                        prompts = ["int x=2; { int x=5; x+=2; } x*=3; 最后外层 x 的值是？", "int x=0,y=0; if(x++ && ++y) y+=10; 填写最终 x 和 y 的值。", "int sum=0; for(int i=1;i<=5;i++){ if(i%2==0) continue; sum+=i; } sum 为多少？"]
                        answers = [["6"], ["1", "0"], ["9"]][i - 1]
                        base.update(kind="fill_blank", prompt=prompts[i - 1],
                            blanks=[dict(accepted_answers=[value], case_sensitive=False) for value in answers])
                    db.add(ObjectiveQuestion(id=f"test_mock_q{i}_{difficulty}", course_id=course_id,
                        created_by="test_mock_teacher", question_type=base["kind"], status="published", revision=1,
                        create_request_id=f"test_mock_create_{i}_{difficulty}", create_hash="test_mock",
                        source_type="test_mock_fixture", content=base))
            db.commit()
        database.with_suffix(".credentials.json").write_text(json.dumps(credentials), encoding="utf-8")
    if args.worker:
        from app.worker import main as run_worker
        print("test_mock course, real Judge0 worker; isolated database only")
        run_worker()
        return
    import uvicorn
    print(f"test_mock isolated preview: http://127.0.0.1:{args.port}; Judge0={'live' if args.judge0_live else 'disabled'}; model disabled")
    uvicorn.run("app.main:app", host="127.0.0.1", port=args.port, log_level="warning", access_log=False)


if __name__ == "__main__":
    main()
