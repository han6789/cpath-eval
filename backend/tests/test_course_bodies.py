"""test_mock model/Judge0; real transactions over isolated temporary databases."""

from copy import deepcopy
from datetime import timedelta
import json

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.adapters.llm import CompletionReceipt, LLMUnavailable
from app.models import BodyGeneration, BodySection, CourseBody, DocumentChunk, now
from app.services import course_bodies as service
from app.services.course_bodies import check_examples
from tests.test_book_analysis import book, formal_counts  # noqa: F401 -- imported isolated fixture
from tests.test_course_plans import planning, ready, confirm  # noqa: F401 -- imported isolated fixture


@pytest.fixture
def body(client, factory, planning, monkeypatch):  # noqa: F811 -- fixture imported above
    plan = ready(client, planning, factory)
    plan = confirm(client, planning, plan).json()["data"]
    response = client.post(f"/api/v1/teacher/course-plans/{plan['id']}/body", headers=planning["teacher"], json={})
    assert response.status_code == 201, response.text
    workspace = response.json()["data"]
    calls = []

    def complete(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        calls.append(context)

        def text(value, origin="ai_supplement"):
            return dict(text=value, origin=origin, citation_ids=["q1"] if origin == "textbook_based" else [], note="")

        blocks = [
            dict(key="obj", type="objective", body=text("test_mock objective")),
            dict(
                key="exp",
                type="explanation",
                body=text(
                    "test_mock explanation " + " ".join(k["name"] for k in context["knowledge"]), "textbook_based"
                ),
            ),
            dict(
                key="code",
                type="code",
                language="c",
                code=text('#include <stdio.h>\nint main(void){puts("test_mock"); return 0;}'),
                explanation=text("test_mock output"),
            ),
            dict(key="pit", type="pitfall", mistake=text("test_mock mistake"), correction=text("test_mock correction")),
            dict(
                key="quiz",
                type="check",
                mode="open_response",
                prompt=text("test_mock question"),
                teacher_notes="test_mock teacher-only answer",
            ),
        ]
        output = dict(
            title=context["section"]["title"],
            knowledge_ids=[k["id"] for k in context["knowledge"]],
            blocks=blocks,
            relation_refs=[],
            warnings=[],
            coverage=[dict(knowledge_id=k["id"], block_keys=["exp"]) for k in context["knowledge"]],
            example_tests=[dict(block_id="code", stdin="", expected_output="test_mock\n")],
        )
        return CompletionReceipt(
            json.dumps(output), dict(prompt_tokens=100, completion_tokens=80), "test_mock", "test_mock-call"
        )

    def judge(content, tests):
        return [
            dict(
                run_id="test_mock-" + t["block_id"],
                mode="judge0",
                passed=True,
                status="Accepted",
                fingerprint=service.test_fingerprint(content, t),
                test_mock=True,
            )
            for t in tests
        ]

    monkeypatch.setattr(service, "complete_with_usage", complete)
    monkeypatch.setattr(service, "check_examples", judge)
    return dict(
        id=workspace["id"],
        plan=plan["id"],
        teacher=planning["teacher"],
        sections=[s["section_id"] for s in workspace["sections"]],
        calls=calls,
        complete=complete,
        judge=judge,
    )


def read(client, body):
    response = client.get("/api/v1/teacher/course-bodies/" + body["id"], headers=body["teacher"])
    assert response.status_code == 200, response.text
    return response.json()["data"]


def queue(client, body, **changes):
    return client.post(
        f"/api/v1/teacher/course-bodies/{body['id']}/jobs",
        headers=body["teacher"],
        json={"request_id": "test_mock-course", "scope": "course", **changes},
    )


def drain(factory):
    for _ in range(10):
        if not service.process_next(factory):
            return
    raise AssertionError("test_mock queue did not settle")


def detail(client, body, sid=None):
    return client.get(
        f"/api/v1/teacher/course-bodies/{body['id']}/sections/{sid or body['sections'][0]}", headers=body["teacher"]
    ).json()["data"]


def adopt(client, body, item):
    g = next(g for g in reversed(item["generations"]) if g["status"] == "succeeded")
    response = client.post(
        f"/api/v1/teacher/course-bodies/{body['id']}/sections/{item['section_id']}/adopt",
        headers=body["teacher"],
        json=dict(revision=item["revision"], generation_id=g["id"], reason="test_mock explicit adoption"),
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


def review(client, body, **changes):
    row = read(client, body)
    return client.post(
        f"/api/v1/teacher/course-bodies/{body['id']}/review",
        headers=body["teacher"],
        json={
            "revision": row["revision"],
            "reason": "test_mock reviewed all",
            "adopt_unedited": True,
            "acknowledge_duplicates": True,
            **changes,
        },
    )


def test_whole_course_queue_skip_completed_review_projection_and_no_publication(client, factory, body, headers):
    before = formal_counts(factory)
    assert queue(client, body).status_code == 201
    drain(factory)
    row = read(client, body)
    assert row["progress"] == dict(total=2, generated=2, active=0, verified=2)
    assert row["usage"]["call_count"] == 2 and len(body["calls"]) == 2
    assert queue(client, body).status_code == 201
    assert (
        queue(client, body, request_id="test_mock-skip").json()["data"]["jobs"][0]["selection"]["skipped"]
        == body["sections"]
    )
    assert not service.process_next(factory)
    item = adopt(client, body, detail(client, body))
    preview = client.get(
        f"/api/v1/teacher/course-bodies/{body['id']}/sections/{item['section_id']}/preview", headers=body["teacher"]
    )
    assert preview.status_code == 200 and "teacher-only answer" not in preview.text
    assert "teacher_notes" not in preview.text and "expected_output" not in preview.text
    assert review(client, body).status_code == 200
    assert queue(client, body, request_id="test_mock-frozen").status_code == 409
    response = client.get(f"/api/v1/teacher/course-bodies/{body['id']}/export", headers=body["teacher"])
    assert response.status_code == 200 and len(response.json()["data"]["lessons"]) == 2
    assert client.get(f"/api/v1/teacher/course-bodies/{body['id']}", headers=headers("student")).status_code == 403
    assert formal_counts(factory) == before


def test_text_only_course_preserves_grounding_and_skips_judge0(client, factory, body, monkeypatch):
    assert all(s["has_code"] is None for s in read(client, body)["sections"])
    original = body["complete"]
    # Restore execution dispatch replaced by the fixture; any Judge0 use must fail.
    def forbidden_judge(*args, **kwargs):
        raise AssertionError("A text-only lesson must not initialize Judge0")

    monkeypatch.setattr(service, "check_examples", check_examples)
    monkeypatch.setattr(service, "Judge0", forbidden_judge)

    def complete(*args, **kwargs):
        receipt = original(*args, **kwargs)
        value = json.loads(receipt.text)
        value["blocks"] = [b for b in value["blocks"] if b["type"] == "explanation"]
        value["example_tests"] = []
        return CompletionReceipt(json.dumps(value), receipt.usage, "test_mock", "test_mock-text-only")

    monkeypatch.setattr(service, "complete_with_usage", complete)
    assert queue(client, body).status_code == 201
    drain(factory)
    row = read(client, body)
    assert row["progress"]["generated"] == 2
    assert all(s["has_code"] is False and s["code_verified"] for s in row["sections"])
    item = adopt(client, body, detail(client, body))
    assert len(item["content"]["blocks"]) == 1 and item["example_tests"] == []
    assert item["code_checks"] == []
    assert check_examples(item["content"], []) == []
    assert review(client, body).status_code == 200


def test_pause_in_flight_resume_and_finished_calls_not_repeated(client, factory, body, monkeypatch):
    row = queue(client, body).json()["data"]
    job = row["jobs"][0]["id"]
    original = body["complete"]

    def complete(*args, **kwargs):
        current = read(client, body)
        response = client.post(
            f"/api/v1/teacher/course-bodies/{body['id']}/jobs/{job}/pause",
            headers=body["teacher"],
            json=dict(revision=current["revision"], reason="test_mock pause"),
        )
        assert response.status_code == 200
        return original(*args, **kwargs)

    monkeypatch.setattr(service, "complete_with_usage", complete)
    assert service.process_next(factory) and not service.process_next(factory)
    row = read(client, body)
    assert row["progress"]["generated"] == 1
    monkeypatch.setattr(service, "complete_with_usage", original)
    response = client.post(
        f"/api/v1/teacher/course-bodies/{body['id']}/jobs/{job}/resume",
        headers=body["teacher"],
        json=dict(revision=row["revision"], reason="test_mock resume"),
    )
    assert response.status_code == 200
    drain(factory)
    assert len(body["calls"]) == 2 and read(client, body)["progress"]["generated"] == 2


@pytest.mark.parametrize("bad", ["coverage", "citation", "code_test", "missing_block", "provider", "ungrounded"])
def test_failed_section_retry_keeps_usage_and_successes(client, factory, body, monkeypatch, bad):
    original = body["complete"]

    def invalid(*args, **kwargs):
        receipt = original(*args, **kwargs)
        if len(body["calls"]) != 1:
            return receipt
        if bad == "provider":
            error = LLMUnavailable("test_mock")
            error.receipt = receipt
            raise error
        value = json.loads(receipt.text)
        if bad == "coverage":
            value["coverage"] = []
        if bad == "citation":
            value["blocks"][1]["body"]["citation_ids"] = ["foreign"]
        if bad == "code_test":
            value["example_tests"][0]["block_id"] = "foreign"
        if bad == "missing_block":
            value["blocks"] = []
        if bad == "ungrounded":
            value["blocks"][1]["body"].update(origin="ai_supplement", citation_ids=[])
        receipt.text = json.dumps(value)
        return receipt

    monkeypatch.setattr(service, "complete_with_usage", invalid)
    queue(client, body)
    drain(factory)
    row = read(client, body)
    assert row["progress"]["generated"] == 1 and row["usage"]["call_count"] == 2
    failed = next(s for s in row["sections"] if not s["has_success"])
    monkeypatch.setattr(service, "complete_with_usage", original)
    assert (
        queue(
            client, body, request_id="test_mock-retry", scope="section", target_ids=[failed["section_id"]]
        ).status_code
        == 201
    )
    drain(factory)
    assert read(client, body)["progress"]["generated"] == 2 and len(body["calls"]) == 3


def test_teacher_edits_regeneration_conflict_and_bulk_review_preserve_content(client, factory, body):
    queue(client, body)
    drain(factory)
    item = adopt(client, body, detail(client, body))
    content = deepcopy(item["content"])
    content["blocks"][1]["body"]["text"] = "test_mock teacher revision"
    content["blocks"][1]["body"]["origin"] = "teacher"
    payload = dict(
        revision=item["revision"],
        reason="test_mock edit",
        content=content,
        coverage=item["coverage"],
        example_tests=item["example_tests"],
    )
    url = f"/api/v1/teacher/course-bodies/{body['id']}/sections/{item['section_id']}"
    result = client.put(url, headers=body["teacher"], json=payload)
    assert result.status_code == 200, result.text
    assert client.put(url, headers=body["teacher"], json=payload).status_code == 409
    queue(client, body, request_id="test_mock-regen", scope="section", target_ids=[item["section_id"]], regenerate=True)
    drain(factory)
    assert detail(client, body)["content"] == content
    assert review(client, body).status_code == 200
    assert detail(client, body)["content"] == content


def test_code_changes_invalidate_checks_and_only_judge_retry_no_llm(client, factory, body, monkeypatch):
    queue(client, body)
    drain(factory)
    item = adopt(client, body, detail(client, body))
    content = deepcopy(item["content"])
    content["blocks"][2]["code"]["text"] += "\n/* test_mock edited */"
    url = f"/api/v1/teacher/course-bodies/{body['id']}/sections/{item['section_id']}"
    result = client.put(
        url,
        headers=body["teacher"],
        json=dict(
            revision=item["revision"],
            reason="test_mock code edit",
            content=content,
            coverage=item["coverage"],
            example_tests=item["example_tests"],
        ),
    )
    assert result.status_code == 200 and not result.json()["data"]["code_verified"]
    assert review(client, body).status_code == 422
    item = result.json()["data"]
    count = len(body["calls"])
    response = client.post(
        url + "/verify-code", headers=body["teacher"], json=dict(revision=item["revision"], reason="test_mock validate")
    )
    assert response.status_code == 200 and response.json()["data"]["code_verified"]
    assert len(body["calls"]) == count


def test_judge_unavailable_preserves_generation_and_blocks_review(client, factory, body, monkeypatch):
    monkeypatch.setattr(
        service, "check_examples", lambda *a: [dict(mode="judge0", passed=False, status="unavailable", test_mock=True)]
    )
    queue(client, body)
    drain(factory)
    row = read(client, body)
    assert row["progress"]["generated"] == 2 and row["progress"]["verified"] == 0
    assert review(client, body).status_code == 422


@pytest.mark.parametrize("checkpoint", [False, True])
def test_restart_response_checkpoint_or_unknown_result(client, factory, body, checkpoint):
    queue(client, body, scope="section", target_ids=[body["sections"][0]])
    with factory() as db:
        g = db.scalar(select(BodyGeneration))
        section = db.get(BodySection, g.section_row_id)
        row = db.get(CourseBody, body["id"])
        value, _, _ = service.inputs(db, row, section)
        g.response = body["complete"](None, value).text if checkpoint else None
        g.status, g.claim_token, g.lease_until, g.reserved_cny = (
            "running",
            "test_mock",
            now() - timedelta(seconds=1),
            0.2,
        )
        db.commit()
    assert service.process_next(factory) == checkpoint
    assert len(body["calls"]) == int(checkpoint)
    row = read(client, body)
    assert row["usage"]["estimate_cny"] == 0.2
    if checkpoint:
        assert row["progress"]["generated"] == 1
    else:
        assert queue(client, body, request_id="test_mock-unknown").status_code == 409


def test_source_changes_and_budget_stop_before_external_calls(client, factory, body):
    queue(client, body)
    with factory() as db:
        row = db.get(CourseBody, body["id"])
        row.pricing = {**row.pricing, "output_per_million_cny": 10000}
        db.commit()
    assert service.process_next(factory)
    assert body["calls"] == [] and read(client, body)["jobs"][0]["status"] == "paused"


def test_source_changed_during_generation_not_adopted(client, factory, body, monkeypatch):
    original = body["complete"]

    def changed(*args, **kwargs):
        receipt = original(*args, **kwargs)
        with factory() as db:
            row = db.get(CourseBody, body["id"])
            cid = row.snapshot["source"]["source"]["documents"][0]["chunks"][0]["id"]
            db.get(DocumentChunk, cid).content += "test_mock changed"
            db.commit()
        return receipt

    monkeypatch.setattr(service, "complete_with_usage", changed)
    queue(client, body)
    drain(factory)
    assert read(client, body)["progress"]["generated"] == 0


def test_concurrent_worker_claim_and_queue_idempotency(client, factory, body, monkeypatch):
    original = body["complete"]

    def concurrent(*args, **kwargs):
        assert not service.process_next(factory)
        return original(*args, **kwargs)

    monkeypatch.setattr(service, "complete_with_usage", concurrent)
    response = queue(client, body)
    assert response.status_code == 201
    assert queue(client, body).status_code == 201
    assert queue(client, body, scope="section", target_ids=[body["sections"][0]]).status_code == 409
    drain(factory)
    assert len(body["calls"]) == 2


def test_saved_failed_response_revalidates_without_repeating_model(client, factory, body, monkeypatch):
    original = service.validate_content

    def legacy(*args, **kwargs):
        raise HTTPException(422, "test_mock prior strict coverage validator")

    monkeypatch.setattr(service, "validate_content", legacy)
    queue(client, body, scope="section", target_ids=[body["sections"][0]])
    drain(factory)
    item = detail(client, body)
    assert item["generations"][0]["status"] == "failed"
    monkeypatch.setattr(service, "validate_content", original)
    row = read(client, body)
    response = client.post(
        f"/api/v1/teacher/course-bodies/{body['id']}/generations/{item['generations'][0]['id']}/recover-response",
        headers=body["teacher"],
        json=dict(revision=row["revision"], reason="test_mock explicit saved-response recovery"),
    )
    assert response.status_code == 200, response.text
    drain(factory)
    assert read(client, body)["progress"]["generated"] == 1
    assert len(body["calls"]) == 1
    assert read(client, body)["jobs"][0]["selection"]["response_recoveries"]


def test_teacher_edit_during_generation_prevents_later_adoption(client, factory, body, monkeypatch):
    queue(client, body)
    drain(factory)
    item = adopt(client, body, detail(client, body))
    url = f"/api/v1/teacher/course-bodies/{body['id']}/sections/{item['section_id']}"
    original = body["complete"]

    def edited(*args, **kwargs):
        content = deepcopy(item["content"])
        content["blocks"][1]["body"].update(text="test_mock concurrent teacher edit", origin="teacher")
        response = client.put(
            url,
            headers=body["teacher"],
            json=dict(
                revision=item["revision"],
                reason="test_mock teacher during HTTP",
                content=content,
                coverage=item["coverage"],
                example_tests=item["example_tests"],
            ),
        )
        assert response.status_code == 200, response.text
        return original(*args, **kwargs)

    monkeypatch.setattr(service, "complete_with_usage", edited)
    queue(
        client,
        body,
        request_id="test_mock-concurrent-edit",
        scope="section",
        target_ids=[item["section_id"]],
        regenerate=True,
    )
    drain(factory)
    current = detail(client, body)
    newest = current["generations"][-1]
    response = client.post(
        url + "/adopt",
        headers=body["teacher"],
        json=dict(
            revision=current["revision"],
            generation_id=newest["id"],
            reason="test_mock stale proposal",
            replace_existing=True,
        ),
    )
    assert response.status_code == 409
    assert current["content"]["blocks"][1]["body"]["text"] == "test_mock concurrent teacher edit"


def test_confirmed_heading_is_server_owned_and_model_subtitle_is_audited(client, factory, body, monkeypatch):
    original = body["complete"]

    def subtitle(*args, **kwargs):
        receipt = original(*args, **kwargs)
        value = json.loads(receipt.text)
        value["title"] += " · test_mock model subtitle"
        receipt.text = json.dumps(value)
        return receipt

    monkeypatch.setattr(service, "complete_with_usage", subtitle)
    queue(client, body)
    drain(factory)
    item = detail(client, body)
    proposal = item["generations"][-1]["candidate"]
    assert proposal["content"]["title"] == item["title"]
    assert proposal["model_title"].endswith("test_mock model subtitle")
    assert proposal["warnings"]


def test_no_code_section_does_not_block_whole_course_review():
    content = {
        "blocks": [
            {"type": "objective", "body": {"text": "目标", "origin": "ai_supplement"}},
            {"type": "explanation", "body": {"text": "讲解", "origin": "textbook_based"}},
        ]
    }
    # Nothing to execute: absence of a code block must count as verified, not as pending.
    assert service.examples_pass(content, [], []) is True
    # A code block with no executable example remains unverified.
    assert service.examples_pass({"blocks": [{"type": "code"}]}, [], []) is False
