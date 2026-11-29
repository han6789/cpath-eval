"""test_mock worker interleavings; isolated SQL and fake time, no external execution."""

from collections import Counter
from copy import deepcopy
from datetime import timedelta
import json

import pytest
from sqlalchemy import select

from app.adapters.llm import LLMUnavailable
from app.models import BodyGeneration, BodyJob, CourseBody, now
from app.services import course_bodies as service
from tests.test_course_bodies import (  # noqa: F401 -- isolated fixture dependency chain
    body as body, book, planning, queue,
)


def _queue_one(client, body):
    response = queue(client, body, scope="section", target_ids=[body["sections"][0]])
    assert response.status_code == 201, response.text


def _many_examples(body, monkeypatch, count):
    original = body["complete"]

    def complete(*args, **kwargs):
        receipt = original(*args, **kwargs)
        output = json.loads(receipt.text)
        block = next(item for item in output["blocks"] if item["type"] == "code")
        output["blocks"] = [item for item in output["blocks"] if item["type"] != "code"]
        output["example_tests"] = []
        for index in range(count):
            current = deepcopy(block)
            current["key"] = f"test_mock_code_{index}"
            output["blocks"].append(current)
            output["example_tests"].append(dict(block_id=current["key"], stdin="", expected_output="test_mock\n"))
        receipt.text = json.dumps(output)
        return receipt

    monkeypatch.setattr(service, "complete_with_usage", complete)


def test_test_mock_recovery_rechecks_pause_and_revision_after_course_lock(client, factory, body, monkeypatch):
    _queue_one(client, body)
    with factory() as db:
        generation = db.scalar(select(BodyGeneration))
        generation.status, generation.claim_token = "running", "test_mock_old_owner"
        generation.lease_until = now() - timedelta(seconds=1)
        generation.response = "test_mock_saved_response"
        db.get(BodyJob, generation.job_id).status = "running"
        db.commit()

    original, changed = service.curriculum.lock, []

    def lock(db, course_id):
        if not changed:
            with factory() as other:
                row = other.get(CourseBody, body["id"])
                job = other.scalar(select(BodyJob).where(BodyJob.body_id == row.id))
                job.status = "paused"
                row.revision += 7
                changed.append(row.revision)
                other.commit()
        original(db, course_id)

    monkeypatch.setattr(service.curriculum, "lock", lock)
    with factory() as db:
        service.recover(db)
    with factory() as db:
        job = db.scalar(select(BodyJob))
        assert job.status == "paused"
        assert db.get(CourseBody, body["id"]).revision == changed[0] + 1


@pytest.mark.parametrize("boundary", ["claim", "result", "failure"])
def test_test_mock_worker_refreshes_workspace_revision_after_lock_wait(
    client, factory, body, monkeypatch, boundary,
):
    _queue_one(client, body)
    phase, changed = ["claim"], []
    original_lock, original_judge = service.curriculum.lock, body["judge"]

    def lock(db, course_id):
        if phase[0] == boundary and not changed:
            with factory() as other:
                row = other.get(CourseBody, body["id"])
                row.revision += 7
                changed.append(row.revision)
                other.commit()
        original_lock(db, course_id)

    def judge(content, tests):
        checks = original_judge(content, tests)
        phase[0] = "result"
        return checks

    def fail(*args, **kwargs):
        phase[0] = "failure"
        raise LLMUnavailable("test_mock outcome unknown")

    monkeypatch.setattr(service.curriculum, "lock", lock)
    monkeypatch.setattr(service, "check_examples", judge)
    if boundary == "failure":
        monkeypatch.setattr(service, "complete_with_usage", fail)
    assert service.process_next(factory)
    assert len(changed) == 1
    with factory() as db:
        assert db.get(CourseBody, body["id"]).revision > changed[0]


