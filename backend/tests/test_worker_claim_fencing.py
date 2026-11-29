"""test_mock late-worker boundaries; isolated SQL, no HTTP or code execution."""

from datetime import timedelta

import pytest
from sqlalchemy import event, func, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.judge0 import JudgeResult
from app.adapters.knowledge_engine import EngineUnavailable
from app.config import Settings, get_settings
from app.models import (
    EngineBudget, EngineCall, EngineGraphJob, MasteryEvidence, Problem, Submission,
    TestCase as Case, TestResult as Result, User, now,
)
from app.services import engine_budget, engine_graph, judging


@pytest.fixture
def test_mock_submission(factory):
    with factory() as db:
        db.add(User(id="test_mock_worker_student", username="test_mock_worker_student",
                    display_name="test_mock", role="student", password_hash="test_mock_not_a_login"))
        db.add(Problem(id="test_mock_worker_problem", course_id="course-c", title="test_mock",
                       description="test_mock", input_description="test_mock", output_description="test_mock",
                       starter_code="test_mock_not_executable", difficulty=1, source_type="test_mock", is_demo=True))
        db.flush()
        db.add(Case(id="test_mock_public_case", problem_id="test_mock_worker_problem",
                    stdin="test_mock", expected_output="test_mock", hidden=False))
        db.add(Submission(id="test_mock_worker_submission", user_id="test_mock_worker_student",
                          problem_id="test_mock_worker_problem", code="test_mock_not_executable",
                          code_hash="a" * 64, status="queued", judge_mode="test_mock"))
        db.commit()
    return "test_mock_worker_submission"


def _recover_submission(factory, submission_id):
    with factory() as db:
        db.execute(update(Submission).where(Submission.id == submission_id).values(
            updated_at=now() - timedelta(seconds=get_settings().worker_stale_seconds + 1)))
        db.commit()
    # A separate worker runs real SQL recovery. No queued work remains to execute.
    assert judging.process_one(factory, object()) is False
    with factory() as db:
        row = db.get(Submission, submission_id)
        assert row.status == "service_error"
        return row.status, row.error, row.updated_at


@pytest.mark.parametrize("boundary", ["language", "submit", "poll", "poll_error"])
def test_test_mock_judge_late_worker_preserves_recovery(factory, test_mock_submission, boundary):
    recovered, calls = [], []

    class TestMockJudge:
        mode = "test_mock"

        def ensure_c(self):
            calls.append("language")
            if boundary == "language":
                recovered.append(_recover_submission(factory, test_mock_submission))
            return {"compiler": "test_mock", "language_id": 50}

        def submit(self, *args):
            calls.append("submit")
            if boundary == "submit":
                recovered.append(_recover_submission(factory, test_mock_submission))
            return "test_mock_token"

        def poll(self, token):
            calls.append("poll")
            if boundary in {"poll", "poll_error"}:
                recovered.append(_recover_submission(factory, test_mock_submission))
            if boundary == "poll_error":
                raise RuntimeError("test_mock_late_error")
            return JudgeResult(status="Accepted", passed=True, token=token)

    assert judging.process_one(factory, TestMockJudge()) is True
    assert len(recovered) == 1
    with factory() as db:
        row = db.get(Submission, test_mock_submission)
        assert (row.status, row.error, row.updated_at) == recovered[0]
        assert row.score is row.pass_ratio is None
        results = list(db.scalars(select(Result).where(Result.submission_id == row.id)))
        assert len(results) == (1 if boundary.startswith("poll") else 0)
        assert all(item.status == "Processing" and not item.passed for item in results)
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
    if boundary == "language":
        assert calls == ["language"]
    elif boundary == "submit":
        assert calls == ["language", "submit"]


@pytest.fixture
def test_mock_graph_job(factory):
    with factory() as db:
        db.add(EngineGraphJob(id="test_mock_graph_job", course_id="course-c", created_by="teacher",
                              scope="staff", scope_key="b" * 64, status="queued"))
        db.commit()
    return "test_mock_graph_job"


