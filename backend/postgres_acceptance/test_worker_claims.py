"""test_mock PostgreSQL worker claims; no provider or execution completion.

Only the queue/claim/recovery SQL is under test. Source preparation is an explicit
test_mock preflight, and a BaseException at the first external boundary simulates
an interrupted worker after its durable claim. No model, embedding, HTTP, Judge0
request, student code, accepted result, or inferred learner evidence is produced.
The sibling conftest requires the isolated PostgreSQL launcher's configuration.
"""

import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from importlib import import_module
from threading import Barrier, Event, Lock, local
from types import SimpleNamespace

import pytest
from sqlalchemy import event, func, select, text

LANES = ("judge", "body", "plan", "book", "graph")
MODEL_LANES = ("body", "plan", "book")
PROVIDER = "test_mock://isolated-worker-claim"
PRICING = dict(input_per_million_cny=1.0, output_per_million_cny=1.0)
CACHED_RESPONSE = json.dumps(dict(
    version="book-analysis.v1", nodes=[], relations=[],
    coverage=[dict(chunk_id="test_mock_chunk", status="no_knowledge", reason="test_mock checkpoint")],
))


class TestMockClaimBoundary(BaseException):
    """Stop after committed claim without pretending a provider completed work."""

    __test__ = False


@pytest.fixture(params=LANES)
def lane(request, monkeypatch, pg_runtime):
    from app import models
    from app.config import get_settings

    names = dict(judge="judging", body="course_bodies", plan="course_plans",
                 book="book_analysis", graph="engine_graph")
    module = import_module("app.services." + names[request.param])
    settings = get_settings().model_copy(update={
        "llm_base_url": PROVIDER, "llm_api_key": "test_mock_not_a_credential",
    })
    monkeypatch.setattr(module, "get_settings", lambda: settings)
    calls, calls_lock = [], Lock()

    def stopped(*args, **kwargs):
        with calls_lock:
            calls.append("test_mock_claim_boundary")
        raise TestMockClaimBoundary

    # Deliberately isolate claim SQL from source preparation, which has its own
    # tests. None of the queue, lock, refresh, CAS, reservation or recovery code
    # is replaced, and this preflight never supplies a provider completion.
    def messages(*args):
        return [dict(role="system", content="test_mock claim preflight")]

    name = request.param
    if name == "body":
        monkeypatch.setattr(module, "verify", lambda *args: None)
        monkeypatch.setattr(module, "inputs", lambda *args: (messages(), {}, []))
        monkeypatch.setattr(module, "complete_with_usage", stopped)
    elif name == "plan":
        monkeypatch.setattr(module, "verify", lambda *args: None)
        monkeypatch.setattr(module, "messages", lambda *args: (messages(), {}))
        monkeypatch.setattr(module, "complete_with_usage", stopped)
    elif name == "book":
        monkeypatch.setattr(module, "verify_sources", lambda *args: None)
        monkeypatch.setattr(module, "build_input", lambda *args: (messages(), {}, []))
        monkeypatch.setattr(module, "complete_with_usage", stopped)
    elif name == "graph":
        monkeypatch.setattr(module, "corpus", stopped)

    judge = SimpleNamespace(mode="test_mock", ensure_c=stopped)
    row_type = dict(judge=models.Submission, body=models.BodyGeneration, plan=models.CoursePlan,
                    book=models.BookBatch, graph=models.EngineGraphJob)[name]
    marker = dict(judge="order by submissions.created_at", body="order by body_generations.created_at",
                  plan="order by course_plans.created_at", book="order by book_analyses.created_at",
                  graph="order by engine_graph_jobs.created_at")[name]
    return SimpleNamespace(name=name, module=module, row_type=row_type, marker=marker,
                           active="judging" if name == "judge" else "running",
                           calls=calls, stopped=stopped, judge=judge)


def _tick(factory, lane):
    try:
        if lane.name == "judge":
            return lane.module.process_one(factory, lane.judge)
        return lane.module.process_next(factory)
    except TestMockClaimBoundary:
        return "test_mock_claimed"


