"""Shared published/draft catalog search for knowledge points and formal problems.

Authorization is resolved before any keyword filter or total count. The legacy
array endpoints in api.routes only call this service when the client asks for
page mode; no search parameter silently changes the old response shape.
"""

import re
from dataclasses import dataclass

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import case, exists, false, func, or_, select

from app.course_contract import parse_curriculum
from app.models import (
    CourseEdition,
    GraphEdge,
    GraphNode,
    Problem,
    ProblemDraft,
    ProblemKnowledge,
    Submission,
)
from app.services import course_scope
from app.services.curriculum import access

PAGE_SIZE_DEFAULT = 20
PAGE_SIZE_MAX = 100
MAX_IDS = 100
MAX_KNOWLEDGE_IDS = 30
EXCERPT_LENGTH = 200
PERSISTENCE_CHUNK = 500
STABLE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$")


@dataclass
class SearchContext:
    courses: list[str]
    course_id: str | None
    scoped_editions: dict[str, CourseEdition | None]
    published_editions: dict[str, CourseEdition | None]


def _stable_id(value, label):
    if value is not None and not STABLE_ID.fullmatch(value):
        raise HTTPException(422, f"{label} 格式无效")
    return value


def _optional_ids(values, label, limit):
    if values is None:
        return None
    unique = []
    for value in values:
        if not STABLE_ID.fullmatch(value):
            raise HTTPException(422, f"{label} 包含无效 ID")
        if value not in unique:
            unique.append(value)
    if len(unique) > limit:
        raise HTTPException(422, f"{label} 去重后最多 {limit} 个")
    return unique


def _edition_data(edition):
    try:
        return parse_curriculum(edition.payload)
    except (ValidationError, ValueError) as exc:
        raise HTTPException(409, "课程版本内容不可读，请刷新后重试") from exc


def _context(db, user, *, course_id, edition_id, expected_revision, expected_edition_id):
    course_id = _stable_id(course_id, "course_id")
    edition_id = _stable_id(edition_id, "edition_id")
    expected_edition_id = _stable_id(expected_edition_id, "expected_edition_id")
    allowed = set(course_scope.course_ids(db, user))
    if course_id is not None and course_id not in allowed:
        raise HTTPException(404, "课程不存在或没有权限")
    courses = [course_id] if course_id else sorted(allowed)
    if (edition_id is None) != (expected_revision is None):
        raise HTTPException(422, "edition_id 与 expected_revision 必须同时提供")
    draft = None
    if edition_id is not None:
        if user.role not in {"teacher", "admin"}:
            raise HTTPException(403, "仅教师可以查询课程草稿")
        if course_id is None:
            raise HTTPException(422, "查询课程草稿必须提供 course_id")
        if expected_edition_id is not None:
            raise HTTPException(422, "edition_id 与 expected_edition_id 不能同时使用")
        draft = db.get(CourseEdition, edition_id)
        if not draft or draft.course_id != course_id:
            raise HTTPException(404, "课程版本不存在或不属于该课程")
        access(db, user, course_id, manage=True)
        if draft.revision != expected_revision:
            raise HTTPException(409, "课程草稿版本已变化，请刷新")
    if expected_edition_id is not None:
        if course_id is None:
            raise HTTPException(422, "expected_edition_id 必须同时提供 course_id")
        head = course_scope.published(db, course_id)
        if not head or head.id != expected_edition_id:
            raise HTTPException(409, "课程发布版本已变化，请刷新")
    published_editions = {cid: course_scope.published(db, cid) for cid in courses}
    scoped_editions = (
        {course_id: draft}
        if draft is not None
        else published_editions
    )
    return SearchContext(courses, course_id, scoped_editions, published_editions)


def _response_scope(context):
    if context.course_id is None:
        return {"course_id": None, "edition_id": None, "edition_revision": None}
    edition = context.scoped_editions.get(context.course_id)
    return {
        "course_id": context.course_id,
        "edition_id": edition.id if edition else None,
        "edition_revision": edition.revision if edition else None,
    }


def _curriculum_knowledge_item(course_id, node, nodes):
    chapter = section = None
    parent = nodes.get(node.parent_id) if node.parent_id else None
    if parent is not None and parent.kind == "Section":
        section = parent
        grandparent = nodes.get(parent.parent_id) if parent.parent_id else None
        if grandparent is not None and grandparent.kind == "Chapter":
            chapter = grandparent
    elif parent is not None and parent.kind == "Chapter":
        chapter = parent
    return {
        "id": node.id,
        "name": node.name,
        "description_excerpt": node.description[:EXCERPT_LENGTH],
        "course_id": course_id,
        "chapter_id": chapter.id if chapter else None,
        "chapter_name": chapter.name if chapter else None,
        "section_id": section.id if section else None,
        "section_name": section.name if section else None,
        "persisted": False,
        "is_demo": node.is_demo,
        "_description": node.description,
    }


