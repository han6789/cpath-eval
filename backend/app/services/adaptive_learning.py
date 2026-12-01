"""Explainable learning routes from current public assessment facts.

No external model, execution adapter, legacy mastery or test-case table is used here.
GET computes a projection; only an explicit CAS write persists preferences/round.
"""

from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from heapq import heappop, heappush
from urllib.parse import quote, urlencode

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import and_, case, func, or_, select, update
from sqlalchemy.exc import IntegrityError

from app.algorithms import adaptive as learner_model
from app.course_contract import parse_curriculum
from app.models import (
    AdaptiveLearningPlan, CourseLearningProgress,
    ObjectiveAttempt, ObjectiveQuestion, Problem, Submission, User, now,
)
from app.question_contract import ObjectiveContent
from app.services import course_scope, curriculum, lesson_content, teaching_scope

LEVEL_LABELS = {"support": "基础巩固", "standard": "稳步学习", "challenge": "进阶挑战"}
ROUND_LABELS = {1: "快速概览", 2: "逐点练习", 3: "深化挑战"}
EVIDENCE_NOTE = "仅依据当前公开题目修订的客观题作答和正式 Judge0 提交调整建议；阅读、聊天和自测不计作能力证据。"


def _utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def _head(db, user, course_id, expected=None):
    curriculum.access(db, user, course_id)
    head = course_scope.published(db, course_id)
    if expected is not None and (head is None or head.id != expected):
        raise HTTPException(409, "课程发布版本已变化，请刷新自适应计划")
    return head


def _row(db, user_id, course_id, edition_id):
    return db.scalar(select(AdaptiveLearningPlan).where(
        AdaptiveLearningPlan.user_id == user_id, AdaptiveLearningPlan.course_id == course_id,
        AdaptiveLearningPlan.edition_id == edition_id))


def _task_pool(db, head, data):
    """Course metadata is immutable for this request and reusable across learners."""
    knowledge = {n.id for n in data.nodes if n.kind == "KnowledgePoint"}
    sections = {n.id for n in data.nodes if n.kind == "Section"}
    tasks = []
    questions = {}
    for row in db.scalars(select(ObjectiveQuestion).where(
        ObjectiveQuestion.course_id == head.course_id, ObjectiveQuestion.status == "published")):
        try:
            content = ObjectiveContent.model_validate(row.content)
        except ValidationError:
            continue
        if not set(content.knowledge_ids) <= knowledge or (content.section_id and content.section_id not in sections):
            continue
        questions[row.id] = (row, content)
    for qid, (question, content) in questions.items():
        key = "objective:" + qid
        tasks.append(dict(id=qid, kind="objective", title=content.title, difficulty=content.difficulty,
                          question_kind=content.kind, option_count=len(content.options),
                          knowledge_ids=list(content.knowledge_ids), key=key,
                          href="/practice?" + urlencode(dict(type=content.kind, course=head.course_id,
                                                            question=qid, edition=head.id))))
    bindings = {r.target_id: set(r.knowledge_ids) & knowledge for r in data.resources
                if r.kind == "problem" and r.visibility == "student"}
    problems = {p.id: p for p in db.scalars(select(Problem).where(
        Problem.course_id == head.course_id, Problem.id.in_(bindings)))} if bindings else {}
    for pid, problem in problems.items():
        key = "programming:" + pid
        tasks.append(dict(id=pid, key=key, kind="programming", title=problem.title, difficulty=problem.difficulty,
                          knowledge_ids=sorted(bindings[pid]),
                          href=f"/practice/{pid}?" + urlencode(dict(course=head.course_id, edition=head.id))))
    return tasks, questions, problems


