import hashlib
import time
from collections import deque
from dataclasses import asdict
from datetime import timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import func, select, update
from app.algorithms.assessment import diagnose, rule_feedback, score_submission
from app.algorithms.static_analysis import analyze
from app.config import get_settings
from app.models import LearningPath, PathItem, Problem, Submission, TestCase, TestResult, User, now
from app.repositories.catalog import knowledge_ids
from .learning import apply_evidence, generate_path
from .oj_timing import elapsed_ms, emit, measure


TERMINAL = {"accepted", "wrong_answer", "compile_error", "runtime_error", "service_error"}


def enqueue(db, user, problem, code):
    db.scalar(select(User).where(User.id == user.id).with_for_update())
    count = len(
        list(
            db.scalars(
                select(Submission.id).where(Submission.user_id == user.id, Submission.status.in_(["queued", "judging"]))
            )
        )
    )
    if count >= get_settings().max_pending_per_user:
        raise HTTPException(429, "待评测提交过多，请等待后重试")
    s = Submission(
        user_id=user.id,
        problem_id=problem.id,
        code=code,
        code_hash=hashlib.sha256(code.encode()).hexdigest(),
        status="queued",
    )
    from .guided import assistance

    s.feedback = {"assistance": assistance(db, user.id, problem.id) if get_settings().legacy_learning_enabled else {}}
    db.add(s)
    started = time.perf_counter()
    db.commit()
    emit("enqueue_commit", s.id, db_commit_ms=elapsed_ms(started))
    return s


