"""Additive course question bank. No OJ/mastery/path algorithm changes."""

import hashlib
import json
from decimal import Decimal

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.course_contract import Transition
from app.models import GraphNode, ObjectiveAttempt, ObjectiveQuestion, uid
from app.problem_authoring_contract import DraftContent, DraftUpdate
from app.question_contract import ObjectiveContent, normalize_blank
from app.services import course_scope, problem_authoring
from app.services.source_versions import timestamp_key


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def course_access(db, user, course_id):
    if course_id not in course_scope.course_ids(db, user):
        raise HTTPException(404, "课程不存在或没有权限")


def active_content(db, course_id, content, *, expected=None, reading=False):
    head = course_scope.published(db, course_id)
    if expected and (not head or head.id != expected):
        raise HTTPException(409, "课程正式版本已变化，请重新读取题目")
    nodes = head.payload["nodes"] if head else []
    knowledge = {n["id"] for n in nodes if n["kind"] == "KnowledgePoint"}
    sections = {n["id"] for n in nodes if n["kind"] == "Section"}
    if not head or not set(content.knowledge_ids) <= knowledge or (content.section_id and content.section_id not in sections):
        raise HTTPException(404 if reading else 422, "题目尚未对应当前正式课程的知识点和小节")
    return head


def own(db, user, question_id):
    row = db.get(ObjectiveQuestion, question_id)
    if not row:
        raise HTTPException(404, "题目不存在或没有权限")
    course_access(db, user, row.course_id)
    return row


def private(row):
    return dict(id=row.id, course_id=row.course_id, kind=row.question_type, status=row.status,
                revision=row.revision, source_type=row.source_type, content=row.content)


def create_row(db, user, course_id, request_id, content, source="teacher_authored"):
    signature = digest(dict(course_id=course_id, content=content.model_dump(), source=source))
    old = db.scalar(select(ObjectiveQuestion).where(
        ObjectiveQuestion.created_by == user.id, ObjectiveQuestion.create_request_id == request_id))
    if old:
        if old.create_hash != signature:
            raise HTTPException(409, "同一请求 ID 已用于不同内容，请核对创建结果")
        return old
    row = ObjectiveQuestion(course_id=course_id, created_by=user.id, question_type=content.kind,
                            status="draft", revision=0, content=content.model_dump(), source_type=source,
                            create_request_id=request_id, create_hash=signature)
    db.add(row)
    db.flush()
    return row


def create(db, user, course_id, payload):
    course_access(db, user, course_id)
    active_content(db, course_id, payload.content)
    try:
        row = create_row(db, user, course_id, payload.request_id, payload.content)
        db.commit()
    except IntegrityError:
        db.rollback()
        row = create_row(db, user, course_id, payload.request_id, payload.content)
        db.commit()
    return private(row)


def change(db, user, question_id, payload):
    row = own(db, user, question_id)
    active_content(db, row.course_id, payload.content)
    count = db.execute(update(ObjectiveQuestion).where(
        ObjectiveQuestion.id == row.id, ObjectiveQuestion.revision == payload.revision,
        ObjectiveQuestion.status == "draft").values(content=payload.content.model_dump(),
        question_type=payload.content.kind, revision=payload.revision + 1)).rowcount
    if count != 1:
        db.rollback()
        raise HTTPException(409, "草稿版本已变化，或题目已发布只读，请刷新核对")
    db.commit()
    db.refresh(row)
    return private(row)


def publish(db, user, question_id, payload: Transition):
    row = own(db, user, question_id)
    active_content(db, row.course_id, ObjectiveContent.model_validate(row.content))
    if row.status == "published" and payload.revision in {row.revision, row.revision - 1}:
        return private(row)
    count = db.execute(update(ObjectiveQuestion).where(
        ObjectiveQuestion.id == row.id, ObjectiveQuestion.revision == payload.revision,
        ObjectiveQuestion.status == "draft").values(status="published", revision=payload.revision + 1)).rowcount
    if count != 1:
        db.rollback()
        raise HTTPException(409, "题目修订已变化，请刷新后重新确认发布")
    db.commit()
    db.refresh(row)
    return private(row)


def public(db, row):
    content = ObjectiveContent.model_validate(row.content)
    names = {n.id: n.name for n in db.scalars(select(GraphNode).where(GraphNode.id.in_(content.knowledge_ids)))}
    return dict(id=row.id, course_id=row.course_id, revision=row.revision, kind=content.kind,
                title=content.title, prompt=content.prompt, options=[o.model_dump() for o in content.options],
                blank_count=len(content.blanks), blank_case_sensitive=[b.case_sensitive for b in content.blanks],
                points=content.points, difficulty=content.difficulty, section_id=content.section_id,
                knowledge_points=[dict(id=k, name=names.get(k, k)) for k in content.knowledge_ids],
                source_type=row.source_type)