def _evidence(db, user_id, context, round_start=None):
    """Transfer latest facts and ten recent events, with full-history SQL counts.

    Window aggregates retain exact denominators without loading historical answer
    JSON, code or provider feedback into Python. No attempt ORM objects are read.
    """
    latest, events, totals = {}, [], {}

    def collect(statement, kind):
        ranked = statement.subquery()
        for fact in db.execute(select(ranked).where(or_(ranked.c.task_rank == 1, ranked.c.recent_rank <= 10))).mappings():
            key = kind + ":" + fact["target_id"]
            event = dict(key=key, kind=kind, passed=fact["passed"] is True,
                         at=_utc(fact["at"]), event_id=fact["event_id"], outcome=fact["outcome"])
            events.append(event)
            if fact["task_rank"] == 1:
                event["ever_passed"] = bool(fact["ever_passed"])
                event["round_passed"] = bool(fact["round_passed"])
                event["last_check_at"] = _utc(fact["last_check_at"]) if fact["last_check_at"] else None
                event["last_check"] = dict(
                    passed=bool(fact.get("last_check_passed", fact["passed"])),
                    at=event["last_check_at"], event_id=fact.get("last_check_event_id", fact["event_id"]),
                ) if event["last_check_at"] else None
                latest[key] = event
                totals[key] = dict(attempts=fact["attempts"], correct=fact["correct"] or 0)
        # Keep a stable correction anchor outside the ten-event display window.
        # A same-day pass -> failure -> correction may have no model failure at
        # all, and later successful practice must not move the first correction.
        scalars = statement.with_only_columns(*(statement.selected_columns[name]
            for name in ("event_id", "target_id", "at", "passed", "outcome"))).subquery()
        semantic = select(scalars.c.event_id, scalars.c.target_id, scalars.c.at, scalars.c.passed).where(
            scalars.c.outcome != "compile_error").subquery()
        failures = select(semantic, func.row_number().over(partition_by=semantic.c.target_id,
            order_by=[semantic.c.at.desc(), semantic.c.event_id.desc()]).label("failure_rank")).where(
                semantic.c.passed.is_not(True)).subquery()
        triggers = select(failures).where(failures.c.failure_rank == 1).subquery()
        corrections = select(semantic, func.row_number().over(partition_by=semantic.c.target_id,
            order_by=[semantic.c.at, semantic.c.event_id]).label("correction_rank")).join(
                triggers, semantic.c.target_id == triggers.c.target_id).where(
                    semantic.c.passed.is_(True), or_(semantic.c.at > triggers.c.at,
                        and_(semantic.c.at == triggers.c.at, semantic.c.event_id > triggers.c.event_id))).subquery()
        corrected = select(corrections).where(corrections.c.correction_rank == 1).subquery()
        for fact in db.execute(select(triggers.c.target_id, triggers.c.event_id, triggers.c.at,
            corrected.c.event_id.label("corrected_event_id"), corrected.c.at.label("corrected_at")).outerjoin(
                corrected, corrected.c.target_id == triggers.c.target_id)).mappings():
            key = kind + ":" + fact["target_id"]
            latest[key]["last_failure"] = dict(key=key, kind=kind, event_id=fact["event_id"], at=_utc(fact["at"]))
            latest[key]["correction"] = dict(key=key, kind=kind, event_id=fact["corrected_event_id"],
                at=_utc(fact["corrected_at"])) if fact["corrected_at"] else None

    questions = context["questions"]
    if questions:
        model, passed = ObjectiveAttempt, ObjectiveAttempt.result["correct"].as_boolean()
        in_round = and_(passed.is_(True), model.created_at >= round_start) if round_start else passed.is_(True)
        order = [model.created_at.desc(), model.id.desc()]
        collect(select(model.id.label("event_id"), model.question_id.label("target_id"),
            model.created_at.label("at"), passed.label("passed"),
            case((passed.is_(True), "correct"), else_="incorrect").label("outcome"),
            func.max(model.created_at).over(partition_by=model.question_id).label("last_check_at"),
            func.row_number().over(partition_by=model.question_id, order_by=order).label("task_rank"),
            func.row_number().over(order_by=order).label("recent_rank"),
            func.count().over(partition_by=model.question_id).label("attempts"),
            func.max(case((passed.is_(True), 1), else_=0)).over(partition_by=model.question_id).label("ever_passed"),
            func.max(case((in_round, 1), else_=0)).over(partition_by=model.question_id).label("round_passed"),
            func.sum(case((passed.is_(True), 1), else_=0)).over(partition_by=model.question_id).label("correct"),
        ).join(ObjectiveQuestion, ObjectiveQuestion.id == model.question_id).where(
            model.user_id == user_id, model.question_id.in_(questions),
            model.question_revision == ObjectiveQuestion.revision), "objective")
    problems = context["problems"]
    if problems:
        model = Submission
        passed = and_(model.status == "accepted", model.pass_ratio == 1)
        in_round = and_(passed, model.created_at >= round_start) if round_start else passed
        order = [model.created_at.desc(), model.id.desc()]
        # Compilation trouble must not erase the most recent semantic result,
        # even when a long burst pushes that result out of the recent-events cap.
        check_order = [case((model.status == "compile_error", 1), else_=0), *order]
        collect(select(model.id.label("event_id"), model.problem_id.label("target_id"),
            model.created_at.label("at"), passed.label("passed"),
            model.status.label("outcome"),
            func.max(case((model.status != "compile_error", model.created_at), else_=None)).over(
                partition_by=model.problem_id).label("last_check_at"),
            func.first_value(passed).over(partition_by=model.problem_id, order_by=check_order).label("last_check_passed"),
            func.first_value(model.id).over(partition_by=model.problem_id, order_by=check_order).label("last_check_event_id"),
            func.row_number().over(partition_by=model.problem_id, order_by=order).label("task_rank"),
            func.row_number().over(order_by=order).label("recent_rank"),
            func.count().over(partition_by=model.problem_id).label("attempts"),
            func.max(case((passed, 1), else_=0)).over(partition_by=model.problem_id).label("ever_passed"),
            func.max(case((in_round, 1), else_=0)).over(partition_by=model.problem_id).label("round_passed"),
            case((passed, 0), else_=0).label("correct"),
        ).join(Problem, Problem.id == model.problem_id).where(
            model.user_id == user_id, model.problem_id.in_(problems), model.judge_mode == "judge0",
            model.status.in_({"accepted", "wrong_answer", "compile_error", "runtime_error"}),
            model.created_at >= Problem.updated_at), "programming")
    tasks = [{**task, "status": "passed" if latest.get(task["key"], {}).get("ever_passed") else
              "retry" if task["key"] in latest else "unattempted",
              "latest_status": "passed" if latest.get(task["key"], {}).get("passed") else
              "retry" if task["key"] in latest else "unattempted",
              "latest_check_status": "passed" if (latest.get(task["key"], {}).get("last_check") or {}).get("passed") else
              "retry" if latest.get(task["key"], {}).get("last_check") else "unattempted",
              "latest_outcome": latest.get(task["key"], {}).get("outcome"),
              "round_passed": latest.get(task["key"], {}).get("round_passed", False)} for task in context["tasks"]]
    return tasks, sorted(events, key=lambda e: (e["at"], e["event_id"])), latest, totals


