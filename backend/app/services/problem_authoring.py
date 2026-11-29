"""Private teacher problem drafts, Judge0 reference validation and atomic publication.

Drafts never enter Problem/TestCase tables until publish. Validation reports
never create Submission/TestResult/MasteryEvidence and never run on the host.
"""

import hashlib
import json
import logging
from copy import deepcopy
from datetime import timedelta
import re

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError

from app.adapters.judge0 import Judge0, JudgeUnavailable
from app.config import get_settings
from app.models import (
    CourseEdition,
    GraphEdge,
    GraphNode,
    Problem,
    ProblemDraft,
    ProblemKnowledge,
    ProblemValidation,
    TestCase,
    User,
    now,
    uid,
)
from app.problem_authoring_contract import (
    DEFAULT_CONTENT,
    DraftContent,
    DraftCreate,
    DraftUpdate,
    PublishRequest,
    ValidationRequest,
)
from app.schemas import ProblemInput, TestInput
from app.services import course_scope
from app.services.curriculum import access, lock
from app.services.source_versions import timestamp_key

log = logging.getLogger(__name__)
STABLE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$")


class _Stale(Exception):
    pass


def _fingerprint(value):
    encoded = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(encoded.encode()).hexdigest()


def runtime_fingerprint(runtime):
    settings = get_settings()
    return _fingerprint(
        {
            "instance": settings.judge0_url,
            "poll_limit": settings.judge0_poll_limit,
            "poll_interval": settings.judge0_poll_interval,
            "deadline_seconds": settings.judge0_deadline_seconds,
            **{key: runtime.get(key) for key in ("language", "language_id", "compiler")},
        }
    )


def normalized_content(content: DraftContent):
    data = content.model_dump()
    data["tests"] = [
        {**test.model_dump(), "knowledge_ids": test.knowledge_ids or content.knowledge_ids}
        for test in content.tests
    ]
    return data


def content_fingerprint(content: DraftContent):
    return _fingerprint({"version": "problem-content.v1", "content": normalized_content(content)})


def compose_description(content: DraftContent):
    description = content.description
    if content.constraints_text.strip():
        description += "\n\n数据约束\n" + content.constraints_text.strip()
    public_index = 0
    for test in content.tests:
        if test.hidden:
            continue
        public_index += 1
        if test.explanation.strip():
            description += f"\n\n公开样例{public_index}说明\n" + test.explanation.strip()
    return description


def _content_error(exc):
    errors = exc.errors()
    if errors:
        loc = ".".join(str(part) for part in errors[0].get("loc", ()))
        return HTTPException(422, f"草稿结构尚不满足要求：{loc} {errors[0].get('msg', '')}".strip())
    return HTTPException(422, "草稿结构尚不满足要求")


def _content(row):
    try:
        return DraftContent.model_validate(row.content)
    except ValidationError:
        raise HTTPException(409, "草稿内容不可读，请刷新后重试") from None


def _materialize(content: DraftContent, course_id):
    if not content.reference_code.strip():
        raise HTTPException(422, "请先填写教师标准答案（reference_code）")
    tests = [
        TestInput(
            stdin=test.stdin,
            expected_output=test.expected_output,
            hidden=test.hidden,
            weight=test.weight,
            knowledge_ids=test.knowledge_ids or content.knowledge_ids,
        )
        for test in content.tests
    ]
    description = compose_description(content)
    try:
        problem = ProblemInput(
            course_id=course_id,
            title=content.title,
            description=description,
            input_description=content.input_description,
            output_description=content.output_description,
            starter_code=content.starter_code,
            difficulty=content.difficulty,
            time_limit=content.time_limit,
            memory_limit=content.memory_limit,
            weights=content.weights,
            knowledge_ids=content.knowledge_ids,
            tests=tests,
        )
    except ValidationError as exc:
        raise _content_error(exc) from None
    return problem, description


