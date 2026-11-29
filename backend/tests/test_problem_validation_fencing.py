"""Deterministic test_mock interleavings for private validation task fencing."""

from copy import deepcopy
from datetime import timedelta

import pytest
from fastapi import HTTPException

from app.adapters.judge0 import JudgeUnavailable
from app.models import ProblemDraft, ProblemValidation, now
from app.services import problem_authoring
from .problem_authoring_support import (
    FakeJudge,
    create_draft,
    db_counts,
    valid_content,
    validate_draft,
)


def _queued_test_mock(client, headers, monkeypatch):
    process = problem_authoring.process_validation
    monkeypatch.setattr(problem_authoring, "process_validation", lambda *args: None)
    teacher = headers("teacher")
    draft = create_draft(
        client, teacher, content=valid_content(), request_id="test_mock_fencing_draft"
    )
    report = validate_draft(
        client, teacher, draft, request_id="test_mock_fencing_validation"
    )
    return draft, report, process


def _snapshot(db, draft_id, report_id):
    report = db.get(ProblemValidation, report_id)
    draft = db.get(ProblemDraft, draft_id)
    return {
        "status": report.status,
        "error_code": report.error_code,
        "lease_until": (
            report.lease_until.replace(tzinfo=None).isoformat() if report.lease_until else None
        ),
        "judge_mode": report.judge_mode,
        "results": deepcopy(report.results),
        "draft_status": draft.status,
        "draft_revision": draft.revision,
        "draft_validation": draft.last_validation_id,
    }


def _recover_test_mock(factory, draft_id, report_id):
    """A second connection expires the lease and runs the real recovery path."""
    with factory() as other:
        report = other.get(ProblemValidation, report_id)
        report.lease_until = now() - timedelta(seconds=1)
        other.commit()
        problem_authoring._expire_all(other)
        other.expire_all()
        state = _snapshot(other, draft_id, report_id)
        assert state["status"] == "service_error"
        assert state["error_code"] == "validation_interrupted"
        assert state["lease_until"] is None
        return state


@pytest.mark.parametrize("scan", ["draft", "all"])
@pytest.mark.parametrize("race", ["renew", "complete", "new_report"])
def test_mock_expiry_rechecks_candidate_and_refreshes_identity_map(
    client, headers, factory, monkeypatch, scan, race
):
    draft, report, _ = _queued_test_mock(client, headers, monkeypatch)
    with factory() as db:
        old = db.get(ProblemValidation, report["id"])
        old.status = "running"
        old.lease_until = now() - timedelta(seconds=1)
        db.commit()

    expected = {}
    with factory() as db:
        cached_draft = db.get(ProblemDraft, draft["id"])
        cached_report = db.get(ProblemValidation, report["id"])
        original_scalars = db.scalars
        interleaved = False

        def after_selection(statement, *args, **kwargs):
            nonlocal interleaved
            candidates = list(original_scalars(statement, *args, **kwargs))
            if interleaved:
                return iter(candidates)
            interleaved = True
            assert [row.id for row in candidates] == [report["id"]]
            # Consume the candidate cursor before the explicit second-Session write.
            with factory() as other:
                current = other.get(ProblemValidation, report["id"])
                current_draft = other.get(ProblemDraft, draft["id"])
                if race == "renew":
                    current.lease_until = now() + timedelta(minutes=10)
                elif race == "complete":
                    current.status = "passed"
                    current.lease_until = None
                    current.results = [{"case_id": "test_mock_completed", "passed": True}]
                    current_draft.status = "validated"
                else:
                    current_draft.revision += 1
                    replacement = ProblemValidation(
                        id="test_mock_new_report",
                        draft_id=current.draft_id,
                        requested_by=current.requested_by,
                        request_id="test_mock_new_report_request",
                        request_hash=current.request_hash,
                        input_revision=current_draft.revision,
                        input_fingerprint=current.input_fingerprint,
                        runtime_fingerprint=current.runtime_fingerprint,
                        judge_mode="test_mock",
                        status="queued",
                        lease_until=now() + timedelta(minutes=10),
                        results=deepcopy(current.results),
                    )
                    other.add(replacement)
                    current_draft.last_validation_id = replacement.id
                other.commit()
                expected.update(_snapshot(other, draft["id"], report["id"]))
            return iter(candidates)

        monkeypatch.setattr(db, "scalars", after_selection)
        if scan == "draft":
            problem_authoring._expire_for_draft(db, cached_draft)
        else:
            problem_authoring._expire_all(db)
        assert interleaved
        if race == "new_report":
            expected.update(status="service_error", error_code="validation_interrupted", lease_until=None)
        # No caller-side expire/refresh: the service must refresh its cached objects.
        assert _snapshot(db, draft["id"], report["id"]) == expected
        assert cached_report.status == expected["status"]
        assert cached_draft.status == expected["draft_status"]
        assert cached_draft.last_validation_id == expected["draft_validation"]

    with factory() as db:
        assert _snapshot(db, draft["id"], report["id"]) == expected


@pytest.mark.parametrize("terminal", ["passed", "failed", "service_error", "stale"])
def test_mock_interrupted_worker_cannot_replace_terminal_report(
    client, headers, factory, monkeypatch, terminal
):
    draft, report, _ = _queued_test_mock(client, headers, monkeypatch)
    with factory() as db:
        row = db.get(ProblemValidation, report["id"])
        row.status = terminal
        row.error_code = "test_mock_terminal"
        row.lease_until = None
        row.results = [{"case_id": "test_mock_terminal", "passed": terminal == "passed"}]
        # Even a still-validating draft is not permission to rewrite a terminal report.
        db.commit()
        expected = _snapshot(db, draft["id"], report["id"])
        problem_authoring._finish_interrupted(db, report["id"], "stale", "content_changed")
        assert _snapshot(db, draft["id"], report["id"]) == expected
    with factory() as db:
        assert _snapshot(db, draft["id"], report["id"]) == expected