def _model_evidence(db, user_id, context, at):
    """Only first daily scalar outcomes; no code, answers or hidden cases.

    Query is bounded to 180 days and 32 spaced observations per current item.
    Programming additionally deduplicates identical code before daily ranking.
    Compile errors indicate execution trouble, not failure of every concept tag.
    """
    events = []

    def collect(statement, kind):
        facts = statement.subquery()
        daily = select(facts).where(facts.c.daily_rank == 1, facts.c.at >= at - timedelta(days=180)).subquery()
        bounded = select(daily, func.row_number().over(partition_by=daily.c.target_id,
            order_by=[daily.c.at.desc(), daily.c.event_id.desc()]).label("item_rank")).subquery()
        for fact in db.execute(select(bounded).where(bounded.c.item_rank <= 32)).mappings():
            events.append(dict(key=kind + ":" + fact["target_id"], passed=fact["passed"] is True,
                               at=_utc(fact["at"]), event_id=fact["event_id"],
                               first_attempt=fact["first_rank"] == 1))

    if context["questions"]:
        model = ObjectiveAttempt
        collect(select(model.id.label("event_id"), model.question_id.label("target_id"),
            model.created_at.label("at"), model.result["correct"].as_boolean().label("passed"),
            func.row_number().over(partition_by=[model.question_id, func.date(model.created_at)],
                order_by=[model.created_at, model.id]).label("daily_rank"),
            func.row_number().over(partition_by=model.question_id,
                order_by=[model.created_at, model.id]).label("first_rank"),
        ).join(ObjectiveQuestion, ObjectiveQuestion.id == model.question_id).where(
            model.user_id == user_id, model.question_id.in_(context["questions"]),
            model.question_revision == ObjectiveQuestion.revision, model.created_at <= at), "objective")
    if context["problems"]:
        model = Submission
        unique = select(model.id.label("event_id"), model.problem_id.label("target_id"),
            model.created_at.label("at"), and_(model.status == "accepted", model.pass_ratio == 1).label("passed"),
            func.row_number().over(partition_by=[model.problem_id, model.code_hash],
                order_by=[model.created_at, model.id]).label("code_rank"),
            func.row_number().over(partition_by=model.problem_id,
                order_by=[model.created_at, model.id]).label("first_rank"),
        ).join(Problem, Problem.id == model.problem_id).where(
            model.user_id == user_id, model.problem_id.in_(context["problems"]), model.judge_mode == "judge0",
            model.status.in_({"accepted", "wrong_answer", "runtime_error"}),
            model.created_at >= Problem.updated_at, model.created_at <= at).subquery()
        collect(select(unique.c.event_id, unique.c.target_id, unique.c.at, unique.c.passed, unique.c.first_rank,
            func.row_number().over(partition_by=[unique.c.target_id, func.date(unique.c.at)],
                order_by=[unique.c.at, unique.c.event_id]).label("daily_rank"),
        ).where(unique.c.code_rank == 1, unique.c.at >= at - timedelta(days=180)), "programming")
    return events


def _follow_up(tasks, latest, ability):
    """An event-backed follow-up projection, separate from progress and ability.

    Uncorrected errors take precedence over another task's success. Once each
    error is corrected, a later retained check on this concept can resolve its
    follow-up. Revisiting that same exposed item additionally needs 24h spacing
    from the first correction; subsequent practice never shifts that anchor.
    """
    def position(event):
        return event["at"], event["event_id"]

    def reference(event):
        if event is None:
            return None
        kind, task_id = event["key"].split(":", 1)
        return dict(kind=kind, id=event["event_id"], task_id=task_id, at=event["at"].isoformat())

    episodes = []
    for task in tasks:
        fact = latest.get(task["key"], {})
        trigger, correction = fact.get("last_failure"), fact.get("correction")
        if trigger is None:
            continue
        resolved = None
        if correction is not None:
            resolved = next((event for event in ability["_retained_events"] if event["passed"] and
                position(event) > position(correction) and (event["key"] != task["key"] or
                    event["at"] - correction["at"] >= timedelta(days=1))), None)
        state = ("needs_correction" if correction is None else
                 "awaiting_independent_check" if resolved is None else "independently_checked")
        episodes.append((state, trigger, correction, resolved))
    if not episodes:
        return dict(state="none", reason="当前题目修订没有待跟进的错误记录。", trigger=None,
                    corrected_at=None, resolved_by=None)
    priority = {"needs_correction": 0, "awaiting_independent_check": 1, "independently_checked": 2}
    state = min(episodes, key=lambda item: priority[item[0]])[0]
    _, trigger, correction, resolved = max((item for item in episodes if item[0] == state),
                                           key=lambda item: position(item[1]))
    reasons = {
        "needs_correction": "最近检查仍需订正；其他题答对不替代这道检查的订正。",
        "awaiting_independent_check": "已完成订正；当前保留的独立证据中尚无订正后检查，历史独立证据过期时也需重新核对。"
            "本轮进度保留，可以继续当前学习路线。",
        "independently_checked": "订正后已通过一次独立检查；这不代表已掌握，后续仍按复习安排回访。",
    }
    return dict(state=state, reason=reasons[state], trigger=reference(trigger),
                corrected_at=correction["at"].isoformat() if correction else None, resolved_by=reference(resolved))


def _ordered(data):
    nodes = {n.id: n for n in data.nodes}

    def key(node):
        path, seen = [], set()
        while node is not None and node.id not in seen:
            seen.add(node.id)
            path.append((node.position, node.id))
            node = nodes.get(node.parent_id)
        return tuple(reversed(path))

    return sorted((n for n in data.nodes if n.kind == "KnowledgePoint"), key=key), nodes


def _prerequisites(data, ids):
    prerequisites = {kid: set() for kid in ids}
    following = defaultdict(set)
    invalid = set()
    for relation in data.relations:
        if relation.kind != "PREREQUISITE_OF" or relation.target not in ids:
            continue
        if relation.source not in ids:
            invalid.add(relation.target)
            continue
        prerequisites[relation.target].add(relation.source)
        following[relation.source].add(relation.target)
    counts = {kid: len(values) for kid, values in prerequisites.items()}
    ready = deque(kid for kid, count in counts.items() if count == 0)
    visited = set()
    while ready:
        kid = ready.popleft()
        visited.add(kid)
        for nxt in following[kid]:
            counts[nxt] -= 1
            if counts[nxt] == 0:
                ready.append(nxt)
    return prerequisites, (set(ids) - visited) | invalid