def _check_knowledge(db, user, course_id, knowledge_ids):
    if not knowledge_ids:
        return
    allowed = course_scope.knowledge_ids(db, user, [course_id])
    draft_nodes = {}
    if not set(knowledge_ids) <= allowed:
        # Teachers may configure exercises against the confirmed draft before the
        # first publication; the student-visible scope still comes from the
        # published edition and is enforced elsewhere.
        for edition in db.scalars(select(CourseEdition).where(CourseEdition.course_id == course_id)):
            for node in edition.payload.get("nodes", []):
                if node.get("kind") == "KnowledgePoint" and node["id"] in knowledge_ids:
                    allowed.add(node["id"])
                    draft_nodes[node["id"]] = node
    if not set(knowledge_ids) <= allowed:
        raise HTTPException(422, "知识点不在当前课程可发布范围内")
    for kid in knowledge_ids:
        if db.get(GraphNode, kid):
            continue
        node = draft_nodes.get(kid)
        if not node:
            raise HTTPException(422, "知识点尚未正式发布或已被删除")
        db.add(
            GraphNode(
                id=kid,
                kind="KnowledgePoint",
                name=node["name"],
                description=node.get("description", ""),
                source_type="teacher_reviewed",
                is_demo=False,
            )
        )
    db.flush()


def _lease_until(remaining):
    settings = get_settings()
    seconds = min(3600, max(60, remaining * (settings.judge0_deadline_seconds + 10) + 30))
    return now() + timedelta(seconds=seconds)


def _refresh_validation_draft(db, row, *, release):
    # Lock order is Validation -> Draft. A cached draft may already refer to an
    # older revision/report, so refresh it before deciding whether to release it.
    statement = select(ProblemDraft).where(ProblemDraft.id == row.draft_id)
    if release:
        statement = statement.with_for_update()
    draft = db.scalar(statement.execution_options(populate_existing=True))
    if (
        release
        and draft is not None
        and draft.status == "validating"
        and draft.last_validation_id == row.id
    ):
        db.execute(
            update(ProblemDraft)
            .where(
                ProblemDraft.id == draft.id,
                ProblemDraft.status == "validating",
                ProblemDraft.last_validation_id == row.id,
                ProblemDraft.revision == draft.revision,
            )
            .values(status="draft")
            .execution_options(synchronize_session=False)
        )
        db.refresh(draft)


def _interrupt(db, row):
    # The candidate SELECT is advisory: a worker may renew or finish before this
    # UPDATE. Recheck both status and lease while acquiring the validation lock.
    changed = db.execute(
        update(ProblemValidation)
        .where(
            ProblemValidation.id == row.id,
            ProblemValidation.status.in_(["queued", "running"]),
            _expired_lease(),
        )
        .values(status="service_error", error_code="validation_interrupted", lease_until=None)
        .execution_options(synchronize_session=False)
    ).rowcount
    db.refresh(row)
    _refresh_validation_draft(db, row, release=bool(changed))
    return bool(changed)


def _expired_lease():
    return or_(ProblemValidation.lease_until.is_(None), ProblemValidation.lease_until < now())


def _expire_for_draft(db, draft):
    rows = list(
        db.scalars(
            select(ProblemValidation)
            .where(
                ProblemValidation.draft_id == draft.id,
                ProblemValidation.status.in_(["queued", "running"]),
                _expired_lease(),
            )
            .order_by(ProblemValidation.id)
        )
    )
    interrupted = []
    for row in rows:
        if _interrupt(db, row):
            interrupted.append(row)
    if rows:
        db.commit()
    return interrupted


def _expire_all(db):
    rows = list(
        db.scalars(
            select(ProblemValidation)
            .where(
                ProblemValidation.status.in_(["queued", "running"]),
                _expired_lease(),
            )
            .order_by(ProblemValidation.id)
        )
    )
    for row in rows:
        _interrupt(db, row)
    if rows:
        db.commit()


