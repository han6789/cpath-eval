from sqlalchemy import select, update
from datetime import timezone
import hashlib
import json
from app.algorithms.assessment import posterior, update_mastery
from app.algorithms.planner import build_plan
from app.algorithms.planning_policy import knowledge_status
from app.config import get_settings
from app.models import (
    GraphNode,
    KnowledgeState,
    LearningPath,
    MasteryEvidence,
    PathItem,
    Problem,
    Project,
    ProjectWork,
    Submission,
    User,
)
from app.repositories.catalog import knowledge_ids
from .materials import course_ids
from . import course_scope


def states(db, user_id, *, learning_scope: bool = False):
    """学生自己的学习视图用 learning_scope=True（只看已发布课程）；
    教师查看学生证据时保持完整口径，避免把真实提交显示成未观测。"""
    user = db.get(User, user_id)
    visible = (
        course_scope.learning_knowledge_ids(db, user)
        if learning_scope
        else course_scope.knowledge_ids(db, user)
    )
    existing = {s.knowledge_id: s for s in db.scalars(select(KnowledgeState).where(KnowledgeState.user_id == user_id))}
    policy = get_settings().path_policy
    read = set(
        db.scalars(
            select(PathItem.target_id)
            .join(LearningPath, PathItem.path_id == LearningPath.id)
            .where(LearningPath.user_id == user_id, PathItem.task_type == "knowledge", PathItem.completed.is_(True))
        )
    )
    return [
        {
            "knowledge_id": n.id,
            "name": n.name,
            "chapter": n.chapter,
            **(posterior(existing[n.id].alpha, existing[n.id].beta) if n.id in existing else posterior(1, 1)),
            "observations": existing[n.id].observations if n.id in existing else 0,
            "data_source": "submission_evidence"
            if n.id in existing and existing[n.id].observations
            else "unobserved_prior",
            "knowledge_status": knowledge_status(
                existing[n.id].alpha / (existing[n.id].alpha + existing[n.id].beta), existing[n.id].observations, policy
            )
            if n.id in existing
            else "unobserved",
            "reading_completed": n.id in read,
        }
        for n in db.scalars(select(GraphNode).where(GraphNode.id.in_(visible)).order_by(GraphNode.id))
    ]


def apply_evidence(db, s: Submission, tags: list[str]):
    duplicate = (
        db.scalar(
            select(MasteryEvidence.id).where(
                MasteryEvidence.user_id == s.user_id,
                MasteryEvidence.problem_id == s.problem_id,
                MasteryEvidence.code_hash == s.code_hash,
            )
        )
        is not None
    )
    evidence_count = len(
        list(
            db.scalars(
                select(MasteryEvidence.id).where(
                    MasteryEvidence.user_id == s.user_id, MasteryEvidence.problem_id == s.problem_id
                )
            )
        )
    )
    if duplicate or evidence_count >= 5:
        return False
    db.add(MasteryEvidence(user_id=s.user_id, problem_id=s.problem_id, code_hash=s.code_hash, submission_id=s.id))
    for k in tags:
        state = db.scalar(
            select(KnowledgeState).where(KnowledgeState.user_id == s.user_id, KnowledgeState.knowledge_id == k)
        )
        if not state:
            state = KnowledgeState(user_id=s.user_id, knowledge_id=k, alpha=1, beta=1, observations=0)
            db.add(state)
        state.alpha, state.beta, changed = update_mastery(state.alpha, state.beta, s.pass_ratio, evidence_count)
        state.observations += int(changed)
    db.flush()
    return True


def _course_anchor_goals(db, user, visible, limit=4):
    """没有显式目标时，从学生第一门已发布课程的开头取知识点作为起点。"""
    for course_id in course_scope.published_course_ids(db, user):
        ordered = [
            kid
            for kid in course_scope.ordered_knowledge_ids(db, course_id)
            if kid in visible
        ]
        if ordered:
            return ordered[:limit]
    return []