def _context(db, head):
    """Request-local course cache; it is never shared across users or editions."""
    try:
        data = parse_curriculum(head.payload)
    except (ValidationError, ValueError):
        raise HTTPException(409, "课程发布内容不可读，请联系教师") from None
    original, nodes = _ordered(data)
    prerequisites, invalid = _prerequisites(data, {node.id for node in original})
    order = {node.id: i for i, node in enumerate(original)}
    by_id = {node.id: node for node in original}
    followers = defaultdict(set)
    counts = {kid: len(values) for kid, values in prerequisites.items()}
    ready, ordered = [], []
    for kid, values in prerequisites.items():
        for before in values:
            followers[before].add(kid)
        if not values:
            heappush(ready, (order[kid], kid))
    while ready:
        _, kid = heappop(ready)
        ordered.append(by_id[kid])
        for after in followers[kid]:
            counts[after] -= 1
            if counts[after] == 0:
                heappush(ready, (order[after], after))
    visited = {node.id for node in ordered}
    ordered.extend(node for node in original if node.id not in visited)
    tasks, questions, problems = _task_pool(db, head, data)
    availability = {section.id: lesson_content.section_learning_summary(db, head, data, section.id)
                    for section in data.nodes if section.kind == "Section"}
    return dict(data=data, ordered=ordered, nodes=nodes, prerequisites=prerequisites, invalid=invalid,
                tasks=tasks, questions=questions, problems=problems, availability=availability)


