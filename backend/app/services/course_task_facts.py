"""Read-only, current-revision course task facts without answer/history payloads."""

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import and_, case, func, select

from app.course_contract import parse_curriculum
from app.models import ObjectiveAttempt, ObjectiveQuestion
from app.question_contract import ObjectiveContent
from app.services import course_scope
from app.services.curriculum import access


def objective_progress(db, user, course_id, expected_edition_id=None):
    access(db, user, course_id)
    head = course_scope.published(db, course_id)
    if expected_edition_id is not None and (head is None or head.id != expected_edition_id):
        raise HTTPException(409, "课程发布版本已变化，请重新读取任务点")
    result = dict(version="course-objective-progress.v1", course_id=course_id,
                  edition_id=head.id if head else None, items=[])
    if head is None:
        return result
    try:
        data = parse_curriculum(head.payload)
    except (ValidationError, ValueError):
        raise HTTPException(409, "课程发布内容不可读，请联系教师核对") from None
    knowledge = {node.id for node in data.nodes if node.kind == "KnowledgePoint"}
    sections = {node.id for node in data.nodes if node.kind == "Section"}
    visible = {}
    for question in db.scalars(select(ObjectiveQuestion).where(
        ObjectiveQuestion.course_id == course_id, ObjectiveQuestion.status == "published"
    ).order_by(ObjectiveQuestion.id)):
        try:
            content = ObjectiveContent.model_validate(question.content)
        except ValidationError:
            continue
        if set(content.knowledge_ids) <= knowledge and (content.section_id is None or content.section_id in sections):
            visible[question.id] = question.revision
    if not visible:
        return result
    # Aggregate inside SQL: do not load old answers, explanations or all attempt JSONs.
    correct = case((ObjectiveAttempt.result["correct"].as_boolean().is_(True), 1), else_=0)
    records = db.execute(select(
        ObjectiveAttempt.question_id, func.count(ObjectiveAttempt.id), func.max(correct),
        func.max(ObjectiveAttempt.created_at),
    ).join(ObjectiveQuestion, and_(
        ObjectiveQuestion.id == ObjectiveAttempt.question_id,
        ObjectiveQuestion.revision == ObjectiveAttempt.question_revision,
    )).where(
        ObjectiveAttempt.user_id == user.id, ObjectiveAttempt.question_id.in_(visible),
        ObjectiveQuestion.course_id == course_id, ObjectiveQuestion.status == "published",
    ).group_by(ObjectiveAttempt.question_id))
    facts = {qid: (count, bool(ever_correct), latest) for qid, count, ever_correct, latest in records}
    for qid, revision in visible.items():
        count, ever_correct, latest = facts.get(qid, (0, False, None))
        result["items"].append(dict(question_id=qid, question_revision=revision, attempt_count=count,
                                    ever_correct=ever_correct, last_attempt_at=latest))
    return result
