import csv
import io
from collections import Counter, defaultdict

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.adapters.graph import Neo4jGraph
from app.config import get_settings
from app.product import require_legacy_learning
from app.db import get_db
from app.models import (
    Classroom,
    Course,
    CourseLearningProgress,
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
    ObjectiveAttempt,
    ObjectiveQuestion,
    Submission,
    TestCase,
    TestResult,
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


def report_scope(db, user, course_id=None, student_id=None):
    """Resolve the teacher's course/student scope once for every report query."""
    classes = allowed_classes(db, user)
    if course_id is not None:
        course_access(db, user, course_id)
        classes = [c for c in classes if c.course_id == course_id]
    course_ids = sorted({c.course_id for c in classes})
    class_ids = [c.id for c in classes]
    students = set(db.scalars(select(Enrollment.user_id).where(Enrollment.class_id.in_(class_ids)))) if class_ids else set()
    if student_id is not None and student_id not in students:
        raise HTTPException(404, "学生不在可访问课程")
    if student_id is not None:
        students = {student_id}
    return classes, course_ids, students


def report_submissions(db, user, courses=None):
    # A student can also attend another teacher's course. Class membership
    # grants access to that learner, not to all of their submissions.
    courses = course_scope.course_ids(db, user) if courses is None else courses
    return select(Submission).join(Problem).where(Problem.course_id.in_(courses))


def report_states(db, user, student_id, courses=None):
    visible = course_scope.knowledge_ids(db, user, courses)
    return [state for state in states(db, student_id) if state["knowledge_id"] in visible]


QUESTION_TYPES = ("single_choice", "multiple_choice", "true_false", "fill_blank")


def _empty_objective_stats():
    return {
        "attempt_count": 0,
        "correct_count": 0,
        "accuracy": None,
        "average_score": None,
        "earned_points": 0,
        "total_points": 0,
        "by_type": {kind: {"attempt_count": 0, "correct_count": 0, "accuracy": None, "average_score": None}
                     for kind in QUESTION_TYPES},
        "by_knowledge": [],
        "wrong_questions": [],
        "recent": [],
    }


def _objective_stats(db, courses, students, limit=200):
    result = _empty_objective_stats()
    if not courses or not students:
        return result
    rows = list(db.scalars(
        select(ObjectiveAttempt)
        .join(ObjectiveQuestion, ObjectiveQuestion.id == ObjectiveAttempt.question_id)
        .where(ObjectiveQuestion.course_id.in_(courses), ObjectiveAttempt.user_id.in_(students))
        .order_by(ObjectiveAttempt.created_at.desc(), ObjectiveAttempt.id.desc())
    ))
    questions = {q.id: q for q in db.scalars(select(ObjectiveQuestion).where(ObjectiveQuestion.id.in_({r.question_id for r in rows})))}
    names = {n.id: n.name for n in db.scalars(select(GraphNode).where(GraphNode.id.in_({k for q in questions.values() for k in (q.content or {}).get("knowledge_ids", [])})))}
    knowledge = defaultdict(lambda: {"attempt_count": 0, "correct_count": 0, "score": 0.0})
    wrong = defaultdict(lambda: {"attempt_count": 0, "wrong_count": 0, "title": "", "kind": "", "knowledge_points": []})
    score_ratios = []
    for row in rows:
        question = questions.get(row.question_id)
        content = (question.content if question else {}) or {}
        kind = question.question_type if question else content.get("kind", "unknown")
        stats = result["by_type"].setdefault(kind, {"attempt_count": 0, "correct_count": 0, "accuracy": None, "average_score": None})
        value = row.result or {}
        score = float(value.get("score") or 0)
        points = float(value.get("points") or content.get("points") or 0)
        correct = bool(value.get("correct"))
        ratio = score / points if points else (1.0 if correct else 0.0)
        result["attempt_count"] += 1
        result["correct_count"] += int(correct)
        result["earned_points"] += score
        result["total_points"] += points
        score_ratios.append(ratio)
        stats["attempt_count"] += 1
        stats["correct_count"] += int(correct)
        stats.setdefault("_ratios", []).append(ratio)
        ids = list(content.get("knowledge_ids") or [])
        for kid in ids:
            item = knowledge[kid]
            item["attempt_count"] += 1
            item["correct_count"] += int(correct)
            item["score"] += ratio
        key = row.question_id
        wrong[key]["attempt_count"] += 1
        wrong[key]["wrong_count"] += int(not correct)
        wrong[key]["title"] = content.get("title") or value.get("question", {}).get("title") or row.question_id
        wrong[key]["kind"] = kind
        wrong[key]["knowledge_points"] = [{"id": kid, "name": names.get(kid, kid)} for kid in ids]
        if len(result["recent"]) < limit:
            result["recent"].append({
                "id": row.id, "question_id": row.question_id, "student_id": row.user_id,
                "course_id": question.course_id if question else None, "kind": kind,
                "title": wrong[key]["title"], "score": score, "points": points,
                "correct": correct, "created_at": row.created_at,
                "knowledge_points": wrong[key]["knowledge_points"],
            })
    result["accuracy"] = result["correct_count"] / result["attempt_count"] if result["attempt_count"] else None
    result["average_score"] = sum(score_ratios) / len(score_ratios) * 100 if score_ratios else None
    for stats in result["by_type"].values():
        ratios = stats.pop("_ratios", [])
        stats["accuracy"] = stats["correct_count"] / stats["attempt_count"] if stats["attempt_count"] else None
        stats["average_score"] = sum(ratios) / len(ratios) * 100 if ratios else None
    result["by_knowledge"] = [
        {"id": kid, "name": names.get(kid, kid), "attempt_count": item["attempt_count"],
         "correct_count": item["correct_count"],
         "accuracy": item["correct_count"] / item["attempt_count"] if item["attempt_count"] else None}
        for kid, item in sorted(knowledge.items(), key=lambda pair: (-pair[1]["attempt_count"], pair[0]))
    ]
    result["wrong_questions"] = [
        {"question_id": kid, **item} for kid, item in sorted(wrong.items(), key=lambda pair: (-pair[1]["wrong_count"], pair[0]))
        if item["wrong_count"]
    ][:20]
    return result


def _serialize_test_result(row, case):
    data = {
        "id": row.id, "test_case_id": row.test_case_id, "hidden": bool(case.hidden),
        "status": row.status, "passed": row.passed, "time": row.time, "memory": row.memory,
        "token": row.token,
    }
    if not case.hidden:
        data.update({"stdout": row.stdout, "stderr": row.stderr, "compile_output": row.compile_output})
    else:
        data["compile_output"] = row.compile_output
    return data


def _submission_public(db, submission, include_code=False):
    problem = db.get(Problem, submission.problem_id)
    tests = []
    for row, case in db.execute(
        select(TestResult, TestCase).join(TestCase, TestCase.id == TestResult.test_case_id)
        .where(TestResult.submission_id == submission.id).order_by(TestResult.id)
    ):
        tests.append(_serialize_test_result(row, case))
    data = {
        "id": submission.id, "problem_id": submission.problem_id,
        "problem_title": problem.title if problem else submission.problem_id,
        "course_id": problem.course_id if problem else None,
        "status": submission.status, "score": submission.score, "pass_ratio": submission.pass_ratio,
        "judge_mode": submission.judge_mode, "created_at": submission.created_at,
        "diagnostics": submission.diagnostics, "feedback": submission.feedback,
        "test_results": tests,
    }
    if include_code:
        data["code"] = submission.code
    return data


def _programming_stats(db, courses, students, limit=200):
    result = {"submission_count": 0, "accepted_count": 0, "pass_rate": None, "average_score": None,
              "judge0_count": 0, "by_status": {}, "by_knowledge": [], "recent": []}
    if not courses or not students:
        return result
    rows = list(db.scalars(
        select(Submission).join(Problem).where(
            Problem.course_id.in_(courses), Submission.user_id.in_(students)
        ).order_by(Submission.created_at.desc(), Submission.id.desc())
    ))
    problem_ids = {s.problem_id for s in rows}
    mappings = defaultdict(list)
    for mapping in db.scalars(select(ProblemKnowledge).where(ProblemKnowledge.problem_id.in_(problem_ids))):
        mappings[mapping.problem_id].append(mapping.knowledge_id)
    names = {n.id: n.name for n in db.scalars(select(GraphNode).where(GraphNode.id.in_({k for values in mappings.values() for k in values})))}
    scores = []
    knowledge = defaultdict(lambda: {"submission_count": 0, "accepted_count": 0})
    for row in rows:
        result["submission_count"] += 1
        accepted = row.status == "accepted" or row.pass_ratio == 1
        result["accepted_count"] += int(accepted)
        result["judge0_count"] += int(row.judge_mode == "judge0")
        result["by_status"][row.status] = result["by_status"].get(row.status, 0) + 1
        if row.score is not None:
            scores.append(float(row.score))
        for kid in mappings.get(row.problem_id, []):
            item = knowledge[kid]
            item["submission_count"] += 1
            item["accepted_count"] += int(accepted)
        if len(result["recent"]) < limit:
            result["recent"].append(_submission_public(db, row))
    result["pass_rate"] = result["accepted_count"] / result["submission_count"] if result["submission_count"] else None
    result["average_score"] = sum(scores) / len(scores) if scores else None
    result["by_knowledge"] = [
        {"id": kid, "name": names.get(kid, kid), **item,
         "pass_rate": item["accepted_count"] / item["submission_count"] if item["submission_count"] else None}
        for kid, item in sorted(knowledge.items(), key=lambda pair: (-pair[1]["submission_count"], pair[0]))
    ]
    return result


def _progress_stats(db, courses, students):
    if not courses or not students:
        return {"learners": 0, "courses": []}
    rows = list(db.scalars(select(CourseLearningProgress).where(
        CourseLearningProgress.course_id.in_(courses), CourseLearningProgress.user_id.in_(students)
    )))
    by_course = defaultdict(lambda: {"students": set(), "read_sections": 0, "tracked_sections": 0})
    for row in rows:
        item = by_course[row.course_id]
        item["students"].add(row.user_id)
        sections = row.sections or {}
        item["tracked_sections"] += len(sections)
        item["read_sections"] += sum(bool((value or {}).get("read_block_ids")) for value in sections.values())
    return {"learners": len({row.user_id for row in rows}), "courses": [
        {"course_id": cid, "students": len(item["students"]), "tracked_sections": item["tracked_sections"],
         "read_sections": item["read_sections"]}
        for cid, item in sorted(by_course.items())
    ]}


@router.get("/overview")
def overview(course_id: str | None = None, student_id: str | None = None,
             user: User = Depends(teacher), db: Session = Depends(get_db)):
    classes, courses, students = report_scope(db, user, course_id, student_id)
    rows = list(db.scalars(report_submissions(db, user, courses).where(Submission.user_id.in_(students)))) if students else []
    errors = Counter(d["error_pattern"] for s in rows for d in s.diagnostics)
    objective = _objective_stats(db, courses, students)
    programming = _programming_stats(db, courses, students)
    progress = _progress_stats(db, courses, students)
    learners = []
    for id in sorted(students):
        observed = [s for s in report_states(db, user, id, courses) if s["observations"]]
        objective_attempts = _objective_stats(db, courses, {id})["attempt_count"]
        programming_submissions = sum(s.user_id == id for s in rows)
        learner_progress = _progress_stats(db, courses, {id})
        learner_read_sections = sum(item["read_sections"] for item in learner_progress["courses"])
        learner_tracked_sections = sum(item["tracked_sections"] for item in learner_progress["courses"])
        learners.append(
            {
                **user_public(db.get(User, id)),
                "observed_knowledge": len(observed),
                "mean_mastery": sum(s["mastery"] for s in observed) / len(observed) if observed else None,
                "submissions": programming_submissions,
                "states": observed,
                "objective_attempts": objective_attempts,
                "programming_submissions": programming_submissions,
                "read_sections": learner_read_sections,
                "tracked_sections": learner_tracked_sections,
            }
        )
    return ok(
        {
            "classes": [{"id": c.id, "title": c.title, "course_id": c.course_id} for c in classes],
            "courses": [{"id": cid, "title": db.get(Course, cid).title} for cid in courses],
            "students": learners,
            "errors": dict(errors),
            "submission_count": len(rows),
            "accepted_count": sum(s.status == "accepted" for s in rows),
            "objective": objective,
            "programming": programming,
            "progress": progress,
            "filters": {"course_id": course_id, "student_id": student_id},
            "data_note": "仅展示授权课程内的真实作答、Judge0 提交和阅读进度；客观题与编程题分别统计，阅读进度按已确认的小节记录。",
        }
    )


@router.get("/students/{id}")
def student_detail(id: str, course_id: str | None = None,
                   user: User = Depends(teacher), db: Session = Depends(get_db)):
    _, courses, _ = report_scope(db, user, course_id, id)
    objective = _objective_stats(db, courses, {id})
    programming = _programming_stats(db, courses, {id})
    rows = list(db.scalars(report_submissions(db, user, courses).where(Submission.user_id == id)
                          .order_by(Submission.created_at.desc()).limit(100)))
    return ok(
        {
            "user": user_public(db.get(User, id)),
            "course_id": course_id,
            "states": report_states(db, user, id, courses),
            "objective": objective,
            "programming": programming,
            "submissions": [_submission_public(db, s, include_code=True) for s in rows],
            "objective_attempts": objective["recent"],
            "progress": _progress_stats(db, courses, {id}),
        }
    )


@router.get("/report.csv")
def export(course_id: str | None = None, student_id: str | None = None,
           user: User = Depends(teacher), db: Session = Depends(get_db)):
    _, courses, students = report_scope(db, user, course_id, student_id)
    output = io.StringIO()
    writer = csv.writer(output)
    if get_settings().legacy_learning_enabled:
        writer.writerow(["学生ID", "姓名", "知识点ID", "知识点", "掌握度推断", "有效证据次数", "数据来源",
                         "客观题作答数", "客观题正确率", "编程提交数", "编程通过率"])
    else:
        writer.writerow(["学生ID", "姓名", "客观题作答数", "客观题正确率", "编程提交数", "编程通过率", "已阅小节数"])

    def safe(value):
        value = str(value)
        return "'" + value if value.startswith(("=", "+", "-", "@", "\t", "\r")) else value

    for id in sorted(students):
        objective = _objective_stats(db, courses, {id})
        programming = _programming_stats(db, courses, {id})
        if not get_settings().legacy_learning_enabled:
            progress = _progress_stats(db, courses, {id})
            writer.writerow([safe(id), safe(db.get(User, id).display_name), objective["attempt_count"],
                             objective["accuracy"], programming["submission_count"], programming["pass_rate"],
                             sum(row["read_sections"] for row in progress["courses"])])
            continue
        for s in report_states(db, user, id, courses):
            writer.writerow(
                [
                    safe(id),
                    safe(db.get(User, id).display_name),
                    safe(s["knowledge_id"]),
                    safe(s["name"]),
                    s["mastery"] if s["observations"] else "未观测",
                    s["observations"],
                    s["data_source"],
                    objective["attempt_count"], objective["accuracy"],
                    programming["submission_count"], programming["pass_rate"],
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


@router.post("/projects", status_code=201, dependencies=[Depends(require_legacy_learning)])
def create_project(payload: ProjectInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return save_project(db, user, payload)


@router.put("/projects/{id}", dependencies=[Depends(require_legacy_learning)])
def edit_project(id: str, payload: ProjectInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return save_project(db, user, payload, id)


@router.post("/knowledge", status_code=201, dependencies=[Depends(require_legacy_learning)])
def add_knowledge(payload: KnowledgeInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    course_access(db, user, "course-c")
    n = GraphNode(kind="KnowledgePoint", **payload.model_dump(), source_type="teacher_authored", is_demo=False)
    db.add(n)
    db.commit()
    return ok(node_public(n))


@router.put("/knowledge/{id}", dependencies=[Depends(require_legacy_learning)])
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


@router.post("/graph/edges", status_code=201, dependencies=[Depends(require_legacy_learning)])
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


@router.get("/graph/edges", dependencies=[Depends(require_legacy_learning)])
def edges(user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(
        [
            {k: getattr(e, k) for k in ("id", "source", "target", "kind", "description")}
            for e in db.scalars(select(GraphEdge).order_by(GraphEdge.id))
        ]
    )


@router.delete("/graph/edges/{id}", dependencies=[Depends(require_legacy_learning)])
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


@router.post("/graph/sync", dependencies=[Depends(require_legacy_learning)])
def sync(user: User = Depends(teacher), db: Session = Depends(get_db)):
    course_access(db, user, "course-c")
    adapter = Neo4jGraph(get_settings())
    try:
        adapter.sync(db)
    finally:
        adapter.close()
    return ok({"synced": True})