def _legacy_knowledge_items(db, course_id):
    scope_ids = course_scope.legacy_ids(db, [course_id])
    if not scope_ids:
        return []
    nodes = {n.id: n for n in db.scalars(select(GraphNode).where(GraphNode.id.in_(scope_ids)))}
    parents = {
        e.source: e.target
        for e in db.scalars(
            select(GraphEdge).where(
                GraphEdge.kind == "PART_OF", GraphEdge.source.in_(scope_ids), GraphEdge.target.in_(scope_ids)
            )
        )
    }
    items = []
    for node in nodes.values():
        if node.kind != "KnowledgePoint":
            continue
        chapter = section = None
        parent = nodes.get(parents.get(node.id))
        if parent is not None and parent.kind == "Chapter":
            chapter = parent
        elif parent is not None and parent.kind == "Section":
            section = parent
            grandparent = nodes.get(parents.get(parent.id))
            if grandparent is not None and grandparent.kind == "Chapter":
                chapter = grandparent
        items.append(
            {
                "id": node.id,
                "name": node.name,
                "description_excerpt": node.description[:EXCERPT_LENGTH],
                "course_id": course_id,
                "chapter_id": chapter.id if chapter else None,
                "chapter_name": chapter.name if chapter else None,
                "section_id": section.id if section else None,
                "section_name": section.name if section else None,
                "persisted": True,
                "is_demo": node.is_demo,
                "_description": node.description,
            }
        )
    return items


def _persisted_ids(db, values):
    result = set()
    values = list(values)
    for start in range(0, len(values), PERSISTENCE_CHUNK):
        chunk = values[start : start + PERSISTENCE_CHUNK]
        result.update(
            db.scalars(select(GraphNode.id).where(GraphNode.id.in_(chunk), GraphNode.kind == "KnowledgePoint"))
        )
    return result


def _knowledge_items(db, context):
    items, seen = [], set()
    for course_id in context.courses:
        edition = context.scoped_editions.get(course_id)
        if edition is not None:
            data = _edition_data(edition)
            nodes = {n.id: n for n in data.nodes}
            for node in data.nodes:
                if node.kind != "KnowledgePoint" or node.id in seen:
                    continue
                items.append(_curriculum_knowledge_item(course_id, node, nodes))
                seen.add(node.id)
        else:
            for item in _legacy_knowledge_items(db, course_id):
                if item["id"] in seen:
                    continue
                items.append(item)
                seen.add(item["id"])
    persisted = _persisted_ids(db, {item["id"] for item in items})
    for item in items:
        item["persisted"] = item["id"] in persisted
    return items


def _validate_location(context, chapter_id, section_id):
    if chapter_id is None and section_id is None:
        return
    if context.course_id is None:
        raise HTTPException(422, "按章/节筛选必须提供 course_id")
    edition = context.scoped_editions.get(context.course_id)
    if edition is None:
        raise HTTPException(422, "该课程尚无已发布课程目录，无法按章/节筛选")
    data = _edition_data(edition)
    nodes = {n.id: n for n in data.nodes}
    chapter = nodes.get(chapter_id) if chapter_id else None
    if chapter_id and (chapter is None or chapter.kind != "Chapter"):
        raise HTTPException(422, "章节不存在或不属于该课程版本")
    section = nodes.get(section_id) if section_id else None
    if section_id and (section is None or section.kind != "Section"):
        raise HTTPException(422, "小节不存在或不属于该课程版本")
    if chapter_id and section_id and section.parent_id != chapter_id:
        raise HTTPException(422, "小节不属于所选章节")


