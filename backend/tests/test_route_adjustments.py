"""Real service chain in temporary SQL databases; network adapters are test_mock."""

import json
import pytest
from sqlalchemy import select, func
from app.config import Settings
from app.models import RouteAdjustment, LearningPath, PathItem, MasteryEvidence, Problem
from app.services import route_adjustments as adjustments
from app.adapters.llm import LLMUnavailable
from .test_path_regressions import factory as chain_factory, assess
from .test_teaching import enrolled as enrolled
from .test_goal_routes import model as goal_model, preview, confirm
from .test_tutor_contract import business_snapshot

factory = chain_factory
pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("legacy_learning")]


@pytest.fixture
def saved(client, headers, monkeypatch):
    goal_model(monkeypatch)
    h = headers()
    route = confirm(client, h, preview(client, h)).json()["data"]
    return h, route


def latest(client, h):
    response = client.get("/api/v1/teaching/adjustments", headers=h)
    assert response.status_code == 200
    return response.json()["data"]


def insert(candidate="resource:card-a", phase=1, anchor="1.2", mode="study"):
    return dict(
        kind="insert",
        candidate_id=candidate,
        phase=phase,
        before_step_key=anchor,
        mode=mode,
        reason="结合本次证据，补充针对性学习。",
    )


def adjustment_model(monkeypatch, operations=None, transform=None):
    calls = []
    monkeypatch.setattr(
        adjustments,
        "get_settings",
        lambda: Settings(llm_base_url="https://test.invalid", llm_api_key="test_mock", llm_model="test_mock"),
    )

    def complete(settings, messages, **kwargs):
        c = json.loads(messages[1]["content"])
        calls.append(c)
        value = dict(
            version="route-adjustment.v1",
            decision="adjust" if operations else "keep",
            rationale="根据本次与历史有效评测，选择最少必要调整。",
            evidence_ids=[c["trigger"]["evidence_id"]],
            operations=operations or [],
            course_citations=[],
        )
        if transform:
            value = transform(c, value)
        return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)

    monkeypatch.setattr(adjustments, "complete", complete)
    return calls


def test_evidence_outbox_runs_without_sidebar_and_keep_has_no_new_version(client, saved, factory, monkeypatch):
    h, path = saved
    calls = adjustment_model(monkeypatch)
    result = assess(client, h, factory, code="test_mock v1", passed=False)
    assert result["feedback"]["mastery_updated"]
    assert calls == []  # No LLM in grading or an API/side-panel request.
    row = latest(client, h)
    assert row["status"] == "queued"
    before = business_snapshot(factory)
    assert adjustments.process_next(factory)
    assert len(calls) == 1
    assert latest(client, h)["status"] == "unchanged"
    assert business_snapshot(factory) == before
    assert not adjustments.process_next(factory)
    assert calls[0]["current_route"]["id"] == path["id"]
    assert calls[0]["trigger"]["code"] == "test_mock v1"
    assert calls[0]["recent_assessments"][0]["mastery_evidence_id"]
    assert all(s["mastery"] is None for s in calls[0]["learner"] if not s["observations"])


def test_small_patch_auto_saves_preserving_goal_phases_completed_and_history(client, saved, factory, monkeypatch):
    h, path = saved
    reading = client.post(f"/api/v1/learning/items/{path['items'][0]['id']}/complete", headers=h)
    assert reading.status_code == 200
    assess(client, h, factory, code="test_mock accepted", passed=True)
    before = business_snapshot(factory)
    adjustment_model(monkeypatch, [insert(phase=2, anchor="2.1")])
    assert adjustments.process_next(factory)
    row = latest(client, h)
    assert row["status"] == "applied", row
    current = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert current["id"] != path["id"] and current["goals"] == path["goals"]
    assert current["planning"]["goal_text"] == path["planning"]["goal_text"]
    assert [p["title"] for p in current["planning"]["phases"]] == [p["title"] for p in path["planning"]["phases"]]
    assert [i["completed"] for i in current["items"][:2]] == [True, True]
    assert current["items"][1]["submission_id"]
    assert current["items"][0]["evidence"]["previous_item_id"] == path["items"][0]["id"]
    after = business_snapshot(factory)
    assert (
        after["scores"] == before["scores"]
        and after["states"] == before["states"]
        and after["evidence"] == before["evidence"]
    )
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(LearningPath)) == 2
        assert not db.get(LearningPath, path["id"]).active
        assert db.get(PathItem, path["items"][0]["id"]).completed
    assert client.get("/api/v1/learning/path", headers=h).json()["data"] == current
    # Continue through the real submission/evidence service using the new path.
    assess(client, h, factory, problem="problem-002", code="test_mock next task", passed=True)
    assert latest(client, h)["status"] == "queued"


