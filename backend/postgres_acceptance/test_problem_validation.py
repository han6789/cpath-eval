"""test_mock teacher-validation fencing on isolated, real PostgreSQL.

The sibling conftest is the sole database configuration entry point. These tests
use production expiry, claim and interruption SQL on distinct held connections.
All draft inputs, terminal report fixtures and adapter responses are test_mock.
No Judge0 HTTP request, host execution, learner result or learning evidence is
produced; an adapter boundary can stop a claimed worker with BaseException.
"""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import timedelta
import re
from threading import Barrier, Event, Lock, local
from types import SimpleNamespace

import pytest
from sqlalchemy import event, func, select, text, update
from sqlalchemy.orm import sessionmaker

ENTRY_POINTS = ("_expire_for_draft", "_expire_all")
RUNTIME = dict(language="c", language_id=50, compiler="test_mock_not_a_real_compiler")


class TestMockValidationBoundary(BaseException):
    """Stop a durable claim without fabricating a remote judge completion."""

    __test__ = False


@pytest.fixture
def authoring(pg_runtime):
    from app.services import problem_authoring

    return problem_authoring


@pytest.fixture
def interruptions(authoring, monkeypatch):
    recorded, guard = [], Lock()
    original = authoring._finish_interrupted

    def observed(db, validation_id, status, error_code):
        with guard:
            recorded.append(dict(validation_id=validation_id, status=status, error_code=error_code))
        return original(db, validation_id, status, error_code)

    monkeypatch.setattr(authoring, "_finish_interrupted", observed)
    return recorded


def _seed(factory, course, authoring, *, status="running", expired=True):
    from app.models import ProblemDraft, ProblemValidation, now
    from app.problem_authoring_contract import DraftContent

    content = DraftContent(
        title="test_mock private validation draft",
        description="test_mock fixture; never execute this reference text",
        input_description="test_mock input",
        output_description="test_mock output",
        starter_code="",
        reference_code="test_mock reference text; must never be executed",
        knowledge_ids=["test_mock_knowledge_1"],
        tests=[dict(id=f"test_mock_case_{i}", stdin=f"test_mock_input_{i}",
                    expected_output=f"test_mock_output_{i}", hidden=i > 1) for i in (1, 2, 3)],
    )
    # Match the DTO read path: Pydantic's unvalidated numeric defaults may be
    # integers initially but become floats after loading the persisted JSON.
    content = DraftContent.model_validate(content.model_dump())
    authoring._materialize(content, course["course_id"])
    item = SimpleNamespace(draft_id="test_mock_problem_draft", id="test_mock_problem_validation",
                           new_id="test_mock_problem_validation_next")
    with factory() as db:
        db.add(ProblemDraft(
            id=item.draft_id, course_id=course["course_id"], created_by="test_mock_teacher",
            revision=1, status="validating", content=content.model_dump(),
            create_request_id="test_mock_validation_draft_create", create_hash="test_mock",
            last_validation_id=item.id,
        ))
        db.flush()
        db.add(ProblemValidation(
            id=item.id, draft_id=item.draft_id, requested_by="test_mock_teacher",
            request_id="test_mock_validation_request", request_hash="test_mock",
            input_revision=1, input_fingerprint=authoring.content_fingerprint(content),
            runtime_fingerprint=authoring.runtime_fingerprint(RUNTIME), judge_mode="test_mock",
            status=status, lease_until=now() + timedelta(minutes=-5 if expired else 5),
            results=authoring._queued_results(content),
        ))
        db.commit()
        db.expire_all()
        persisted = authoring._content(db.get(ProblemDraft, item.draft_id))
        assert (authoring.content_fingerprint(persisted)
                == db.get(ProblemValidation, item.id).input_fingerprint)
    return item


def _records(db, item, *, include_new=False):
    from app.models import ProblemDraft, ProblemValidation

    db.expire_all()
    draft = db.get(ProblemDraft, item.draft_id)
    result = dict(draft={key: deepcopy(getattr(draft, key)) for key in (
        "id", "status", "revision", "last_validation_id", "content", "updated_at",
        "published_problem_id", "published_case_map",
    )})
    for key in (item.id, item.new_id) if include_new else (item.id,):
        row = db.get(ProblemValidation, key)
        assert row is not None
        result[key] = {name: deepcopy(getattr(row, name)) for name in (
            "id", "draft_id", "status", "lease_until", "results", "error_code", "updated_at",
            "input_revision", "input_fingerprint", "runtime_fingerprint", "judge_mode",
        )}
    return result