def _seed(factory, course, lane, count=1, *, shared_workspace=False):
    from app import models as m

    items = []
    with factory() as db:
        if lane.name == "judge":
            db.add(m.Problem(id="test_mock_worker_problem", course_id=course["course_id"],
                             title="test_mock", description="test_mock", input_description="test_mock",
                             output_description="test_mock", starter_code="", difficulty=1, is_demo=False))
            db.flush()
        for index in range(count):
            suffix = str(index)
            key = "test_mock_worker_" + lane.name + "_" + suffix
            created_at = m.now() - timedelta(minutes=1, seconds=count - index)
            item = SimpleNamespace(id=key, root_type=None, root_id=None, call_type=None, call_filter=None)
            if lane.name == "judge":
                db.add(m.Submission(id=key, user_id="test_mock_student", problem_id="test_mock_worker_problem",
                                    code="", code_hash="test_mock_no_code_execution", status="queued",
                                    created_at=created_at))
            elif lane.name == "graph":
                db.add(m.EngineGraphJob(id=key, course_id=course["course_id"], created_by="test_mock_teacher",
                                        scope="staff", scope_key="test_mock_scope", created_at=created_at))
            else:
                root_suffix = "0" if shared_workspace else suffix
                analysis_id = "test_mock_worker_analysis_" + root_suffix
                if not shared_workspace or index == 0:
                    db.add(m.BookAnalysis(id=analysis_id, course_id=course["course_id"], created_by="test_mock_teacher",
                                          request_id=analysis_id, request_hash="test_mock", status="queued",
                                          snapshot=dict(prompt_version="test_mock"), model=key, provider=PROVIDER,
                                          pricing=PRICING, budget_cny=3.0))
                    db.flush()
                if lane.name == "book":
                    db.add(m.BookBatch(id=key, analysis_id=analysis_id, document_id="test_mock_document",
                                       position=index, chunk_ids=["test_mock_chunk"], created_at=created_at))
                    item.root_type, item.root_id = m.BookAnalysis, analysis_id
                    item.call_type, item.call_filter = m.BookCall, m.BookCall.batch_id == key
                else:
                    plan_id = key if lane.name == "plan" else "test_mock_worker_plan_" + root_suffix
                    if not shared_workspace or index == 0:
                        db.add(m.CoursePlan(id=plan_id, analysis_id=analysis_id, course_id=course["course_id"],
                                            created_by="test_mock_teacher", request_id=plan_id, request_hash="test_mock",
                                            status="queued" if lane.name == "plan" else "confirmed",
                                            snapshot=dict(test_mock=True), model=key, provider=PROVIDER,
                                            pricing=PRICING, created_at=created_at))
                        db.flush()
                    if lane.name == "plan":
                        item.root_type, item.root_id = m.CoursePlan, plan_id
                        item.call_type, item.call_filter = m.CoursePlanCall, m.CoursePlanCall.plan_id == key
                    else:
                        body_id = "test_mock_worker_body_" + root_suffix
                        if not shared_workspace or index == 0:
                            db.add(m.CourseBody(id=body_id, plan_id=plan_id, course_id=course["course_id"],
                                                created_by="test_mock_teacher", snapshot=dict(prompt="test_mock"),
                                                model=key, provider=PROVIDER, pricing=PRICING))
                            db.flush()
                        section_id, job_id = key + "_section", key + "_job"
                        db.add(m.BodySection(id=section_id, body_id=body_id, section_id=section_id, position=index))
                        db.add(m.BodyJob(id=job_id, body_id=body_id, created_by="test_mock_teacher",
                                         request_id=job_id, request_hash="test_mock", selection={}))
                        db.flush()
                        db.add(m.BodyGeneration(id=key, job_id=job_id, section_row_id=section_id,
                                                base_revision=0, created_at=created_at))
                        item.root_type, item.root_id, item.job_id = m.CourseBody, body_id, job_id
            items.append(item)
        db.commit()
    return items


def _state(factory, lane, item):
    with factory() as db:
        row = db.get(lane.row_type, item.id)
        result = {name: getattr(row, name) for name in ("id", "status", "updated_at")}
        for name in ("claim_token", "lease_until", "error", "error_code", "reserved_cny", "response",
                     "attempts", "revision", "score", "pass_ratio"):
            if hasattr(row, name):
                result[name] = getattr(row, name)
        if item.root_type:
            result["root_revision"] = db.get(item.root_type, item.root_id).revision
        if item.call_type:
            result["calls"] = [dict(id=call.id, status=call.status, response=call.response,
                                     reserved_cny=call.reserved_cny, estimated_cny=call.estimated_cny,
                                     input_tokens=call.input_tokens, output_tokens=call.output_tokens)
                               for call in db.scalars(select(item.call_type).where(item.call_filter))]
        return result


