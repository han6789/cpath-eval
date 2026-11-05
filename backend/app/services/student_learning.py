"""Read-only course learning summary and CAS-protected reading position.

Reuses published curriculum, I3 lesson availability, real submissions and
mastery evidence. Reading progress never creates assessment or mastery facts.
"""

import hashlib
import json
import re

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.algorithms.assessment import posterior
from app.algorithms.planning_policy import knowledge_status
from app.config import get_settings
from app.course_contract import parse_curriculum
from app.models import (
    CourseLearningProgress,
    LearningPath,
    PathItem,
    Problem,
    Submission,
    TestCase,
    now,
)
from app.services import course_scope, learning, lesson_content, route_catalog
from app.services.curriculum import access
from app.student_learning_contract import CoursePositionWrite

STABLE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$")


def _stable_id(value, label):
    if value is not None and not STABLE_ID.match(value):
        raise HTTPException(422, f"{label} 格式无效")
    return value


def _digest(value):
    text = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(text.encode()).hexdigest()


def _published_data(head):
    try:
        return parse_curriculum(head.payload)
    except (ValidationError, ValueError):
        raise HTTPException(409, "课程发布内容不可读，请稍后重试") from None


def _nodes(data):
    return {node.id: node for node in data.nodes}


def _ordered_sections(data):
    nodes = _nodes(data)
    sections = [node for node in data.nodes if node.kind == "Section"]

    def key(section):
        parent = nodes.get(section.parent_id)
        chapter = parent if parent is not None and parent.kind == "Chapter" else None
        return (
            chapter.position if chapter else 0,
            chapter.id if chapter else "",
            section.position,
            section.id,
        )

    return sorted(sections, key=key)


def _availability(db, head, data, sections):
    return {
        section.id: lesson_content.section_learning_summary(db, head, data, section.id)
        for section in sections
    }


def _progress_rows(db, user_id, course_id):
    return list(
        db.scalars(
            select(CourseLearningProgress)
            .where(
                CourseLearningProgress.user_id == user_id,
                CourseLearningProgress.course_id == course_id,
            )
            .order_by(CourseLearningProgress.updated_at.desc(), CourseLearningProgress.id.desc())
        )
    )


def _section_views(sections, availability, stored_sections):
    views = []
    for section in sections:
        summary = availability[section.id]
        stored = (stored_sections or {}).get(section.id) or {}
        stored_read = list(stored.get("read_block_ids") or [])
        block_ids = summary["block_ids"]
        if summary["availability"] == "available":
            read_set = set(stored_read)
            read_block_ids = [block_id for block_id in block_ids if block_id in read_set]
            if read_block_ids and len(read_block_ids) == len(block_ids):
                reading_state = "read"
            elif read_block_ids:
                reading_state = "in_progress"
            else:
                reading_state = "not_started"
        else:
            read_block_ids = []
            reading_state = None
        views.append(
            {
                "section_id": section.id,
                "content_revision": summary["content_revision"],
                "availability": summary["availability"],
                "message": summary["message"],
                "block_ids": block_ids,
                "read_block_ids": read_block_ids,
                "reading_state": reading_state,
                "previously_read": bool(stored_read),
            }
        )
    return views


def _knowledge(db, user, data):
    learner = {row["knowledge_id"]: row for row in learning.states(db, user.id)}
    admitted = route_catalog.admitted_knowledge(db, user.id)
    policy = get_settings().path_policy
    result = []
    for node in sorted((n for n in data.nodes if n.kind == "KnowledgePoint"), key=lambda n: n.id):
        state = learner.get(node.id)
        if state is None:
            prior = posterior(1, 1)
            state = {
                **prior,
                "mastery": prior["mastery"],
                "observations": 0,
                "knowledge_status": knowledge_status(0.5, 0, policy),
                "data_source": "unobserved_prior",
            }
        result.append(
            {
                "knowledge_id": node.id,
                "mastery": state["mastery"] if state["observations"] else None,
                "observations": state["observations"],
                "knowledge_status": state["knowledge_status"],
                "confidence_interval": state["confidence_interval"],
                "data_source": state["data_source"],
                "has_pass_evidence": node.id in admitted,
            }
        )
    return result