def _state(factory, item, *, include_new=False):
    with factory() as db:
        return _records(db, item, include_new=include_new)


def _assert_private_only(factory):
    from app.models import KnowledgeState, MasteryEvidence, Problem, Submission, TestCase, TestResult

    with factory() as db:
        for model in (Problem, TestCase, Submission, TestResult, KnowledgeState, MasteryEvidence):
            assert db.scalar(select(func.count()).select_from(model)) == 0


def _normalized(statement):
    return re.sub(r"\s+", " ", statement).strip().lower()


def _expiry_candidate(statement):
    value = _normalized(statement)
    where = value.partition(" where ")[2]
    return (value.startswith("select ") and "from problem_validations" in value
            and "lease_until" in where and "status" in where)


def _validation_lookup(statement):
    value = _normalized(statement)
    return value.startswith("select ") and "from problem_validations" in value


def _expire(authoring, db, item, entry):
    from app.models import ProblemDraft

    # Retain a stale identity-map instance, as a real draft endpoint may do.
    draft = db.get(ProblemDraft, item.draft_id)
    if entry == "_expire_for_draft":
        authoring._expire_for_draft(db, draft)
    else:
        authoring._expire_all(db)


def _interleave(factory, worker, change, inspect, *, after_candidate=False, diagnostics=None):
    """Pause an owned worker connection; commit a change on another held one."""
    engine = factory.kw["bind"]
    entered, resume, role = Event(), Event(), local()
    pids = {}

    def pause():
        entered.set()
        assert resume.wait(10), "test_mock validation gate was not released"

    def after_select(connection, cursor, statement, parameters, context, executemany):
        if (getattr(role, "worker", False) and not getattr(role, "paused", False)
                and _expiry_candidate(statement)):
            role.paused = True
            pause()

    def run():
        # Supplying an explicit Connection keeps the PID owned across commits.
        with engine.connect() as connection:
            with sessionmaker(connection, expire_on_commit=False)() as db:
                pids["worker"] = db.scalar(text("SELECT pg_backend_pid()"))
                role.worker = True
                return worker(db, pause)

    if after_candidate:
        event.listen(engine, "after_cursor_execute", after_select)
    try:
        with engine.connect() as connection:
            with sessionmaker(connection, expire_on_commit=False)() as control:
                pids["control"] = control.scalar(text("SELECT pg_backend_pid()"))
                control.commit()
                with ThreadPoolExecutor(max_workers=1) as executor:
                    future = executor.submit(run)
                    try:
                        arrived = entered.wait(10)
                        worker_result = "not_completed"
                        if not arrived and future.done():
                            # Reveal a worker exception or normal early return,
                            # rather than hiding it behind the Event assertion.
                            worker_result = future.result(timeout=0)
                        assert arrived, (
                            "test_mock worker did not reach its interleaving gate; "
                            f"worker_result={worker_result!r}; "
                            f"interruptions={diagnostics() if diagnostics else []!r}"
                        )
                        assert pids["worker"] != pids["control"]
                        change(control)
                        control.commit()
                        expected = inspect(control)
                        control.commit()
                    finally:
                        resume.set()
                    future.result(timeout=20)
    finally:
        if after_candidate:
            event.remove(engine, "after_cursor_execute", after_select)
    assert len(pids) == 2 and len(set(pids.values())) == 2
    return expected


def _supersede(db, item, authoring):
    from app.models import ProblemDraft, ProblemValidation, now
    from app.problem_authoring_contract import DraftContent

    draft = db.get(ProblemDraft, item.draft_id)
    content = DraftContent.model_validate({**draft.content, "title": "test_mock revised private draft"})
    db.add(ProblemValidation(
        id=item.new_id, draft_id=item.draft_id, requested_by="test_mock_teacher",
        request_id="test_mock_validation_request_next", request_hash="test_mock",
        input_revision=2, input_fingerprint=authoring.content_fingerprint(content),
        runtime_fingerprint=authoring.runtime_fingerprint(RUNTIME), judge_mode="test_mock",
        status="queued", lease_until=now() + timedelta(minutes=5),
        results=authoring._queued_results(content),
    ))
    db.flush()
    draft.revision = 2
    draft.content = content.model_dump()
    draft.status = "validating"
    draft.last_validation_id = item.new_id