def test_test_mock_long_valid_examples_renew_lease_between_calls(client, factory, body, monkeypatch):
    _many_examples(body, monkeypatch, 5)
    clock, states = [now()], []
    monkeypatch.setattr(service, "now", lambda: clock[0])
    _queue_one(client, body)

    def judge(content, tests):
        checks = []
        for test in tests:
            clock[0] += timedelta(seconds=100)
            checks.extend(body["judge"](content, [test]))
            with factory() as other:
                service.recover(other)
                states.append(other.scalar(select(BodyGeneration)).status)
        return checks

    monkeypatch.setattr(service, "check_examples", judge)
    assert service.process_next(factory)
    assert states == ["running"] * 5
    with factory() as db:
        generation = db.scalar(select(BodyGeneration))
        assert generation.status == "succeeded"
        assert len(generation.candidate["code_checks"]) == 5


@pytest.mark.parametrize("boundary", ["response", "first_example"])
def test_test_mock_lost_owner_stops_additional_code_execution(client, factory, body, monkeypatch, boundary):
    _many_examples(body, monkeypatch, 2)
    complete, calls, recovered = service.complete_with_usage, [], []

    def lose_owner():
        with factory() as other:
            generation = other.scalar(select(BodyGeneration))
            generation.status, generation.claim_token, generation.lease_until = "uncertain", None, None
            generation.error_code = "test_mock_recovered"
            other.get(BodyJob, generation.job_id).status = "needs_retry"
            other.commit()
        recovered.append(True)

    def response(*args, **kwargs):
        receipt = complete(*args, **kwargs)
        if boundary == "response":
            lose_owner()
        return receipt

    def judge(content, tests):
        checks = []
        for test in tests:
            calls.append(test["block_id"])
            checks.extend(body["judge"](content, [test]))
            if not recovered:
                lose_owner()
        return checks

    monkeypatch.setattr(service, "complete_with_usage", response)
    monkeypatch.setattr(service, "check_examples", judge)
    _queue_one(client, body)
    assert service.process_next(factory)
    assert len(calls) == (0 if boundary == "response" else 1)
    with factory() as db:
        generation = db.scalar(select(BodyGeneration))
        assert (generation.status, generation.error_code) == ("uncertain", "test_mock_recovered")


@pytest.mark.parametrize("passed", [True, False])
def test_test_mock_completed_example_checkpoints_survive_worker_restart(client, factory, body, monkeypatch, passed):
    _many_examples(body, monkeypatch, 3)
    counts, order, crash = Counter(), [], [True]

    def judge(content, tests):
        checks = []
        for test in tests:
            key = test["block_id"]
            if key not in order:
                order.append(key)
            counts[key] += 1
            if len(order) == 3 and crash[0]:
                raise RuntimeError("test_mock process interrupted during third external call")
            result = body["judge"](content, [test])[0]
            result.update(passed=passed, status="Accepted" if passed else "Wrong Answer")
            checks.append(result)
        return checks

    monkeypatch.setattr(service, "check_examples", judge)
    _queue_one(client, body)
    with pytest.raises(RuntimeError, match="test_mock process interrupted"):
        service.process_next(factory)
    with factory() as db:
        generation = db.scalar(select(BodyGeneration))
        assert generation.candidate is not None
        assert len(generation.candidate["code_checks"]) == 2
        generation.lease_until = now() - timedelta(seconds=1)
        db.commit()
    crash[0] = False
    assert service.process_next(factory)
    assert [counts[key] for key in order] == [1, 1, 2]
    assert len(body["calls"]) == 1
    with factory() as db:
        generation = db.scalar(select(BodyGeneration))
        assert generation.status == "succeeded"
        assert service.examples_pass(
            generation.candidate["content"],
            generation.candidate["example_tests"],
            generation.candidate["code_checks"],
        ) is passed


def test_test_mock_unavailable_example_stops_remaining_calls(client, factory, body, monkeypatch):
    _many_examples(body, monkeypatch, 3)
    calls = []

    def judge(content, tests):
        calls.extend(tests)
        return [dict(mode="judge0", status="unavailable", passed=False, test_mock=True)]

    monkeypatch.setattr(service, "check_examples", judge)
    _queue_one(client, body)
    assert service.process_next(factory)
    assert len(calls) == 1
    with factory() as db:
        generation = db.scalar(select(BodyGeneration))
        assert generation.status == "succeeded"
        assert len(generation.candidate["code_checks"]) == 1
        assert not service.examples_pass(
            generation.candidate["content"],
            generation.candidate["example_tests"],
            generation.candidate["code_checks"],
        )