def knowledge(
    db,
    user,
    *,
    page,
    page_size,
    q,
    course_id,
    chapter_id,
    section_id,
    ids,
    edition_id,
    expected_revision,
    expected_edition_id,
):
    context = _context(
        db,
        user,
        course_id=course_id,
        edition_id=edition_id,
        expected_revision=expected_revision,
        expected_edition_id=expected_edition_id,
    )
    page_size = page_size or PAGE_SIZE_DEFAULT
    q = (q or "").strip()
    wanted_ids = _optional_ids(ids, "ids", MAX_IDS)
    chapter_id = _stable_id(chapter_id, "chapter_id")
    section_id = _stable_id(section_id, "section_id")
    _validate_location(context, chapter_id, section_id)
    items = _knowledge_items(db, context)
    if chapter_id is not None:
        items = [item for item in items if item["chapter_id"] == chapter_id]
    if section_id is not None:
        items = [item for item in items if item["section_id"] == section_id]
    if wanted_ids is not None:
        wanted = set(wanted_ids)
        items = [item for item in items if item["id"] in wanted]
    if q:
        needle = q.lower()
        items = [
            item
            for item in items
            if needle in item["id"].lower()
            or needle in item["name"].lower()
            or needle in (item["_description"] or "").lower()
        ]
    items.sort(key=lambda item: (0 if q and item["id"] == q else 1, item["name"].lower(), item["id"]))
    total = len(items)
    start = (page - 1) * page_size
    page_items = items[start : start + page_size]
    for item in page_items:
        item.pop("_description", None)
    return {
        "items": page_items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "scope": _response_scope(context),
    }


def _section_problem_ids(db, context, section_id):
    if context.course_id is None:
        raise HTTPException(422, "按小节筛选必须提供 course_id")
    edition = context.scoped_editions.get(context.course_id)
    if edition is None:
        return set()
    data = _edition_data(edition)
    nodes = {n.id: n for n in data.nodes}
    section = nodes.get(section_id)
    if section is None or section.kind != "Section":
        raise HTTPException(422, "小节不存在或不属于该课程版本")
    lessons = getattr(data, "lessons", None) or []
    lesson = next((row for row in lessons if row.section_id == section_id), None)
    if lesson is None or lesson.content_revision == 0 or not lesson.blocks:
        return set()
    linked = {ref.target_id for ref in lesson.resource_links if ref.kind == "problem"}
    student_resources = {
        row["target_id"]
        for row in edition.payload["resources"]
        if row["kind"] == "problem" and row["visibility"] == "student"
    }
    return linked & student_resources


def _publication_scope(context, problem, cache, verified_ids):
    edition = context.published_editions.get(problem.course_id)
    if problem.course_id not in cache:
        cache[problem.course_id] = (
            {
                row["target_id"]
                for row in edition.payload["resources"]
                if row["kind"] == "problem" and row["visibility"] == "student"
            }
            if edition is not None
            else set()
        )
    if problem.id in cache[problem.course_id]:
        return "published"
    if edition is None and problem.id not in verified_ids:
        return "legacy_compatibility"
    return "teacher_only"


def _student_states(db, user_id, problem_ids):
    latest, accepted = {}, set()
    rows = db.execute(
        select(Submission.problem_id, Submission.id, Submission.status, Submission.pass_ratio)
        .where(Submission.user_id == user_id, Submission.problem_id.in_(problem_ids))
        .order_by(Submission.created_at.desc(), Submission.id.desc())
    )
    for problem_id, submission_id, status, pass_ratio in rows:
        latest.setdefault(problem_id, {"id": submission_id, "status": status})
        if status == "accepted" and pass_ratio == 1:
            accepted.add(problem_id)
    return latest, accepted


def _problem_knowledge(db, context):
    # Stale legacy mappings must not expose another course or unpublished nodes.
    result = {}
    for cid in context.courses:
        edition = context.scoped_editions.get(cid)
        if edition is not None:
            result[cid] = {n.id: n.name for n in _edition_data(edition).nodes if n.kind == "KnowledgePoint"}
        else:
            result[cid] = {n["id"]: n["name"] for n in _legacy_knowledge_items(db, cid)}
    return result


