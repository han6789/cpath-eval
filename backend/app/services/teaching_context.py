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
    GraphEdge,
    GraphNode,
    LearningPath,
    MasteryEvidence,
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
    goals = sorted(set((path.goals if path else []) + tutor.problem.knowledge_ids))
    nodes = {n.id: n.name for n in db.scalars(select(GraphNode).where(GraphNode.kind == "KnowledgePoint"))}
    edges = [
        (e.source, e.target)
        for e in db.scalars(
            select(GraphEdge).where(GraphEdge.kind == "PREREQUISITE_OF").order_by(GraphEdge.source, GraphEdge.target)
        )
    ]
    related = set(goals)
    while True:
        expanded = related | {a for a, b in edges if b in related}
        if expanded == related:
            break
        related = expanded
    if not goals or len(related) > 40:
        raise HTTPException(422, "请选择有知识映射且目标范围不超过40个知识点的任务")
    learner = [s for s in states(db, user.id) if s["knowledge_id"] in related]
    pool, exercise_catalog = [], []
    passed = set(
        db.scalars(select(Submission.problem_id).where(Submission.user_id == user.id, Submission.pass_ratio == 1))
    )
    for kind, model in (("exercise", Problem), ("project", Project)):
        for item in db.scalars(select(model).where(model.course_id == problem.course_id).order_by(model.id)):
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
    candidates = []
    for item in sorted(plan.eligible_tasks, key=lambda t: (t["task_type"], t["target_id"])):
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
    for r in db.scalars(select(Resource).where(Resource.knowledge_id.in_(related)).order_by(Resource.id)):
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
    recent = []
    seen = set()
    # Bounded public history. Distinct code versions; repeated submissions cannot manufacture a pattern.
    submissions = db.scalars(
        select(Submission)
        .join(Problem)
        .where(
            Submission.user_id == user.id,
            Problem.course_id == problem.course_id,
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
                MasteryEvidence.user_id == user.id, MasteryEvidence.submission_id == submission.id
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
            )
        )
        if len(recent) == 8:
            break
    return dict(
        version="teaching-context.v1",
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
        candidates=candidates,
        resources=resources,
        material_availability=materials,
        verified_resource_gaps=gaps,
        candidate_constraints=constrained,
        exercise_availability=exercise_catalog,
        planner_fallback=[c["target_id"] for c in plan.tasks if c["task_type"] != "knowledge"],
    )
