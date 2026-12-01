import csv
import io
from collections import Counter, defaultdict

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import ValidationError
from sqlalchemy import and_, select
from sqlalchemy.orm import Session
from app.db import get_db
from app.course_contract import parse_curriculum
from app.models import (
    Course,
    CourseLearningProgress,
    Classroom,
    Enrollment,
    GraphEdge,
    GraphNode,
    Problem,
    ProblemDraft,
    ProblemKnowledge,
    ObjectiveAttempt,
    ObjectiveQuestion,
    Submission,
    TestCase,
    TestResult,
    User,
    uid,
)
from app.repositories.catalog import problem_public, validate_knowledge_ids
from app.schemas import ProblemInput
from app.security import teacher
from app.services.learning import states
from app.services import course_scope, lesson_content, teaching_scope
from .routes import ok, require, user_public

router = APIRouter(prefix="/api/v1/teacher", dependencies=[Depends(teacher)])


def allowed_classes(db, user):
    return teaching_scope.classes(db, user)


def allowed_students(db, user):
    ids = [c.id for c in allowed_classes(db, user)]
    return set(db.scalars(select(Enrollment.user_id).where(Enrollment.class_id.in_(ids))))


def course_access(db, user, course_id):
    require(db, Course, course_id)
    if user.role != "admin" and course_id not in {c.course_id for c in allowed_classes(db, user)}:
        raise HTTPException(403, "不能管理其他教师的课程资源")


def report_pair_scope(db, classes, student_id=None):
    """Return distinct course/learner pairs authorized by the selected classes."""
    class_ids = [classroom.id for classroom in classes]
    if not class_ids:
        return None
    query = (
        select(Classroom.course_id.label("course_id"), Enrollment.user_id.label("user_id"))
        .join(Enrollment, Enrollment.class_id == Classroom.id)
        .where(Classroom.id.in_(class_ids))
    )
    if student_id is not None:
        query = query.where(Enrollment.user_id == student_id)
    return query.distinct().subquery()


def report_scope(db, user, course_id=None, student_id=None, class_id=None):
    """Resolve the teacher's course/learner scope once for every report query."""
    classes = allowed_classes(db, user)
    if course_id is not None:
        course_access(db, user, course_id)
        classes = [c for c in classes if c.course_id == course_id]
    if class_id is not None:
        classes = [c for c in classes if c.id == class_id]
        if not classes:
            raise HTTPException(404, "教学班不存在或没有权限")
    course_ids = sorted({c.course_id for c in classes})
    students = teaching_scope.student_ids(db, classes)
    if student_id is not None and student_id not in students:
        raise HTTPException(404, "学生不在可访问课程")
    if student_id is not None:
        students = {student_id}
    return classes, course_ids, students, report_pair_scope(db, classes, student_id)


def report_filter_options(db, user, course_id=None, class_id=None):
    """Keep selection options independent of the selected learner's statistics."""
    classes = [c for c in allowed_classes(db, user) if course_id is None or c.course_id == course_id]
    scoped = [c for c in classes if class_id is None or c.id == class_id]
    students = teaching_scope.student_ids(db, scoped)
    return {
        "courses": [dict(id=c.id, title=c.title) for c in db.scalars(
            select(Course).where(Course.id.in_(course_scope.course_ids(db, user))).order_by(Course.id))],
        "classes": [dict(id=c.id, title=c.title, course_id=c.course_id) for c in classes],
        "students": [dict(id=s.id, display_name=s.display_name) for s in db.scalars(
            select(User).where(User.id.in_(students)).order_by(User.display_name, User.id))],
    }


def report_submissions(db, pair_scope):
    if pair_scope is None:
        return select(Submission).where(False)
    return (
        select(Submission)
        .join(Problem)
        .join(
            pair_scope,
            and_(Problem.course_id == pair_scope.c.course_id, Submission.user_id == pair_scope.c.user_id),
        )
    )