def _problem_items(db, user, context, rows, knowledge):
    if not rows:
        return []
    problem_ids = [row.id for row in rows]
    tags = {}
    for problem_id, knowledge_id, name in db.execute(
        select(ProblemKnowledge.problem_id, GraphNode.id, GraphNode.name)
        .join(GraphNode, GraphNode.id == ProblemKnowledge.knowledge_id)
        .where(ProblemKnowledge.problem_id.in_(problem_ids), GraphNode.kind == "KnowledgePoint")
        .order_by(ProblemKnowledge.problem_id, GraphNode.id)
    ):
        tags.setdefault(problem_id, []).append({"id": knowledge_id, "name": name})
    scope_cache = {}
    verified_ids = set(
        db.scalars(
            select(ProblemDraft.published_problem_id).where(
                ProblemDraft.published_problem_id.in_(problem_ids)
            )
        )
    )
    latest, accepted = ({}, set()) if user.role != "student" else _student_states(db, user.id, problem_ids)
    items = []
    for problem in rows:
        visible = knowledge.get(problem.course_id, {})
        knowledge_tags = [{"id": tag["id"], "name": visible[tag["id"]]}
                          for tag in tags.get(problem.id, []) if tag["id"] in visible]
        item = {
            "id": problem.id,
            "course_id": problem.course_id,
            "title": problem.title,
            "difficulty": problem.difficulty,
            "is_demo": problem.is_demo,
            "description_excerpt": problem.description[:EXCERPT_LENGTH],
            "knowledge_ids": [tag["id"] for tag in knowledge_tags],
            "knowledge_tags": knowledge_tags,
            "publication_scope": _publication_scope(context, problem, scope_cache, verified_ids),
            "authoring_verification": "passed_at_publish" if problem.id in verified_ids else "legacy_unverified",
        }
        if user.role == "student":
            state = latest.get(problem.id)
            item["latest_submission_id"] = state["id"] if state else None
            item["latest_status"] = state["status"] if state else None
            item["has_accepted"] = problem.id in accepted
        items.append(item)
    return items


def problems(
    db,
    user,
    *,
    page,
    page_size,
    q,
    difficulty,
    course_id,
    knowledge_ids,
    section_id,
    ids,
    edition_id,
    expected_revision,
    expected_edition_id,
):
    context = _context(
        db,
        user,
        course_id=course_id,
        edition_id=edition_id,
        expected_revision=expected_revision,
        expected_edition_id=expected_edition_id,
    )
    page_size = page_size or PAGE_SIZE_DEFAULT
    q = (q or "").strip()
    wanted_ids = _optional_ids(ids, "ids", MAX_IDS)
    wanted_knowledge = _optional_ids(knowledge_ids, "knowledge_ids", MAX_KNOWLEDGE_IDS)
    knowledge = _problem_knowledge(db, context)
    tag_scope = or_(*( (Problem.course_id == cid) & ProblemKnowledge.knowledge_id.in_(list(nodes))
                     for cid, nodes in knowledge.items()), false())
    section_id = _stable_id(section_id, "section_id")
    section_ids = _section_problem_ids(db, context, section_id) if section_id is not None else None
    conditions = []
    if course_id is not None:
        conditions.append(Problem.course_id == course_id)
    else:
        conditions.append(Problem.course_id.in_(context.courses))
    if user.role not in {"teacher", "admin"}:
        conditions.append(Problem.id.in_(course_scope.resource_ids(db, user, "problem", context.courses)))
    if difficulty is not None:
        conditions.append(Problem.difficulty == difficulty)
    if wanted_ids is not None:
        conditions.append(Problem.id.in_(wanted_ids))
    if wanted_knowledge is not None:
        conditions.append(
            exists(
                select(ProblemKnowledge.id).where(
                    ProblemKnowledge.problem_id == Problem.id,
                    ProblemKnowledge.knowledge_id.in_(wanted_knowledge),
                    tag_scope,
                )
            )
        )
    if section_ids is not None:
        conditions.append(Problem.id.in_(section_ids) if section_ids else false())
    if q:
        needle = q.lower()
        matching_tags = or_(*(
            (Problem.course_id == cid) & ProblemKnowledge.knowledge_id.in_(
                [kid for kid, name in nodes.items() if needle in kid.lower() or needle in name.lower()]
            ) for cid, nodes in knowledge.items()
        ), false())
        tag_match = exists(select(ProblemKnowledge.id).where(
            ProblemKnowledge.problem_id == Problem.id, matching_tags,
        ))
        conditions.append(
            or_(
                func.lower(Problem.title).contains(needle, autoescape=True),
                func.lower(Problem.id).contains(needle, autoescape=True),
                func.lower(Problem.description).contains(needle, autoescape=True),
                tag_match,
            )
        )
    total = db.scalar(select(func.count()).select_from(Problem).where(*conditions)) or 0
    ordering = ([case((Problem.id == q, 0), else_=1)] if q else []) + [
        func.lower(Problem.title),
        Problem.id,
    ]
    rows = list(
        db.scalars(
            select(Problem)
            .where(*conditions)
            .order_by(*ordering)
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    )
    return {
        "items": _problem_items(db, user, context, rows, knowledge),
        "total": total,
        "page": page,
        "page_size": page_size,
        "scope": _response_scope(context),
    }