@pytest.mark.parametrize("entry", ENTRY_POINTS)
@pytest.mark.parametrize("initial_status", ["queued", "running"])
@pytest.mark.parametrize("change_kind", ["renew", "complete"])
def test_test_mock_expiry_rechecks_after_candidate_select(
    factory, course, authoring, entry, initial_status, change_kind,
):
    from app.models import ProblemDraft, ProblemValidation, now

    item = _seed(factory, course, authoring, status=initial_status)

    def change(db):
        row = db.get(ProblemValidation, item.id)
        if change_kind == "renew":
            row.lease_until = now() + timedelta(minutes=5)
        else:
            # A seeded test_mock terminal fixture, never a claimed judge result.
            row.status = "failed"
            row.error_code = "test_mock_terminal_fixture"
            row.lease_until = None
            row.results = [{**result, "status": "test_mock_terminal_fixture", "not_run": True}
                           for result in row.results]
            db.get(ProblemDraft, item.draft_id).status = "validation_failed"

    expected = _interleave(
        factory, lambda db, pause: _expire(authoring, db, item, entry), change,
        lambda db: _records(db, item), after_candidate=True,
    )
    assert _state(factory, item) == expected
    _assert_private_only(factory)


@pytest.mark.parametrize("entry", ENTRY_POINTS)
def test_test_mock_old_expiry_cannot_reset_new_draft_validation(factory, course, authoring, entry):
    item = _seed(factory, course, authoring)
    expected = _interleave(
        factory, lambda db, pause: _expire(authoring, db, item, entry),
        lambda db: _supersede(db, item, authoring),
        lambda db: _records(db, item, include_new=True), after_candidate=True,
    )
    actual = _state(factory, item, include_new=True)
    assert actual["draft"] == expected["draft"]
    assert actual[item.new_id] == expected[item.new_id]
    assert actual[item.id]["status"] == "service_error"
    assert actual[item.id]["error_code"] == "validation_interrupted"
    assert actual[item.id]["lease_until"] is None
    assert actual[item.id]["results"] == expected[item.id]["results"]
    _assert_private_only(factory)


@pytest.mark.parametrize("entry", ENTRY_POINTS)
def test_test_mock_two_postgres_cleaners_interrupt_only_once(factory, course, authoring, entry):
    item = _seed(factory, course, authoring)
    engine, barrier, role, guard = factory.kw["bind"], Barrier(2), local(), Lock()
    pids, changed = [], []

    def observe(connection, cursor, statement, parameters, context, executemany):
        if not getattr(role, "worker", False):
            return
        if _expiry_candidate(statement) and not getattr(role, "candidate", False):
            role.candidate = True
            barrier.wait(timeout=10)
        elif _normalized(statement).startswith("update problem_validations set"):
            with guard:
                changed.append(cursor.rowcount)

    def run():
        with engine.connect() as connection:
            with sessionmaker(connection, expire_on_commit=False)() as db:
                pid = db.scalar(text("SELECT pg_backend_pid()"))
                with guard:
                    pids.append(pid)
                role.worker = True
                _expire(authoring, db, item, entry)

    event.listen(engine, "after_cursor_execute", observe)
    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [executor.submit(run) for _ in range(2)]
            for future in futures:
                future.result(timeout=20)
    finally:
        event.remove(engine, "after_cursor_execute", observe)
    assert len(pids) == 2 and len(set(pids)) == 2
    assert changed and sum(changed) == 1
    state = _state(factory, item)
    assert state[item.id]["status"] == "service_error"
    assert state[item.id]["error_code"] == "validation_interrupted"
    assert state[item.id]["lease_until"] is None
    assert state["draft"]["status"] == "draft"
    _assert_private_only(factory)


def test_test_mock_late_finish_preserves_recovered_report_and_new_revision(factory, course, authoring):
    from app.models import ProblemDraft, ProblemValidation

    item = _seed(factory, course, authoring)

    def worker(db, pause):
        # Keep both old ORM objects alive across the independently committed recovery.
        old_report = db.get(ProblemValidation, item.id)
        old_draft = db.get(ProblemDraft, item.draft_id)
        pause()
        authoring._finish_interrupted(db, item.id, "service_error", "judge_unavailable")
        assert old_report.id == item.id and old_draft.id == item.draft_id

    def change(db):
        authoring._expire_all(db)
        _supersede(db, item, authoring)

    expected = _interleave(factory, worker, change, lambda db: _records(db, item, include_new=True))
    assert expected[item.id]["error_code"] == "validation_interrupted"
    assert _state(factory, item, include_new=True) == expected
    _assert_private_only(factory)