def _build(db, user, course_id, head, row=None, context=None):
    mode, round_number, preferred = (row.mode, row.round, row.preferred_level) if row else ("checkpoint", 1, "auto")
    at = now()
    # Existing v1 rows have no trustworthy historical boundary. Use their last
    # explicit write as a conservative anchor until the next round transition.
    round_start = (row.round_started_at or row.updated_at) if row and mode == "spiral" and round_number > 1 else None
    base = dict(version="adaptive-plan.v1", course_id=course_id, edition_id=head.id if head else None,
                revision=row.revision if row else 0, mode=mode, round=round_number, preferred_level=preferred,
                round_label=ROUND_LABELS[round_number] if mode == "spiral" else "逐点闯关",
                evidence_note=EVIDENCE_NOTE, round_started_at=_utc(round_start).isoformat() if round_start else None,
                learning_contract=dict(progress="current_round_activity", ability="uncalibrated_evidence_estimate",
                    course_goal_attainment="not_evaluated",
                    note="本轮流程完成、独立作答证据与课程目标达成分别判断；课程尚未配置必要能力维度，不能凭路线完成确认课程目标达成。"),
                model=dict(version=learner_model.MODEL_VERSION, method="按知识点的离散贝叶斯能力估计与预测信息选题",
                    calibration="uncalibrated_policy", note=learner_model.POLICY_NOTE,
                    evidence_half_life_days=learner_model.HALF_LIFE_DAYS,
                    evidence_policy="客观题每题每24小时最多一个独立观测；同题间隔重做降权；相同代码不增加能力证据。"
                        "多知识点标签题按标签数量平分权重，不能据此单独诊断每项技能；编译错误仅提示代码订正，不作为知识能力观测。"))
    if not head:
        return dict(**base, level="standard", level_label=LEVEL_LABELS["standard"], reason="课程尚未发布，暂无可规划内容。",
                    summary=dict(total=0, completed=0, available=0, needs_content=0), current_unit_id=None,
                    units=[], can_advance=False, next_action=dict(kind="content_issue", unit_id=None,
                        title="等待课程发布", href=None, reason="教师发布课程后才能开始学习。"),
                    notices=["教师发布课程后才能开始自适应学习。"])
    context = context if context is not None else _context(db, head)
    ordered, nodes = context["ordered"], context["nodes"]
    prerequisites, invalid = context["prerequisites"], context["invalid"]
    tasks, events, latest, totals = _evidence(db, user.id, context, round_start)
    observations = _model_evidence(db, user.id, context, at)
    if "progress_by_user" in context:
        progress = context["progress_by_user"].get(user.id)
    else:
        progress = db.scalar(select(CourseLearningProgress).where(
            CourseLearningProgress.user_id == user.id, CourseLearningProgress.course_id == course_id,
            CourseLearningProgress.edition_id == head.id))
    read_sections, readable_sections = {}, set()
    for section_id, availability in context["availability"].items():
        stored = ((progress.sections or {}).get(section_id) or {}) if progress else {}
        block_ids = availability["block_ids"]
        if availability["availability"] == "available":
            readable_sections.add(section_id)
        read_sections[section_id] = bool(availability["availability"] == "available" and block_ids and
            stored.get("content_revision") == availability["content_revision"] and
            set(block_ids) <= set(stored.get("read_block_ids") or []))
    units, complete = [], set()
    for node in ordered:
        section, parent, seen = None, node, set()
        while parent is not None and parent.id not in seen:
            seen.add(parent.id)
            if parent.kind == "Section":
                section = parent.id
                break
            parent = nodes.get(parent.parent_id)
        selected = [t for t in tasks if node.id in t["knowledge_ids"]]
        ability = learner_model.estimate(selected, observations, at)
        follow_up = _follow_up(selected, latest, ability)
        local_events = [latest[task["key"]] for task in selected if task["key"] in latest]
        latest_at = max((event["at"] for event in local_events), default=None)
        check_at = max((event["last_check_at"] for event in local_events if event["last_check_at"]), default=None)
        knowledge_events = [event["last_check"] for event in local_events if event["last_check"]]
        execution_support = any(event["outcome"] == "compile_error" for event in local_events)
        ability["last_activity_at"] = latest_at.isoformat() if latest_at else None
        ability["historical_distinct_items"] = sum(event["last_check_at"] is not None for event in local_events)
        ability["evidence_window"] = ("recent" if ability["independent_observations"] else
                                      "historical_only" if check_at else "none")
        failures = [event for event in knowledge_events if not event["passed"]]
        if failures:
            # A failed review is actionable immediately, even when same-day
            # repetition contributes no extra independent statistical evidence.
            ability["review_due"] = True
            ability["state"] = "review_due"
            ability["review_due_at"] = min(event["at"] for event in failures).isoformat()
            ability["schedule_reason"] = "最近检查仍有困难，先订正后安排短期复习。"
        elif check_at and ability["last_evidence_at"]:
            # Statistical independence and useful practice are different facts.
            # A same-day correction must complete the immediate review action,
            # while its disclosed answer remains excluded from ability evidence.
            if check_at > learner_model.utc(datetime.fromisoformat(ability["last_evidence_at"])):
                due_at = check_at + timedelta(days=1)
                ability["review_due_at"] = due_at.isoformat()
                ability["review_due"] = due_at <= at
                ability["state"] = "review_due" if due_at <= at else "developing"
                ability["schedule_reason"] = "已完成订正；同日重答不增加独立能力证据，1天后再次检索。"
        elif check_at:
            # The bounded estimation window may expire, but a historical pass
            # must never erase the obligation to revisit learned material.
            # Schedule from scalar current-revision activity without adding it
            # back to the posterior or inventing recent independent coverage.
            due_at = check_at + timedelta(days=1)
            ability["review_due_at"] = due_at.isoformat()
            ability["review_due"] = due_at <= at
            ability["state"] = "review_due" if due_at <= at else "unobserved"
            ability["schedule_reason"] = "近期没有可用于估计的独立检查；保留历史活动与进度，安排复习重新核对。"
        level, reason = _concept_level(ability, knowledge_events, preferred)
        target = 0.85 if level == "support" else 0.65 if mode == "spiral" and round_number == 3 else 0.75
        selected = learner_model.rank_tasks(selected, ability, target, require_fresh=round_start is not None)
        selected.sort(key=lambda task: task["latest_status"] != "retry")
        if mode == "spiral" and round_number == 3:
            # The round's transfer/challenge requirement must be visible among
            # recommendations, even when the posterior prefers an easier item.
            selected.sort(key=lambda task: task["difficulty"] < 3)
        recommended = {t["key"] for t in selected[:2 if level == "support" else 3]}
        passed_tasks = [t for t in selected if t["round_passed"]]
        required = 2 if mode == "spiral" and round_number == 3 else min(2, len(selected)) if mode == "checkpoint" else 1
        if mode == "spiral" and round_number == 1:
            required = 0
        reading = bool(section and read_sections.get(section))
        defect = "先修关系存在循环或缺失，请联系教师核对。" if node.id in invalid else ""
        if not selected:
            defect = defect or "尚无关联此知识点的已发布检查题，请联系教师补充。"
        if section not in readable_sections:
            defect = defect or "缺少可阅读的小节或正文依赖不可用，请联系教师补充。"
        if mode == "spiral" and round_number == 3 and not any(t["difficulty"] >= 3 for t in selected):
            defect = defect or "本轮缺少难度 3 及以上的深化检查题，可先复习，等待教师补充。"
        if mode == "spiral" and round_number == 3 and len(selected) < 2:
            defect = defect or "深化轮需要至少两道不同检查题（含难度3及以上），请教师补充题目。"
        achieved = (reading if mode == "spiral" and round_number == 1 else
                    len(passed_tasks) >= required and required > 0)
        if mode == "spiral" and round_number == 3:
            achieved = achieved and any(t["difficulty"] >= 3 for t in passed_tasks)
        if achieved and not defect:
            complete.add(node.id)
        keys = {t["key"] for t in selected}
        units.append(dict(id=node.id, title=node.name, section_id=section,
            href=f"/courses/{course_id}/sections/{section}?" + urlencode(dict(edition=head.id)) if section else
                 f"/courses/{course_id}/chapters",
            status="needs_content" if defect else "completed" if achieved else "available", reason=defect,
            content_issue=defect or None,
            prerequisite_ids=sorted(prerequisites[node.id]), reading_complete=reading,
            required_checks=required, passed_checks=len(passed_tasks),
            ability=learner_model.public_estimate(ability), level=level, level_label=LEVEL_LABELS[level],
            execution_support=execution_support,
            follow_up=follow_up,
            level_reason=reason, target_success=target,
            evidence=dict(attempts=sum(totals[k]["attempts"] for k in keys if k in totals),
                          correct=sum(totals[k]["correct"] for k in keys if k in totals and k.startswith("objective:")),
                          accepted=sum(t["kind"] == "programming" and t["status"] == "passed" for t in selected),
                          distinct_checks=len(keys & latest.keys())),
            tasks=[{**{k: v for k, v in t.items() if k not in {"key", "knowledge_ids", "option_count"}},
                    "recommended": t["key"] in recommended} for t in selected]))
    current, blocked_reason, admitted = None, None, set()
    for unit in units:
        if mode == "checkpoint" and blocked_reason is not None:
            unit["status"] = "locked"
            unit["reason"] = blocked_reason + (" " + unit["content_issue"] if unit["content_issue"] else "")
            continue
        if unit["status"] == "needs_content":
            if mode == "checkpoint":
                blocked_reason = f"请先由教师完善前一关“{unit['title']}”的内容，再继续后续关卡。"
            continue
        if mode == "checkpoint" and not set(unit["prerequisite_ids"]) <= admitted:
            unit["status"], unit["reason"] = "locked", "先完成先修知识点的真实检查，再继续此关。"
            blocked_reason = unit["reason"]
        elif unit["id"] in complete:
            admitted.add(unit["id"])
            unit["status"] = "completed"
            unit["reason"] = "本轮阅读已确认；这不代表掌握。" if mode == "spiral" and round_number == 1 else "已达到本轮真实检查要求。"
        elif current is None:
            unit["status"], current = "current", unit["id"]
            unit["reason"] = "先快速阅读本节，练习与深化将在后续轮次进行。" if mode == "spiral" and round_number == 1 else "从推荐练习开始，检查通过后继续。"
            if mode == "checkpoint":
                blocked_reason = f"先完成前一关“{unit['title']}”的真实检查，再继续此关。"
        else:
            unit["status"], unit["reason"] = "available", "可以回访学习和练习。"
    notices = []
    if any(t["status"] == "passed" and t["latest_status"] == "retry" for t in tasks):
        notices.append("部分已通过检查在最近复习中答错，已优先推荐复习；当前题目修订的既有通过记录保留，不撤销已完成关卡。")
    if any(len(unit["tasks"]) == 1 for unit in units):
        notices.append("部分知识点仅有一道检查题，按一道检查推进；证据量较低，不宣称已掌握。")
    if any(unit["content_issue"] for unit in units):
        notices.append("课程内容或检查题尚不完整，相关单元不会被自动记作通过；可以回访已有内容。")
    old = user.id in context["old_plan_users"] if "old_plan_users" in context else db.scalar(
        select(AdaptiveLearningPlan.id).where(AdaptiveLearningPlan.user_id == user.id,
            AdaptiveLearningPlan.course_id == course_id, AdaptiveLearningPlan.edition_id != head.id).limit(1))
    if old and row is None:
        notices.append("课程已换版：保留旧版计划，新版已重新核对当前公开题目的有效作答。")
    counts = dict(total=len(units), completed=sum(u["status"] == "completed" for u in units),
                  available=sum(u["status"] in {"available", "current"} for u in units),
                  needs_content=sum(bool(u["content_issue"]) for u in units))
    next_action = _next_action(units, mode, round_number, course_id, head.id)
    focus = next((unit for unit in units if unit["id"] == next_action["unit_id"]), None)
    level = focus["level"] if focus else "support" if preferred == "support" else "standard"
    reason = focus["level_reason"] if focus else "本轮检查已完成；后续按间隔安排复习，进度与能力估计分别保留。"
    return dict(**base, level=level, level_label=LEVEL_LABELS[level], reason=reason, summary=counts,
                current_unit_id=current, units=units, next_action=next_action,
                can_advance=bool(mode == "spiral" and round_number < 3 and units and counts["completed"] == len(units)),
                notices=notices)


