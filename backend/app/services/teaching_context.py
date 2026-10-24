"""SQL facts and the planner's full legal pool, never its ranked shortlist."""

import hashlib
import json
from sqlalchemy import select
from fastapi import HTTPException
from app.algorithms.planner import build_plan
from app.adapters.embedding import space
from app.config import get_settings
from app.models import (
    ChatSession,
    CourseDocument,
    DocumentChunk,
    GraphNode,
    LearningPath,
    MasteryEvidence,
    PathItem,
    Problem,
    Project,
    ProjectWork,
    Resource,
    Submission,
    TestCase,
    TestResult,
)
from app.repositories.catalog import knowledge_ids
from app.schemas import ChatInput
from .learning import states
from .materials import course_ids
from .tutor_contract import build_context
from . import course_scope


def fingerprint(context):
    return hashlib.sha256(json.dumps(context, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def assemble(db, user, request):
    problem = db.get(Problem, request.problem_id)
    if not problem or problem.course_id not in course_ids(db, user):
        raise HTTPException(404, "当前课程题目不可用或无访问权限")
    payload = dict(problem_id=problem.id, message=request.question, hint_level=1)
    if request.current_code is not None:
        payload["current_code"] = request.current_code
    if "expected_path_id" in request.model_fields_set:
        payload["expected_path_id"] = request.expected_path_id
    if request.submission_id:
        selected = db.get(Submission, request.submission_id)
        if not selected or selected.user_id != user.id or selected.problem_id != problem.id:
            raise HTTPException(404, "评测记录不属于当前学生和题目")
        latest = db.scalar(
            select(Submission.id)
            .where(Submission.user_id == user.id, Submission.problem_id == problem.id)
            .order_by(Submission.created_at.desc(), Submission.id)
            .limit(1)
        )
        if request.submission_id != latest:
            raise HTTPException(409, "正式评测版本已更新，请基于最新评测获取教学建议")
        payload.update(focus="submission", analysis_submission_id=request.submission_id)
    tutor = build_context(
        db, user, ChatSession(id="teaching", user_id=user.id, problem_id=problem.id), ChatInput(**payload)
    )
    path = db.get(LearningPath, tutor.path.id) if tutor.path else None
    ai_managed = bool(path and (path.planning or {}).get("origin") == "llm_goal")
    goals = sorted(set((path.goals if path else []) + tutor.problem.knowledge_ids))
    nodes = {n.id: n.name for n in db.scalars(select(GraphNode).where(GraphNode.id.in_(course_scope.knowledge_ids(db, user, [problem.course_id]))))}
    edges = [
        (e.source, e.target)
        for e in course_scope.prerequisites(db, user, [problem.course_id])
    ]
    related = set(goals)
    while True:
        expanded = related | {a for a, b in edges if b in related}
        if expanded == related:
            break
        related = expanded
    context_limit = 120 if ai_managed else 40
    if not goals or len(related) > context_limit:
        raise HTTPException(422, f"请选择有知识映射且目标范围不超过{context_limit}个知识点的任务")
    learner = [s for s in states(db, user.id) if s["knowledge_id"] in related]
    pool, exercise_catalog = [], []
    passed = set(
        db.scalars(select(Submission.problem_id).where(Submission.user_id == user.id, Submission.pass_ratio == 1))
    )
    for kind, model in (("exercise", Problem), ("project", Project)):
        for item in db.scalars(select(model).where(model.course_id == problem.course_id).order_by(model.id)):
            if item.id not in course_scope.resource_ids(db, user, "problem" if kind == "exercise" else "project", [problem.course_id]):
                continue
            tags = sorted(knowledge_ids(db, "problem" if kind == "exercise" else "project", item.id))
            if not set(tags) & related:
                continue
            if kind == "exercise":
                if not db.scalar(select(TestCase.id).where(TestCase.problem_id == item.id).limit(1)):
                    continue  # A problem row without runnable official cases is not a usable exercise.
                exercise_catalog.append(dict(problem_id=item.id, knowledge_ids=tags, already_passed=item.id in passed))
                if item.id in passed and item.id != problem.id:
                    continue
            elif db.scalar(
                select(ProjectWork.id).where(
                    ProjectWork.user_id == user.id,
                    ProjectWork.project_id == item.id,
                    ProjectWork.status == "reviewed",
                    ProjectWork.score >= 60,
                )
            ):
                continue
            pool.append(
                dict(
                    task_type=kind,
                    target_id=item.id,
                    title=item.title,
                    knowledge_ids=tags,
                    difficulty=item.difficulty,
                    cognitive_load=item.difficulty + 1 if kind == "exercise" else item.cognitive_load,
                    source_type=item.source_type,
                    is_demo=item.is_demo,
                )
            )
    try:
        plan = build_plan(
            nodes,
            edges,
            {s["knowledge_id"]: s["mastery"] for s in learner},
            pool,
            goals,
            path.max_load if path else 6,
            {s["knowledge_id"] for s in learner if s["reading_completed"]},
            observations={s["knowledge_id"]: s["observations"] for s in learner},
            policy=get_settings().path_policy,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    eligible = plan.eligible_tasks
    if ai_managed:
        # An agreed AI route uses objective admission, not the old posterior/risk
        # shortlist. The model can keep challenging work that the student chose.
        from .route_catalog import ancestors, admitted_knowledge

        established = admitted_knowledge(db, user.id)
        graph = [dict(source=a, target=b) for a, b in edges]
        eligible = []
        for item in pool:
            tags = set(item["knowledge_ids"])
            required = ancestors(graph, tags)
            required = required | tags if item["task_type"] == "project" else required - tags
            if item["cognitive_load"] <= (path.max_load if path else 6) and required <= established:
                eligible.append({**item, "prerequisites": sorted(required)})
    candidates = []
    for item in sorted(eligible, key=lambda t: (t["task_type"], t["target_id"])):
        current = item["target_id"] == problem.id and item["task_type"] != "project"
        intents = ["continue"] if current else ["advance"]
        if item["task_type"] in {"diagnostic", "exercise"}:
            intents.append("diagnose")
        candidates.append(
            dict(
                id=f"{item['task_type']}:{item['target_id']}",
                kind=item["task_type"],
                target_id=item["target_id"],
                title=item["title"],
                knowledge_ids=item["knowledge_ids"],
                difficulty=item["difficulty"],
                cognitive_load=item["cognitive_load"],
                prerequisites=item["prerequisites"],
                allowed_intents=intents,
                source_type=item["source_type"],
                is_demo=item["is_demo"],
                url=f"/projects/{item['target_id']}"
                if item["task_type"] == "project"
                else f"/practice/{item['target_id']}",
            )
        )
    resources = []
    for r in db.scalars(select(Resource).where(Resource.knowledge_id.in_(related), Resource.id.in_(course_scope.resource_ids(db, user, "card"))).order_by(Resource.id)):
        if not r.content.strip():
            continue
        resources.append(
            dict(
                id=r.id,
                knowledge_id=r.knowledge_id,
                title=r.title,
                excerpt=r.content[:1000],
                source_type=r.source_type,
                is_demo=r.is_demo,
                revision=r.updated_at.isoformat(),
            )
        )
        candidates.append(
            dict(
                id=f"resource:{r.id}",
                kind="resource",
                target_id=r.id,
                title=r.title,
                knowledge_ids=[r.knowledge_id],
                allowed_intents=["review"],
                source_type=r.source_type,
                is_demo=r.is_demo,
                url=f"/graph?center={r.knowledge_id}",
            )
        )
    if len(candidates) > 80:
        raise HTTPException(422, "合法候选超过80项，请缩小学习目标")
    docs = list(
        db.scalars(
            select(CourseDocument)
            .where(
                CourseDocument.course_id == problem.course_id,
                CourseDocument.id.in_(course_scope.resource_ids(db, user, "document", [problem.course_id])),
                CourseDocument.published.is_(True),
                CourseDocument.status == "indexed",
                CourseDocument.embedding_space == space(get_settings()),
            )
            .order_by(CourseDocument.id)
        )
    )
    materials = []
    for doc in docs:
        if db.scalar(
            select(DocumentChunk.id)
            .where(DocumentChunk.document_id == doc.id, DocumentChunk.vector.is_not(None), DocumentChunk.content != "")
            .limit(1)
        ):
            materials.append(dict(id=doc.id, knowledge_ids=doc.knowledge_ids, revision=doc.updated_at.isoformat()))
    gaps, constrained = [], []
    for kid in sorted(related):
        if not any(kid in c["knowledge_ids"] and c["kind"] in {"diagnostic", "exercise"} for c in candidates):
            existing = [c["problem_id"] for c in exercise_catalog if kid in c["knowledge_ids"]]
            if existing:
                constrained.append(
                    dict(
                        knowledge_id=kid,
                        problem_ids=existing,
                        message="题目及正式用例实际存在，但已完成或当前先修/负荷约束未满足；不代表缺题",
                    )
                )
            else:
                gaps.append(dict(knowledge_id=kid, kind="usable_exercise", message="当前课程缺少有正式用例的适用练习"))
        if not any(kid in d["knowledge_ids"] for d in materials) and not any(
            r["knowledge_id"] == kid for r in resources
        ):
            gaps.append(
                dict(knowledge_id=kid, kind="usable_material", message="缺少可读取知识卡或已发布的有效课程索引")
            )
    recent = assessment_history(db, user.id, [problem.course_id], related)
    fallback_targets = [c["target_id"] for c in plan.tasks if c["task_type"] != "knowledge"]
    if ai_managed:
        legal_targets = {c["target_id"] for c in eligible}
        fallback_targets = [
            i.target_id
            for i in db.scalars(
                select(PathItem)
                .where(PathItem.path_id == path.id, PathItem.completed.is_(False))
                .order_by(PathItem.position)
            )
            if i.target_id in legal_targets
        ]
    return dict(
        version="teaching-context.v1",
        course_versions=course_scope.versions(db, [problem.course_id]),
        teaching_intent=request.intent,
        student_question=request.question,
        tutor=tutor.model_dump(),
        learner={
            "knowledge": [{**s, "id": s["knowledge_id"]} for s in learner],
            "goals": goals,
            "max_load": path.max_load if path else 6,
        },
        prerequisites=[dict(source=a, target=b) for a, b in edges if a in related and b in related],
        recent_assessments=recent,
        teaching_activities=activity_summaries(db, user.id, related),
        candidates=candidates,
        resources=resources,
        material_availability=materials,
        verified_resource_gaps=gaps,
        candidate_constraints=constrained,
        exercise_availability=exercise_catalog,
        planner_fallback=fallback_targets,
    )


def assessment_history(db, user_id, courses, related):
    recent = []
    seen = set()
    # Bounded public history. Distinct code versions; repeated submissions cannot manufacture a pattern.
    submissions = db.scalars(
        select(Submission)
        .join(Problem)
        .where(
            Submission.user_id == user_id,
            Problem.course_id.in_(courses),
            Submission.status.notin_(["queued", "judging", "service_error"]),
        )
        .order_by(Submission.created_at.desc(), Submission.id)
        .limit(60)
    )
    for submission in submissions:
        tags = sorted(knowledge_ids(db, "problem", submission.problem_id))
        key = (submission.problem_id, submission.code_hash)
        if not set(tags) & related or key in seen:
            continue
        seen.add(key)
        evidence_id = db.scalar(
            select(MasteryEvidence.id).where(
                MasteryEvidence.user_id == user_id, MasteryEvidence.submission_id == submission.id
            )
        )
        public = [
            dict(
                id=r.id,
                status=r.status,
                passed=r.passed,
                compile_error=r.compile_output[:1000],
                runtime_error=r.stderr[:600],
                stdout=r.stdout[:600],
                expected_output=t.expected_output[:600],
            )
            for r, t in db.execute(
                select(TestResult, TestCase)
                .join(TestCase)
                .where(TestResult.submission_id == submission.id, TestCase.hidden.is_(False))
                .order_by(TestResult.id)
                .limit(3)
            )
        ]
        recent.append(
            dict(
                submission_id=submission.id,
                problem_id=submission.problem_id,
                code_hash=submission.code_hash,
                status=submission.status,
                judge_mode=submission.judge_mode,
                pass_ratio=submission.pass_ratio,
                knowledge_ids=tags,
                public_results=public,
                mastery_evidence_id=evidence_id,
                updated_at=submission.updated_at.isoformat(),
                assistance=(submission.feedback or {}).get("assistance", {"recorded": None}),
            )
        )
        if len(recent) == 8:
            break
    return recent


def activity_summaries(db, user_id, related):
    from .guided import summaries

    return summaries(db, user_id, related)