def _assert_no_external_completion(factory):
    from app.models import BookNode, KnowledgeState, MasteryEvidence, TestResult

    with factory() as db:
        for model in (BookNode, KnowledgeState, MasteryEvidence, TestResult):
            assert db.scalar(select(func.count()).select_from(model)) == 0


def _candidate(statement, lane):
    normalized = re.sub(r"\s+", " ", statement).strip().lower()
    return normalized.startswith("select ") and lane.marker in normalized


def _race(factory, lane):
    engine, barrier, seen, pids, lock = factory.kw["bind"], Barrier(2), local(), [], Lock()

    def simultaneous_candidates(connection, cursor, statement, parameters, context, executemany):
        if _candidate(statement, lane) and not getattr(seen, "candidate", False):
            seen.candidate = True
            pid = connection.scalar(text("SELECT pg_backend_pid()"))
            with lock:
                pids.append(pid)
            # These SELECTs have completed before either worker can claim.
            # Judge0 locks are SKIP LOCKED; model SELECTs hold no curriculum lock.
            barrier.wait(timeout=5)

    event.listen(engine, "after_cursor_execute", simultaneous_candidates)
    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [executor.submit(_tick, factory, lane) for _ in range(2)]
            results = [future.result(timeout=15) for future in futures]
    finally:
        event.remove(engine, "after_cursor_execute", simultaneous_candidates)
    assert len(pids) == 2 and len(set(pids)) == 2
    return results


def test_test_mock_same_task_two_postgres_connections_claim_exactly_once(factory, course, lane):
    item = _seed(factory, course, lane)[0]
    results = _race(factory, lane)
    assert results.count("test_mock_claimed") == 1 and results.count(False) == 1
    assert len(lane.calls) == 1
    state = _state(factory, lane, item)
    assert state["status"] == lane.active
    if lane.name in MODEL_LANES:
        assert state["claim_token"] and state["lease_until"]
        if item.call_type:
            assert len(state["calls"]) == 1
            assert state["calls"][0]["reserved_cny"] > 0
            assert state["calls"][0]["response"] is None
        else:
            assert state["reserved_cny"] > 0 and state["response"] is None
    _assert_no_external_completion(factory)


def test_test_mock_competing_workers_continue_to_other_queued_tasks(factory, course, lane):
    items = _seed(factory, course, lane, 2)
    results = _race(factory, lane)
    assert all(result in (False, "test_mock_claimed") for result in results)
    # The graph CAS loser intentionally returns False for this tick; another
    # tick must make progress. No claim success is inferred from that False.
    if len(lane.calls) == 1:
        assert _tick(factory, lane) == "test_mock_claimed"
    assert len(lane.calls) == 2
    assert [_state(factory, lane, item)["status"] for item in items] == [lane.active] * 2
    assert _tick(factory, lane) is False
    _assert_no_external_completion(factory)


@pytest.mark.parametrize("lane", ["body", "book"], indirect=True)
def test_test_mock_same_workspace_serializes_tasks_but_next_task_can_advance(factory, course, lane):
    items = _seed(factory, course, lane, 2, shared_workspace=True)
    assert _race(factory, lane).count("test_mock_claimed") == 1
    assert [_state(factory, lane, item)["status"] for item in items] == ["running", "queued"]
    assert _tick(factory, lane) is False
    with factory() as db:
        first = db.get(lane.row_type, items[0].id)
        first.status, first.claim_token, first.lease_until = "failed", None, None
        db.commit()  # Explicit test_mock terminal fixture; no provider success.
    assert _tick(factory, lane) == "test_mock_claimed"
    assert [_state(factory, lane, item)["status"] for item in items] == ["failed", "running"]
    _assert_no_external_completion(factory)


