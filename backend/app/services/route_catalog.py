"""Facts for goal planning. No posterior cutoffs or rule-based ranking of choices."""

from fastapi import HTTPException
from sqlalchemy import select
from app.adapters.embedding import space
from app.config import get_settings
from app.models import (
    Course,
    CourseDocument,
    DocumentChunk,
    GraphEdge,
    GraphNode,
    LearningPath,
    Problem,
    Project,
    Resource,
    Submission,
    TestCase,
    ProblemKnowledge,
    PathItem,
    User,
    ProjectKnowledge,
    ProjectWork,
)
from app.repositories.catalog import knowledge_ids
from .learning import states
from .materials import course_ids
from .teaching_context import activity_summaries, assessment_history, fingerprint
from . import course_scope


def admitted_knowledge(db, user_id):
    # Objective completion, not a fixed posterior mean or reading progress.
    passed = set(
        db.scalars(
            select(ProblemKnowledge.knowledge_id)
            .join(Submission, Submission.problem_id == ProblemKnowledge.problem_id)
            .where(Submission.user_id == user_id, Submission.status == "accepted", Submission.pass_ratio == 1)
        )
    )
    passed.update(
        db.scalars(
            select(ProjectKnowledge.knowledge_id)
            .join(ProjectWork, ProjectWork.project_id == ProjectKnowledge.project_id)
            .where(ProjectWork.user_id == user_id, ProjectWork.status == "reviewed", ProjectWork.score >= 60)
        )
    )
    return passed


def item_admission(db, user_id, item, passed=None):
    passed = admitted_knowledge(db, user_id) if passed is None else passed
    missing = sorted(set(item["evidence"].get("admission_knowledge_ids", [])) - passed)
    kind, _, target = item["evidence"].get("candidate_id", "").partition(":")
    courses = course_ids(db, db.get(User, user_id))
    available = False
    if kind in {"exercise", "project"}:
        resource = db.get(Problem if kind == "exercise" else Project, target)
        available = bool(resource and resource.course_id in courses and target in course_scope.resource_ids(db, db.get(User, user_id), "problem" if kind == "exercise" else "project"))
        if kind == "exercise":
            available = (
                available and db.scalar(select(TestCase.id).where(TestCase.problem_id == target).limit(1)) is not None
            )
    elif kind in {"knowledge", "resource"}:
        resource = db.get(GraphNode if kind == "knowledge" else Resource, target)
        available = bool(
            resource
            and target in (course_scope.knowledge_ids(db, db.get(User, user_id)) if kind == "knowledge" else course_scope.resource_ids(db, db.get(User, user_id), "card"))
            and (kind != "knowledge" or resource.kind == "KnowledgePoint")
            and (resource.description if kind == "knowledge" else resource.content).strip()
        )
    elif kind == "material":
        chunk = db.get(DocumentChunk, target)
        doc = db.get(CourseDocument, chunk.document_id) if chunk else None
        available = bool(
            doc
            and doc.id in course_scope.resource_ids(db, db.get(User, user_id), "document")
            and doc.published
            and doc.status == "indexed"
            and doc.course_id in courses
            and doc.embedding_space == space(get_settings())
            and chunk.vector
            and chunk.content.strip()
        )
        source = item["evidence"].get("course_source")
        if available and source:
            available = (
                source["chunk_id"] == chunk.id
                and source["document_id"] == doc.id
                and source["document_revision"] == doc.updated_at.isoformat()
                and source["excerpt"] == chunk.content
            )
    return dict(
        ready=bool(available and not missing),
        missing_knowledge_ids=missing,
        message="资源已撤回、缺失或没有权限，请重新规划。"
        if not available
        else "须先取得必要先修知识的有效通过证据。"
        if missing
        else "资源与必要准入条件满足。",
    )


def require_problem_admission(db, user_id, problem_id):
    if not get_settings().legacy_learning_enabled:
        return
    require_task_admission(db, user_id, problem_id, ["exercise", "diagnostic"])


def require_project_admission(db, user, project, *, check_path=True):
    course_scope.require_resource(db, user, "project", project.id)
    if project.course_id not in course_ids(db, user):
        raise HTTPException(404, "项目不存在或没有访问权限")
    tags = knowledge_ids(db, "project", project.id)
    if not tags:
        raise HTTPException(409, "项目缺少知识点映射，请联系教师")
    edges = [
        dict(source=e.source, target=e.target)
        for e in course_scope.prerequisites(db, user)
    ]
    missing = ancestors(edges, tags) - admitted_knowledge(db, user.id)
    if missing:
        raise HTTPException(409, "须先取得必要先修知识的有效通过证据。")
    if check_path:
        require_task_admission(db, user.id, project.id, ["project"])