def own_draft(db, user, draft_id):
    row = db.get(ProblemDraft, draft_id)
    if not row:
        raise HTTPException(404, "题目草稿不存在")
    access(db, user, row.course_id, manage=True)
    _expire_for_draft(db, row)
    return row


def _draft_summary(row, content):
    return {
        "id": row.id,
        "course_id": row.course_id,
        "title": content.title,
        "difficulty": content.difficulty,
        "knowledge_ids": content.knowledge_ids,
        "status": row.status,
        "revision": row.revision,
        "base_problem_id": row.base_problem_id,
        "published_problem_id": row.published_problem_id,
        "last_validation_id": row.last_validation_id,
        "updated_at": timestamp_key(row.updated_at) + "Z",
    }


def draft_public(row, with_content=True):
    content = _content(row)
    data = _draft_summary(row, content)
    data["created_by"] = row.created_by
    if with_content:
        data["content"] = content.model_dump()
    return data


def validation_public(row):
    results = list(row.results or [])
    completed = sum(
        1
        for item in results
        if not item.get("not_run") and item.get("status") not in {"Queued", "Processing"}
    )
    return {
        "id": row.id,
        "draft_id": row.draft_id,
        "status": row.status,
        "input_revision": row.input_revision,
        "input_fingerprint": row.input_fingerprint,
        "runtime_fingerprint": row.runtime_fingerprint,
        "judge_mode": row.judge_mode,
        "progress": {"completed": completed, "total": len(results)},
        "results": results,
        "error_code": row.error_code,
        "created_at": timestamp_key(row.created_at) + "Z",
        "updated_at": timestamp_key(row.updated_at) + "Z",
    }


def _copy_content(db, base):
    tags = list(
        db.scalars(
            select(ProblemKnowledge.knowledge_id)
            .where(ProblemKnowledge.problem_id == base.id)
            .order_by(ProblemKnowledge.knowledge_id)
        )
    )
    tests = [
        {
            "id": uid(),
            "stdin": test.stdin,
            "expected_output": test.expected_output,
            "hidden": test.hidden,
            "weight": test.weight,
            "knowledge_ids": list(test.knowledge_ids or []),
            "explanation": "",
        }
        for test in db.scalars(select(TestCase).where(TestCase.problem_id == base.id).order_by(TestCase.id))
    ]
    data = {
        "title": base.title,
        "description": base.description,
        "input_description": base.input_description,
        "output_description": base.output_description,
        "constraints_text": "",
        "starter_code": base.starter_code,
        "reference_code": "",
        "difficulty": base.difficulty,
        "time_limit": base.time_limit,
        "memory_limit": base.memory_limit,
        "weights": deepcopy(base.weights),
        "knowledge_ids": tags,
        "tests": tests,
    }
    try:
        return DraftContent.model_validate(data).model_dump()
    except ValidationError as exc:
        raise _content_error(exc) from None


def create(db, user, payload: DraftCreate):
    access(db, user, payload.course_id, manage=True)
    create_hash = _fingerprint({"course_id": payload.course_id, "base_problem_id": payload.base_problem_id})
    existing = db.scalar(
        select(ProblemDraft).where(
            ProblemDraft.created_by == user.id, ProblemDraft.create_request_id == payload.request_id
        )
    )
    if existing:
        if existing.create_hash != create_hash:
            raise HTTPException(409, "同一请求 ID 已用于其他创建参数")
        return existing, False
    if payload.base_problem_id:
        base = db.get(Problem, payload.base_problem_id)
        if not base:
            raise HTTPException(404, "复制源题目不存在")
        if base.course_id != payload.course_id:
            raise HTTPException(422, "复制源题目必须属于同一课程")
        content = _copy_content(db, base)
        _check_knowledge(db, user, payload.course_id, content["knowledge_ids"])
    else:
        content = deepcopy(DEFAULT_CONTENT)
    row = ProblemDraft(
        course_id=payload.course_id,
        created_by=user.id,
        revision=0,
        status="draft",
        content=content,
        base_problem_id=payload.base_problem_id,
        published_case_map=[],
        create_request_id=payload.request_id,
        create_hash=create_hash,
    )
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(
            select(ProblemDraft).where(
                ProblemDraft.created_by == user.id, ProblemDraft.create_request_id == payload.request_id
            )
        )
        if existing and existing.create_hash == create_hash:
            return existing, False
        raise HTTPException(409, "创建请求冲突，请刷新后重试") from None
    db.refresh(row)
    return row, True