def _latest_submissions(db, user_id, problem_ids):
    latest, accepted = {}, set()
    rows = db.execute(
        select(
            Submission.problem_id,
            Submission.id,
            Submission.status,
            Submission.score,
            Submission.pass_ratio,
            Submission.judge_mode,
            Submission.created_at,
        )
        .where(Submission.user_id == user_id, Submission.problem_id.in_(problem_ids))
        .order_by(Submission.created_at.desc(), Submission.id.desc())
    )
    for problem_id, submission_id, status, score, pass_ratio, judge_mode, created_at in rows:
        latest.setdefault(
            problem_id,
            {
                "id": submission_id,
                "status": status,
                "score": score,
                "judge_mode": judge_mode,
                "created_at": created_at,
            },
        )
        if status == "accepted" and pass_ratio == 1:
            accepted.add(problem_id)
    return latest, accepted


def _practice_admission(db, user, problem, test_problem_ids, path_items, admitted):
    if problem.id not in test_problem_ids:
        return {"ready": False, "message": "题目缺少可评测的真实测试用例，请联系教师。"}
    if not get_settings().legacy_learning_enabled:
        return {"ready": True, "message": "题目可用，可以开始练习。"}
    items = path_items.get(problem.id, [])
    if not items:
        return {"ready": True, "message": "资源可用；当前个人路线未设置该题额外准入门槛。"}
    for item in items:
        admission = route_catalog.item_admission(db, user.id, {"evidence": item.evidence}, admitted)
        if not admission["ready"]:
            return admission
    return {"ready": True, "message": "资源与必要准入条件满足。"}


def _practices(db, user, head, data, sections):
    bound_problems = {
        row["target_id"]
        for row in head.payload["resources"]
        if row["kind"] == "problem" and row["visibility"] == "student"
    }
    lessons = {
        lesson.section_id: lesson
        for lesson in getattr(data, "lessons", [])
        if lesson.content_revision > 0 and lesson.blocks
    }
    pairs = []
    for section in sections:
        lesson = lessons.get(section.id)
        if not lesson:
            continue
        for ref in lesson.resource_links:
            if ref.kind == "problem" and ref.target_id in bound_problems:
                pairs.append((section.id, ref.target_id))
    pairs = list(dict.fromkeys(pairs))
    if not pairs:
        return []
    problem_ids = {problem_id for _, problem_id in pairs}
    problems = {
        problem.id: problem
        for problem in db.scalars(select(Problem).where(Problem.id.in_(problem_ids)))
    }
    test_problem_ids = set(
        db.scalars(
            select(TestCase.problem_id).where(TestCase.problem_id.in_(problem_ids)).distinct()
        )
    )
    latest, accepted = _latest_submissions(db, user.id, problem_ids)
    admitted = route_catalog.admitted_knowledge(db, user.id)
    path = db.scalar(
        select(LearningPath)
        .where(LearningPath.user_id == user.id, LearningPath.active.is_(True))
        .order_by(LearningPath.created_at.desc(), LearningPath.id)
    )
    path_items = {}
    if path and (path.planning or {}).get("origin") == "llm_goal":
        for item in db.scalars(
            select(PathItem).where(
                PathItem.path_id == path.id,
                PathItem.target_id.in_(problem_ids),
                PathItem.task_type.in_(["exercise", "diagnostic"]),
            )
        ):
            path_items.setdefault(item.target_id, []).append(item)
    section_order = {section.id: index for index, section in enumerate(sections)}
    result = []
    for section_id, problem_id in sorted(pairs, key=lambda pair: (section_order[pair[0]], pair[1])):
        problem = problems.get(problem_id)
        if not problem or problem.course_id != head.course_id:
            continue
        result.append(
            {
                "section_id": section_id,
                "problem_id": problem_id,
                "latest": latest.get(problem_id),
                "has_accepted": problem_id in accepted,
                "admission": _practice_admission(
                    db, user, problem, test_problem_ids, path_items, admitted
                ),
            }
        )
    return result


def _section_href(course_id, section_id, edition_id, block_id=None):
    base = f"/courses/{course_id}/sections/{section_id}?edition={edition_id}"
    return f"{base}#block-{block_id}" if block_id else base


