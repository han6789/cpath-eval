import csv
import io
from collections import Counter

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.adapters.graph import Neo4jGraph
from app.config import get_settings
from app.db import get_db
from app.models import (
    Classroom,
    Course,
    Enrollment,
    GraphEdge,
    GraphNode,
    Problem,
    ProblemDraft,
    ProblemKnowledge,
    Project,
    ProjectKnowledge,
    ProjectProblem,
    ProjectWork,
    Submission,
    TestCase,
    User,
    uid,
)
from app.repositories.catalog import node_public, problem_public, project_public, validate_knowledge_ids
from app.schemas import EdgeInput, KnowledgeInput, ProblemInput, ProjectInput
from app.security import teacher
from app.services.learning import states
from app.course_contract import EDGE_TYPES
from app.services import course_scope
from .routes import ok, require, user_public

router = APIRouter(prefix="/api/v1/teacher", dependencies=[Depends(teacher)])


def allowed_classes(db, user):
    query = select(Classroom)
    if user.role != "admin":
        query = query.where(Classroom.teacher_id == user.id)
    return list(db.scalars(query))


def allowed_students(db, user):
    ids = [c.id for c in allowed_classes(db, user)]
    return set(db.scalars(select(Enrollment.user_id).where(Enrollment.class_id.in_(ids))))


def course_access(db, user, course_id):
    require(db, Course, course_id)
    if user.role != "admin" and course_id not in {c.course_id for c in allowed_classes(db, user)}:
        raise HTTPException(403, "不能管理其他教师的课程资源")


def report_submissions(db, user):
    # A student can also attend another teacher's course. Class membership
    # grants access to that learner, not to all of their submissions.
    return select(Submission).join(Problem).where(Problem.course_id.in_(course_scope.course_ids(db, user)))


def report_states(db, user, student_id):
    visible = course_scope.knowledge_ids(db, user)
    return [state for state in states(db, student_id) if state["knowledge_id"] in visible]


@router.get("/overview")
def overview(user: User = Depends(teacher), db: Session = Depends(get_db)):
    students = allowed_students(db, user)
    rows = list(db.scalars(report_submissions(db, user).where(Submission.user_id.in_(students))))
    errors = Counter(d["error_pattern"] for s in rows for d in s.diagnostics)
    learners = []
    for id in sorted(students):
        observed = [s for s in report_states(db, user, id) if s["observations"]]
        learners.append(
            {
                **user_public(db.get(User, id)),
                "observed_knowledge": len(observed),
                "mean_mastery": sum(s["mastery"] for s in observed) / len(observed) if observed else None,
                "submissions": sum(s.user_id == id for s in rows),
                "states": observed,
            }
        )
    return ok(
        {
            "classes": [{"id": c.id, "title": c.title, "course_id": c.course_id} for c in allowed_classes(db, user)],
            "students": learners,
            "errors": dict(errors),
            "submission_count": len(rows),
            "accepted_count": sum(s.status == "accepted" for s in rows),
            "data_note": "仅展示所属班级的真实提交；空记录不生成成绩。",
        }
    )


@router.get("/students/{id}")
def student_detail(id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    if id not in allowed_students(db, user):
        raise HTTPException(404, "学生不在可访问班级")
    return ok(
        {
            "user": user_public(db.get(User, id)),
            "states": report_states(db, user, id),
            "submissions": [
                {
                    "id": s.id,
                    "problem_id": s.problem_id,
                    "status": s.status,
                    "score": s.score,
                    "created_at": s.created_at,
                    "diagnostics": s.diagnostics,
                }
                for s in db.scalars(
                    report_submissions(db, user)
                    .where(Submission.user_id == id).order_by(Submission.created_at.desc()).limit(100)
                )
            ],
        }
    )


@router.get("/report.csv")
def export(user: User = Depends(teacher), db: Session = Depends(get_db)):
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["学生ID", "姓名", "知识点ID", "知识点", "掌握度推断", "有效证据次数", "数据来源"])

    def safe(value):
        value = str(value)
        return "'" + value if value.startswith(("=", "+", "-", "@", "\t", "\r")) else value

    for id in sorted(allowed_students(db, user)):
        for s in report_states(db, user, id):
            writer.writerow(
                [
                    safe(id),
                    safe(db.get(User, id).display_name),
                    safe(s["knowledge_id"]),
                    safe(s["name"]),
                    s["mastery"] if s["observations"] else "未观测",
                    s["observations"],
                    s["data_source"],
                ]
            )
    return Response(
        "\ufeff" + output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=cpatheval-report.csv"},
    )