def test_test_mock_queue_state_change_before_claim_is_rechecked(factory, course, lane):
    from app.models import BodyJob

    item = _seed(factory, course, lane)[0]
    engine, selected, release, pids = factory.kw["bind"], Event(), Event(), []
    hook = "before_cursor_execute" if lane.name == "judge" else "after_cursor_execute"

    def hold_candidate(connection, cursor, statement, parameters, context, executemany):
        if _candidate(statement, lane) and not selected.is_set():
            pids.append(connection.scalar(text("SELECT pg_backend_pid()")))
            selected.set()
            assert release.wait(5), "test_mock state-change gate was not released"

    event.listen(engine, hook, hold_candidate)
    try:
        with ThreadPoolExecutor(max_workers=1) as executor:
            future = executor.submit(_tick, factory, lane)
            try:
                assert selected.wait(5), "test_mock worker did not reach candidate SELECT"
                with factory() as db:
                    pids.append(db.scalar(text("SELECT pg_backend_pid()")))
                    if lane.name == "body":
                        db.get(BodyJob, item.job_id).status = "paused"
                    elif lane.name == "book":
                        db.get(item.root_type, item.root_id).status = "paused"
                    else:
                        db.get(lane.row_type, item.id).status = "service_error" if lane.name == "judge" else "failed"
                    db.commit()
            finally:
                release.set()
            assert future.result(timeout=15) is False
    finally:
        event.remove(engine, hook, hold_candidate)
    assert len(set(pids)) == 2 and lane.calls == []
    assert _state(factory, lane, item)["status"] == (
        "queued" if lane.name in {"body", "book"} else "service_error" if lane.name == "judge" else "failed")
    _assert_no_external_completion(factory)


def _running_fixture(factory, lane, item, *, expired, cached=False):
    from app import models as m

    with factory() as db:
        row = db.get(lane.row_type, item.id)
        row.status = lane.active
        if lane.name in MODEL_LANES:
            row.claim_token = "test_mock_interrupted_worker"
            row.lease_until = m.now() + timedelta(seconds=-30 if expired else 600)
            if lane.name == "body":
                row.reserved_cny, row.response = 0.25, CACHED_RESPONSE if cached else None
                db.get(m.BodyJob, item.job_id).status = "running"
            elif lane.name == "book":
                row.attempts = 1
                db.get(item.root_type, item.root_id).status = "running"
                db.add(m.BookCall(batch_id=item.id, attempt=1, status="response_saved" if cached else "running",
                                  request_hash="test_mock", model="test_mock", reserved_cny=0.25,
                                  response=CACHED_RESPONSE if cached else None))
            else:
                db.add(m.CoursePlanCall(plan_id=item.id, status="response_saved" if cached else "running",
                                        request_hash="test_mock", model="test_mock", reserved_cny=0.25,
                                        response=CACHED_RESPONSE if cached else None))
        else:
            row.updated_at = m.now() + timedelta(seconds=-3600 if expired else 0)
        db.commit()


def test_test_mock_unexpired_running_task_is_not_reclaimed(factory, course, lane):
    item = _seed(factory, course, lane)[0]
    _running_fixture(factory, lane, item, expired=False)
    before = _state(factory, lane, item)
    assert _tick(factory, lane) is False
    assert _state(factory, lane, item) == before
    assert lane.calls == []
    _assert_no_external_completion(factory)


@pytest.mark.parametrize("lane", MODEL_LANES, indirect=True)
@pytest.mark.parametrize("cached", [False, True])
def test_test_mock_two_recoverers_preserve_reservation_and_reuse_only_saved_checkpoint(
    factory, course, lane, monkeypatch, cached,
):
    from app.services import curriculum

    item = _seed(factory, course, lane)[0]
    _running_fixture(factory, lane, item, expired=True, cached=cached)
    before = _state(factory, lane, item)
    barrier, original_lock, seen, pids, pid_lock = Barrier(2), curriculum.lock, local(), [], Lock()

    def synchronized_lock(db, course_id):
        if not getattr(seen, "locked", False):
            seen.locked = True
            pid = db.scalar(text("SELECT pg_backend_pid()"))
            with pid_lock:
                pids.append(pid)
            barrier.wait(timeout=5)
        return original_lock(db, course_id)

    monkeypatch.setattr(curriculum, "lock", synchronized_lock)
    recover = lane.module.recover_stale if lane.name == "book" else lane.module.recover

    def recover_one():
        with factory() as db:
            recover(db)

    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = [executor.submit(recover_one) for _ in range(2)]
        for future in futures:
            future.result(timeout=15)
    monkeypatch.setattr(curriculum, "lock", original_lock)
    assert len(set(pids)) == 2
    recovered = _state(factory, lane, item)
    assert recovered["status"] == ("queued" if cached else "uncertain")
    assert recovered["claim_token"] is None and recovered["lease_until"] is None
    assert recovered["root_revision"] == before["root_revision"] + 1
    if lane.name == "body":
        assert (recovered["reserved_cny"], recovered["response"]) == (before["reserved_cny"], before["response"])
    else:
        old_call, new_call = before["calls"][0], recovered["calls"][0]
        assert len(recovered["calls"]) == 1
        for key in ("id", "response", "reserved_cny", "estimated_cny", "input_tokens", "output_tokens"):
            assert new_call[key] == old_call[key]
    if not cached:
        assert recovered["error_code"] == (
            "worker_interrupted_outcome_unknown" if lane.name == "book" else "provider_result_unknown")
        assert _tick(factory, lane) is False
    else:
        # Stop at aggregation/decoding, before any fake successful completion.
        checkpoint = "aggregate" if lane.name == "book" else "decode"
        monkeypatch.setattr(lane.module, checkpoint, lane.stopped)

        def forbidden_provider(*args, **kwargs):
            raise AssertionError("test_mock saved checkpoint must not call a provider")

        monkeypatch.setattr(lane.module, "complete_with_usage", forbidden_provider)
        assert _tick(factory, lane) == "test_mock_claimed"
        reclaimed = _state(factory, lane, item)
        assert reclaimed["status"] == "running"
        assert reclaimed["claim_token"] not in (None, before["claim_token"])
        if lane.name == "body":
            assert reclaimed["reserved_cny"] == before["reserved_cny"]
        else:
            assert reclaimed["calls"] == recovered["calls"]
        if lane.name == "book":
            assert reclaimed["attempts"] == before["attempts"] == 1
    _assert_no_external_completion(factory)