def _concept_level(ability, events, preferred):
    if preferred == "support":
        return "support", "你选择了更轻松的节奏，过关要求保持一致。"
    if any(not event["passed"] for event in events):
        return "support", "此知识点仍有检查需要订正，先安排基础支持；其他题答对不代替订正，同题立即重答不提高能力估计。"
    if (ability["distinct_items"] >= 3 and ability["estimate"] is not None and
            ability["estimate"] >= 0.75 and (ability["max_difficulty"] or 0) >= 3):
        return "challenge", "此知识点已有多道不同检查与较高难度证据，适合进阶；估计仍需后续复习验证。"
    return "standard", "按此知识点的独立证据选择练习，优先补充不同题目的检查。"


def _next_action(units, mode, round_number, course_id, edition_id):
    if not units:
        return dict(kind="content_issue", unit_id=None, title="等待课程知识点与检查题",
                    href=f"/courses/{course_id}/chapters", reason="正式课程尚无可规划知识点，请教师完善内容。")
    # Due reviews on completed ancestors come before new work; historical passes
    # are never revoked when evidence decays or a later review fails.
    due = [unit for unit in units if unit["status"] == "completed" and unit["ability"]["review_due"]]
    code_review = [unit for unit in units if unit["status"] == "completed" and unit.get("execution_support")]
    current = next((unit for unit in units if unit["status"] == "current"), None)
    unit = min(due, key=lambda item: item["ability"]["review_due_at"]) if due else code_review[0] if code_review else current
    if unit:
        reading = mode == "spiral" and round_number == 1 and unit["status"] != "completed"
        code_correction = bool(not due and not reading and unit.get("execution_support"))
        retries = [task for task in unit["tasks"] if task["latest_status"] == "retry"]
        if code_correction:
            candidates = [task for task in unit["tasks"] if task.get("latest_outcome") == "compile_error"]
        elif due:
            candidates = retries or [task for task in unit["tasks"] if task["recommended"]]
        else:
            # A statistically attractive easy item may already have met this
            # round's gate. Keep its review value, but never let it starve the
            # remaining distinct checks in the primary progression action.
            candidates = [task for task in unit["tasks"] if not task["round_passed"]]
            if mode == "spiral" and round_number == 3:
                has_hard_pass = any(task["round_passed"] and task["difficulty"] >= 3 for task in unit["tasks"])
                if not has_hard_pass:
                    candidates.sort(key=lambda task: task["difficulty"] < 3)
        task = candidates[0] if candidates and not reading else None
        return dict(kind="read" if reading else "review" if due else "practice", unit_id=unit["id"],
            title=("复习：" if due else "订正代码：" if code_correction else "学习：") + unit["title"],
            href=task["href"] if task else unit["href"], task_id=task["id"] if task else None,
            reason="编译尚未通过，请核对编译器公开反馈；此次只提示代码订正，不作为知识能力观测。" if code_correction else
                   "此知识点已到复习时间，保留已完成进度并重新检索检查。" if due else
                   "先概览本节，再在后续轮次进行检查。" if reading else
                   task["selection_reason"] if task else unit["reason"])
    issue = next((unit for unit in units if unit["status"] == "needs_content"), None)
    if issue:
        return dict(kind="content_issue", unit_id=issue["id"], title="等待完善：" + issue["title"],
                    href=issue["href"], reason=issue["content_issue"])
    advancing = bool(units and mode == "spiral" and round_number < 3)
    return dict(kind="advance" if advancing else "complete", unit_id=None,
        title="进入下一轮" if advancing else "本轮检查已完成",
        href=f"/courses/{course_id}/plan?" + urlencode(dict(edition=edition_id)),
        reason="本轮已完成，保存进入下一轮后须完成新的检查。" if advancing else
               "按后续复习时间回访，不将完成关卡等同永久掌握。")


def read(db, user, course_id, expected=None):
    if user.role != "student":
        raise HTTPException(403, "学生自适应计划仅供本人使用；教师请使用督学概览")
    head = _head(db, user, course_id, expected)
    return _build(db, user, course_id, head, _row(db, user.id, course_id, head.id) if head else None)