@pytest.mark.parametrize("late_error", [False, True])
def test_test_mock_graph_late_worker_preserves_recovery(factory, test_mock_graph_job, monkeypatch, late_error):
    recovered = []
    settings = Settings(_env_file=None, knowledge_engine_budget_enabled=False)
    monkeypatch.setattr(engine_graph, "corpus", lambda *args: (settings, [], [], {"key": "b" * 64}, None))

    def test_mock_build(*args, **kwargs):
        with factory() as db:
            db.execute(update(EngineGraphJob).where(EngineGraphJob.id == test_mock_graph_job).values(
                updated_at=now() - timedelta(seconds=get_settings().worker_stale_seconds + 1)))
            db.commit()
        assert engine_graph.process_next(factory) is False
        with factory() as db:
            row = db.get(EngineGraphJob, test_mock_graph_job)
            assert row.status == "failed"
            recovered.append((row.status, row.error, row.updated_at))
        if late_error:
            raise RuntimeError("test_mock_late_error")

    monkeypatch.setattr(engine_graph.er, "build_course_index", test_mock_build)
    assert engine_graph.process_next(factory) is True
    with factory() as db:
        row = db.get(EngineGraphJob, test_mock_graph_job)
        assert (row.status, row.error, row.updated_at) == recovered[0]


@pytest.mark.parametrize("budget_enabled", [False, True])
def test_test_mock_recovered_graph_cannot_reserve_another_call(factory, test_mock_graph_job, budget_enabled):
    settings = Settings(_env_file=None, knowledge_engine_budget_enabled=budget_enabled,
                        knowledge_engine_budget_id="test_mock_fenced_pool")
    with factory() as db:
        row = db.get(EngineGraphJob, test_mock_graph_job)
        row.status, row.error = "failed", "test_mock_recovered"
        db.commit()
        db.refresh(row)  # Compare persisted timestamps on both SQLite and PostgreSQL.
        checkpoint = row.updated_at
    with factory() as db, engine_budget.bind(db, test_mock_graph_job):
        with pytest.raises(EngineUnavailable) as exc:
            engine_budget.reserve(settings, "llm", "test_mock", 10)
        assert exc.value.code == "engine_job_inactive"
    with factory() as db:
        row = db.get(EngineGraphJob, test_mock_graph_job)
        assert (row.status, row.error, row.updated_at) == ("failed", "test_mock_recovered", checkpoint)
        assert db.get(EngineBudget, settings.knowledge_engine_budget_id) is None
        assert db.scalar(select(func.count()).select_from(EngineCall)) == 0


def test_test_mock_graph_heartbeat_still_runs_when_budget_disabled(factory, test_mock_graph_job):
    settings = Settings(_env_file=None, knowledge_engine_budget_enabled=False)
    with factory() as db:
        row = db.get(EngineGraphJob, test_mock_graph_job)
        row.status, row.updated_at = "running", now() - timedelta(hours=1)
        db.commit()
        db.refresh(row)
        before = row.updated_at
    with factory() as db, engine_budget.bind(db, test_mock_graph_job):
        assert engine_budget.reserve(settings, "llm", "test_mock", 10) is None
    with factory() as db:
        row = db.get(EngineGraphJob, test_mock_graph_job)
        assert row.status == "running" and row.updated_at > before
        assert db.scalar(select(func.count()).select_from(EngineBudget)) == 0
        assert db.scalar(select(func.count()).select_from(EngineCall)) == 0


def test_test_mock_old_graph_receipt_still_settles_existing_reservation(factory, test_mock_graph_job):
    settings = Settings(_env_file=None, knowledge_engine_budget_enabled=True,
                        knowledge_engine_budget_id="test_mock_fenced_pool")
    with factory() as db:
        db.get(EngineGraphJob, test_mock_graph_job).status = "running"
        db.commit()
    with factory() as db, engine_budget.bind(db, test_mock_graph_job):
        ticket = engine_budget.reserve(settings, "llm", "test_mock", 1000, 2000)
    with factory() as db:
        row = db.get(EngineGraphJob, test_mock_graph_job)
        row.status, row.error = "failed", "test_mock_recovered"
        db.commit()
        db.refresh(row)
        checkpoint = row.updated_at
    # A legitimately returned receipt remains billable after task recovery.
    engine_budget.settle(ticket, settings, {"prompt_tokens": 10, "completion_tokens": 20}, success=True)
    engine_budget.settle(ticket, settings, {"prompt_tokens": 10, "completion_tokens": 20}, success=True)
    with factory() as db:
        pool = db.get(EngineBudget, settings.knowledge_engine_budget_id)
        call = db.get(EngineCall, ticket[1])
        assert pool.reserved_micro == 0 and pool.charged_micro == 720
        assert call.status == "succeeded" and call.charged_micro == 720
        row = db.get(EngineGraphJob, test_mock_graph_job)
        assert (row.status, row.error, row.updated_at) == ("failed", "test_mock_recovered", checkpoint)


