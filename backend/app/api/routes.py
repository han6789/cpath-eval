import time
from datetime import datetime, timezone
from collections import defaultdict, deque

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.encoders import jsonable_encoder
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.config import get_settings
from app.db import get_db
from app.models import (
    AuthSession,
    ChatSession,
    ChatMessage,
    Course,
    GraphEdge,
    GraphNode,
    LearningPath,
    ObjectiveAttempt,
    ObjectiveQuestion,
    PathItem,
    Problem,
    Project,
    Resource,
    Submission,
    TestCase,
    User,
)
from app.repositories.catalog import node_public, problem_public, project_public, validate_knowledge_ids
from app.schemas import ChatInput, CodeInput, LoginInput, PasswordInput, PathInput, RunInput
from app.product import require_legacy_learning
from app.security import current_user, dummy_verify, hash_password, issue_token, token_hash, verify_password
from app.services import catalog_search, learning
from app.services.materials import course_ids
from app.services.chat import chat, session_history
from app.services.judging import enqueue, public_diagnostics, submission_public
from app.services.execution import get_judge, require_runtime, run_code, runtime_status
from app.services.oj_timing import elapsed_ms, emit

router = APIRouter(prefix="/api/v1")
attempts = defaultdict(deque)


def ok(data, **meta):
    # SQLite returns timezone-naive UTC timestamps; always send an explicit offset.
    encoded = jsonable_encoder(
        data,
        custom_encoder={
            datetime: lambda value: (
                value.replace(tzinfo=timezone.utc).isoformat()
                if value.tzinfo is None
                else value.astimezone(timezone.utc).isoformat()
            )
        },
    )
    return {"data": encoded, "meta": meta, "error": None}


def require(db, model, id):
    obj = db.get(model, id)
    if not obj:
        raise HTTPException(404, "资源不存在")
    return obj


@router.post("/auth/login")
def login(payload: LoginInput, request: Request, db: Session = Depends(get_db)):
    key = (request.client.host if request.client else "unknown", payload.username)
    stamp = time.monotonic()
    if len(attempts) > 10000:
        # 逐键淘汰最旧记录：整体清空会让攻击者灌满字典后一键重置所有限流。
        attempts.pop(next(iter(attempts)), None)
    queue = attempts[key]
    while queue and queue[0] < stamp - 60:
        queue.popleft()
    if len(queue) >= 10:
        raise HTTPException(429, "登录尝试过多，请一分钟后重试")
    queue.append(stamp)
    user = db.scalar(select(User).where(User.username == payload.username))
    if user is None:
        # 与真实校验相同的 PBKDF2 开销，避免响应时间差异暴露用户名是否存在。
        dummy_verify(payload.password)
        raise HTTPException(401, "用户名或密码错误")
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(401, "用户名或密码错误")
    queue.clear()
    return ok({"token": issue_token(db, user), "user": user_public(user)})


def user_public(user):
    return {"id": user.id, "username": user.username, "display_name": user.display_name, "role": user.role}


@router.get("/auth/me")
def me(user: User = Depends(current_user)):
    return ok(user_public(user))