def _resume(course_id, head, rows, views_by_section):
    current = next((row for row in rows if row.edition_id == head.id), None)
    source = current if current is not None and current.position else None
    if source is None:
        source = next((row for row in rows if row.edition_id != head.id and row.position), None)
    empty = {
        "status": "none",
        "source_edition_id": None,
        "section_id": None,
        "block_id": None,
        "offset_ratio": 0.0,
        "href": None,
    }
    if source is None:
        return empty
    position = source.position or {}
    section_id = position.get("section_id")
    block_id = position.get("block_id")
    offset = float(position.get("offset_ratio") or 0)
    view = views_by_section.get(section_id)
    if view is None:
        return {
            **empty,
            "status": "section_removed",
            "source_edition_id": source.edition_id,
            "section_id": section_id,
            "href": f"/courses/{course_id}/chapters",
        }
    if view["availability"] != "available":
        return {
            **empty,
            "status": "unavailable",
            "source_edition_id": source.edition_id,
            "section_id": section_id,
        }
    if source.edition_id != head.id:
        return {
            **empty,
            "status": "edition_changed",
            "source_edition_id": source.edition_id,
            "section_id": section_id,
            "href": _section_href(course_id, section_id, head.id),
        }
    if block_id not in view["block_ids"]:
        return {
            **empty,
            "status": "block_changed",
            "source_edition_id": source.edition_id,
            "section_id": section_id,
            "href": _section_href(course_id, section_id, head.id),
        }
    return {
        "status": "current",
        "source_edition_id": source.edition_id,
        "section_id": section_id,
        "block_id": block_id,
        "offset_ratio": offset,
        "href": _section_href(course_id, section_id, head.id, block_id),
    }


def _position(row):
    if row is None or not row.position:
        return None
    position = row.position
    return {
        "section_id": position.get("section_id"),
        "content_revision": position.get("content_revision"),
        "block_id": position.get("block_id"),
        "offset_ratio": float(position.get("offset_ratio") or 0),
        "updated_at": row.updated_at,
    }


def summary(db, user, course_id, expected_edition_id):
    access(db, user, course_id)
    expected_edition_id = _stable_id(expected_edition_id, "expected_edition_id")
    head = course_scope.published(db, course_id)
    if expected_edition_id is not None and (not head or head.id != expected_edition_id):
        raise HTTPException(409, "课程发布版本已变化，请刷新")
    if not head:
        return {
            "version": "course-learning.v1",
            "course_id": course_id,
            "status": "legacy_compatibility",
            "edition_id": None,
            "number": None,
            "progress_revision": 0,
            "last_write_id": None,
            "sections": [],
            "totals": {"sections": 0, "available_sections": 0, "read_sections": 0},
            "position": None,
            "resume": {
                "status": "none",
                "source_edition_id": None,
                "section_id": None,
                "block_id": None,
                "offset_ratio": 0.0,
                "href": None,
            },
            "knowledge": [],
            "practices": [],
        }
    data = _published_data(head)
    sections = _ordered_sections(data)
    availability = _availability(db, head, data, sections)
    rows = _progress_rows(db, user.id, course_id)
    current = next((row for row in rows if row.edition_id == head.id), None)
    stored_sections = current.sections if current is not None else {}
    views = _section_views(sections, availability, stored_sections)
    views_by_section = {view["section_id"]: view for view in views}
    return {
        "version": "course-learning.v1",
        "course_id": course_id,
        "status": "published",
        "edition_id": head.id,
        "number": head.number,
        "progress_revision": current.revision if current is not None else 0,
        "last_write_id": current.last_write_id if current is not None else None,
        "sections": views,
        "totals": {
            "sections": len(views),
            "available_sections": sum(view["availability"] == "available" for view in views),
            "read_sections": sum(view["reading_state"] == "read" for view in views),
        },
        "position": _position(current),
        "resume": _resume(course_id, head, rows, views_by_section),
        "knowledge": _knowledge(db, user, data),
        "practices": _practices(db, user, head, data, sections),
    }


def _write_hash(payload, read_block_ids):
    return _digest(
        {
            "version": payload.version,
            "edition_id": payload.edition_id,
            "revision": payload.revision,
            "section_id": payload.section_id,
            "content_revision": payload.content_revision,
            "block_id": payload.block_id,
            "offset_ratio": payload.offset_ratio,
            "read_block_ids": read_block_ids,
        }
    )


def _write_response(course_id, row, section_id, block_ids):
    stored = (row.sections or {}).get(section_id) or {}
    read_set = set(stored.get("read_block_ids") or [])
    read_block_ids = [block_id for block_id in block_ids if block_id in read_set]
    if read_block_ids and len(read_block_ids) == len(block_ids):
        state = "read"
    elif read_block_ids:
        state = "in_progress"
    else:
        state = "not_started"
    return {
        "version": "course-position.v1",
        "course_id": course_id,
        "edition_id": row.edition_id,
        "progress_revision": row.revision,
        "last_write_id": row.last_write_id,
        "position": _position(row),
        "section": {
            "section_id": section_id,
            "content_revision": stored.get("content_revision"),
            "read_block_ids": read_block_ids,
            "reading_state": state,
        },
    }