def _process_on_held_connection(authoring, db, validation_id):
    connection = db.get_bind()
    db.rollback()
    try:
        authoring.process_validation(sessionmaker(connection, expire_on_commit=False), validation_id)
    except TestMockValidationBoundary:
        return "test_mock_claimed"
    return "test_mock_returned"


@pytest.mark.parametrize("boundary", ["ensure_c", "poll"])
def test_test_mock_recovery_at_external_boundary_fences_all_late_writes(
    factory, course, authoring, monkeypatch, boundary, interruptions,
):
    from app.models import ProblemValidation, now

    item = _seed(factory, course, authoring, status="queued", expired=False)
    calls, gate = [], {}

    def ensure_c():
        calls.append("ensure_c")
        if boundary == "ensure_c":
            gate["pause"]()
        return RUNTIME

    def submit(*args):
        calls.append("submit")
        assert calls.count("submit") == 1, "test_mock recovered worker attempted a later case"
        return "test_mock_unexecuted_token"

    def poll(token):
        calls.append("poll")
        assert token == "test_mock_unexecuted_token"
        gate["pause"]()
        return SimpleNamespace(status="test_mock_late_outcome", passed=False, stdout="test_mock_not_persisted",
                               stderr="", compile_output="", time=None, memory=None)

    judge = SimpleNamespace(mode="test_mock", ensure_c=ensure_c, submit=submit, poll=poll,
                            close=lambda: calls.append("close"))
    monkeypatch.setattr(authoring, "make_judge", lambda: judge)

    def worker(db, pause):
        gate["pause"] = pause
        return _process_on_held_connection(authoring, db, item.id)

    def recover(db):
        # No clock sleeping: expire the owned fixture, commit, then run real recovery.
        db.execute(update(ProblemValidation).where(ProblemValidation.id == item.id)
                   .values(lease_until=now() - timedelta(minutes=5)))
        db.commit()
        authoring._expire_all(db)

    expected = _interleave(factory, worker, recover, lambda db: _records(db, item),
                           diagnostics=lambda: list(interruptions))
    assert expected[item.id]["status"] == "service_error"
    assert expected[item.id]["error_code"] == "validation_interrupted"
    assert _state(factory, item) == expected
    assert calls == (["ensure_c", "close"] if boundary == "ensure_c"
                     else ["ensure_c", "submit", "poll", "close"])
    assert all(result["status"] == "Queued" for result in expected[item.id]["results"])
    _assert_private_only(factory)


def test_test_mock_same_queued_validation_claimed_once_on_two_postgres_connections(
    factory, course, authoring, monkeypatch, interruptions,
):
    item = _seed(factory, course, authoring, status="queued", expired=False)
    engine, barrier, role, guard = factory.kw["bind"], Barrier(2), local(), Lock()
    pids, calls = [], []

    def first_boundary():
        with guard:
            calls.append("test_mock_claim_boundary")
        raise TestMockValidationBoundary

    judge = SimpleNamespace(mode="test_mock", ensure_c=first_boundary, close=lambda: None)
    monkeypatch.setattr(authoring, "make_judge", lambda: judge)

    def after_lookup(connection, cursor, statement, parameters, context, executemany):
        if (getattr(role, "worker", False) and not getattr(role, "candidate", False)
                and _validation_lookup(statement)):
            role.candidate = True
            barrier.wait(timeout=10)

    def run():
        with engine.connect() as connection:
            with sessionmaker(connection, expire_on_commit=False)() as db:
                pid = db.scalar(text("SELECT pg_backend_pid()"))
                with guard:
                    pids.append(pid)
                role.worker = True
                return _process_on_held_connection(authoring, db, item.id)

    event.listen(engine, "after_cursor_execute", after_lookup)
    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [executor.submit(run) for _ in range(2)]
            results = [future.result(timeout=20) for future in futures]
    finally:
        event.remove(engine, "after_cursor_execute", after_lookup)
    assert len(pids) == 2 and len(set(pids)) == 2
    assert results.count("test_mock_claimed") == 1, (
        f"test_mock worker_results={results!r}; interruptions={interruptions!r}"
    )
    assert results.count("test_mock_returned") == 1
    assert calls == ["test_mock_claim_boundary"]
    state = _state(factory, item)
    assert state[item.id]["status"] == "running" and state[item.id]["lease_until"] is not None
    assert state[item.id]["error_code"] is None
    assert state["draft"]["status"] == "validating"
    assert all(result["status"] == "Queued" for result in state[item.id]["results"])
    _assert_private_only(factory)