def readable(db, user, question_id, expected=None):
    row = own(db, user, question_id)
    if row.status != "published":
        raise HTTPException(404, "题目未发布或没有权限")
    active_content(db, row.course_id, ObjectiveContent.model_validate(row.content), expected=expected, reading=True)
    return row


def listing(db, user, course_id, *, teacher_view=False, kind=None, status=None, q="", page=1,
            page_size=20, section_id=None, expected=None):
    course_access(db, user, course_id)
    query = select(ObjectiveQuestion).where(ObjectiveQuestion.course_id == course_id)
    if kind:
        query = query.where(ObjectiveQuestion.question_type == kind)
    if not teacher_view:
        query = query.where(ObjectiveQuestion.status == "published")
    elif status:
        query = query.where(ObjectiveQuestion.status == status)
    head = course_scope.published(db, course_id)
    if not teacher_view and expected and (not head or head.id != expected):
        raise HTTPException(409, "课程正式版本已变化，请重新进入课程练习")
    if not teacher_view and section_id and (not head or not any(
            n["id"] == section_id and n["kind"] == "Section" for n in head.payload["nodes"])):
        raise HTTPException(404, "小节不属于当前正式课程")
    items = []
    for row in db.scalars(query.order_by(ObjectiveQuestion.created_at.desc(), ObjectiveQuestion.id)):
        content = ObjectiveContent.model_validate(row.content)
        if q and q.casefold() not in (content.title + " " + content.prompt).casefold():
            continue
        if section_id and content.section_id not in {None, section_id}:
            continue
        if not teacher_view:
            try:
                active_content(db, course_id, content, reading=True)
            except HTTPException as exc:
                if exc.status_code == 404:
                    continue
                raise
        item = public(db, row)
        if teacher_view:
            item["status"] = row.status
        items.append(item)
    start = (page - 1) * page_size
    return dict(items=items[start:start + page_size], total=len(items), page=page, page_size=page_size)


def objective_preview(db, user, course_id, payload):
    course_access(db, user, course_id)
    for content in payload.questions:
        active_content(db, course_id, content)
    questions = [c.model_dump() for c in payload.questions]
    signature = digest(dict(course_id=course_id, version=payload.version, questions=questions))
    return dict(preview_digest=signature, version=payload.version, questions=questions,
                count=len(questions), effect="仅新增草稿，不发布、不覆盖已有题目")


def objective_confirm(db, user, course_id, payload):
    preview = objective_preview(db, user, course_id, payload)
    if preview["preview_digest"] != payload.preview_digest:
        raise HTTPException(409, "导入内容与预览不一致，请重新预览")
    try:
        rows = [create_row(db, user, course_id, f"{payload.request_id}:{i:03}", content,
                           "teacher_json_import") for i, content in enumerate(payload.questions)]
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "导入请求已由其他请求处理，请沿用原请求 ID 核对") from None
    except HTTPException:
        db.rollback()
        raise
    return dict(items=[private(row) for row in rows], count=len(rows))


def grade(content, answer):
    feedback = []
    if content.kind in {"single_choice", "multiple_choice"}:
        if answer.boolean is not None or answer.blanks or len(set(answer.option_ids)) != len(answer.option_ids):
            raise HTTPException(422, "选择题作答格式不正确")
        if not set(answer.option_ids) <= {o.id for o in content.options} or (
                content.kind == "single_choice" and len(answer.option_ids) != 1):
            raise HTTPException(422, "请选择有效选项；单选题只能选择一项")
        ratio = Decimal(int(set(answer.option_ids) == set(content.correct_option_ids)))
        correct = dict(option_ids=content.correct_option_ids)
    elif content.kind == "true_false":
        if answer.boolean is None or answer.option_ids or answer.blanks:
            raise HTTPException(422, "判断题必须提交布尔答案")
        ratio = Decimal(int(answer.boolean == content.correct_boolean))
        correct = dict(boolean=content.correct_boolean)
    else:
        if answer.option_ids or answer.boolean is not None or len(answer.blanks) != len(content.blanks):
            raise HTTPException(422, "填空作答数量必须与题目一致")
        for i, (value, blank) in enumerate(zip(answer.blanks, content.blanks, strict=True)):
            matched = normalize_blank(value, blank.case_sensitive) in {
                normalize_blank(a, blank.case_sensitive) for a in blank.accepted_answers}
            feedback.append(dict(index=i, correct=matched))
        ratio = Decimal(sum(f["correct"] for f in feedback)) / len(content.blanks)
        correct = dict(blanks=[b.accepted_answers for b in content.blanks])
    return dict(score=float((Decimal(content.points) * ratio).quantize(Decimal("0.01"))),
                points=content.points, correct=ratio == 1, correct_answer=correct, blank_feedback=feedback)