def _existing_row(db, user_id, course_id, edition_id):
    return db.scalar(
        select(CourseLearningProgress).where(
            CourseLearningProgress.user_id == user_id,
            CourseLearningProgress.course_id == course_id,
            CourseLearningProgress.edition_id == edition_id,
        )
    )


def write_position(db, user, course_id, payload: CoursePositionWrite):
    access(db, user, course_id)
    head = course_scope.published(db, course_id)
    if not head:
        raise HTTPException(409, "课程尚无已发布版本，暂不能保存阅读位置")
    if payload.edition_id != head.id:
        raise HTTPException(409, "课程发布版本已变化，请刷新")
    data = _published_data(head)
    nodes = _nodes(data)
    section = nodes.get(payload.section_id)
    if section is None or section.kind != "Section":
        raise HTTPException(422, "小节不属于当前课程版本")
    availability = lesson_content.section_learning_summary(db, head, data, payload.section_id)
    if availability["availability"] != "available":
        raise HTTPException(409, availability["message"])
    if payload.content_revision != availability["content_revision"]:
        raise HTTPException(409, "小节正文版本已变化，请刷新")
    block_ids = availability["block_ids"]
    if payload.block_id not in block_ids:
        raise HTTPException(422, "阅读位置块不属于当前小节")
    requested = list(dict.fromkeys(payload.read_block_ids))
    if not set(requested) <= set(block_ids):
        raise HTTPException(422, "已阅块不属于当前小节")
    ordered_read = [block_id for block_id in block_ids if block_id in set(requested)]
    digest = _write_hash(payload, ordered_read)
    row = _existing_row(db, user.id, course_id, head.id)
    if row is not None:
        if row.last_write_id == payload.write_id:
            if row.last_write_hash != digest:
                raise HTTPException(409, "同一写入 ID 已用于其他阅读位置参数")
            return _write_response(course_id, row, payload.section_id, block_ids)
        if row.revision != payload.revision:
            raise HTTPException(409, "阅读位置版本已变化，请先读取最新状态")
        existing = (row.sections or {}).get(payload.section_id) or {}
        existing_read = [block_id for block_id in block_ids if block_id in set(existing.get("read_block_ids") or [])]
        read_set = set(existing_read) | set(ordered_read)
        read_block_ids = [block_id for block_id in block_ids if block_id in read_set]
        sections = dict(row.sections or {})
        sections[payload.section_id] = {
            "content_revision": payload.content_revision,
            "read_block_ids": read_block_ids,
        }
        position = {
            "section_id": payload.section_id,
            "content_revision": payload.content_revision,
            "block_id": payload.block_id,
            "offset_ratio": payload.offset_ratio,
        }
        stamp = now()
        changed = db.execute(
            update(CourseLearningProgress)
            .where(
                CourseLearningProgress.id == row.id,
                CourseLearningProgress.revision == payload.revision,
            )
            .values(
                revision=payload.revision + 1,
                position=position,
                sections=sections,
                last_write_id=payload.write_id,
                last_write_hash=digest,
                updated_at=stamp,
            )
        )
        if not changed.rowcount:
            db.rollback()
            row = _existing_row(db, user.id, course_id, head.id)
            if row is not None and row.last_write_id == payload.write_id and row.last_write_hash == digest:
                return _write_response(course_id, row, payload.section_id, block_ids)
            raise HTTPException(409, "阅读位置已被其他写入更新，请先读取最新状态")
        db.commit()
        db.refresh(row)
        return _write_response(course_id, row, payload.section_id, block_ids)
    if payload.revision != 0:
        raise HTTPException(409, "阅读位置版本已变化，请先读取最新状态")
    position = {
        "section_id": payload.section_id,
        "content_revision": payload.content_revision,
        "block_id": payload.block_id,
        "offset_ratio": payload.offset_ratio,
    }
    row = CourseLearningProgress(
        user_id=user.id,
        course_id=course_id,
        edition_id=head.id,
        revision=1,
        position=position,
        sections={
            payload.section_id: {
                "content_revision": payload.content_revision,
                "read_block_ids": ordered_read,
            }
        },
        last_write_id=payload.write_id,
        last_write_hash=digest,
    )
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        row = _existing_row(db, user.id, course_id, head.id)
        if row is not None and row.last_write_id == payload.write_id and row.last_write_hash == digest:
            return _write_response(course_id, row, payload.section_id, block_ids)
        raise HTTPException(409, "阅读位置已被其他写入更新，请先读取最新状态") from None
    db.refresh(row)
    return _write_response(course_id, row, payload.section_id, block_ids)