@pytest.mark.parametrize("bootstrap_boundary", ["commit", "integrity_rollback"])
def test_test_mock_pool_bootstrap_rechecks_owner_after_transaction_boundary(
    factory, test_mock_graph_job, monkeypatch, bootstrap_boundary,
):
    settings = Settings(_env_file=None, knowledge_engine_budget_enabled=True,
                        knowledge_engine_budget_id="test_mock_bootstrap_fenced_pool")
    limit = int(settings.knowledge_engine_budget_cny * 1_000_000)
    with factory() as db:
        assert db.get(EngineBudget, settings.knowledge_engine_budget_id) is None
        db.get(EngineGraphJob, test_mock_graph_job).status = "running"
        db.commit()

    class TestMockBootstrapSession(Session):
        pass

    reservation_factory = sessionmaker(factory.kw["bind"], class_=TestMockBootstrapSession, expire_on_commit=False)
    monkeypatch.setattr(engine_budget, "factory", lambda: reservation_factory)
    crossed, checkpoint = [], []

    def lose_owner_after_transaction():
        # A distinct control Session acts only after bootstrap released its SQL
        # transaction. It also leaves an available pool, so omitting the second
        # ownership fence would actually reserve money and create EngineCall.
        with factory() as control:
            pool = control.get(EngineBudget, settings.knowledge_engine_budget_id)
            if bootstrap_boundary == "commit":
                assert pool is not None and (pool.reserved_micro, pool.charged_micro) == (0, 0)
            else:
                assert pool is None  # The failed bootstrap INSERT was really rolled back.
                control.add(EngineBudget(id=settings.knowledge_engine_budget_id, limit_micro=limit))
            row = control.get(EngineGraphJob, test_mock_graph_job)
            assert row.status == "running"
            row.status, row.error = "failed", "test_mock_owner_lost_after_" + bootstrap_boundary
            control.commit()
            control.refresh(row)
            checkpoint.append((row.status, row.error, row.updated_at))

    def after_commit(session):
        if bootstrap_boundary == "commit" and not crossed:
            crossed.append("bootstrap_committed")
            lose_owner_after_transaction()

    def duplicate_bootstrap_row(session, flush_context, instances):
        if bootstrap_boundary == "integrity_rollback" and not crossed and any(
            isinstance(row, EngineBudget) and row.id == settings.knowledge_engine_budget_id
            for row in session.new
        ):
            # Deterministic test_mock uniqueness conflict, using the real SQL
            # constraint and production IntegrityError handling, not a fake
            # successful commit or a manually raised database exception.
            crossed.append("bootstrap_duplicate_insert")
            session.add(EngineBudget(id=settings.knowledge_engine_budget_id, limit_micro=limit))

    def after_rollback(session, previous_transaction):
        if (bootstrap_boundary == "integrity_rollback" and previous_transaction.parent is None
                and crossed == ["bootstrap_duplicate_insert"]):
            # The flush's inner soft rollback precedes the explicit rollback in
            # reserve(); intervene only after the outer transaction is released.
            crossed.append("bootstrap_integrity_rollback")
            lose_owner_after_transaction()

    listeners = [("after_commit", after_commit), ("before_flush", duplicate_bootstrap_row),
                 ("after_soft_rollback", after_rollback)]
    for name, listener in listeners:
        event.listen(TestMockBootstrapSession, name, listener)
    try:
        with factory() as db, engine_budget.bind(db, test_mock_graph_job):
            with pytest.raises(EngineUnavailable) as exc:
                engine_budget.reserve(settings, "llm", "test_mock", 1000, 2000)
            assert exc.value.code == "engine_job_inactive"
    finally:
        for name, listener in listeners:
            event.remove(TestMockBootstrapSession, name, listener)

    assert crossed == (["bootstrap_committed"] if bootstrap_boundary == "commit" else
                       ["bootstrap_duplicate_insert", "bootstrap_integrity_rollback"])
    assert len(checkpoint) == 1
    with factory() as db:
        row = db.get(EngineGraphJob, test_mock_graph_job)
        assert (row.status, row.error, row.updated_at) == checkpoint[0]
        pool = db.get(EngineBudget, settings.knowledge_engine_budget_id)
        assert (pool.limit_micro, pool.reserved_micro, pool.charged_micro) == (limit, 0, 0)
        assert db.scalar(select(func.count()).select_from(EngineCall)) == 0