def process_one(session_factory, judge) -> bool:
    worker_started = time.perf_counter()
    timings = {}
    with session_factory() as db:
        # Interrupted external calls never generate evidence; explicit retry is a new submission.
        db.execute(
            update(Submission)
            .where(
                Submission.status == "judging",
                Submission.updated_at < now() - timedelta(seconds=get_settings().worker_stale_seconds),
            )
            .values(status="service_error", error="评测 worker 中断或超时，请重新提交；未更新掌握度")
        )
        s = db.scalar(
            select(Submission)
            .where(Submission.status == "queued")
            .order_by(Submission.created_at)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if not s:
            db.commit()
            return False
        # Atomic claim also guards SQLite single-worker development against accidental duplicate workers.
        claimed = db.execute(
            update(Submission)
            .where(Submission.id == s.id, Submission.status == "queued")
            .values(status="judging", judge_mode=judge.mode)
        )
        db.commit()
        if not claimed.rowcount:
            return False
        submission_id = s.id
        timings["claim_db_ms"] = elapsed_ms(worker_started)
        timings["queue_wait_ms"] = round(
            max(0, (now() - s.created_at.replace(tzinfo=timezone.utc)).total_seconds() * 1000), 3
        )
        emit("worker_claimed", submission_id, **timings)
        if hasattr(judge, "reset_metrics"):
            judge.reset_metrics()
        runtime = None
        try:
            # Recheck in the worker: configuration can change while a submission is queued.
            with measure(timings, "language_check_ms"):
                runtime = judge.ensure_c()
            p = db.get(Problem, s.problem_id)
            tests = list(db.scalars(select(TestCase).where(TestCase.problem_id == p.id).order_by(TestCase.id)))
            if not tests:
                raise ValueError("题目缺少测试用例")
            evidence = []
            pending, next_test = deque(), 0
            # Bounded overlap of the same official cases, with unchanged CPU/memory limits.
            # No threads, batch API requirement, retries or skipped testcases.
            window = get_settings().judge0_inflight_tests
            with measure(timings, "judge_pipeline_ms"):
                while next_test < len(tests) or pending:
                    while next_test < len(tests) and len(pending) < window:
                        t = tests[next_test]
                        token = judge.submit(s.code, t.stdin, t.expected_output, p.time_limit, p.memory_limit)
                        result = TestResult(
                            submission_id=s.id, test_case_id=t.id, token=token, status="Processing", passed=False
                        )
                        with measure(timings, "results_db_ms"):
                            db.add(result)
                            s.updated_at = now()
                            db.commit()  # Tokens stay durable before we wait for any remote result.
                        pending.append((t, result, token))
                        next_test += 1
                    t, result, token = pending.popleft()
                    output = judge.poll(token)
                    with measure(timings, "results_db_ms"):
                        for key, value in asdict(output).items():
                            setattr(result, key, value[:65536] if isinstance(value, str) else value)
                        s.updated_at = now()
                        db.commit()
                    evidence.append(
                        {**asdict(output), "test_case_id": t.id, "weight": t.weight, "knowledge_ids": t.knowledge_ids}
                    )
            # Lock learner row: simultaneous different submissions serialize mastery/path updates.
            learner_started = time.perf_counter()
            db.scalar(select(User).where(User.id == s.user_id).with_for_update())
            s.score, s.pass_ratio = score_submission(evidence, p.weights, s.code, p.time_limit)
            s.status = (
                "accepted"
                if s.pass_ratio == 1
                else "compile_error"
                if any(r["status"] == "Compilation Error" for r in evidence)
                else "runtime_error"
                if any(r["status"] not in ("Accepted", "Wrong Answer") for r in evidence)
                else "wrong_answer"
            )
            legacy = get_settings().legacy_learning_enabled
            tags = knowledge_ids(db, "problem", p.id) if legacy else []
            s.diagnostics = diagnose(evidence, tags) if legacy else []
            changed = apply_evidence(db, s, tags) if legacy else False
            s.feedback = {
                "assistance": (s.feedback or {}).get("assistance", {}),
                "runtime": runtime,
                "mode": "rules",
                "message": rule_feedback(s.status, s.pass_ratio, s.diagnostics),
                "mastery_updated": changed,
                "evidence_policy": "同代码仅计一次，每题最多五份不同代码产生掌握证据" if legacy else "仅记录本次真实评测结果，不推断掌握度",
                "static_signals": analyze(s.code, tags) if legacy else [],
            }
            if legacy and s.pass_ratio == 1:
                paths = list(
                    db.scalars(
                        select(LearningPath.id).where(LearningPath.user_id == s.user_id, LearningPath.active.is_(True))
                    )
                )
                for item in db.scalars(
                    select(PathItem).where(
                        PathItem.path_id.in_(paths),
                        PathItem.task_type.in_(["exercise", "diagnostic"]),
                        PathItem.target_id == p.id,
                        PathItem.completed.is_(False),
                    )
                ):
                    item.completed = True
                    item.submission_id = s.id
            timings["scoring_and_mastery_ms"] = elapsed_ms(learner_started)
            if legacy:
                with measure(timings, "path_planning_ms"):
                    generate_path(
                        db,
                        s.user_id,
                        trigger={
                            "kind": "assessment",
                            "submission_id": s.id,
                            "mastery_updated": changed,
                            "reason": "客观评测完成，检查任务和证据是否有实质变化",
                        },
                    )
                if changed:
                    from .guided import observe_assessment

                    observe_assessment(db, s)
                    # Durable outbox only; the independent worker lane performs the
                    # model request after this grading/evidence transaction commits.
                    from .route_adjustments import enqueue_evidence

                    enqueue_evidence(db, s)
            timings["before_final_commit_ms"] = elapsed_ms(worker_started)
            final_commit_started = time.perf_counter()
            db.commit()  # Release grading commits independently of retired learning workflows.
            timings["final_commit_ms"] = elapsed_ms(final_commit_started)
        except Exception as exc:
            db.rollback()
            s = db.get(Submission, submission_id)
            s.status = "service_error"
            from app.adapters.judge0 import JudgeUnavailable

            s.error = (
                str(exc)
                if isinstance(exc, JudgeUnavailable)
                else "评测处理异常；本次不评分、不更新掌握度，请联系管理员检查日志"
            )
            s.score = None
            s.pass_ratio = None
            s.feedback = {"mode": "rules", "message": rule_feedback("service_error", None, []), "runtime": runtime}
            db.commit()
            import logging

            logging.getLogger(__name__).error("Submission %s failed (%s)", submission_id, type(exc).__name__)
        emit(
            "worker_finished",
            submission_id,
            status=s.status,
            worker_total_ms=elapsed_ms(worker_started),
            **timings,
            judge={k: round(v, 3) if isinstance(v, float) else v for k, v in getattr(judge, "metrics", {}).items()},
        )
        return True


def public_diagnostics(diagnostics, public_test_ids):
    """Expose only failed public-case evidence, with confidence based on that evidence."""
    visible = []
    for diagnostic in diagnostics or []:
        evidence = [
            {"test_id": item["test_id"], "status": item["status"], "source": item["source"]}
            for item in diagnostic.get("evidence", [])
            if item.get("test_id") in public_test_ids
        ]
        if not evidence:
            continue
        visible.append(
            {
                "knowledge_id": diagnostic["knowledge_id"],
                "confidence": min(0.85, 0.45 + 0.1 * len(evidence)),
                "error_pattern": "compile" if evidence[0]["status"] == "Compilation Error" else "boundary_or_logic",
                "evidence": evidence,
                "review": diagnostic["review"],
            }
        )
    return visible


def submission_public(db, s):
    data = {
        k: getattr(s, k)
        for k in (
            "id",
            "problem_id",
            "status",
            "score",
            "pass_ratio",
            "error",
            "judge_mode",
            "created_at",
            "updated_at",
        )
    }
    data["code"] = s.code
    # Per-case Judge0 timings can be inferred from aggregate metrics when a
    # problem has few hidden cases. Keep them for server operations only.
    data["feedback"] = {k: v for k, v in (s.feedback or {}).items() if k != "timing"}
    rows = []
    public_test_ids = set()
    completed = 0
    for r, t in db.execute(
        select(TestResult, TestCase)
        .join(TestCase, TestCase.id == TestResult.test_case_id)
        .where(TestResult.submission_id == s.id)
        .order_by(TestResult.test_case_id)
    ):
        if t.hidden:
            continue
        completed += r.status != "Processing"
        row = {k: getattr(r, k) for k in ("test_case_id", "status", "passed", "time", "memory", "compile_output")}
        row["hidden"] = False
        row.update(stdout=r.stdout, stderr=r.stderr, stdin=t.stdin, expected_output=t.expected_output)
        rows.append(row)
        public_test_ids.add(t.id)
    data["tests"] = rows
    data["diagnostics"] = public_diagnostics(s.diagnostics, public_test_ids)
    data["progress"] = {
        "completed": completed,
        "total": db.scalar(
            select(func.count()).select_from(TestCase).where(
                TestCase.problem_id == s.problem_id, TestCase.hidden.is_(False)
            )
        ),
    }
    return data