def require_task_admission(db, user_id, target_id, task_types):
    path = db.scalar(select(LearningPath).where(LearningPath.user_id == user_id, LearningPath.active.is_(True)))
    if not path or (path.planning or {}).get("origin") != "llm_goal":
        return
    for item in db.scalars(
        select(PathItem).where(
            PathItem.path_id == path.id,
            PathItem.target_id == target_id,
            PathItem.task_type.in_(task_types),
        )
    ):
        admission = item_admission(db, user_id, {"evidence": item.evidence})
        if not admission["ready"]:
            raise HTTPException(409, admission["message"])


def ancestors(edges, knowledge_ids):
    parents = {}
    for edge in edges:
        parents.setdefault(edge["target"], set()).add(edge["source"])
    seen, visiting = {}, set()

    def visit(k):
        if k in visiting:
            raise HTTPException(422, "相关知识先修图存在环，不能确认路线")
        if k not in seen:
            visiting.add(k)
            found = set()
            for p in parents.get(k, ()):
                found |= {p} | visit(p)
            visiting.remove(k)
            seen[k] = found
        return seen[k]

    return set().union(*(visit(k) for k in knowledge_ids)) if knowledge_ids else set()


def snapshot(db, user, request):
    courses = course_ids(db, user)
    if request.course_id:
        if request.course_id not in courses:
            raise HTTPException(404, "课程不存在或没有访问权限")
        courses = [request.course_id]
    active = db.scalar(
        select(LearningPath)
        .where(LearningPath.user_id == user.id, LearningPath.active.is_(True))
        .order_by(LearningPath.created_at.desc(), LearningPath.id)
    )
    if request.expected_path_id != (active.id if active else None):
        raise HTTPException(409, "当前路径版本已变化，请刷新后重新规划")
    progress = (
        [
            dict(
                id=i.id,
                target_id=i.target_id,
                task_type=i.task_type,
                knowledge_ids=i.knowledge_ids,
                completed=i.completed,
                revision=i.updated_at.isoformat(),
            )
            for i in db.scalars(select(PathItem).where(PathItem.path_id == active.id).order_by(PathItem.position))
        ]
        if active
        else []
    )
    nodes = list(db.scalars(select(GraphNode).where(GraphNode.id.in_(course_scope.knowledge_ids(db, user, courses))).order_by(GraphNode.id)))
    if len(nodes) > 500:
        raise HTTPException(422, "知识目录超出当前规划上下文容量，请由教师缩小课程范围")
    ids = {n.id for n in nodes}
    edges = [
        dict(source=e.source, target=e.target)
        for e in db.scalars(
            select(GraphEdge)
            .where(GraphEdge.kind == "PREREQUISITE_OF", GraphEdge.source.in_(ids), GraphEdge.target.in_(ids))
            .order_by(GraphEdge.source, GraphEdge.target)
        )
    ]
    cases = {}
    for case in db.scalars(select(TestCase).join(Problem).where(Problem.course_id.in_(courses)).order_by(TestCase.id)):
        # Only a revision hash goes into the snapshot, never hidden input/output.
        cases.setdefault(case.problem_id, []).append((case.id, case.updated_at.isoformat()))
    candidates = []
    for kind, model in (("exercise", Problem), ("project", Project)):
        for p in db.scalars(select(model).where(model.course_id.in_(courses)).order_by(model.id)):
            if p.id not in course_scope.resource_ids(db, user, "problem" if kind == "exercise" else "project", courses):
                continue
            tags = sorted(knowledge_ids(db, "problem" if kind == "exercise" else "project", p.id))
            if not tags or not set(tags) <= ids or (kind == "exercise" and not cases.get(p.id)):
                continue
            required = ancestors(edges, tags)
            # A project can establish first evidence for its targets after review.
            # An assessed tag that is itself an ancestor of another tag stays required.
            if kind == "exercise":
                required -= set(tags)
            candidates.append(
                dict(
                    id=f"{kind}:{p.id}",
                    kind=kind,
                    target_id=p.id,
                    title=p.title,
                    knowledge_ids=tags,
                    prerequisites=sorted(required),
                    difficulty=p.difficulty,
                    cognitive_load=p.difficulty + 1 if kind == "exercise" else p.cognitive_load,
                    source_type=p.source_type,
                    is_demo=p.is_demo,
                    revision=p.updated_at.isoformat(),
                    case_revision=fingerprint(cases.get(p.id, [])),
                )
            )
    for n in nodes:
        if n.description.strip():
            candidates.append(
                dict(
                    id=f"knowledge:{n.id}",
                    kind="knowledge",
                    target_id=n.id,
                    title=n.name,
                    knowledge_ids=[n.id],
                    prerequisites=[],
                    difficulty=1,
                    cognitive_load=1,
                    excerpt=n.description[:800],
                    source_type=n.source_type,
                    is_demo=n.is_demo,
                    revision=n.updated_at.isoformat(),
                )
            )
    for r in db.scalars(select(Resource).where(Resource.knowledge_id.in_(ids)).order_by(Resource.id)):
        if r.content.strip() and r.id in course_scope.resource_ids(db, user, "card", courses):
            candidates.append(
                dict(
                    id=f"resource:{r.id}",
                    kind="resource",
                    target_id=r.knowledge_id,
                    title=r.title,
                    knowledge_ids=[r.knowledge_id],
                    prerequisites=[],
                    difficulty=1,
                    cognitive_load=1,
                    excerpt=r.content[:800],
                    source_type=r.source_type,
                    is_demo=r.is_demo,
                    revision=r.updated_at.isoformat(),
                )
            )
    docs = []
    for d in db.scalars(
        select(CourseDocument)
        .where(
            CourseDocument.course_id.in_(courses),
            CourseDocument.id.in_(course_scope.resource_ids(db, user, "document", courses)),
            CourseDocument.published.is_(True),
            CourseDocument.status == "indexed",
            CourseDocument.embedding_space == space(get_settings()),
        )
        .order_by(CourseDocument.id)
    ):
        if db.scalar(
            select(DocumentChunk.id)
            .where(DocumentChunk.document_id == d.id, DocumentChunk.vector.is_not(None), DocumentChunk.content != "")
            .limit(1)
        ):
            docs.append(dict(id=d.id, knowledge_ids=d.knowledge_ids, revision=d.updated_at.isoformat()))
    learner = [
        dict(
            knowledge_id=s["knowledge_id"],
            mastery=s["mastery"] if s["observations"] else None,
            observations=s["observations"],
            confidence_interval=s["confidence_interval"],
            reading_completed=s["reading_completed"],
        )
        for s in states(db, user.id)
    ]
    return dict(
        version="route-context.v1",
        course_versions=course_scope.versions(db, courses),
        user_id=user.id,
        path_id=active.id if active else None,
        active_path_revision=active.updated_at.isoformat() if active else None,
        path_progress=progress,
        courses=[
            dict(id=c.id, title=c.title)
            for c in db.scalars(select(Course).where(Course.id.in_(courses)).order_by(Course.id))
        ],
        knowledge=[dict(id=n.id, name=n.name, chapter=n.chapter, revision=n.updated_at.isoformat()) for n in nodes],
        prerequisites=edges,
        learner=learner,
        admitted_knowledge_ids=sorted(admitted_knowledge(db, user.id)),
        recent_assessments=assessment_history(db, user.id, courses, ids),
        teaching_activities=activity_summaries(db, user.id, ids),
        candidates=candidates,
        material_availability=docs,
    )