def report_states(db, user, student_id, pair_scope):
    if pair_scope is None:
        return []
    courses = list(db.scalars(
        select(pair_scope.c.course_id).where(pair_scope.c.user_id == student_id).distinct()
    ))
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
        "by_type": {
            kind: {"attempt_count": 0, "correct_count": 0, "accuracy": None, "average_score": None}
            for kind in QUESTION_TYPES
        },
        "by_knowledge": [],
        "wrong_questions": [],
        "recent": [],
    }


def _objective_stats(db, pair_scope, students, limit=200):
    result = _empty_objective_stats()
    if pair_scope is None or not students:
        return result
    rows = list(
        db.scalars(
            select(ObjectiveAttempt)
            .join(ObjectiveQuestion, ObjectiveQuestion.id == ObjectiveAttempt.question_id)
            .join(
                pair_scope,
                and_(
                    ObjectiveQuestion.course_id == pair_scope.c.course_id,
                    ObjectiveAttempt.user_id == pair_scope.c.user_id,
                ),
            )
            .where(ObjectiveAttempt.user_id.in_(students))
            .order_by(ObjectiveAttempt.created_at.desc(), ObjectiveAttempt.id.desc())
        )
    )
    questions = {
        q.id: q
        for q in db.scalars(select(ObjectiveQuestion).where(ObjectiveQuestion.id.in_({r.question_id for r in rows})))
    }
    names = {
        n.id: n.name
        for n in db.scalars(
            select(GraphNode).where(
                GraphNode.id.in_({k for q in questions.values() for k in (q.content or {}).get("knowledge_ids", [])})
            )
        )
    }
    knowledge = defaultdict(lambda: {"attempt_count": 0, "correct_count": 0, "score": 0.0})
    wrong = defaultdict(lambda: {"attempt_count": 0, "wrong_count": 0, "title": "", "kind": "", "knowledge_points": []})
    score_ratios = []
    for row in rows:
        question = questions.get(row.question_id)
        content = (question.content if question else {}) or {}
        kind = question.question_type if question else content.get("kind", "unknown")
        stats = result["by_type"].setdefault(
            kind, {"attempt_count": 0, "correct_count": 0, "accuracy": None, "average_score": None}
        )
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
            result["recent"].append(
                {
                    "id": row.id,
                    "question_id": row.question_id,
                    "student_id": row.user_id,
                    "course_id": question.course_id if question else None,
                    "kind": kind,
                    "title": wrong[key]["title"],
                    "score": score,
                    "points": points,
                    "correct": correct,
                    "created_at": row.created_at,
                    "knowledge_points": wrong[key]["knowledge_points"],
                }
            )
    result["accuracy"] = result["correct_count"] / result["attempt_count"] if result["attempt_count"] else None
    result["average_score"] = sum(score_ratios) / len(score_ratios) * 100 if score_ratios else None
    for stats in result["by_type"].values():
        ratios = stats.pop("_ratios", [])
        stats["accuracy"] = stats["correct_count"] / stats["attempt_count"] if stats["attempt_count"] else None
        stats["average_score"] = sum(ratios) / len(ratios) * 100 if ratios else None
    result["by_knowledge"] = [
        {
            "id": kid,
            "name": names.get(kid, kid),
            "attempt_count": item["attempt_count"],
            "correct_count": item["correct_count"],
            "accuracy": item["correct_count"] / item["attempt_count"] if item["attempt_count"] else None,
        }
        for kid, item in sorted(knowledge.items(), key=lambda pair: (-pair[1]["attempt_count"], pair[0]))
    ]
    result["wrong_questions"] = [
        {"question_id": kid, **item}
        for kid, item in sorted(wrong.items(), key=lambda pair: (-pair[1]["wrong_count"], pair[0]))
        if item["wrong_count"]
    ][:20]
    return result