def generate_path(db, user_id, goals=None, max_load=None, *, trigger=None, replace_ai=False):
    implicit_goals = goals is None
    latest = db.scalar(
        select(LearningPath)
        .where(LearningPath.user_id == user_id, LearningPath.active.is_(True))
        .order_by(LearningPath.created_at.desc())
    )
    # Confirmed AI routes are student-owned plans. Assessment/read events may
    # update completion/evidence, but must not replace the agreed route by rules.
    if latest and (latest.planning or {}).get("origin") == "llm_goal" and not replace_ai:
        return latest
    if goals is None:
        goals = list(latest.goals) if latest else ["kp-01-01", "kp-01-09", "kp-02-01", "kp-02-06"]
        # Keep explicit goals while adding recent inferred gaps for remediation.
        recent = list(
            db.scalars(
                select(Submission)
                .join(MasteryEvidence, MasteryEvidence.submission_id == Submission.id)
                .where(Submission.user_id == user_id, Submission.pass_ratio < 1)
                .order_by(Submission.created_at.desc())
                .limit(5)
            )
        )
        for submission in recent:
            for d in submission.diagnostics:
                if d["knowledge_id"] not in goals and len(goals) < 10:
                    goals.append(d["knowledge_id"])
    max_load = max_load if max_load is not None else latest.max_load if latest else 6
    user = db.get(User, user_id)
    visible = course_scope.learning_knowledge_ids(db, user)
    if implicit_goals and any(g not in visible for g in goals):
        # 课程范围变化（例如从遗留演示课切换到已发布课程）时，规则路径要跟着重建；
        # 先保留仍可见的目标，没有可见目标就从课程开头开始。
        goals = [g for g in goals if g in visible]
        if not goals:
            goals = _course_anchor_goals(db, user, visible)
        if not goals:
            if latest:
                # 当前范围没有任何可执行课程内容时不改写学生已有计划。
                return latest
            assessed = db.scalar(select(Submission).where(Submission.user_id == user_id)
                                 .order_by(Submission.created_at.desc()).limit(1))
            goals = sorted(set(knowledge_ids(db, "problem", assessed.problem_id)) & visible) if assessed else []
    knowledge = {n.id: n.name for n in db.scalars(select(GraphNode).where(GraphNode.id.in_(visible)))}
    learner_states = states(db, user_id)
    mastery = {s["knowledge_id"]: s["mastery"] for s in learner_states}
    observations = {s["knowledge_id"]: s["observations"] for s in learner_states}
    # 只保留当前学习口径内的先修边：课程范围切换到已发布课程后，
    # 指向遗留目录节点的边不应再进入规划器。
    prerequisites = [
        (e.source, e.target)
        for e in course_scope.prerequisites(db, user)
        if e.source in visible and e.target in visible
    ]
    completed_items = list(
        db.scalars(
            select(PathItem)
            .join(LearningPath, PathItem.path_id == LearningPath.id)
            .where(LearningPath.user_id == user_id, PathItem.completed.is_(True), PathItem.task_type == "knowledge")
        )
    )
    completed = set()
    failures = list(
        db.scalars(
            select(Submission)
            .join(MasteryEvidence, MasteryEvidence.submission_id == Submission.id)
            .where(Submission.user_id == user_id, Submission.pass_ratio < 1)
        )
    )
    for item in completed_items:
        if not any(
            s.updated_at.replace(tzinfo=timezone.utc) > item.updated_at.replace(tzinfo=timezone.utc)
            and any(d["knowledge_id"] == item.target_id for d in s.diagnostics)
            for s in failures
        ):
            completed.add(item.target_id)
    courses = course_ids(db, db.get(User, user_id))
    candidates = []
    for p in db.scalars(select(Problem).where(Problem.id.in_(course_scope.resource_ids(db, user, "problem", courses)))):
        passed = db.scalar(
            select(Submission.id).where(
                Submission.user_id == user_id, Submission.problem_id == p.id, Submission.pass_ratio == 1
            )
        )
        if passed:
            continue
        candidates.append(
            {
                "task_type": "exercise",
                "target_id": p.id,
                "title": p.title,
                "knowledge_ids": knowledge_ids(db, "problem", p.id),
                "difficulty": p.difficulty,
                "cognitive_load": p.difficulty + 1,
            }
        )
    for p in db.scalars(select(Project).where(Project.id.in_(course_scope.resource_ids(db, user, "project", courses)))):
        if db.scalar(
            select(ProjectWork.id).where(
                ProjectWork.user_id == user_id,
                ProjectWork.project_id == p.id,
                ProjectWork.status == "reviewed",
                ProjectWork.score >= 60,
            )
        ):
            continue
        candidates.append(
            {
                "task_type": "project",
                "target_id": p.id,
                "title": p.title,
                "knowledge_ids": knowledge_ids(db, "project", p.id),
                "difficulty": p.difficulty,
                "cognitive_load": p.cognitive_load,
            }
        )
    from .route_catalog import admitted_knowledge

    result = build_plan(
        knowledge,
        prerequisites,
        mastery,
        candidates,
        goals,
        max_load,
        completed,
        observations=observations,
        policy=get_settings().path_policy,
        admitted_knowledge_ids=admitted_knowledge(db, user_id),
    )
    tasks = result.tasks
    # Compare the effective task/evidence snapshot, not trigger IDs/timestamps or
    # raw pool sizes. Identical code submissions remain audited in submissions.
    payload = {
        "goals": goals,
        "max_load": max_load,
        "tasks": tasks,
        "warnings": result.warnings,
        "policy": result.policy,
        "planner_version": 2,
    }
    signature = hashlib.sha256(
        json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    if latest:
        previous = list(db.scalars(select(PathItem).where(PathItem.path_id == latest.id).order_by(PathItem.position)))
        metadata = previous[0].evidence.get("_planning", {}) if previous else {}
        if metadata.get("signature") == signature or (
            not previous and not tasks and latest.goals == goals and latest.max_load == max_load
        ):
            return latest
    if tasks:
        tasks[0]["evidence"]["_planning"] = {
            "signature": signature,
            "planner_version": 2,
            "status": result.status,
            "warnings": result.warnings,
            "stats": result.stats,
            "policy": result.policy,
            "trigger": trigger or {"kind": "manual", "reason": "学习目标或负荷设置触发规划"},
        }
    db.execute(
        update(LearningPath).where(LearningPath.user_id == user_id, LearningPath.active.is_(True)).values(active=False)
    )
    path = LearningPath(user_id=user_id, goals=goals, max_load=max_load, active=True)
    db.add(path)
    db.flush()
    for i, task in enumerate(tasks):
        db.add(PathItem(path_id=path.id, position=i, **task))
    db.flush()
    return path


def path_public(db, p):
    if not p:
        return None
    items = []
    for i in db.scalars(select(PathItem).where(PathItem.path_id == p.id).order_by(PathItem.position)):
        data = {
            k: getattr(i, k)
            for k in (
                "id",
                "position",
                "task_type",
                "target_id",
                "title",
                "reason",
                "knowledge_ids",
                "prerequisites",
                "evidence",
                "difficulty",
                "completed",
                "submission_id",
            )
        }
        if i.submission_id:
            s = db.get(Submission, i.submission_id)
            data["assessment"] = {"status": s.status, "score": s.score}
        items.append(data)
    metadata = p.planning or (items[0]["evidence"].get("_planning") if items else None)
    if (p.planning or {}).get("origin") == "llm_goal":
        from .route_catalog import admitted_knowledge, item_admission
        from copy import deepcopy

        metadata = deepcopy(metadata)
        passed = admitted_knowledge(db, p.user_id)
        by_key = {}
        for item in items:
            item["admission"] = item_admission(db, p.user_id, item, passed)
            by_key[item["evidence"].get("route_step_key")] = item
        for phase in metadata.get("phases", []):
            for step in phase["steps"]:
                if step["key"] in by_key:
                    item = by_key[step["key"]]
                    step.update(
                        admission=item["admission"], executable=item["admission"]["ready"], completed=item["completed"]
                    )
    return {
        "id": p.id,
        "goals": p.goals,
        "max_load": p.max_load,
        "created_at": p.created_at,
        "items": items,
        "planning": metadata or {"status": "goals_ready" if not items else "legacy", "warnings": [], "stats": None},
    }