def test_larger_patch_requires_student_confirmation_then_uses_same_executor(client, saved, factory, monkeypatch):
    h, path = saved
    assess(client, h, factory, code="test_mock fail", passed=False)
    adjustment_model(monkeypatch, [insert(), insert("exercise:problem-004", mode="diagnostic")])
    adjustments.process_next(factory)
    row = latest(client, h)
    assert row["status"] == "needs_confirmation", row
    assert client.get("/api/v1/learning/path", headers=h).json()["data"]["id"] == path["id"]
    url = f"/api/v1/teaching/adjustments/{row['id']}/confirm"
    assert (
        client.post(
            url, headers=headers_from(client, "student2"), json={"state_revision": row["state_revision"]}
        ).status_code
        == 404
    )
    assert client.post(url, headers=h, json={"state_revision": "0" * 64}).status_code == 409
    response = client.post(url, headers=h, json={"state_revision": row["state_revision"]})
    assert response.status_code == 200, response.text
    assert response.json()["data"]["planning"]["adjustment_mode"] == "confirmed"
    assert (
        client.post(url, headers=h, json={"state_revision": row["state_revision"]}).json()["data"]["id"]
        == response.json()["data"]["id"]
    )


def headers_from(client, name):
    from .conftest import PASSWORD

    return {
        "Authorization": "Bearer "
        + client.post("/api/v1/auth/login", json={"username": name, "password": PASSWORD}).json()["data"]["token"]
    }


@pytest.mark.parametrize("bad", ["candidate", "evidence", "completed", "json", "extra"])
def test_illegal_outputs_retain_current_path_and_grades(client, saved, factory, monkeypatch, bad):
    h, path = saved
    assess(client, h, factory, code="test_mock passed", passed=True)

    def change(c, v):
        if bad == "candidate":
            v["operations"][0]["candidate_id"] = "exercise:does-not-exist"
        if bad == "evidence":
            v["evidence_ids"] = ["another-student-evidence"]
        if bad == "completed":
            v["operations"] = [dict(kind="remove", step_key="1.2", reason="不能删除已完成任务")]
        if bad == "json":
            return "{invalid json"
        if bad == "extra":
            v["mastery"] = 1.0
        return v

    adjustment_model(monkeypatch, [insert()], change)
    before = business_snapshot(factory)
    adjustments.process_next(factory)
    assert latest(client, h)["status"] == "failed"
    assert business_snapshot(factory) == before


def test_new_evidence_supersedes_pending_and_repeated_code_does_not_enqueue(client, saved, factory, monkeypatch):
    h, path = saved
    assess(client, h, factory, code="test_mock same", passed=False)
    first = latest(client, h)
    assess(client, h, factory, code="test_mock same", passed=False)
    assert latest(client, h)["id"] == first["id"]
    assess(client, h, factory, code="test_mock distinct", passed=False)
    second = latest(client, h)
    assert second["id"] != first["id"]
    with factory() as db:
        assert db.get(RouteAdjustment, first["id"]).status == "superseded"
        assert db.scalar(select(func.count()).select_from(RouteAdjustment)) == 2
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 2
    calls = adjustment_model(monkeypatch)
    adjustments.process_next(factory)
    assert len(calls) == 1


def test_provider_failure_keeps_route_and_valid_evidence(client, saved, factory, monkeypatch):
    h, path = saved
    assess(client, h, factory, code="test_mock failure", passed=False)
    adjustment_model(monkeypatch)

    def unavailable(*a, **kw):
        raise LLMUnavailable("test_mock auth/timeout")

    monkeypatch.setattr(adjustments, "complete", unavailable)
    before = business_snapshot(factory)
    adjustments.process_next(factory)
    row = latest(client, h)
    assert row["status"] == "failed" and row["error_code"] == "model_unavailable"
    assert row["message"] and business_snapshot(factory) == before


def test_new_evidence_during_model_call_cannot_apply_stale_patch(client, saved, factory, monkeypatch):
    h, path = saved
    assess(client, h, factory, code="test_mock first", passed=False)

    def change(c, v):
        assess(client, h, factory, code="test_mock later", passed=False)
        return v

    adjustment_model(monkeypatch, [insert()], change)
    adjustments.process_next(factory)
    with factory() as db:
        rows = list(db.scalars(select(RouteAdjustment).order_by(RouteAdjustment.created_at)))
        assert rows[0].status == "stale" and rows[1].status == "queued"
        assert db.get(LearningPath, path["id"]).active
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 2