def _serialize_test_result(row, case):
    data = {
        "id": row.id,
        "test_case_id": row.test_case_id,
        "hidden": bool(case.hidden),
        "status": row.status,
        "passed": row.passed,
        "time": row.time,
        "memory": row.memory,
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
        select(TestResult, TestCase)
        .join(TestCase, TestCase.id == TestResult.test_case_id)
        .where(TestResult.submission_id == submission.id)
        .order_by(TestResult.id)
    ):
        tests.append(_serialize_test_result(row, case))
    data = {
        "id": submission.id,
        "problem_id": submission.problem_id,
        "problem_title": problem.title if problem else submission.problem_id,
        "course_id": problem.course_id if problem else None,
        "status": submission.status,
        "score": submission.score,
        "pass_ratio": submission.pass_ratio,
        "judge_mode": submission.judge_mode,
        "created_at": submission.created_at,
        "diagnostics": submission.diagnostics,
        "feedback": submission.feedback,
        "test_results": tests,
    }
    if include_code:
        data["code"] = submission.code
    return data


def _programming_stats(db, pair_scope, students, limit=200):
    result = {
        "submission_count": 0,
        "accepted_count": 0,
        "pass_rate": None,
        "average_score": None,
        "judge0_count": 0,
        "by_status": {},
        "by_knowledge": [],
        "recent": [],
    }
    if pair_scope is None or not students:
        return result
    rows = list(
        db.scalars(
            select(Submission)
            .join(Problem)
            .join(
                pair_scope,
                and_(Problem.course_id == pair_scope.c.course_id, Submission.user_id == pair_scope.c.user_id),
            )
            .where(Submission.user_id.in_(students))
            .order_by(Submission.created_at.desc(), Submission.id.desc())
        )
    )
    problem_ids = {s.problem_id for s in rows}
    mappings = defaultdict(list)
    for mapping in db.scalars(select(ProblemKnowledge).where(ProblemKnowledge.problem_id.in_(problem_ids))):
        mappings[mapping.problem_id].append(mapping.knowledge_id)
    names = {
        n.id: n.name
        for n in db.scalars(
            select(GraphNode).where(GraphNode.id.in_({k for values in mappings.values() for k in values}))
        )
    }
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
        {
            "id": kid,
            "name": names.get(kid, kid),
            **item,
            "pass_rate": item["accepted_count"] / item["submission_count"] if item["submission_count"] else None,
        }
        for kid, item in sorted(knowledge.items(), key=lambda pair: (-pair[1]["submission_count"], pair[0]))
    ]
    return result


def _current_readable_sections(db, courses):
    """Request-local current-edition section metadata for report aggregation."""
    available_by_edition = {}
    for course_id in courses:
        head = course_scope.published(db, course_id)
        if head is None:
            continue
        try:
            data = parse_curriculum(head.payload)
        except (ValidationError, ValueError):
            continue
        available_by_edition[(course_id, head.id)] = {
            section.id: lesson_content.section_learning_summary(db, head, data, section.id)
            for section in data.nodes
            if section.kind == "Section"
        }
    return available_by_edition


def _progress_stats(db, pair_scope, courses, students, available_by_edition=None):
    if pair_scope is None or not students:
        return {"learners": 0, "courses": []}
    rows = list(
        db.scalars(
            select(CourseLearningProgress)
            .join(
                pair_scope,
                and_(
                    CourseLearningProgress.course_id == pair_scope.c.course_id,
                    CourseLearningProgress.user_id == pair_scope.c.user_id,
                ),
            )
            .where(CourseLearningProgress.user_id.in_(students))
        )
    )
    by_course = defaultdict(lambda: {"students": set(), "read_sections": 0, "tracked_sections": 0})
    # Only count a section as read when its current published edition still
    # exposes the same readable blocks and the learner confirmed every block.
    # Historical progress rows remain available elsewhere but cannot inflate
    # current-course completion.
    if available_by_edition is None:
        available_by_edition = _current_readable_sections(db, courses)
    for row in rows:
        item = by_course[row.course_id]
        item["students"].add(row.user_id)
        sections = row.sections or {}
        item["tracked_sections"] += len(sections)
        available = available_by_edition.get((row.course_id, row.edition_id), {})
        for section_id, summary in available.items():
            if summary["availability"] != "available" or not summary["block_ids"]:
                continue
            stored = sections.get(section_id) or {}
            if stored.get("content_revision") != summary["content_revision"]:
                continue
            confirmed = stored.get("read_block_ids") or []
            if not isinstance(confirmed, list):
                continue
            confirmed = {block_id for block_id in confirmed if isinstance(block_id, str)}
            item["read_sections"] += int(set(summary["block_ids"]) <= confirmed)
    return {
        "learners": len({row.user_id for row in rows}),
        "courses": [
            {
                "course_id": cid,
                "students": len(item["students"]),
                "tracked_sections": item["tracked_sections"],
                "read_sections": item["read_sections"],
            }
            for cid, item in sorted(by_course.items())
        ],
    }