@router.post("/auth/logout")
def logout(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    digest = token_hash(request.headers["Authorization"].split(" ", 1)[1])
    session = db.scalar(select(AuthSession).where(AuthSession.token_hash == digest))
    if session:
        db.delete(session)
    db.commit()
    return ok({"logged_out": True})


@router.post("/auth/password")
def change_password(payload: PasswordInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(400, "原密码错误")
    user.password_hash = hash_password(payload.new_password)
    for session in db.scalars(select(AuthSession).where(AuthSession.user_id == user.id)):
        db.delete(session)
    db.commit()
    return ok({"changed": True, "message": "密码已修改，所有登录会话已失效"})


@router.get("/courses")
def courses(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.services import course_scope

    visible = course_ids(db, user)
    if user.role == "student" and not get_settings().legacy_learning_enabled:
        visible = course_scope.published_course_ids(db, user)
    return ok([{"id": c.id, "title": c.title, "description": c.description}
               for c in db.scalars(select(Course).where(Course.id.in_(visible)))])


@router.get("/problems")
def problems(
    response: Response,
    q: str = Query(default="", max_length=100),
    difficulty: int | None = Query(default=None, ge=1, le=5),
    page: int | None = Query(default=None, ge=1),
    page_size: int | None = Query(default=None, ge=1, le=catalog_search.PAGE_SIZE_MAX),
    course_id: str | None = Query(default=None, max_length=80),
    section_id: str | None = Query(default=None, max_length=80),
    knowledge_ids: list[str] | None = Query(default=None),
    ids: list[str] | None = Query(default=None),
    edition_id: str | None = Query(default=None, max_length=80),
    expected_revision: int | None = Query(default=None, ge=0),
    expected_edition_id: str | None = Query(default=None, max_length=80),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    if page is None:
        if any(
            value is not None
            for value in (
                page_size,
                course_id,
                section_id,
                knowledge_ids,
                ids,
                edition_id,
                expected_revision,
                expected_edition_id,
            )
        ):
            raise HTTPException(422, "分页搜索参数必须与 page 一起使用")
        from app.services import course_scope

        query = select(Problem).where(Problem.id.in_(course_scope.resource_ids(db, user, "problem"))).order_by(Problem.created_at, Problem.id)
        if q:
            query = query.where(Problem.title.contains(q, autoescape=True))
        if difficulty:
            query = query.where(Problem.difficulty == difficulty)
        return ok([problem_public(db, p) for p in db.scalars(query.limit(200))])
    response.headers["Cache-Control"] = "no-store"
    return ok(
        catalog_search.problems(
            db,
            user,
            page=page,
            page_size=page_size,
            q=q,
            difficulty=difficulty,
            course_id=course_id,
            knowledge_ids=knowledge_ids,
            section_id=section_id,
            ids=ids,
            edition_id=edition_id,
            expected_revision=expected_revision,
            expected_edition_id=expected_edition_id,
        )
    )


@router.get("/problems/{id}")
def problem(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.services.course_scope import require_resource

    return ok(problem_public(db, require_resource(db, user, "problem", id), True))


@router.get("/projects", dependencies=[Depends(require_legacy_learning)])
def projects(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.services import course_scope

    return ok(
        [
            project_public(db, p)
            for p in db.scalars(
                select(Project).where(Project.id.in_(course_scope.resource_ids(db, user, "project"))).order_by(Project.id).limit(300)
            )
        ]
    )


@router.get("/projects/{id}", dependencies=[Depends(require_legacy_learning)])
def project(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.services.course_scope import require_resource

    require_resource(db, user, "project", id)
    p = require(db, Project, id)
    if p.course_id not in course_ids(db, user):
        raise HTTPException(404, "项目不存在或没有访问权限")
    return ok(project_public(db, p))


@router.post("/submissions", status_code=201)
def submit(
    payload: CodeInput,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    runtime=Depends(runtime_status),
):
    require_runtime(runtime)
    started = time.perf_counter()
    from app.services.route_catalog import require_problem_admission

    require_problem_admission(db, user.id, payload.problem_id)
    from app.services.course_scope import require_resource

    submission = enqueue(db, user, require_resource(db, user, "problem", payload.problem_id), payload.code)
    request.state.submission_id = submission.id
    emit("api_enqueued", submission.id, enqueue_ms=elapsed_ms(started), language_check_ms=runtime.get("check_ms"))
    return ok(submission_public(db, submission))


@router.get("/judge/runtime")
def judge_runtime(user: User = Depends(current_user), runtime=Depends(runtime_status)):
    return ok(runtime)


@router.post("/runs")
def self_test(
    payload: RunInput,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    runtime=Depends(runtime_status),
    judge=Depends(get_judge),
):
    require_runtime(runtime)
    # Only caller-provided input is used; never load public/hidden TestCase data.
    from app.services.course_scope import require_resource

    result = run_code(user.id, require_resource(db, user, "problem", payload.problem_id), payload, judge)
    return ok({**result, "runtime": runtime})


@router.get("/submissions")
def submissions(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Submission).where(Submission.user_id == user.id).order_by(Submission.created_at.desc()).limit(50)
    )
    return ok(
        [
            {
                k: getattr(s, k)
                for k in ("id", "problem_id", "status", "score", "pass_ratio", "judge_mode", "created_at")
            }
            for s in rows
        ]
    )


@router.get("/submissions/{id}")
def submission(id: str, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = require(db, Submission, id)
    if s.user_id != user.id:
        raise HTTPException(404, "提交不存在")
    request.state.submission_id = s.id
    return ok(submission_public(db, s))


@router.get("/knowledge")
def knowledge(
    response: Response,
    q: str | None = Query(default=None, max_length=100),
    page: int | None = Query(default=None, ge=1),
    page_size: int | None = Query(default=None, ge=1, le=catalog_search.PAGE_SIZE_MAX),
    course_id: str | None = Query(default=None, max_length=80),
    chapter_id: str | None = Query(default=None, max_length=80),
    section_id: str | None = Query(default=None, max_length=80),
    ids: list[str] | None = Query(default=None),
    edition_id: str | None = Query(default=None, max_length=80),
    expected_revision: int | None = Query(default=None, ge=0),
    expected_edition_id: str | None = Query(default=None, max_length=80),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    if page is None:
        if any(
            value is not None
            for value in (
                q,
                page_size,
                course_id,
                chapter_id,
                section_id,
                ids,
                edition_id,
                expected_revision,
                expected_edition_id,
            )
        ):
            raise HTTPException(422, "分页搜索参数必须与 page 一起使用")
        from app.services import course_scope

        return ok(
            [
                node_public(n)
                for n in db.scalars(select(GraphNode).where(GraphNode.id.in_(course_scope.knowledge_ids(db, user))).order_by(GraphNode.id))
            ]
        )
    response.headers["Cache-Control"] = "no-store"
    return ok(
        catalog_search.knowledge(
            db,
            user,
            page=page,
            page_size=page_size,
            q=q,
            course_id=course_id,
            chapter_id=chapter_id,
            section_id=section_id,
            ids=ids,
            edition_id=edition_id,
            expected_revision=expected_revision,
            expected_edition_id=expected_edition_id,
        )
    )


@router.get("/graph", dependencies=[Depends(require_legacy_learning)])
def graph(
    q: str = Query(default="", max_length=100),
    chapter: str = "",
    knowledge_type: str = "",
    center: str | None = None,
    depth: int = Query(default=1, ge=1, le=2),
    relation: str = "",
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    from app.adapters.graph import Neo4jGraph
    from app.services import course_scope

    visible = course_scope.knowledge_ids(db, user)
    query = select(GraphNode).where(GraphNode.id.in_(visible)).order_by(GraphNode.id)
    if q:
        query = query.where(GraphNode.name.contains(q, autoescape=True))
    if chapter:
        query = query.where(GraphNode.chapter == chapter)
    if knowledge_type:
        query = query.where(GraphNode.knowledge_type == knowledge_type)
    if center:
        require(db, GraphNode, center)
        if center not in visible:
            raise HTTPException(404, "知识点不存在或没有权限")
        ids = {center}
        for _ in range(depth):
            edges = db.scalars(select(GraphEdge).where((GraphEdge.source.in_(ids)) | (GraphEdge.target.in_(ids))))
            for e in edges:
                if (
                    (not relation or e.kind == relation)
                    and e.source in visible and e.target in visible
                    and db.get(GraphNode, e.source).kind == "KnowledgePoint"
                    and db.get(GraphNode, e.target).kind == "KnowledgePoint"
                ):
                    ids.update((e.source, e.target))
        ids = {center} | set(sorted(ids - {center})[:59])
    else:
        ids = set(db.scalars(query.with_only_columns(GraphNode.id).limit(32)))
    settings = get_settings()
    if settings.graph_backend == "neo4j":
        adapter = Neo4jGraph(settings)
        try:
            nodes, edges = adapter.query(list(ids))
        finally:
            adapter.close()
    else:
        nodes = [node_public(n) for n in db.scalars(select(GraphNode).where(GraphNode.id.in_(ids)))]
        edges = [
            {k: getattr(e, k) for k in ("id", "source", "target", "kind")}
            for e in db.scalars(select(GraphEdge).where(GraphEdge.source.in_(ids), GraphEdge.target.in_(ids)))
        ]
    if relation:
        edges = [e for e in edges if e["kind"] == relation]
    mastery = {s["knowledge_id"]: s["mastery"] if s["observations"] else None for s in learning.states(db, user.id, learning_scope=True)}
    for n in nodes:
        n["mastery"] = mastery.get(n["id"])
    return ok({"nodes": nodes, "edges": edges}, backend=settings.graph_backend, limit=60 if center else 32)


@router.get("/knowledge/{id}")
def knowledge_detail(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.models import ProblemKnowledge, ProjectKnowledge
    from app.services import course_scope

    n = require(db, GraphNode, id)
    if n.kind != "KnowledgePoint" or id not in course_scope.knowledge_ids(db, user):
        raise HTTPException(404, "知识点不存在")
    before = list(
        db.scalars(select(GraphEdge.source).where(GraphEdge.target == id, GraphEdge.kind == "PREREQUISITE_OF"))
    )
    after = list(
        db.scalars(select(GraphEdge.target).where(GraphEdge.source == id, GraphEdge.kind == "PREREQUISITE_OF"))
    )
    visible = course_scope.knowledge_ids(db, user)
    before, after = [k for k in before if k in visible], [k for k in after if k in visible]
    return ok(
        {
            **node_public(n),
            "prerequisites": [node_public(db.get(GraphNode, k)) for k in before],
            "successors": [node_public(db.get(GraphNode, k)) for k in after],
            "problems": [
                problem_public(db, p)
                for p in db.scalars(
                    select(Problem)
                    .join(ProblemKnowledge, Problem.id == ProblemKnowledge.problem_id)
                    .where(ProblemKnowledge.knowledge_id == id, Problem.id.in_(course_scope.resource_ids(db, user, "problem")))
                )
            ],
            "projects": [
                project_public(db, p)
                for p in db.scalars(
                    select(Project)
                    .join(ProjectKnowledge, Project.id == ProjectKnowledge.project_id)
                    .where(ProjectKnowledge.knowledge_id == id, Project.id.in_(course_scope.resource_ids(db, user, "project")))
                )
            ],
            "resources": [
                {"id": r.id, "title": r.title, "content": r.content, "source_type": r.source_type, "is_demo": r.is_demo}
                for r in db.scalars(select(Resource).where(Resource.knowledge_id == id, Resource.id.in_(course_scope.resource_ids(db, user, "card"))))
            ],
        }
    )


@router.get("/learning/states")
def learner_states(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(learning.states(db, user.id, learning_scope=True))


@router.get("/learning/path")
def path(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not get_settings().legacy_learning_enabled:
        return ok(None)
    p = db.scalar(
        select(LearningPath)
        .where(LearningPath.user_id == user.id, LearningPath.active.is_(True))
        .order_by(LearningPath.created_at.desc())
    )
    return ok(learning.path_public(db, p))


@router.post("/learning/path", dependencies=[Depends(require_legacy_learning)])
def new_path(payload: PathInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if payload.goals and not validate_knowledge_ids(db, payload.goals):
        raise HTTPException(422, "目标包含无效知识点")
    db.scalar(select(User).where(User.id == user.id).with_for_update())
    active = db.scalar(select(LearningPath).where(LearningPath.user_id == user.id, LearningPath.active.is_(True)))
    if active and (active.planning or {}).get("origin") == "llm_goal" and not payload.replace_ai:
        raise HTTPException(409, "当前为已确认AI路线，切换规则规划需明确确认")
    try:
        p = learning.generate_path(db, user.id, payload.goals or None, payload.max_load, replace_ai=payload.replace_ai)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    db.commit()
    return ok(learning.path_public(db, p))


@router.post("/learning/items/{id}/complete", dependencies=[Depends(require_legacy_learning)])
def complete_item(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = require(db, PathItem, id)
    path = require(db, LearningPath, item.path_id)
    if path.user_id != user.id:
        raise HTTPException(404, "学习任务不存在")
    if item.task_type != "knowledge":
        raise HTTPException(409, "练习由通过评测自动完成；项目需教师按评分标准审核")
    db.scalar(select(User).where(User.id == user.id).with_for_update())
    db.refresh(path)
    if item.completed:
        active = db.scalar(select(LearningPath).where(LearningPath.user_id == user.id, LearningPath.active.is_(True)))
        return ok(learning.path_public(db, active))
    if not path.active:
        raise HTTPException(409, "路径已更新，请刷新后完成当前版本的任务")
    if item.evidence.get("resource_gap"):
        raise HTTPException(409, "该项是补充诊断资源建议，不能标记为已完成评测")
    if (path.planning or {}).get("origin") == "llm_goal":
        from app.services.route_catalog import item_admission

        admission = item_admission(db, user.id, {"evidence": item.evidence})
        if not admission["ready"]:
            raise HTTPException(409, admission["message"])
    item.completed = True
    db.flush()
    p = learning.generate_path(
        db,
        user.id,
        trigger={"kind": "reading", "item_id": item.id, "reason": "知识卡已阅读；只更新学习进度，不增加掌握度证据"},
    )
    db.commit()
    return ok(learning.path_public(db, p))


def public_cases_by_problem(db, submissions):
    cases = {}
    if submissions:
        for problem_id, test_id in db.execute(
            select(TestCase.problem_id, TestCase.id).where(
                TestCase.problem_id.in_({s.problem_id for s in submissions}), TestCase.hidden.is_(False)
            )
        ):
            cases.setdefault(problem_id, set()).add(test_id)
    return cases


@router.get("/learning/report")
def report(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from collections import Counter

    rows = list(db.scalars(select(Submission).where(Submission.user_id == user.id).order_by(Submission.created_at)))
    course_scope_ids = course_ids(db, user)
    objective_rows = list(db.execute(
        select(ObjectiveAttempt, ObjectiveQuestion)
        .join(ObjectiveQuestion, ObjectiveQuestion.id == ObjectiveAttempt.question_id)
        .where(ObjectiveAttempt.user_id == user.id, ObjectiveQuestion.course_id.in_(course_scope_ids))
        .order_by(ObjectiveAttempt.created_at)
    )) if course_scope_ids else []
    objective_by_type = {}
    objective_points = []
    objective_attempts = []
    knowledge_ids = {
        kid
        for _, question in objective_rows
        for kid in ((question.content or {}).get("knowledge_ids") or [])
    }
    knowledge_names = {n.id: n.name for n in db.scalars(select(GraphNode).where(GraphNode.id.in_(knowledge_ids)))}
    for attempt, question in objective_rows:
        result = attempt.result or {}
        kind = question.question_type
        stats = objective_by_type.setdefault(kind, {"attempt_count": 0, "correct_count": 0, "earned_points": 0.0, "total_points": 0.0})
        score = float(result.get("score") or 0)
        points = float(result.get("points") or (question.content or {}).get("points") or 0)
        correct = bool(result.get("correct"))
        stats["attempt_count"] += 1
        stats["correct_count"] += int(correct)
        stats["earned_points"] += score
        stats["total_points"] += points
        objective_points.append((score, points))
        content = question.content or {}
        objective_attempts.append({
            "id": attempt.id,
            "question_id": question.id,
            "kind": kind,
            "title": content.get("title") or question.id,
            "score": score,
            "points": points,
            "correct": correct,
            "created_at": attempt.created_at,
            "knowledge_points": [
                {"id": kid, "name": knowledge_names.get(kid, kid)}
                for kid in (content.get("knowledge_ids") or [])
            ],
        })
    for stats in objective_by_type.values():
        stats["accuracy"] = stats["correct_count"] / stats["attempt_count"] if stats["attempt_count"] else None
        stats["average_score"] = (
            stats["earned_points"] / stats["total_points"] * 100 if stats["total_points"] else None
        )
    objective_summary = {
        "attempt_count": len(objective_attempts),
        "correct_count": sum(int(item["correct"]) for item in objective_attempts),
        "accuracy": (
            sum(int(item["correct"]) for item in objective_attempts) / len(objective_attempts)
            if objective_attempts else None
        ),
        "average_score": sum(score for score, _ in objective_points) / len(objective_points) if objective_points else None,
        "by_type": objective_by_type,
    }
    public_cases = public_cases_by_problem(db, rows)
    errors = Counter(
        d["error_pattern"]
        for s in rows
        for d in public_diagnostics(s.diagnostics, public_cases.get(s.problem_id, set()))
    )
    return ok(
        {
            "states": learning.states(db, user.id, learning_scope=True),
            "trend": [
                {"id": s.id, "at": s.created_at, "score": s.score, "status": s.status, "problem_id": s.problem_id}
                for s in rows
            ],
            "errors": dict(errors),
            "objective_summary": objective_summary,
            "objective_attempts": objective_attempts[-100:],
            "data_note": "掌握度是提交证据驱动的推断；无记录知识点显示未观测先验，不视为真实掌握成绩。",
        }
    )


@router.get("/learning/knowledge/{id}/history")
def knowledge_history(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.models import ProblemKnowledge, ProjectKnowledge, ProjectWork
    from app.services import course_scope

    node = require(db, GraphNode, id)
    if node.kind != "KnowledgePoint" or id not in course_scope.knowledge_ids(db, user):
        raise HTTPException(404, "知识点不存在")
    submissions = list(
        db.scalars(
            select(Submission)
            .join(ProblemKnowledge, ProblemKnowledge.problem_id == Submission.problem_id)
            .where(Submission.user_id == user.id, ProblemKnowledge.knowledge_id == id)
            .order_by(Submission.created_at.desc())
        )
    )
    public_cases = public_cases_by_problem(db, submissions)
    works = list(
        db.scalars(
            select(ProjectWork)
            .join(ProjectKnowledge, ProjectKnowledge.project_id == ProjectWork.project_id)
            .where(
                ProjectWork.user_id == user.id, ProjectKnowledge.knowledge_id == id, ProjectWork.status == "reviewed"
            )
            .order_by(ProjectWork.created_at.desc())
        )
    )
    return ok(
        {
            "name": node.name,
            "submissions": [
                {
                    "id": s.id,
                    "problem_id": s.problem_id,
                    "status": s.status,
                    "score": s.score,
                    "created_at": s.created_at,
                    "diagnostics": [
                        d
                        for d in public_diagnostics(s.diagnostics, public_cases.get(s.problem_id, set()))
                        if d["knowledge_id"] == id
                    ],
                    "mastery_counted": s.feedback.get("mastery_updated", False),
                }
                for s in submissions
            ],
            "project_reviews": [
                {
                    "id": w.id,
                    "project_id": w.project_id,
                    "score": w.score,
                    "review": w.review,
                    "created_at": w.created_at,
                }
                for w in works
            ],
        }
    )


@router.get("/chat/sessions")
def sessions(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.services.tutor_contract import lesson_context_map

    rows = list(
        db.scalars(
            select(ChatSession)
            .where(ChatSession.user_id == user.id)
            .order_by(ChatSession.created_at.desc())
            .limit(50)
        )
    )
    bindings = lesson_context_map(db, [row.id for row in rows])
    first_messages = {}
    for message in db.scalars(select(ChatMessage).where(ChatMessage.session_id.in_([r.id for r in rows]))
                             .order_by(ChatMessage.created_at)):
        first_messages.setdefault(message.session_id, message)
    return ok(
        [
            {
                "id": row.id,
                "problem_id": row.problem_id,
                "created_at": row.created_at,
                "lesson_context": bindings.get(row.id),
                "course_id": (first_messages[row.id].evidence or {}).get("course_id") if row.id in first_messages else None,
            }
            for row in rows
        ]
    )


@router.get("/chat/sessions/{id}")
def messages(id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = require(db, ChatSession, id)
    if s.user_id != user.id:
        raise HTTPException(404, "会话不存在")
    return ok(session_history(db, user, s))


@router.post("/chat")
def send_chat(payload: ChatInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(chat(db, user, payload))