def update_draft(db, user, row, payload: DraftUpdate):
    if row.revision != payload.revision:
        raise HTTPException(409, "草稿版本已变化，请刷新")
    if row.status in {"validating", "published"}:
        raise HTTPException(409, "验证中或已发布的草稿不能编辑")
    _check_knowledge(db, user, row.course_id, payload.content.knowledge_ids)
    claimed = db.execute(
        update(ProblemDraft)
        .where(
            ProblemDraft.id == row.id,
            ProblemDraft.revision == payload.revision,
            ProblemDraft.status.notin_(["validating", "published"]),
        )
        .values(
            content=payload.content.model_dump(),
            revision=ProblemDraft.revision + 1,
            status="draft",
            last_validation_id=None,
        )
    )
    if not claimed.rowcount:
        db.rollback()
        raise HTTPException(409, "草稿已被其他操作更新，请刷新")
    db.commit()
    db.refresh(row)
    return row


def _lock_teacher(db, user_id):
    # Serialize the per-teacher active-validation check without changing user data.
    db.execute(update(User).where(User.id == user_id).values(updated_at=User.updated_at))


def _validation_request_hash(draft_id, revision, fingerprint):
    return _fingerprint({"draft_id": draft_id, "revision": revision, "input_fingerprint": fingerprint})


def _queued_results(content):
    return [
        {
            "case_id": test.id,
            "status": "Queued",
            "passed": False,
            "time": None,
            "memory": None,
            "stdout": "",
            "stderr": "",
            "compile_output": "",
            "truncated": False,
            "not_run": False,
        }
        for test in content.tests
    ]


def replay_validation(db, row, payload: ValidationRequest):
    content = _content(row)
    fingerprint = content_fingerprint(content)
    request_hash = _validation_request_hash(row.id, payload.revision, fingerprint)
    existing = db.scalar(
        select(ProblemValidation).where(
            ProblemValidation.draft_id == row.id, ProblemValidation.request_id == payload.request_id
        )
    )
    if existing:
        if existing.request_hash != request_hash or existing.input_revision != row.revision:
            raise HTTPException(409, "同一验证请求 ID 已用于其他草稿版本")
        return existing
    return None


def enqueue_validation(db, user, row, payload: ValidationRequest, runtime):
    existing = replay_validation(db, row, payload)
    if existing:
        return existing, False
    if row.status == "published":
        raise HTTPException(409, "已发布的草稿不能重新验证")
    content = _content(row)
    fingerprint = content_fingerprint(content)
    request_hash = _validation_request_hash(row.id, payload.revision, fingerprint)
    if row.revision != payload.revision:
        raise HTTPException(409, "草稿版本已变化，请刷新")
    if row.status == "validating":
        raise HTTPException(409, "已有验证正在进行")
    _materialize(content, row.course_id)
    _check_knowledge(db, user, row.course_id, content.knowledge_ids)
    _expire_all(db)
    _lock_teacher(db, user.id)
    active = db.scalar(
        select(func.count())
        .select_from(ProblemValidation)
        .where(
            ProblemValidation.requested_by == user.id,
            ProblemValidation.status.in_(["queued", "running"]),
        )
    )
    if active:
        db.rollback()
        raise HTTPException(429, "已有题目验证正在运行，请等待完成")
    results = _queued_results(content)
    validation = ProblemValidation(
        draft_id=row.id,
        requested_by=user.id,
        request_id=payload.request_id,
        request_hash=request_hash,
        input_revision=row.revision,
        input_fingerprint=fingerprint,
        runtime_fingerprint=runtime_fingerprint(runtime),
        judge_mode="judge0",
        status="queued",
        lease_until=_lease_until(len(results)),
        results=results,
    )
    db.add(validation)
    db.flush()
    claimed = db.execute(
        update(ProblemDraft)
        .where(
            ProblemDraft.id == row.id,
            ProblemDraft.revision == payload.revision,
            ProblemDraft.status.in_(["draft", "validation_failed", "validated"]),
        )
        .values(status="validating", last_validation_id=validation.id)
    )
    if not claimed.rowcount:
        db.rollback()
        raise HTTPException(409, "草稿状态已变化，请刷新")
    db.commit()
    db.refresh(validation)
    db.refresh(row)
    return validation, True


