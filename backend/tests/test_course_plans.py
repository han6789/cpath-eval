"""test_mock: SQL-backed outline workflow; providers and databases are isolated."""

from copy import deepcopy
from datetime import timedelta
import json

from fastapi import HTTPException
import pytest

from app.adapters.llm import CompletionReceipt, LLMUnavailable
from app.course_plan_contract import GeneratePlan
from app.models import BookAnalysis, CoursePlan, CoursePlanCall, DocumentChunk, now
from app.services import course_plans as service
from tests.test_book_analysis import book, create, drain, formal_counts  # noqa: F401 -- reuse isolated source fixture


@pytest.fixture
def planning(client, factory, book, monkeypatch):  # noqa: F811 -- imported pytest fixture
    source = create(client, book)
    drain(factory)
    source = client.get(f"/api/v1/teacher/book-analyses/{source['id']}", headers=book["teacher"]).json()["data"]
    response = client.post(
        f"/api/v1/teacher/book-analyses/{source['id']}/review",
        headers=book["teacher"],
        json=dict(revision=source["revision"], reason="test_mock verified", approve_pending=True),
    )
    assert response.status_code == 200, response.text
    provider_calls = []

    def complete(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        provider_calls.append(context)
        aliases = {n["name"]: n["id"] for n in context["knowledge"]}
        output = dict(
            version="course-outline.v1",
            title="C语言基础",
            objectives=["解释变量和输入"],
            chapters=[
                dict(
                    id="c1",
                    title="变量与输入",
                    rationale="先定义再使用",
                    sections=[
                        dict(id="s1", title="变量定义", objectives=["声明变量"], knowledge_ids=[aliases["Variables"]]),
                        dict(id="s2", title="输入操作", objectives=["执行输入"], knowledge_ids=[aliases["Input"]]),
                    ],
                )
            ],
            unassigned=[],
        )
        return CompletionReceipt(
            json.dumps(output), dict(prompt_tokens=100, completion_tokens=50), "test_mock", "test_mock-call"
        )

    monkeypatch.setattr(service, "complete_with_usage", complete)
    return dict(source=source["id"], teacher=book["teacher"], calls=provider_calls, complete=complete)


def generate(client, planning, **changes):
    return client.post(
        f"/api/v1/teacher/book-analyses/{planning['source']}/course-plans",
        headers=planning["teacher"],
        json={"request_id": "test_mock-plan", **changes},
    )


def get(client, planning, id):
    response = client.get(f"/api/v1/teacher/course-plans/{id}", headers=planning["teacher"])
    assert response.status_code == 200
    return response.json()["data"]


def ready(client, planning, factory):
    response = generate(client, planning)
    assert response.status_code == 201, response.text
    row = response.json()["data"]
    assert service.process_next(factory)
    return get(client, planning, row["id"])


def save(client, planning, row, outline=None, **changes):
    return client.put(
        f"/api/v1/teacher/course-plans/{row['id']}",
        headers=planning["teacher"],
        json=dict(revision=row["revision"], outline=outline or row["outline"], **changes),
    )


def confirm(client, planning, row, **changes):
    return client.post(
        f"/api/v1/teacher/course-plans/{row['id']}/confirm",
        headers=planning["teacher"],
        json={
            "revision": row["revision"],
            "reason": "test_mock reviewed outline",
            "acknowledge_warnings": True,
            **changes,
        },
    )


def test_reviewed_source_generate_save_confirm_export_without_publication(client, factory, planning):
    before = formal_counts(factory)
    row = ready(client, planning, factory)
    assert row["status"] == "draft" and row["diagnostics"]["coverage"] == 1
    assert not row["diagnostics"]["errors"] and row["usage"]["call_count"] == 1
    assert not service.process_next(factory) and len(planning["calls"]) == 1
    assert generate(client, planning).json()["data"]["id"] == row["id"]
    assert (
        client.get(f"/api/v1/teacher/course-plans/{row['id']}/export", headers=planning["teacher"]).status_code == 409
    )
    outline = deepcopy(row["outline"])
    outline["chapters"][0]["sections"][0]["title"] = "教师修订的变量"
    row = save(client, planning, row, outline).json()["data"]
    assert row["teacher_edits"] == 1
    assert get(client, planning, row["id"])["outline"] == outline
    row = confirm(client, planning, row).json()["data"]
    assert row["status"] == "confirmed" and save(client, planning, row).status_code == 409
    response = client.get(f"/api/v1/teacher/course-plans/{row['id']}/export", headers=planning["teacher"])
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["version"] == "course-plan.v1" and len(data["sections"]) == 2
    assert data["curriculum"]["version"] == "course-ontology.v2"
    assert data["curriculum"]["lessons"] == []
    assert all(n["sources"] for s in data["sections"] for n in s["knowledge"])
    assert formal_counts(factory) == before


def test_regeneration_and_stale_writes_never_overwrite_teacher_edits(client, factory, planning):
    row = ready(client, planning, factory)
    old_revision = row["revision"]
    outline = deepcopy(row["outline"])
    outline["title"] = "教师的课程"
    modified = save(client, planning, row, outline).json()["data"]
    assert save(client, planning, row).status_code == 409
    bad = dict(request_id="test_mock-new", parent_plan_id=row["id"], parent_revision=old_revision)
    assert generate(client, planning, **bad).status_code == 409
    response = generate(
        client, planning, request_id="test_mock-child", parent_plan_id=row["id"], parent_revision=modified["revision"]
    )
    assert response.status_code == 201
    child = response.json()["data"]
    assert child["id"] != row["id"] and child["parent_plan_id"] == row["id"]
    assert generate(client, planning, request_id="test_mock-active").status_code == 409
    service.process_next(factory)
    assert get(client, planning, row["id"])["outline"] == outline
    assert len(planning["calls"]) == 2
    assert planning["calls"][1]["previous_proposal"]["title"] == "教师的课程"
    assert "validation_feedback" in planning["calls"][1]


@pytest.mark.parametrize(
    "bad,code",
    [
        ("missing", "missing_knowledge"),
        ("duplicate", "duplicate_knowledge"),
        ("order", "prerequisite_order"),
        ("empty", "empty_chapter"),
    ],
)
def test_diagnostics_block_confirmation_without_silent_repair(client, factory, planning, bad, code):
    row = ready(client, planning, factory)
    outline = deepcopy(row["outline"])
    sections = outline["chapters"][0]["sections"]
    if bad == "missing":
        sections[1]["knowledge_ids"] = []
    elif bad == "duplicate":
        sections[1]["knowledge_ids"].extend(sections[0]["knowledge_ids"])
    elif bad == "order":
        sections.reverse()
    else:
        outline["chapters"].append(dict(id="test_mock-empty", title="空章", sections=[], rationale=""))
    response = save(client, planning, row, outline)
    assert response.status_code == 200, response.text
    row = response.json()["data"]
    assert code in [i["code"] for i in row["diagnostics"]["errors"]]
    assert confirm(client, planning, row).status_code == 422
    assert row["outline"] == outline


def test_similar_relations_do_not_impose_prerequisite_and_exclusions_need_ack(client, factory, planning):
    row = ready(client, planning, factory)
    with factory() as db:
        record = db.get(CoursePlan, row["id"])
        source = deepcopy(record.snapshot["source"])
    source["relations"][0]["kind"] = "SIMILAR_TO"
    outline = deepcopy(row["outline"])
    outline["chapters"][0]["sections"].reverse()
    assert not service.inspect_outline(outline, source)["errors"]
    # Exclude a dependent, never its necessary prerequisite while retaining dependent.
    outline = deepcopy(row["outline"])
    excluded = outline["chapters"][0]["sections"].pop()["knowledge_ids"][0]
    outline["unassigned"] = [dict(knowledge_id=excluded, reason="test_mock留作选修")]
    row = save(client, planning, row, outline).json()["data"]
    assert confirm(client, planning, row).status_code == 422
    assert confirm(client, planning, row, acknowledge_unassigned=True).status_code == 200


def test_foreign_ids_permissions_source_changes_and_idempotency(client, factory, planning, headers):
    row = ready(client, planning, factory)
    outline = deepcopy(row["outline"])
    outline["chapters"][0]["sections"][0]["knowledge_ids"] = ["foreign"]
    assert save(client, planning, row, outline).status_code == 422
    assert generate(client, planning, model="changed").status_code == 409
    assert client.get(f"/api/v1/teacher/course-plans/{row['id']}", headers=headers("student")).status_code == 403
    with factory() as db:
        record = db.get(CoursePlan, row["id"])
        chunk = db.get(DocumentChunk, record.snapshot["source"]["documents"][0]["chunks"][0]["id"])
        chunk.content += "changed"
        db.commit()
    assert save(client, planning, row).status_code == 409


def test_unreviewed_workspace_cannot_generate(client, factory, planning):
    with factory() as db:
        db.get(BookAnalysis, planning["source"]).status = "awaiting_review"
        db.commit()
    assert generate(client, planning).status_code == 409


@pytest.mark.parametrize("checkpoint", [False, True])
def test_restart_checkpoint_reuse_or_unknown_reservation(client, factory, planning, checkpoint):
    response = generate(client, planning)
    row = response.json()["data"]
    with factory() as db:
        record = db.get(CoursePlan, row["id"])
        value, _ = service.messages(record)
        receipt = planning["complete"](None, value)
        db.add(
            CoursePlanCall(
                plan_id=record.id,
                status="response_saved" if checkpoint else "running",
                request_hash="test_mock",
                model="test_mock",
                reserved_cny=0.4,
                response=receipt.text if checkpoint else None,
            )
        )
        record.status, record.claim_token, record.lease_until = "running", "test_mock", now() - timedelta(seconds=1)
        db.commit()
    service.process_next(factory)
    restored = get(client, planning, row["id"])
    assert len(planning["calls"]) == 1  # manually saved receipt only; no recovery provider call
    if checkpoint:
        assert restored["status"] == "draft"
    else:
        assert restored["status"] == "uncertain" and restored["usage"]["cumulative_estimate_cny"] == 0.4
        assert generate(client, planning, request_id="test_mock-unknown").status_code == 409
        assert generate(client, planning, request_id="test_mock-ack", acknowledge_uncertain=True).status_code == 201


def test_concurrent_worker_claim_does_not_repeat_provider(client, factory, planning, monkeypatch):
    original = planning["complete"]

    def complete(*args, **kwargs):
        assert not service.process_next(factory)
        return original(*args, **kwargs)

    monkeypatch.setattr(service, "complete_with_usage", complete)
    row = ready(client, planning, factory)
    assert row["status"] == "draft" and len(planning["calls"]) == 1


@pytest.mark.parametrize("failure", ["schema", "foreign", "provider"])
def test_failed_calls_preserve_usage_and_original_source(client, factory, planning, monkeypatch, failure):
    original = planning["complete"]

    def complete(*args, **kwargs):
        receipt = original(*args, **kwargs)
        if failure == "provider":
            error = LLMUnavailable("test_mock")
            error.receipt = receipt
            raise error
        receipt.text = "{}" if failure == "schema" else receipt.text.replace('"k1"', '"foreign"')
        return receipt

    monkeypatch.setattr(service, "complete_with_usage", complete)
    row = ready(client, planning, factory)
    assert row["status"] == "failed" and row["outline"] is None
    assert row["usage"]["calls"][0]["usage_status"] == "reported"
    assert row["usage"]["cumulative_estimate_cny"] > 0
    assert not service.process_next(factory)


def test_cumulative_budget_rejects_before_model_call(client, factory, planning):
    with factory() as db:
        # Public request accepts explicit rates; exaggerated pricing must stop at preflight.
        from app.models import User

        user = db.get(User, "teacher")
        with pytest.raises(HTTPException) as error:
            service.create(
                db,
                user,
                planning["source"],
                GeneratePlan(
                    request_id="test_mock-expensive",
                    pricing=dict(input_per_million_cny=10000.0, output_per_million_cny=10000.0),
                ),
            )
        assert error.value.status_code == 422
    assert planning["calls"] == []


def test_warning_confirmation_requires_explicit_teacher_ack(client, factory, planning):
    row = ready(client, planning, factory)
    assert row["diagnostics"]["warnings"]
    assert confirm(client, planning, row, acknowledge_warnings=False).status_code == 422
    assert confirm(client, planning, row).status_code == 200


def test_unknown_network_outcome_requires_ack_and_keeps_reservation(client, factory, planning, monkeypatch):
    def unknown(*args, **kwargs):
        raise LLMUnavailable("test_mock timeout without usage")

    monkeypatch.setattr(service, "complete_with_usage", unknown)
    row = ready(client, planning, factory)
    assert row["status"] == "uncertain" and row["usage"]["cumulative_estimate_cny"] > 0
    assert row["usage"]["calls"][0]["usage_status"] == "unknown"
    assert generate(client, planning, request_id="test_mock-network-retry").status_code == 409


def test_source_changed_during_provider_call_never_adopts_outline(client, factory, planning, monkeypatch):
    original = planning["complete"]

    def changed(*args, **kwargs):
        receipt = original(*args, **kwargs)
        with factory() as db:
            row = db.get(CoursePlan, db.query(CoursePlan.id).scalar())
            cid = row.snapshot["source"]["documents"][0]["chunks"][0]["id"]
            db.get(DocumentChunk, cid).content += "test_mock changed during HTTP"
            db.commit()
        return receipt

    monkeypatch.setattr(service, "complete_with_usage", changed)
    row = ready(client, planning, factory)
    assert row["status"] == "failed" and row["error_code"] == "source_changed"
    assert row["outline"] is None and row["usage"]["calls"][0]["usage_status"] == "reported"