def read_learner(db, user, course_id, student_id, class_id=None, expected=None):
    # Authorize the target before checking publication/version metadata. A
    # teacher's access to one class does not expose another class's learners.
    classes = teaching_scope.classes(db, user, course_id, class_id)
    learner = db.scalar(select(User).where(User.id == student_id, User.role == "student",
        User.id.in_(teaching_scope.student_ids(db, classes))))
    if learner is None:
        raise HTTPException(404, "学生不在可访问教学班")
    head = _head(db, user, course_id, expected)
    plan = _build(db, learner, course_id, head, _row(db, learner.id, course_id, head.id) if head else None)
    return {**plan, "subject": dict(id=learner.id, display_name=learner.display_name),
            "class_id": class_id, "generated_at": _utc(now()).isoformat()}


def write(db, user, course_id, payload):
    if user.role != "student":
        raise HTTPException(403, "仅学生可以修改自己的学习模式")
    _head(db, user, course_id, payload.edition_id)
    curriculum.lock(db, course_id)
    db.expire_all()
    head = _head(db, user, course_id, payload.edition_id)
    row = _row(db, user.id, course_id, head.id)
    if (row.revision if row else 0) != payload.revision:
        raise HTTPException(409, "学习计划已被其他页面更新，请刷新后核对")
    round_number = row.round if row and row.mode == payload.mode else 1
    if payload.action == "advance":
        if not row or row.mode != payload.mode:
            raise HTTPException(409, "请先保存本轮学习模式，再核对是否可以进入下一轮")
        if not _build(db, user, course_id, head, row)["can_advance"]:
            raise HTTPException(409, "本轮尚未完成，或已到最后一轮；不能跳过检查")
        round_number += 1
    values = dict(mode=payload.mode, round=round_number, preferred_level=payload.preferred_level,
                  revision=payload.revision + 1, updated_at=now())
    if row is None or row.mode != payload.mode or payload.action == "advance":
        values["round_started_at"] = now()
    elif row.round_started_at is None:
        values["round_started_at"] = row.updated_at
    if row:
        changed = db.execute(update(AdaptiveLearningPlan).where(
            AdaptiveLearningPlan.id == row.id, AdaptiveLearningPlan.revision == payload.revision).values(**values))
        if changed.rowcount != 1:
            db.rollback()
            raise HTTPException(409, "学习计划并发冲突，请刷新后核对")
    else:
        row = AdaptiveLearningPlan(user_id=user.id, course_id=course_id, edition_id=head.id, **values)
        db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "学习计划并发冲突，请刷新后核对") from None
    db.refresh(row)
    # Another device may commit after our commit but before this refresh. Never
    # acknowledge its newer plan as the result of this request's own write.
    if any(getattr(row, key) != values[key] for key in ("revision", "mode", "round", "preferred_level")):
        raise HTTPException(409, "学习计划已被其他页面更新，请刷新后核对")
    return _build(db, user, course_id, head, row)


def _teacher_actions(course_id, section_id=None):
    course = quote(course_id, safe="")
    params = dict(tool="edit", editor="lessons")
    if section_id:
        params["section"] = section_id
    return {
        "edit": dict(label="核对并修改课程", href=f"/teacher/courses/{course}/curriculum?" + urlencode(params)),
        "questions": dict(label="补充本课检查题", href=f"/teacher/courses/{course}/problems"),
        "structure": dict(label="核对先修与目录", href=f"/teacher/courses/{course}/curriculum?" +
                          urlencode(dict(tool="edit", editor="structure"))),
    }


def _teacher_content_gaps(course_id, context, *, published=True, unreadable=False):
    """Course-wide defects, once per concept/reason, independent of enrolments."""
    actions = _teacher_actions(course_id)
    if unreadable:
        return [dict(id="course:structure", knowledge_id=None, title="课程正式内容不可读", section_id=None,
            kind="structure", reason="正式课程结构无法解析，请核对目录与版本内容后重新发布。",
            action=actions["structure"])]
    if not published:
        return [dict(id="course:publication", knowledge_id=None, title="课程尚未发布", section_id=None,
            kind="publication", reason="学生尚无可用正式课程，请完成审核发布。", action=actions["edit"])]
    if not context["ordered"]:
        return [dict(id="course:structure", knowledge_id=None, title="课程缺少知识点", section_id=None,
            kind="structure", reason="正式课程尚无可规划知识点，请补充知识点与小节关联。", action=actions["structure"])]
    gaps = []
    for node in context["ordered"]:
        parent, section_id, seen = node, None, set()
        while parent and parent.id not in seen:
            seen.add(parent.id)
            if parent.kind == "Section":
                section_id = parent.id
                break
            parent = context["nodes"].get(parent.parent_id)
        tasks = [task for task in context["tasks"] if node.id in task["knowledge_ids"]]
        local_actions = _teacher_actions(course_id, section_id)

        def append(kind, reason, action):
            gaps.append(dict(id=f"{node.id}:{kind}", knowledge_id=node.id, title=node.name,
                section_id=section_id, kind=kind, reason=reason, action=local_actions[action]))

        if node.id in context["invalid"] or section_id is None:
            append("structure", "先修关系存在循环或缺失，或知识点未归属有效小节。", "structure")
        available = context["availability"].get(section_id)
        if not available or available["availability"] != "available":
            append("reading", "缺少可阅读正文，或正文依赖尚不可用。", "edit")
        if not tasks:
            append("checks", "没有关联此知识点的已发布检查题。", "questions")
        elif len(tasks) < 2 or not any(task["difficulty"] >= 3 for task in tasks):
            append("deepening", "深化学习需要至少两道不同检查题，并包含难度3及以上题目。", "questions")
    return gaps


