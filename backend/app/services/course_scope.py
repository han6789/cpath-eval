"""Published curriculum scope shared by graph, RAG, teaching and admission."""

from fastapi import HTTPException
from sqlalchemy import select

from app.models import (
    Classroom,
    Course,
    CourseDocument,
    CourseEdition,
    CoursePublication,
    Enrollment,
    GraphEdge,
    GraphNode,
    Problem,
    ProblemDraft,
    ProblemKnowledge,
    Project,
    ProjectKnowledge,
    Resource,
)

RESOURCE_MODELS = {"problem": Problem, "project": Project, "card": Resource, "document": CourseDocument}


def course_ids(db, user):
    if user.role == "admin":
        return list(db.scalars(select(Course.id)))
    if user.role == "teacher":
        return list(db.scalars(select(Classroom.course_id).where(Classroom.teacher_id == user.id).distinct()))
    return list(
        db.scalars(select(Classroom.course_id).join(Enrollment).where(Enrollment.user_id == user.id).distinct())
    )


def published(db, course_id):
    head = db.get(CoursePublication, course_id)
    return db.get(CourseEdition, head.edition_id) if head else None


def legacy_ids(db, courses):
    """Explicit compatibility only; never marks legacy data as reviewed."""
    courses = set(courses)
    if not courses:
        return set()
    all_courses = set(db.scalars(select(Course.id)))
    if courses == all_courses and len(all_courses) == 1:
        return set(db.scalars(select(GraphNode.id)))
    ids = set(courses)
    edges = list(db.scalars(select(GraphEdge).where(GraphEdge.kind == "PART_OF")))
    while True:
        expanded = ids | {e.source for e in edges if e.target in ids}
        if expanded == ids:
            break
        ids = expanded
    ids.update(db.scalars(select(Problem.id).where(Problem.course_id.in_(courses))))
    ids.update(db.scalars(select(Project.id).where(Project.course_id.in_(courses))))
    ids.update(db.scalars(select(ProblemKnowledge.knowledge_id).where(ProblemKnowledge.problem_id.in_(ids))))
    ids.update(db.scalars(select(ProjectKnowledge.knowledge_id).where(ProjectKnowledge.project_id.in_(ids))))
    ids.update(db.scalars(select(Resource.id).where(Resource.knowledge_id.in_(ids))))
    return ids


def node_ids(db, courses):
    result = set()
    for cid in courses:
        edition = published(db, cid)
        if edition:
            result.add(cid)
            result.update(n["id"] for n in edition.payload["nodes"])
            result.update(r["target_id"] for r in edition.payload["resources"] if r["visibility"] == "student")
        else:
            result.update(legacy_ids(db, [cid]))
    return result


def knowledge_ids(db, user, courses=None):
    scope = course_ids(db, user)
    if courses is not None:
        scope = [c for c in scope if c in courses]
    return set(
        db.scalars(
            select(GraphNode.id).where(GraphNode.id.in_(node_ids(db, scope)), GraphNode.kind == "KnowledgePoint")
        )
    )


def published_course_ids(db, user):
    return [cid for cid in course_ids(db, user) if published(db, cid) is not None]


def ordered_knowledge_ids(db, course_id):
    """课程已发布版中的知识点，按「章 → 节 → 知识点」顺序返回。"""
    edition = published(db, course_id)
    if not edition:
        return []
    nodes = edition.payload.get("nodes", [])
    by_id = {n["id"]: n for n in nodes}

    def key(node):
        section = by_id.get(node.get("parent_id") or "")
        chapter = by_id.get(section.get("parent_id") or "") if section else None
        return (
            chapter.get("position", 0) if chapter else 0,
            section.get("position", 0) if section else 0,
            node.get("position", 0),
            node["id"],
        )

    return [
        node["id"]
        for node in sorted(
            (n for n in nodes if n.get("kind") == "KnowledgePoint"), key=key
        )
    ]


def learning_knowledge_ids(db, user):
    """学生学习口径：有已发布课程时只看这些课程的知识点。

    未发布课程（例如遗留演示课）只在学生没有任何正式课程时作为兼容范围，
    避免旧目录的数百个知识点混进学生的掌握度、学习路径与报告。
    教师与管理员仍看完整授权范围，便于备课与排错。
    """
    if user.role in {"teacher", "admin"}:
        return knowledge_ids(db, user)
    published_courses = published_course_ids(db, user)
    if not published_courses:
        return knowledge_ids(db, user)
    ids = set()
    for cid in published_courses:
        edition = published(db, cid)
        ids.update(
            n["id"]
            for n in edition.payload.get("nodes", [])
            if n.get("kind") == "KnowledgePoint"
        )
    return ids


def resource_ids(db, user, kind, courses=None):
    scope = course_ids(db, user)
    if courses is not None:
        scope = [c for c in scope if c in courses]
    result = set()
    model = RESOURCE_MODELS[kind]
    for cid in scope:
        edition = published(db, cid)
        if user.role in {"teacher", "admin"}:
            if kind == "card":
                result.update(db.scalars(select(Resource.id).where(Resource.knowledge_id.in_(legacy_ids(db, [cid])))))
            else:
                result.update(db.scalars(select(model.id).where(model.course_id == cid)))
        elif edition:
            result.update(
                r["target_id"]
                for r in edition.payload["resources"]
                if r["kind"] == kind and r["visibility"] == "student"
            )
        elif kind == "card":
            result.update(db.scalars(select(Resource.id).where(Resource.knowledge_id.in_(legacy_ids(db, [cid])))))
        elif kind == "problem":
            # Legacy compatibility must not make a newly verified problem visible
            # before the current course publication explicitly binds it.
            verified_only = set(
                db.scalars(
                    select(ProblemDraft.published_problem_id).where(
                        ProblemDraft.course_id == cid, ProblemDraft.published_problem_id.is_not(None)
                    )
                )
            )
            query = select(Problem.id).where(Problem.course_id == cid)
            if verified_only:
                query = query.where(Problem.id.notin_(verified_only))
            result.update(db.scalars(query))
        else:
            result.update(db.scalars(select(model.id).where(model.course_id == cid)))
    return result


def require_resource(db, user, kind, target_id):
    if target_id not in resource_ids(db, user, kind):
        raise HTTPException(404, "资源不存在、未发布或没有课程权限")
    return db.get(RESOURCE_MODELS[kind], target_id)


def prerequisites(db, user, courses=None):
    ids = knowledge_ids(db, user, courses)
    return list(
        db.scalars(
            select(GraphEdge).where(
                GraphEdge.kind == "PREREQUISITE_OF", GraphEdge.source.in_(ids), GraphEdge.target.in_(ids)
            )
        )
    )


def versions(db, courses):
    return {cid: (e.id if (e := published(db, cid)) else "legacy") for cid in sorted(courses)}


def protect_node(db, node_id):
    for edition in db.scalars(
        select(CourseEdition).join(CoursePublication, CoursePublication.edition_id == CourseEdition.id)
    ):
        if node_id == edition.course_id or any(n["id"] == node_id for n in edition.payload["nodes"]):
            raise HTTPException(409, "该节点属于已发布课程，请通过课程草稿、审核与新版本发布修改")


def protect_resource(db, kind, target_id):
    for edition in db.scalars(select(CourseEdition).where(CourseEdition.status == "published")):
        if any(r["kind"] == kind and r["target_id"] == target_id for r in edition.payload["resources"]):
            raise HTTPException(409, "资源已被课程发布版本引用，请新建资源版本，不能改写历史内容")