@router.get("/overview")
def overview(
    course_id: str | None = None,
    student_id: str | None = None,
    class_id: str | None = None,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    classes, courses, students, pair_scope = report_scope(db, user, course_id, student_id, class_id)
    filter_options = report_filter_options(db, user, course_id, class_id)
    rows = (
        list(db.scalars(report_submissions(db, pair_scope).where(Submission.user_id.in_(students))))
        if students
        else []
    )
    errors = Counter(d["error_pattern"] for s in rows for d in s.diagnostics)
    objective = _objective_stats(db, pair_scope, students)
    programming = _programming_stats(db, pair_scope, students)
    readable_sections = _current_readable_sections(db, courses)
    progress = _progress_stats(db, pair_scope, courses, students, readable_sections)
    learners = []
    for id in sorted(students):
        observed = [s for s in report_states(db, user, id, pair_scope) if s["observations"]]
        objective_attempts = _objective_stats(db, pair_scope, {id})["attempt_count"]
        programming_submissions = sum(s.user_id == id for s in rows)
        learner_progress = _progress_stats(db, pair_scope, courses, {id}, readable_sections)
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
            "filters": {"course_id": course_id, "student_id": student_id, "class_id": class_id},
            "filter_options": filter_options,
            "data_note": "仅展示授权课程内的真实作答、Judge0 提交和阅读进度；客观题与编程题分别统计，阅读进度按已确认的小节记录。",
        }
    )


@router.get("/students/{id}")
def student_detail(id: str, course_id: str | None = None, class_id: str | None = None,
                   user: User = Depends(teacher), db: Session = Depends(get_db)):
    _, courses, _, pair_scope = report_scope(db, user, course_id, id, class_id)
    objective = _objective_stats(db, pair_scope, {id})
    programming = _programming_stats(db, pair_scope, {id})
    rows = list(
        db.scalars(
            report_submissions(db, pair_scope)
            .where(Submission.user_id == id)
            .order_by(Submission.created_at.desc())
            .limit(100)
        )
    )
    return ok(
        {
            "user": user_public(db.get(User, id)),
            "course_id": course_id,
            "class_id": class_id,
            "states": report_states(db, user, id, pair_scope),
            "objective": objective,
            "programming": programming,
            "submissions": [_submission_public(db, s, include_code=True) for s in rows],
            "objective_attempts": objective["recent"],
            "progress": _progress_stats(db, pair_scope, courses, {id}),
        }
    )


@router.get("/report.csv")
def export(
    course_id: str | None = None,
    student_id: str | None = None,
    class_id: str | None = None,
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    _, courses, students, pair_scope = report_scope(db, user, course_id, student_id, class_id)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["学生ID", "姓名", "客观题作答数", "客观题正确率", "编程提交数", "编程通过率", "已阅小节数"])
    readable_sections = _current_readable_sections(db, courses)

    def safe(value):
        value = str(value)
        return "'" + value if value.startswith(("=", "+", "-", "@", "\t", "\r")) else value

    for id in sorted(students):
        objective = _objective_stats(db, pair_scope, {id})
        programming = _programming_stats(db, pair_scope, {id})
        progress = _progress_stats(db, pair_scope, courses, {id}, readable_sections)
        writer.writerow(
            [
                safe(id),
                safe(db.get(User, id).display_name),
                objective["attempt_count"],
                objective["accuracy"],
                programming["submission_count"],
                programming["pass_rate"],
                sum(row["read_sections"] for row in progress["courses"]),
            ]
        )
        continue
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