def validation_snapshot(db, user, draft_id, payload):
    """Reject invalid input before the endpoint's remote runtime dependency."""
    row = own_draft(db, user, draft_id)
    if not replay_validation(db, row, payload):
        if row.status in {"published", "validating"} or row.revision != payload.revision:
            raise HTTPException(409, "草稿版本或状态已变化，请刷新")
        content = _content(row)
        _materialize(content, row.course_id)
        _check_knowledge(db, user, row.course_id, content.knowledge_ids)
    return row


def _result_entry(case_id, outcome):
    def clip(value):
        value = value or ""
        return value[:4000], len(value) > 4000

    stdout, stdout_truncated = clip(outcome.stdout)
    stderr, stderr_truncated = clip(outcome.stderr)
    compile_output, compile_truncated = clip(outcome.compile_output)
    return {
        "case_id": case_id,
        "status": outcome.status,
        "passed": bool(outcome.passed),
        "time": outcome.time,
        "memory": outcome.memory,
        "stdout": stdout,
        "stderr": stderr,
        "compile_output": compile_output,
        "truncated": stdout_truncated or stderr_truncated or compile_truncated,
        "not_run": False,
    }


def _not_run_entry(case_id):
    return {
        "case_id": case_id,
        "status": "Not Run",
        "passed": False,
        "time": None,
        "memory": None,
        "stdout": "",
        "stderr": "",
        "compile_output": "",
        "truncated": False,
        "not_run": True,
    }


def _finish_interrupted(db, validation_id, status, error_code):
    row = db.get(ProblemValidation, validation_id)
    if not row:
        return
    changed = db.execute(
        update(ProblemValidation)
        .where(ProblemValidation.id == validation_id, ProblemValidation.status == "running")
        .values(status=status, error_code=error_code, lease_until=None)
        .execution_options(synchronize_session=False)
    ).rowcount
    db.refresh(row)
    _refresh_validation_draft(db, row, release=bool(changed))
    db.commit()


def _running_checkpoint(db, validation_id, remaining, **values):
    # Commit every fence before remote I/O; recovery may win during that call.
    changed = db.execute(
        update(ProblemValidation)
        .where(ProblemValidation.id == validation_id, ProblemValidation.status == "running")
        .values(lease_until=_lease_until(remaining), **values)
        .execution_options(synchronize_session=False)
    ).rowcount
    db.commit()
    return bool(changed)


def make_judge():
    return Judge0(get_settings())