def overview(db, user, course_id, class_id=None, expected=None):
    if user.role not in {"teacher", "admin"}:
        raise HTTPException(403, "学习督导概览仅供授权教师使用")
    classes = teaching_scope.classes(db, user, course_id, class_id)
    head = _head(db, user, course_id, expected)
    learners = list(db.scalars(select(User).where(
        User.id.in_(teaching_scope.student_ids(db, classes)), User.role == "student").order_by(User.display_name, User.id)))
    learner_ids = {learner.id for learner in learners}
    unreadable = False
    try:
        context = _context(db, head) if head else None
    except HTTPException as exc:
        if exc.status_code != 409:
            raise
        # Teacher must retain an actionable repair route when a published
        # payload is corrupt. No learner ability is inferred from that error.
        context, unreadable = None, True
    content_gaps = _teacher_content_gaps(course_id, context, published=head is not None, unreadable=unreadable)
    plans = {}
    if head and learners:
        plans = {plan.user_id: plan for plan in db.scalars(select(AdaptiveLearningPlan).where(
            AdaptiveLearningPlan.user_id.in_(learner_ids), AdaptiveLearningPlan.course_id == course_id,
            AdaptiveLearningPlan.edition_id == head.id))}
    if head and learners and context is not None:
        context["progress_by_user"] = {progress.user_id: progress for progress in db.scalars(
            select(CourseLearningProgress).where(CourseLearningProgress.user_id.in_(learner_ids),
                CourseLearningProgress.course_id == course_id, CourseLearningProgress.edition_id == head.id))}
        context["old_plan_users"] = set(db.scalars(select(AdaptiveLearningPlan.user_id).where(
            AdaptiveLearningPlan.user_id.in_(learner_ids), AdaptiveLearningPlan.course_id == course_id,
            AdaptiveLearningPlan.edition_id != head.id)))
    students, gaps = [], {}
    for learner in learners:
        row = plans.get(learner.id)
        plan = _build(db, learner, course_id, head if not unreadable else None, row, context)
        started = row is not None or any(u["evidence"]["attempts"] for u in plan["units"])
        current = next((u for u in plan["units"] if u["id"] == plan["current_unit_id"]), None)
        observed = [unit for unit in plan["units"] if unit["ability"]["independent_observations"] > 0]
        support = [unit for unit in plan["units"] if unit["evidence"]["attempts"] and
                   any(task["latest_check_status"] == "retry" for task in unit["tasks"])]
        code_support = [unit for unit in plan["units"] if unit.get("execution_support")]
        review_due = [unit for unit in plan["units"] if unit["ability"]["review_due"]]
        pending = [unit for unit in plan["units"] if unit["follow_up"]["state"] == "awaiting_independent_check"]
        pending_ids = {unit["id"] for unit in pending}
        support_ids, observed_ids = {unit["id"] for unit in support}, {unit["id"] for unit in observed}
        detail_params = dict(course=course_id, student=learner.id)
        if head:
            detail_params["edition"] = head.id
        if class_id is not None:
            detail_params["class"] = class_id
        details = "/teacher/analytics?" + urlencode(detail_params)
        students.append(dict(id=learner.id, display_name=learner.display_name,
            status="active" if started else "not_started", mode=plan["mode"] if started else None,
            level=plan["level"] if started and not unreadable else None, revision=plan["revision"], round=plan["round"],
            completed=plan["summary"]["completed"], total=plan["summary"]["total"],
            current_title=current["title"] if current and started else None,
            needs_support=bool(support or code_support), review_due_count=len(review_due),
            needs_attention=bool(support or code_support or pending), pending_reassessment_count=len(pending),
            support_concepts=len(support), observed_concepts=len(observed),
            execution_support_count=len(code_support),
            data_available=not unreadable, detail_href=details, actions=[dict(label="查看学生记录", href=details)]))
        for unit in plan["units"]:
            entry = gaps.setdefault(unit["id"], dict(title=unit["title"], students=0, support_students=0,
                review_due_students=0, code_support_students=0, observed_students=0, distinct_checks=0,
                pending_reassessment_students=0,
                available_checks=len(unit["tasks"]), available_difficulties=sorted({task["difficulty"] for task in unit["tasks"]}),
                recommended_difficulties=set(), actions=[_teacher_actions(course_id, unit["section_id"])["edit"],
                    _teacher_actions(course_id)["questions"]]))
            needs_support = unit["id"] in support_ids
            due = unit["ability"]["review_due"]
            code_needed = unit.get("execution_support", False)
            reassessment_needed = unit["id"] in pending_ids
            entry["students"] += int(needs_support or due or code_needed or reassessment_needed)
            entry["support_students"] += int(needs_support)
            entry["review_due_students"] += int(due)
            entry["code_support_students"] += int(code_needed)
            entry["pending_reassessment_students"] += int(reassessment_needed)
            entry["observed_students"] += int(unit["id"] in observed_ids)
            entry["distinct_checks"] += unit["ability"]["distinct_items"]
            if needs_support or due:
                entry["recommended_difficulties"].update(task["difficulty"] for task in unit["tasks"] if task["recommended"])
    return dict(version="adaptive-overview.v1", course_id=course_id, edition_id=head.id if head else None, class_id=class_id,
                students=students, summary=dict(students=len(students),
                    started=sum(s["status"] == "active" for s in students),
                    needs_support=sum(s["needs_support"] for s in students),
                    needs_attention=sum(s["needs_attention"] for s in students),
                    pending_reassessment=sum(s["pending_reassessment_count"] > 0 for s in students)),
                gaps=[dict(knowledge_id=kid, **{**value, "recommended_difficulties": sorted(value["recommended_difficulties"])})
                      for kid, value in sorted(gaps.items(), key=lambda pair: (-pair[1]["students"], pair[0])) if value["students"]],
                content_gaps=content_gaps,
                interventions=dict(review_due_students=sum(student["review_due_count"] > 0 for student in students),
                    observed_concepts=sum(student["observed_concepts"] for student in students), content_gaps=len(content_gaps)),
                actions=[_teacher_actions(course_id)["edit"], _teacher_actions(course_id)["questions"]],
                notices=[EVIDENCE_NOTE, "未开始学习的学生不标注能力等级；基础巩固是支持建议，不是能力诊断。",
                         "课程内容缺口按知识点去重，与学生人数和选课重复无关；复习到期不会撤销已完成进度。"])
