import argparse
import json
from sqlalchemy import select
from app.config import get_settings
from app.db import SessionLocal
from app.models import (
    Course,
    Classroom,
    Enrollment,
    GraphEdge,
    GraphNode,
    Problem,
    ProblemKnowledge,
    Project,
    ProjectKnowledge,
    ProjectProblem,
    Resource,
    TestCase,
    User,
)
from app.security import hash_password
from .build import COURSE_ID, build_seed, validate_seed


def import_seed(db, *, demo=False, password=""):
    data = build_seed()
    report = validate_seed(data)
    if not db.get(Course, COURSE_ID):
        db.add(
            Course(id=COURSE_ID, title="C 语言程序设计", description="通用知识编排的演示课程，学习记录来自实际提交。")
        )
    db.flush()
    for n in data["nodes"]:
        if not db.get(GraphNode, n["id"]):
            db.add(GraphNode(**n))
    db.flush()
    for e in data["edges"]:
        if not db.scalar(
            select(GraphEdge).where(
                GraphEdge.source == e["source"], GraphEdge.target == e["target"], GraphEdge.kind == e["kind"]
            )
        ):
            db.add(GraphEdge(**e))
    for p in data["problems"]:
        if db.get(Problem, p["id"]):
            continue
        fields = {k: v for k, v in p.items() if k not in ("tests", "knowledge_ids")}
        db.add(Problem(**fields))
        db.flush()
        for k in p["knowledge_ids"]:
            db.add(ProblemKnowledge(problem_id=p["id"], knowledge_id=k))
        for t in p["tests"]:
            db.add(TestCase(problem_id=p["id"], **t))
    for p in data["projects"]:
        if db.get(Project, p["id"]):
            continue
        db.add(Project(**{k: v for k, v in p.items() if k not in ("problem_ids", "knowledge_ids")}))
        db.flush()
        for k in p["knowledge_ids"]:
            db.add(ProjectKnowledge(project_id=p["id"], knowledge_id=k))
        for pid in p["problem_ids"]:
            db.add(ProjectProblem(project_id=p["id"], problem_id=pid))
    for r in data["resources"]:
        if not db.get(Resource, r["id"]):
            db.add(Resource(**r))
    if demo:
        if len(password) < 12:
            raise ValueError("演示账户密码至少12位，通过 DEMO_PASSWORD 配置")
        for username, role, name in [
            ("student", "student", "演示学生"),
            ("student2", "student", "第二位演示学生"),
            ("teacher", "teacher", "演示教师"),
            ("admin", "admin", "演示管理员"),
        ]:
            if not db.get(User, username):
                db.add(
                    User(
                        id=username,
                        username=username,
                        display_name=name,
                        role=role,
                        password_hash=hash_password(password),
                    )
                )
        db.flush()
        if not db.get(Classroom, "class-demo"):
            db.add(
                Classroom(id="class-demo", title="C语言演示班（无预置成绩）", teacher_id="teacher", course_id=COURSE_ID)
            )
        db.flush()
        for u in ("student", "student2"):
            if not db.scalar(select(Enrollment).where(Enrollment.user_id == u, Enrollment.class_id == "class-demo")):
                db.add(Enrollment(user_id=u, class_id="class-demo"))
    db.commit()
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--demo", action="store_true")
    args = parser.parse_args()
    settings = get_settings()
    if args.demo and not settings.allow_demo_accounts:
        raise SystemExit("请显式设置 ALLOW_DEMO_ACCOUNTS=true，仅限本地开发")
    with SessionLocal() as db:
        print(
            json.dumps(import_seed(db, demo=args.demo, password=settings.demo_password), ensure_ascii=False, indent=2)
        )


if __name__ == "__main__":
    main()