def process_validation(factory, validation_id):
    judge = None
    try:
        with factory() as db:
            initial = db.get(ProblemValidation, validation_id)
            if not initial or initial.status != "queued":
                return
            total = len(initial.results or [])
            claimed = db.execute(
                update(ProblemValidation)
                .where(ProblemValidation.id == validation_id, ProblemValidation.status == "queued")
                .values(status="running", lease_until=_lease_until(total))
            ).rowcount
            db.commit()
            if not claimed:
                return
            validation = db.get(ProblemValidation, validation_id)
            draft = db.get(ProblemDraft, validation.draft_id)
            user = db.get(User, validation.requested_by)
            try:
                if not draft or not user:
                    raise _Stale
                if (
                    draft.status != "validating"
                    or draft.revision != validation.input_revision
                    or draft.last_validation_id != validation.id
                ):
                    raise _Stale
                content = _content(draft)
                if content_fingerprint(content) != validation.input_fingerprint:
                    raise _Stale
                access(db, user, draft.course_id, manage=True)
                problem_input, _ = _materialize(content, draft.course_id)
                _check_knowledge(db, user, draft.course_id, content.knowledge_ids)
                judge = make_judge()
                if not _running_checkpoint(db, validation_id, total):
                    return
                runtime = judge.ensure_c()
                if runtime_fingerprint(runtime) != validation.runtime_fingerprint:
                    raise _Stale
                if not _running_checkpoint(db, validation_id, total, judge_mode=judge.mode):
                    return
                db.expire_all()
                validation = db.get(ProblemValidation, validation_id)
                results = [dict(item) for item in (validation.results or [])]
                case_ids = [test.id for test in content.tests]
                if [item.get("case_id") for item in results] != case_ids:
                    raise _Stale
                compile_failed = False
                for index, test in enumerate(problem_input.tests):
                    if compile_failed:
                        results[index] = _not_run_entry(case_ids[index])
                        continue
                    if not _running_checkpoint(db, validation_id, len(results) - index):
                        return
                    token = judge.submit(
                        content.reference_code,
                        test.stdin,
                        test.expected_output,
                        problem_input.time_limit,
                        problem_input.memory_limit,
                    )
                    if not _running_checkpoint(db, validation_id, len(results) - index):
                        return
                    outcome = judge.poll(token)
                    results[index] = _result_entry(case_ids[index], outcome)
                    if outcome.status == "Compilation Error":
                        compile_failed = True
                    if not _running_checkpoint(
                        db, validation_id, len(results) - index - 1, results=list(results)
                    ):
                        return
                db.expire_all()
                validation = db.get(ProblemValidation, validation_id)
                draft = db.get(ProblemDraft, validation.draft_id)
                user = db.get(User, validation.requested_by)
                if not draft or not user:
                    raise _Stale
                if (
                    draft.status != "validating"
                    or draft.revision != validation.input_revision
                    or draft.last_validation_id != validation.id
                ):
                    raise _Stale
                if content_fingerprint(_content(draft)) != validation.input_fingerprint:
                    raise _Stale
                access(db, user, draft.course_id, manage=True)
                _check_knowledge(db, user, draft.course_id, _content(draft).knowledge_ids)
                passed = not compile_failed and all(
                    item.get("passed") and not item.get("not_run") for item in results
                )
                status = "passed" if passed else "failed"
                changed = db.execute(
                    update(ProblemValidation)
                    .where(
                        ProblemValidation.id == validation.id,
                        ProblemValidation.status == "running",
                    )
                    .values(
                        status=status,
                        lease_until=None,
                        error_code=None,
                        results=list(results),
                    )
                ).rowcount
                if changed:
                    db.execute(
                        update(ProblemDraft)
                        .where(
                            ProblemDraft.id == draft.id,
                            ProblemDraft.status == "validating",
                            ProblemDraft.last_validation_id == validation.id,
                            ProblemDraft.revision == validation.input_revision,
                        )
                        .values(status="validated" if passed else "validation_failed")
                    )
                db.commit()
            except _Stale:
                db.rollback()
                _finish_interrupted(db, validation_id, "stale", "content_changed")
            except JudgeUnavailable:
                db.rollback()
                _finish_interrupted(db, validation_id, "service_error", "judge_unavailable")
            except HTTPException as exc:
                db.rollback()
                code = "permission_changed" if exc.status_code in (401, 403, 404) else "content_changed"
                _finish_interrupted(db, validation_id, "stale", code)
            except ValidationError:
                db.rollback()
                _finish_interrupted(db, validation_id, "service_error", "invalid_snapshot")
            except Exception as exc:
                db.rollback()
                _finish_interrupted(db, validation_id, "service_error", "validation_service_error")
                log.error("Problem validation %s failed (%s)", validation_id, type(exc).__name__)
    finally:
        if judge is not None:
            judge.close()