def test_noop_order_and_reason_change_does_not_create_version(client, saved, factory, monkeypatch):
    h, path = saved
    assess(client, h, factory, code="test_mock fail", passed=False)
    adjustment_model(
        monkeypatch, [dict(kind="move", step_key="1.1", phase=1, before_step_key="1.2", reason="只是解释变化")]
    )
    adjustments.process_next(factory)
    assert latest(client, h)["status"] == "unchanged"
    assert client.get("/api/v1/learning/path", headers=h).json()["data"]["id"] == path["id"]


def test_challenge_not_filtered_by_posterior_and_gate_still_holds(client, saved, factory, monkeypatch):
    h, path = saved
    with factory() as db:
        db.get(Problem, "problem-004").difficulty = 5
        db.commit()
    assess(client, h, factory, code="test_mock fail", passed=False)
    calls = adjustment_model(monkeypatch, [insert("exercise:problem-004", mode="challenge")])
    adjustments.process_next(factory)
    assert latest(client, h)["status"] == "applied"
    assert any(c["id"] == "exercise:problem-004" and c["difficulty"] == 5 for c in calls[0]["candidates"])
    assert (
        client.post(
            "/api/v1/submissions", headers=h, json={"problem_id": "problem-002", "code": "int main(){}"}
        ).status_code
        == 409
    )


def test_pending_confirmation_stales_on_reading_and_can_be_dismissed(client, saved, factory, monkeypatch):
    h, path = saved
    assess(client, h, factory, code="test_mock fail", passed=False)
    adjustment_model(monkeypatch, [insert(), insert("exercise:problem-004", mode="diagnostic")])
    adjustments.process_next(factory)
    row = latest(client, h)
    assert row["status"] == "needs_confirmation"
    client.post(f"/api/v1/learning/items/{path['items'][0]['id']}/complete", headers=h)
    assert latest(client, h)["status"] == "stale"
    assert (
        client.post(
            f"/api/v1/teaching/adjustments/{row['id']}/confirm",
            headers=h,
            json={"state_revision": row["state_revision"]},
        ).status_code
        == 409
    )


def test_hidden_cases_do_not_enter_adjustment_context(client, saved, factory, monkeypatch):
    from app.models import TestCase as Case, TestResult as Result

    h, path = saved
    assess(client, h, factory, code="test_mock public", passed=False)
    with factory() as db:
        for t in db.scalars(select(Case).where(Case.hidden.is_(True))):
            t.stdin = "HIDDEN-SECRET"
            t.expected_output = "HIDDEN-SECRET"
        for r in db.scalars(select(Result).join(Case).where(Case.hidden.is_(True))):
            r.stdout = "HIDDEN-SECRET"
            r.compile_output = "HIDDEN-SECRET"
        db.commit()
    calls = adjustment_model(monkeypatch)
    adjustments.process_next(factory)
    assert "HIDDEN-SECRET" not in json.dumps(calls, ensure_ascii=False)


def test_proven_redundant_task_removal_is_small_but_unproven_removal_requires_consent(
    client, saved, factory, monkeypatch
):
    h, path = saved
    assess(client, h, factory, code="test_mock accepted", passed=True)
    adjustment_model(monkeypatch, [dict(kind="remove", step_key="1.1", reason="基础已有有效通过证据，减少重复阅读")])
    adjustments.process_next(factory)
    assert latest(client, h)["status"] == "applied"
    assess(client, h, factory, code="test_mock new code", passed=False)
    adjustment_model(
        monkeypatch, [dict(kind="remove", step_key="2.2", reason="较大策略改变，不应自动删除尚未掌握的目标练习")]
    )
    adjustments.process_next(factory)
    row = latest(client, h)
    assert row["status"] == "needs_confirmation"
    old_path = client.get("/api/v1/learning/path", headers=h).json()["data"]["id"]
    assert client.post(f"/api/v1/teaching/adjustments/{row['id']}/dismiss", headers=h).status_code == 200
    assert latest(client, h)["status"] == "rejected"
    assert client.get("/api/v1/learning/path", headers=h).json()["data"]["id"] == old_path