@pytest.mark.parametrize("finish", ["expiry", "interrupted"])
def test_mock_old_report_preserves_new_draft_identity(
    client, headers, factory, monkeypatch, finish
):
    draft, report, _ = _queued_test_mock(client, headers, monkeypatch)
    with factory() as db:
        cached_draft = db.get(ProblemDraft, draft["id"])
        row = db.get(ProblemValidation, report["id"])
        row.status = "running"
        row.lease_until = now() - timedelta(seconds=1)
        db.commit()
        with factory() as other:
            current = other.get(ProblemDraft, draft["id"])
            current.revision += 1
            current.last_validation_id = "test_mock_new_validation_identity"
            other.commit()
        if finish == "expiry":
            problem_authoring._expire_for_draft(db, cached_draft)
        else:
            problem_authoring._finish_interrupted(db, report["id"], "stale", "content_changed")
        assert cached_draft.status == "validating"
        assert cached_draft.revision == draft["revision"] + 1
        assert cached_draft.last_validation_id == "test_mock_new_validation_identity"
    with factory() as db:
        current = db.get(ProblemDraft, draft["id"])
        assert current.status == "validating"
        assert current.revision == draft["revision"] + 1
        assert current.last_validation_id == "test_mock_new_validation_identity"


@pytest.mark.parametrize("finish", ["expiry", "interrupted"])
def test_mock_current_invalid_report_releases_newer_revision(
    client, headers, factory, monkeypatch, finish
):
    draft, report, _ = _queued_test_mock(client, headers, monkeypatch)
    with factory() as db:
        row = db.get(ProblemValidation, report["id"])
        row.status = "running"
        row.lease_until = now() - timedelta(seconds=1)
        current = db.get(ProblemDraft, draft["id"])
        current.revision += 1
        db.commit()
        if finish == "expiry":
            problem_authoring._expire_for_draft(db, current)
        else:
            problem_authoring._finish_interrupted(db, report["id"], "stale", "content_changed")
        assert current.status == "draft"
        assert current.revision == draft["revision"] + 1
        assert current.last_validation_id == report["id"]


@pytest.mark.parametrize("boundary", ["make_judge", "ensure_c", "submit", "poll"])
@pytest.mark.parametrize("exit_kind", ["return", "unavailable", "unexpected", "http"])
def test_mock_recovered_validation_stops_external_calls_and_preserves_result(
    client, headers, factory, monkeypatch, boundary, exit_kind
):
    draft, report, process = _queued_test_mock(client, headers, monkeypatch)
    recovered = {}

    def interleave():
        recovered.update(_recover_test_mock(factory, draft["id"], report["id"]))
        if exit_kind == "unavailable":
            raise JudgeUnavailable("test_mock recovery during external call")
        if exit_kind == "unexpected":
            raise RuntimeError("test_mock recovery during external call")
        if exit_kind == "http":
            raise HTTPException(403, "test_mock permission change")

    class InterleavedJudge(FakeJudge):
        ensures = 0

        def ensure_c(self):
            self.ensures += 1
            if boundary == "ensure_c":
                interleave()
            return super().ensure_c()

        def submit(self, *args):
            token = super().submit(*args)
            if boundary == "submit":
                interleave()
            return token

        def poll(self, token):
            outcome = super().poll(token)
            if boundary == "poll":
                interleave()
            return outcome

    judge = InterleavedJudge()

    def make_judge():
        if boundary == "make_judge":
            interleave()
        return judge

    monkeypatch.setattr(problem_authoring, "make_judge", make_judge)
    before = db_counts(factory)
    process(factory, report["id"])
    assert recovered
    with factory() as db:
        assert _snapshot(db, draft["id"], report["id"]) == recovered
    expected_calls = 1 if boundary in {"submit", "poll"} else 0
    assert len(judge.calls) == expected_calls
    assert judge.polls == (1 if boundary == "poll" else 0)
    assert judge.ensures == (0 if boundary == "make_judge" else 1)
    # Factory exceptions happen before the worker receives the Judge instance.
    assert judge.closed is (boundary != "make_judge" or exit_kind == "return")
    assert db_counts(factory) == before


@pytest.mark.parametrize("compile_error", [False, True])
def test_mock_duplicate_process_keeps_one_claim_and_compilation_not_run(
    client, headers, factory, monkeypatch, compile_error
):
    draft, report, process = _queued_test_mock(client, headers, monkeypatch)
    makes = 0

    class ReentrantJudge(FakeJudge):
        def ensure_c(self):
            process(factory, report["id"])
            return super().ensure_c()

    judge = ReentrantJudge(outcomes=["Compilation Error"] if compile_error else None)

    def make_judge():
        nonlocal makes
        makes += 1
        return judge

    monkeypatch.setattr(problem_authoring, "make_judge", make_judge)
    before = db_counts(factory)
    process(factory, report["id"])
    process(factory, report["id"])
    with factory() as db:
        state = _snapshot(db, draft["id"], report["id"])
    assert makes == 1
    assert state["status"] == ("failed" if compile_error else "passed")
    assert state["draft_status"] == ("validation_failed" if compile_error else "validated")
    assert [item["status"] for item in state["results"]] == (
        ["Compilation Error", "Not Run", "Not Run"] if compile_error else ["Accepted"] * 3
    )
    assert len(judge.calls) == (1 if compile_error else 3)
    assert judge.polls == len(judge.calls)
    assert judge.closed
    assert db_counts(factory) == before