def get_validation(db, user, draft, validation_id):
    row = db.get(ProblemValidation, validation_id)
    if not row or row.draft_id != draft.id:
        raise HTTPException(404, "验证报告不存在")
    return row


def student_visible(db, course_id, problem_id):
    edition = course_scope.published(db, course_id)
    return bool(edition and any(
        resource["kind"] == "problem" and resource["target_id"] == problem_id
        and resource["visibility"] == "student" for resource in edition.payload["resources"]
    ))


def publish(db, user, row, payload: PublishRequest, runtime):
    validation = db.get(ProblemValidation, payload.validation_id)
    if not validation or validation.draft_id != row.id:
        raise HTTPException(404, "验证报告不存在")
    if row.status == "published":
        if row.last_validation_id == payload.validation_id and row.revision == payload.revision:
            return row, row.published_problem_id
        raise HTTPException(409, "草稿已发布，不能重复物化")
    if row.status != "validated":
        raise HTTPException(409, "草稿尚未通过验证，不能发布")
    if row.revision != payload.revision:
        raise HTTPException(409, "草稿版本已变化，请刷新")
    if row.last_validation_id != validation.id:
        raise HTTPException(409, "该验证报告不是草稿当前通过的验证")
    content = _content(row)
    if (
        validation.status != "passed"
        or validation.input_revision != row.revision
        or validation.input_fingerprint != content_fingerprint(content)
    ):
        raise HTTPException(409, "验证报告已过期或未通过，请重新验证")
    results = list(validation.results or [])
    if (
        [item.get("case_id") for item in results] != [test.id for test in content.tests]
        or any(not item.get("passed") or item.get("not_run") for item in results)
    ):
        raise HTTPException(409, "验证报告不包含全部通过的用例")
    if runtime_fingerprint(runtime) != validation.runtime_fingerprint:
        raise HTTPException(409, "Judge0 运行配置已变化，请重新验证")
    _check_knowledge(db, user, row.course_id, content.knowledge_ids)
    problem_input, description = _materialize(content, row.course_id)

    lock(db, row.course_id)
    db.refresh(row)
    if row.status == "published":
        if row.last_validation_id == payload.validation_id and row.revision == payload.revision:
            return row, row.published_problem_id
        raise HTTPException(409, "草稿已发布，不能重复物化")
    if row.status != "validated" or row.revision != payload.revision:
        raise HTTPException(409, "草稿状态已变化，请刷新")
    if row.last_validation_id != validation.id:
        raise HTTPException(409, "该验证报告不是草稿当前通过的验证")
    current = _content(row)
    if content_fingerprint(current) != validation.input_fingerprint:
        raise HTTPException(409, "草稿内容已变化，请重新验证")
    _check_knowledge(db, user, row.course_id, current.knowledge_ids)

    problem = Problem(
        id=uid(),
        course_id=row.course_id,
        title=problem_input.title,
        description=description,
        input_description=problem_input.input_description,
        output_description=problem_input.output_description,
        starter_code=problem_input.starter_code,
        difficulty=problem_input.difficulty,
        time_limit=problem_input.time_limit,
        memory_limit=problem_input.memory_limit,
        weights=problem_input.weights,
        source_type="teacher_authored",
        is_demo=False,
    )
    db.add(problem)
    db.flush()
    test_ids = sorted(uid() for _ in problem_input.tests)
    case_map = []
    for test_id, draft_test, test in zip(test_ids, content.tests, problem_input.tests):
        db.add(
            TestCase(
                id=test_id,
                problem_id=problem.id,
                stdin=test.stdin,
                expected_output=test.expected_output,
                hidden=test.hidden,
                knowledge_ids=test.knowledge_ids or problem_input.knowledge_ids,
                weight=test.weight,
            )
        )
        case_map.append({"draft_test_id": draft_test.id, "test_case_id": test_id})
    for knowledge_id in problem_input.knowledge_ids:
        db.add(ProblemKnowledge(problem_id=problem.id, knowledge_id=knowledge_id))
    db.add(
        GraphNode(
            id=problem.id,
            kind="Problem",
            name=problem.title,
            description=description,
            source_type="teacher_authored",
            is_demo=False,
        )
    )
    db.flush()
    for knowledge_id in problem_input.knowledge_ids:
        db.add(
            GraphEdge(
                source=problem.id,
                target=knowledge_id,
                kind="TESTS",
                description="教师验证发布的题目映射",
            )
        )
    row.published_problem_id = problem.id
    row.published_case_map = case_map
    row.status = "published"
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        db.refresh(row)
        if row.published_problem_id and row.last_validation_id == payload.validation_id:
            return row, row.published_problem_id
        raise HTTPException(409, "发布发生并发冲突，请刷新") from None
    db.refresh(row)
    return row, problem.id