def test_failure_retry_is_explicit_preserves_failure_history_and_deduplicates(client, saved, factory, monkeypatch):
    h, path = saved
    assess(client, h, factory, code="test_mock retry", passed=False)
    adjustment_model(monkeypatch, transform=lambda c, v: "not JSON")
    adjustments.process_next(factory)
    row = latest(client, h)
    assert row["status"] == "failed"
    assert client.post(f"/api/v1/teaching/adjustments/{row['id']}/retry", headers=h).status_code == 202
    adjustment_model(monkeypatch)
    adjustments.process_next(factory)
    assert latest(client, h)["status"] == "unchanged"
    with factory() as db:
        assert len(db.get(RouteAdjustment, row["id"]).attempts) == 1
        assert db.scalar(select(func.count()).select_from(RouteAdjustment)) == 1


def test_worker_interruption_keeps_current_path_and_records_failure(client, saved, factory, monkeypatch):
    from datetime import timedelta
    from app.models import now

    h, path = saved
    assess(client, h, factory, code="test_mock interruption", passed=False)
    row = latest(client, h)
    with factory() as db:
        event = db.get(RouteAdjustment, row["id"])
        event.status = "processing"
        event.updated_at = now() - timedelta(minutes=6)
        db.commit()
    assert not adjustments.process_next(factory)
    assert latest(client, h)["error_code"] == "interrupted"
    assert client.get("/api/v1/learning/path", headers=h).json()["data"]["id"] == path["id"]


def test_reading_does_not_enqueue_and_teacher_revoked_permission_blocks_model(client, saved, factory, monkeypatch):
    from app.models import Enrollment
    from sqlalchemy import delete

    h, path = saved
    assert client.post(f"/api/v1/learning/items/{path['items'][0]['id']}/complete", headers=h).status_code == 200
    assert latest(client, h) is None
    assess(client, h, factory, code="test_mock permission", passed=False)
    with factory() as db:
        db.execute(delete(Enrollment).where(Enrollment.user_id == "student"))
        db.commit()
    calls = adjustment_model(monkeypatch)
    adjustments.process_next(factory)
    assert latest(client, h)["status"] == "stale" and calls == []


def test_automatic_execution_can_be_disabled_by_risk_policy(client, saved, factory, monkeypatch):
    from app.algorithms.adjustment_policy import AdjustmentPolicy

    h, path = saved
    assess(client, h, factory, code="test_mock policy", passed=False)
    adjustment_model(monkeypatch, [insert()])
    monkeypatch.setattr(
        adjustments,
        "get_settings",
        lambda: Settings(
            llm_base_url="https://test.invalid",
            llm_api_key="test_mock",
            llm_model="test_mock",
            adjustment_policy=AdjustmentPolicy(auto_max_operations=0),
        ),
    )
    adjustments.process_next(factory)
    assert latest(client, h)["status"] == "needs_confirmation"


def test_completed_reading_can_be_reviewed_without_losing_completion(client, saved, factory, monkeypatch):
    h, path = saved
    client.post(f"/api/v1/learning/items/{path['items'][0]['id']}/complete", headers=h)
    assess(client, h, factory, code="test_mock review", passed=False)
    adjustment_model(monkeypatch, [insert("knowledge:a")])
    adjustments.process_next(factory)
    assert latest(client, h)["status"] == "applied"
    current = client.get("/api/v1/learning/path", headers=h).json()["data"]
    reads = [i for i in current["items"] if i["evidence"]["candidate_id"] == "knowledge:a"]
    assert len(reads) == 2 and [r["completed"] for r in reads] == [True, False]


def test_equivalent_remove_reinsert_does_not_create_identical_version(client, saved, factory, monkeypatch):
    h, path = saved
    assess(client, h, factory, code="test_mock unchanged structure", passed=False)
    operations = [dict(kind="remove", step_key="1.1", reason="只更换说明"), insert("knowledge:a", anchor="1.2")]
    adjustment_model(monkeypatch, operations)
    adjustments.process_next(factory)
    assert latest(client, h)["status"] == "unchanged"
    assert client.get("/api/v1/learning/path", headers=h).json()["data"]["id"] == path["id"]


def test_project_workload_change_needs_confirmation_even_with_legal_prerequisites(client, saved, factory, monkeypatch):
    h, path = saved
    assess(client, h, factory, code="test_mock project prerequisites passed", passed=True)
    adjustment_model(monkeypatch, [insert("project:project-001", phase=2, anchor="2.1", mode="project")])
    adjustments.process_next(factory)
    row = latest(client, h)
    assert row["status"] == "needs_confirmation", row
    assert client.get("/api/v1/learning/path", headers=h).json()["data"]["id"] == path["id"]