@pytest.mark.parametrize("lane", ["judge", "graph"], indirect=True)
def test_test_mock_expired_external_task_becomes_terminal_without_automatic_retry(factory, course, lane):
    item = _seed(factory, course, lane)[0]
    _running_fixture(factory, lane, item, expired=True)
    assert _tick(factory, lane) is False
    state = _state(factory, lane, item)
    assert state["status"] == ("service_error" if lane.name == "judge" else "failed")
    assert state["error"] and lane.calls == []
    assert _tick(factory, lane) is False
    _assert_no_external_completion(factory)


@pytest.mark.parametrize("lane", ["judge", "graph"], indirect=True)
def test_test_mock_late_failed_worker_cannot_overwrite_real_postgres_recovery(factory, course, lane, monkeypatch):
    from app.models import now
    from sqlalchemy.orm import sessionmaker

    item = _seed(factory, course, lane)[0]
    entered, release, worker_pids = Event(), Event(), []
    engine = factory.kw["bind"]

    def record_claim_connection(connection, cursor, statement, parameters, context, executemany):
        if _candidate(statement, lane) and not worker_pids:
            worker_pids.append(connection.scalar(text("SELECT pg_backend_pid()")))

    def delayed_safe_failure(*args, **kwargs):
        entered.set()
        assert release.wait(5), "test_mock interrupted-worker gate was not released"
        raise RuntimeError("test_mock adapter stopped; no remote completion")

    def run_worker():
        # Both workers commit before this external boundary. Keep the explicit
        # Connection checked out until completion so recovery cannot reuse its
        # PostgreSQL backend after the worker's transaction has been released.
        with engine.connect() as connection:
            worker_factory = sessionmaker(connection, expire_on_commit=False)
            return _tick(worker_factory, lane)

    if lane.name == "judge":
        lane.judge.ensure_c = delayed_safe_failure
    else:
        monkeypatch.setattr(lane.module, "corpus", delayed_safe_failure)
    event.listen(engine, "after_cursor_execute", record_claim_connection)
    try:
        with ThreadPoolExecutor(max_workers=1) as executor:
            future = executor.submit(run_worker)
            try:
                assert entered.wait(5), "test_mock worker did not commit its claim"
                with factory() as db:
                    recovery_pid = db.scalar(text("SELECT pg_backend_pid()"))
                    db.get(lane.row_type, item.id).updated_at = now() - timedelta(hours=1)
                    db.commit()
                assert _tick(factory, lane) is False  # Real stale-recovery SQL on another connection.
                recovered = _state(factory, lane, item)
                assert recovered["status"] == ("service_error" if lane.name == "judge" else "failed")
            finally:
                release.set()
            assert future.result(timeout=15) is True
    finally:
        event.remove(engine, "after_cursor_execute", record_claim_connection)
    assert worker_pids and worker_pids[0] != recovery_pid
    assert _state(factory, lane, item) == recovered
    _assert_no_external_completion(factory)