def focus_context(base, match, request):
    related = set(match.knowledge_ids) | ancestors(base["prerequisites"], match.knowledge_ids)
    candidates = [
        {
            **{k: v for k, v in c.items() if k not in {"revision", "case_revision", "excerpt"}},
            "currently_admissible": set(c["prerequisites"]) <= set(base["admitted_knowledge_ids"]),
            "fits_load": c["cognitive_load"] <= request.max_load,
        }
        for c in base["candidates"]
        if set(c["knowledge_ids"]) & related
    ]
    gaps = [
        dict(knowledge_id=k, kind="exercise", message="当前有权限的课程没有映射到该知识点的正式练习")
        for k in match.knowledge_ids
        if not any(k in c["knowledge_ids"] and c["kind"] == "exercise" for c in candidates)
    ]
    return dict(
        version=base["version"],
        goal_text=request.goal_text,
        goal_match=match.model_dump(),
        max_load=request.max_load,
        user_id=base["user_id"],
        path_id=base["path_id"],
        path_progress=[p for p in base["path_progress"] if set(p["knowledge_ids"]) & related],
        knowledge=[k for k in base["knowledge"] if k["id"] in related],
        prerequisites=[e for e in base["prerequisites"] if e["source"] in related and e["target"] in related],
        learner=[s for s in base["learner"] if s["knowledge_id"] in related],
        admitted_knowledge_ids=[k for k in base["admitted_knowledge_ids"] if k in related],
        recent_assessments=[s for s in base["recent_assessments"] if set(s["knowledge_ids"]) & related],
        teaching_activities=[s for s in base["teaching_activities"] if set(s["knowledge_ids"]) & related],
        candidates=candidates,
        verified_resource_gaps=gaps,
        material_availability=base["material_availability"],
    )