def list_drafts(
    db,
    user,
    *,
    page,
    page_size,
    q,
    course_id,
    difficulty,
    knowledge_ids,
    status,
):
    if course_id is not None and course_id not in set(course_scope.course_ids(db, user)):
        raise HTTPException(404, "课程不存在或没有权限")
    _expire_all(db)
    courses = [course_id] if course_id else sorted(course_scope.course_ids(db, user))
    rows = list(db.scalars(select(ProblemDraft).where(ProblemDraft.course_id.in_(courses))))
    parsed = [(row, _content(row)) for row in rows]
    if status is not None:
        parsed = [(row, content) for row, content in parsed if row.status == status]
    if difficulty is not None:
        parsed = [(row, content) for row, content in parsed if content.difficulty == difficulty]
    if knowledge_ids is not None:
        wanted = set(knowledge_ids)
        parsed = [(row, content) for row, content in parsed if wanted & set(content.knowledge_ids)]
    needle = (q or "").strip().lower()
    if needle:
        knowledge_names = {}
        kids = {kid for _, content in parsed for kid in content.knowledge_ids}
        if kids:
            knowledge_names = {
                node.id: node.name
                for node in db.scalars(select(GraphNode).where(GraphNode.id.in_(kids)))
            }
        parsed = [
            (row, content)
            for row, content in parsed
            if needle in row.id.lower()
            or needle in (row.published_problem_id or "").lower()
            or needle in content.title.lower()
            or needle in content.description.lower()
            or any(
                needle in kid.lower() or needle in (knowledge_names.get(kid) or "").lower()
                for kid in content.knowledge_ids
            )
        ]
    parsed.sort(key=lambda item: (timestamp_key(item[0].updated_at), item[0].id), reverse=True)
    total = len(parsed)
    start = (page - 1) * page_size
    items = [_draft_summary(row, content) for row, content in parsed[start : start + page_size]]
    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "scope": {"course_id": course_id, "edition_id": None, "edition_revision": None},
    }


def clean_knowledge_filter(knowledge_ids):
    if knowledge_ids is None:
        return None
    unique = list(dict.fromkeys(knowledge_ids))
    if len(unique) > 30:
        raise HTTPException(422, "knowledge_ids 去重后最多 30 个")
    if any(not STABLE_ID.fullmatch(value) for value in unique):
        raise HTTPException(422, "knowledge_ids 包含无效 ID")
    return unique
