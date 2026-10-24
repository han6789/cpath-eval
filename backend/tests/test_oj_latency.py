"""Latency instrumentation tests use real clocks and isolated test_mock jobs, never external services."""

import json

import httpx
import pytest
from sqlalchemy import event, func, select

from app.adapters.judge0 import Judge0, JudgeUnavailable
from app.config import Settings
from app.models import MasteryEvidence, Submission, TestCase as Case, TestResult as Result
from app.services.judging import process_one, submission_public
from .test_api import TestJudge, submit


@pytest.mark.parametrize("window", [1, 3])
def test_pipeline_overlaps_only_bounded_official_tests_and_keeps_results_durable(
    client, headers, factory, monkeypatch, window, caplog
):
    monkeypatch.setenv("JUDGE0_INFLIGHT_TESTS", str(window))
    h = headers()
    id = submit(client, h, code="PRIVATE_SOURCE_SENTINEL")
    with factory() as db:
        total = db.scalar(select(func.count()).select_from(Case).where(Case.problem_id == "problem-001"))
        public_total = db.scalar(
            select(func.count()).select_from(Case).where(Case.problem_id == "problem-001", Case.hidden.is_(False))
        )
        for case in db.scalars(select(Case).where(Case.problem_id == "problem-001", Case.hidden.is_(True))):
            case.stdin, case.expected_output = "PRIVATE_HIDDEN_INPUT", "PRIVATE_HIDDEN_OUTPUT"
        db.commit()

    class Scheduled(TestJudge):
        def __init__(self):
            super().__init__()
            self.pending = 0
            self.highest = 0
            self.finished = 0

        def submit(self, *args):
            self.pending += 1
            self.highest = max(self.highest, self.pending)
            return super().submit(*args)

        def poll(self, token):
            with factory() as db:
                durable = list(db.scalars(select(Result).where(Result.submission_id == id)))
                assert len(durable) == len(self.calls)  # Every token committed before remote wait.
                assert len(self.calls) - self.finished <= window
            if self.finished == 0:
                assert len(self.calls) == min(window, total)
            self.finished += 1
            self.pending -= 1
            return super().poll(token)

    judge = Scheduled()
    with caplog.at_level("INFO", logger="cpatheval.oj_timing"):
        assert process_one(factory, judge)
    assert len(judge.calls) == judge.finished == total and judge.highest == min(window, total)
    response = client.get(f"/api/v1/submissions/{id}", headers=h)
    assert "oj_api;dur=" in response.headers["Server-Timing"]
    data = response.json()["data"]
    assert data["status"] == "accepted" and data["score"] == 100
    assert data["progress"] == {"completed": public_total, "total": public_total}
    assert "timing" not in data["feedback"]
    logs = [json.loads(r.message) for r in caplog.records if r.name == "cpatheval.oj_timing"]
    final = next(r for r in logs if r["event"] == "worker_finished")
    assert final["final_commit_ms"] >= 0 and final["worker_total_ms"] >= final["judge_pipeline_ms"]
    assert all(
        secret not in caplog.text
        for secret in ["PRIVATE_SOURCE_SENTINEL", "PRIVATE_HIDDEN_INPUT", "PRIVATE_HIDDEN_OUTPUT"]
    )
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 1
        s = db.get(Submission, id)
        assert "timing" not in s.feedback
        statements = []

        def count(conn, cursor, statement, parameters, context, many):
            if statement.lstrip().upper().startswith("SELECT"):
                statements.append(statement)

        event.listen(db.bind, "before_cursor_execute", count)
        try:
            public = submission_public(db, s)
        finally:
            event.remove(db.bind, "before_cursor_execute", count)
        assert len(statements) == 2  # Joined results + COUNT; independent of testcase count.
        assert all("stdin" not in row and "stdout" not in row for row in public["tests"] if row["hidden"])


def test_remote_metrics_distinguish_http_sleep_cpu_and_unknown_compilation():
    def handle(request):
        if not handle.called:
            handle.called = True
            return httpx.Response(200, json={"status": {"id": 1, "description": "In Queue"}})
        return httpx.Response(
            200,
            json={
                "status": {"id": 3, "description": "Accepted"},
                "time": "0.004",
                "wall_time": "0.007",
                "created_at": "2026-10-23T00:00:00Z",
                "finished_at": "2026-10-23T00:00:02Z",
            },
        )

    handle.called = False
    judge = Judge0(
        Settings(judge0_url="https://judge.test", judge0_poll_interval=0),
        httpx.Client(transport=httpx.MockTransport(handle)),
    )
    try:
        judge.poll("TEST_MOCK_PRIVATE_TOKEN")
        metrics = judge.metrics
        assert metrics["poll_calls"] == 2 and metrics["queued_observations"] == 1
        assert metrics["reported_cpu_ms_sum"] == 4 and metrics["reported_wall_ms_sum"] == 7
        assert metrics["remote_turnaround_ms_sum"] == 2000 and metrics["remote_turnaround_samples"] == 1
        assert "compile_ms" not in metrics and metrics["poll_http_ms"] >= 0
        judge.reset_metrics()
        assert judge.metrics["remote_turnaround_ms_sum"] is None and judge.metrics["reported_cpu_ms_sum"] is None
    finally:
        judge.close()


def test_pipeline_failure_never_publishes_partial_score_or_mastery(client, headers, factory, caplog):
    id = submit(client, headers())

    class Failed(TestJudge):
        def poll(self, token):
            raise JudgeUnavailable("test_mock timeout")

    with caplog.at_level("INFO", logger="cpatheval.oj_timing"):
        process_one(factory, Failed())
    with factory() as db:
        assert db.get(Submission, id).status == "service_error"
        assert db.get(Submission, id).score is None
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
    final = next(
        json.loads(r.message)
        for r in caplog.records
        if r.name == "cpatheval.oj_timing" and '"worker_finished"' in r.message
    )
    assert final["status"] == "service_error" and final["judge_pipeline_ms"] >= 0