def answer_question(db, user, question_id, payload):
    if user.role != "student":
        raise HTTPException(403, "仅学生可以提交作答")
    row = readable(db, user, question_id, payload.expected_edition_id)
    if row.revision != payload.question_revision:
        raise HTTPException(409, "题目版本已变化，请重新读取")
    signature = digest(dict(question_id=row.id, **payload.model_dump(exclude={"request_id"})))
    old = db.scalar(select(ObjectiveAttempt).where(
        ObjectiveAttempt.user_id == user.id, ObjectiveAttempt.request_id == payload.request_id))
    if old:
        if old.request_hash != signature:
            raise HTTPException(409, "同一作答请求 ID 已用于不同答案，请核对记录")
        return attempt_public(old)
    content = ObjectiveContent.model_validate(row.content)
    result = dict(**grade(content, payload), explanation=content.explanation,
                  question=public(db, row), submitted=payload.model_dump(exclude={"request_id"}))
    attempt = ObjectiveAttempt(user_id=user.id, question_id=row.id, question_revision=row.revision,
                               request_id=payload.request_id, request_hash=signature, result=result)
    db.add(attempt)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        old = db.scalar(select(ObjectiveAttempt).where(
            ObjectiveAttempt.user_id == user.id, ObjectiveAttempt.request_id == payload.request_id))
        if old and old.request_hash == signature:
            return attempt_public(old)
        raise HTTPException(409, "作答请求并发冲突，请核对记录") from None
    return attempt_public(attempt)


def attempt_public(row):
    return dict(id=row.id, question_id=row.question_id, question_revision=row.question_revision,
                created_at=timestamp_key(row.created_at) + "Z", **row.result)


def read_attempt(db, user, attempt_id):
    row = db.get(ObjectiveAttempt, attempt_id)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "作答记录不存在或没有权限")
    readable(db, user, row.question_id)
    return attempt_public(row)


def test_preview(db, user, draft_id, payload):
    row = problem_authoring.own_draft(db, user, draft_id)
    if row.revision != payload.revision or row.status in {"published", "validating"}:
        raise HTTPException(409, "请先核对可编辑草稿及其修订")
    content = DraftContent.model_validate(row.content)
    imported = [dict(id=uid(), **t.model_dump()) for t in payload.tests]
    validate_import_content({**content.model_dump(), "tests": [*content.model_dump()["tests"], *imported]})
    signature = digest(dict(draft_id=draft_id, revision=row.revision, tests=imported))
    return dict(revision=row.revision, preview_digest=signature, tests=imported,
                existing_count=len(content.tests), added_count=len(imported), effect="只追加，保留全部现有用例；保存后需重新验证")


def test_confirm(db, user, draft_id, payload):
    row = problem_authoring.own_draft(db, user, draft_id)
    imported = [t.model_dump() for t in payload.tests]
    if digest(dict(draft_id=draft_id, revision=payload.revision, tests=imported)) != payload.preview_digest:
        raise HTTPException(409, "用例与预览不一致，请重新预览")
    original = DraftContent.model_validate(row.content)
    existing = {t.id: t.model_dump() for t in original.tests}
    if len({t["id"] for t in imported}) != len(imported):
        raise HTTPException(422, "导入用例 ID 不得重复")
    duplicates = [t for t in imported if t["id"] in existing]
    if duplicates:
        if len(duplicates) == len(imported) and all(existing[t["id"]] == t for t in imported):
            return problem_authoring.draft_public(row)
        raise HTTPException(409, "导入用例与现有用例 ID 冲突，不会覆盖")
    content = validate_import_content({**original.model_dump(), "tests": [*original.model_dump()["tests"], *imported]})
    updated = problem_authoring.update_draft(db, user, row, DraftUpdate(revision=payload.revision, content=content))
    return problem_authoring.draft_public(updated)


def validate_import_content(content):
    try:
        return DraftContent.model_validate(content)
    except ValidationError as exc:
        raise HTTPException(422, "导入校验失败：" + "; ".join(e["msg"] for e in exc.errors())) from None