@router.get("/problems/{id}")
def editable_problem(id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    p = require(db, Problem, id)
    course_access(db, user, p.course_id)
    data = problem_public(db, p, True)
    data["tests"] = [
        {k: getattr(t, k) for k in ("stdin", "expected_output", "hidden", "weight", "knowledge_ids")}
        for t in db.scalars(select(TestCase).where(TestCase.problem_id == id).order_by(TestCase.id))
    ]
    return ok(data)


def sync_resource_node(db, p, kind, tags, relation):
    node = db.get(GraphNode, p.id)
    if not node:
        node = GraphNode(
            id=p.id, kind=kind, name=p.title, description=p.description, source_type=p.source_type, is_demo=p.is_demo
        )
        db.add(node)
    node.name = p.title
    node.description = p.description
    db.flush()
    for e in db.scalars(select(GraphEdge).where(GraphEdge.source == p.id, GraphEdge.kind == relation)):
        db.delete(e)
    db.flush()
    for k in set(tags):
        db.add(GraphEdge(source=p.id, target=k, kind=relation, description="教师配置的资源知识关联"))


def save_problem(db, user, payload, id=None):
    course_access(db, user, payload.course_id)
    from app.services.curriculum import lock

    lock(db, payload.course_id)
    if id:
        if db.scalar(select(ProblemDraft.id).where(ProblemDraft.published_problem_id == id)):
            raise HTTPException(409, "该题由验证发布流程生成；修改请基于正式题新建草稿")
        course_scope.protect_resource(db, "problem", id)
    if not validate_knowledge_ids(db, payload.knowledge_ids):
        raise HTTPException(422, "题目关联知识点无效")
    for t in payload.tests:
        if t.knowledge_ids and not set(t.knowledge_ids) <= set(payload.knowledge_ids):
            raise HTTPException(422, "测试标签必须属于题目知识点")
    p = require(db, Problem, id) if id else Problem(id=uid(), source_type="teacher_authored", is_demo=False)
    if id:
        course_access(db, user, p.course_id)
        if db.scalar(select(Submission.id).where(Submission.problem_id == id)):
            raise HTTPException(409, "题目已有提交，请新建版本以保护历史评测证据")
        for t in db.scalars(select(TestCase).where(TestCase.problem_id == id)):
            db.delete(t)
        for mapping in db.scalars(select(ProblemKnowledge).where(ProblemKnowledge.problem_id == id)):
            db.delete(mapping)
        db.flush()
    for k, v in payload.model_dump(exclude={"tests", "knowledge_ids"}).items():
        setattr(p, k, v)
    db.add(p)
    db.flush()
    for k in set(payload.knowledge_ids):
        db.add(ProblemKnowledge(problem_id=p.id, knowledge_id=k))
    for t in payload.tests:
        db.add(
            TestCase(problem_id=p.id, **{**t.model_dump(), "knowledge_ids": t.knowledge_ids or payload.knowledge_ids})
        )
    sync_resource_node(db, p, "Problem", payload.knowledge_ids, "TESTS")
    db.commit()
    return ok(problem_public(db, p, True))


@router.post("/problems", status_code=201)
def create_problem(payload: ProblemInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    raise HTTPException(409, "请通过题目草稿、标准解验证与发布流程创建正式题")


@router.put("/problems/{id}")
def edit_problem(id: str, payload: ProblemInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    raise HTTPException(409, "正式题不可原位改写，请复制为草稿、重新验证后发布新题")


def save_project(db, user, payload, id=None):
    course_access(db, user, payload.course_id)
    from app.services.curriculum import lock

    lock(db, payload.course_id)
    if id:
        course_scope.protect_resource(db, "project", id)
    if not validate_knowledge_ids(db, payload.knowledge_ids):
        raise HTTPException(422, "项目关联知识点无效")
    related = list(db.scalars(select(Problem).where(Problem.id.in_(payload.problem_ids))))
    if len(related) != len(set(payload.problem_ids)) or any(p.course_id != payload.course_id for p in related):
        raise HTTPException(422, "关联题目必须属于同一课程")
    p = require(db, Project, id) if id else Project(id=uid(), source_type="teacher_authored", is_demo=False)
    if id:
        course_access(db, user, p.course_id)
        if db.scalar(select(ProjectWork.id).where(ProjectWork.project_id == id)):
            raise HTTPException(409, "项目已有作品，请新建版本以保护提交时的知识关联与评分标准")
        for m in db.scalars(select(ProjectKnowledge).where(ProjectKnowledge.project_id == id)):
            db.delete(m)
        for m in db.scalars(select(ProjectProblem).where(ProjectProblem.project_id == id)):
            db.delete(m)
        db.flush()
    for k, v in payload.model_dump(exclude={"knowledge_ids", "problem_ids"}).items():
        setattr(p, k, v)
    db.add(p)
    db.flush()
    for k in set(payload.knowledge_ids):
        db.add(ProjectKnowledge(project_id=p.id, knowledge_id=k))
    for pid in set(payload.problem_ids):
        db.add(ProjectProblem(project_id=p.id, problem_id=pid))
    sync_resource_node(db, p, "PracticeProject", payload.knowledge_ids, "COVERS")
    db.commit()
    return ok(project_public(db, p))


@router.post("/projects", status_code=201)
def create_project(payload: ProjectInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return save_project(db, user, payload)


@router.put("/projects/{id}")
def edit_project(id: str, payload: ProjectInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return save_project(db, user, payload, id)


@router.post("/knowledge", status_code=201)
def add_knowledge(payload: KnowledgeInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    course_access(db, user, "course-c")
    n = GraphNode(kind="KnowledgePoint", **payload.model_dump(), source_type="teacher_authored", is_demo=False)
    db.add(n)
    db.commit()
    return ok(node_public(n))


@router.put("/knowledge/{id}")
def edit_knowledge(id: str, payload: KnowledgeInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    course_access(db, user, "course-c")
    course_scope.protect_node(db, id)
    n = require(db, GraphNode, id)
    if n.kind != "KnowledgePoint":
        raise HTTPException(422, "只能编辑知识点")
    for k, v in payload.model_dump().items():
        setattr(n, k, v)
    db.commit()
    return ok(node_public(n))


@router.post("/graph/edges", status_code=201)
def add_edge(payload: EdgeInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    course_access(db, user, "course-c")
    course_scope.protect_node(db, payload.source)
    course_scope.protect_node(db, payload.target)
    a, b = require(db, GraphNode, payload.source), require(db, GraphNode, payload.target)
    allowed = EDGE_TYPES[payload.kind]
    if a.id == b.id or a.kind not in allowed[0] or b.kind not in allowed[1]:
        raise HTTPException(422, "关系端点类型不匹配")
    if db.scalar(
        select(GraphEdge.id).where(GraphEdge.source == a.id, GraphEdge.target == b.id, GraphEdge.kind == payload.kind)
    ):
        raise HTTPException(409, "关系已存在")
    db.scalar(select(Course).where(Course.id == "course-c").with_for_update())
    if payload.kind == "PREREQUISITE_OF":
        adjacency = {}
        for e in db.scalars(select(GraphEdge).where(GraphEdge.kind == "PREREQUISITE_OF")):
            adjacency.setdefault(e.source, []).append(e.target)
        stack, seen = [b.id], set()
        while stack:
            k = stack.pop()
            if k == a.id:
                raise HTTPException(422, "该先修关系会形成环")
            if k not in seen:
                seen.add(k)
                stack.extend(adjacency.get(k, []))
    e = GraphEdge(**payload.model_dump())
    db.add(e)
    db.commit()
    return ok({"id": e.id, **payload.model_dump()})


@router.get("/graph/edges")
def edges(user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(
        [
            {k: getattr(e, k) for k in ("id", "source", "target", "kind", "description")}
            for e in db.scalars(select(GraphEdge).order_by(GraphEdge.id))
        ]
    )


@router.delete("/graph/edges/{id}")
def delete_edge(id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    course_access(db, user, "course-c")
    e = require(db, GraphEdge, id)
    course_scope.protect_node(db, e.source)
    course_scope.protect_node(db, e.target)
    if e.kind != "PREREQUISITE_OF":
        raise HTTPException(409, "资源归属关系请通过相应资源管理更新")
    db.delete(e)
    db.commit()
    return ok({"deleted": True})


@router.post("/graph/sync")
def sync(user: User = Depends(teacher), db: Session = Depends(get_db)):
    course_access(db, user, "course-c")
    adapter = Neo4jGraph(get_settings())
    try:
        adapter.sync(db)
    finally:
        adapter.close()
    return ok({"synced": True})
