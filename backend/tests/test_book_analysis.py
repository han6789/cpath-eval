"""test_mock providers, real SQL transactions, isolated temporary databases only."""

from datetime import timedelta
import json

import httpx
import pytest
from sqlalchemy import func, select

from app.adapters.llm import CompletionReceipt, LLMUnavailable, complete_with_usage
from app.config import Settings, get_settings
from app.extraction_contract import Quote
from app.models import (
    BookAnalysis,
    BookCall,
    BookRelation,
    CourseDocument,
    CourseEdition,
    DocumentChunk,
    GraphEdge,
    GraphNode,
    MasteryEvidence,
    now,
)
from app.services import book_analysis as service


def model_output(context):
    chunks = context["chunks"]

    def quote(c, text):
        return dict(chunk_id=c["id"], quote=text)

    nodes = [
        dict(
            key="chapter",
            kind="Chapter",
            name="Chapter",
            parent_key=None,
            confidence=0.9,
            source=quote(chunks[0], "Chapter Basis."),
        )
    ]
    relations = []
    for i, chunk in enumerate(chunks):
        nodes.extend(
            [
                dict(
                    key=f"v{i}",
                    kind="KnowledgePoint",
                    name="Variables",
                    parent_key="chapter",
                    description="定义值",
                    confidence=0.8,
                    source=quote(chunk, "Variables define values."),
                ),
                dict(
                    key=f"i{i}",
                    kind="KnowledgePoint",
                    name="Input",
                    parent_key="chapter",
                    description="输入",
                    confidence=0.8,
                    source=quote(chunk, "Input needs Variables."),
                ),
            ]
        )
        relations.append(
            dict(
                source_key=f"v{i}",
                target_key=f"i{i}",
                kind="PREREQUISITE_OF",
                reason="原文明示输入需要变量",
                confidence=0.8,
                source=quote(chunk, "Input needs Variables."),
            )
        )
    return dict(
        version="book-analysis.v1",
        nodes=nodes,
        relations=relations,
        coverage=[dict(chunk_id=c["id"], status="extracted", reason="有逐字引文支持的变量与输入知识") for c in chunks],
        warnings=[],
    )


@pytest.fixture
def book(client, headers, factory, monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "test_mock")
    monkeypatch.setenv("LLM_BASE_URL", "https://test.invalid/v1")
    monkeypatch.setenv("LLM_MODEL", "test_mock")
    get_settings.cache_clear()
    teacher = headers("teacher")
    with factory() as db:
        doc = CourseDocument(
            course_id="course-c",
            owner_id="teacher",
            filename="test_mock-whole-book.txt",
            original=b"test_mock",
            content_hash="test_mock-document-hash",
            status="parsed",
        )
        # Use the actual seeded teacher identifier; never real application credentials.
        from app.models import User

        doc.owner_id = db.scalar(select(User.id).where(User.username == "teacher"))
        db.add(doc)
        db.flush()
        for i in range(17):
            db.add(
                DocumentChunk(
                    document_id=doc.id,
                    position=i,
                    page=i + 1,
                    locator=f"第 {i + 1} 页",
                    content="Chapter Basis. Variables define values. Input needs Variables.",
                )
            )
        db.commit()
        document_id = doc.id
    calls = []

    def complete(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        assert kwargs["max_output_tokens"] == 4000
        calls.append(context)
        return CompletionReceipt(
            json.dumps(model_output(context)),
            {"prompt_tokens": 100, "completion_tokens": 50},
            "test_mock",
            f"test_mock-{len(calls)}",
        )

    monkeypatch.setattr(service, "complete_with_usage", complete)
    return dict(teacher=teacher, document_id=document_id, calls=calls, complete=complete)


def create(client, book, **changes):
    request = dict(request_id="test_mock-whole-book", document_ids=[book["document_id"]], budget_cny=3.0)
    response = client.post(
        "/api/v1/teacher/courses/course-c/book-analyses", headers=book["teacher"], json={**request, **changes}
    )
    assert response.status_code == 201, response.text
    return response.json()["data"]


def read(client, book, id):
    response = client.get(f"/api/v1/teacher/book-analyses/{id}", headers=book["teacher"])
    assert response.status_code == 200, response.text
    return response.json()["data"]


def items(client, book, id, kind):
    return client.get(f"/api/v1/teacher/book-analyses/{id}/items/{kind}", headers=book["teacher"]).json()["data"][
        "items"
    ]


def drain(factory):
    for _ in range(20):
        if not service.process_next(factory):
            return
    raise AssertionError("test_mock: queue did not settle")


def formal_counts(factory):
    with factory() as db:
        return [
            db.scalar(select(func.count()).select_from(model))
            for model in [GraphNode, GraphEdge, MasteryEvidence, CourseEdition]
        ]


def test_whole_book_all_chunks_merge_sources_review_and_no_formal_writes(client, factory, book):
    before = formal_counts(factory)
    row = create(client, book)
    assert row["total_chunks"] == 17 and row["total_batches"] == 3
    assert create(client, book)["id"] == row["id"]
    assert (
        client.get(f"/api/v1/teacher/book-analyses/{row['id']}/planning-input", headers=book["teacher"]).status_code
        == 409
    )
    drain(factory)
    row = read(client, book, row["id"])
    assert row["status"] == "awaiting_review" and row["coverage"] == 1 and row["evidence_coverage"] == 1
    assert row["node_counts"] == {"Chapter": 1, "KnowledgePoint": 2} and row["relation_count"] == 1
    assert row["auto_merged_nodes"] == 34
    assert row["input_tokens"] == 300 and row["output_tokens"] == 150 and row["call_count"] == 3
    assert row["unknown_usage_calls"] == 0 and row["charged_estimate_cny"] == pytest.approx(0.0027)
    assert len(book["calls"]) == 3 and sorted(len(c["chunks"]) for c in book["calls"]) == [1, 8, 8]
    nodes = items(client, book, row["id"], "nodes")
    variable = next(n for n in nodes if n["name"] == "Variables")
    assert len(variable["sources"]) == 17 and {s["page"] for s in variable["sources"]} == set(range(1, 18))
    source = variable["sources"][0]
    preview = client.get(
        f"/api/v1/teacher/book-analyses/{row['id']}/chunks/{source['chunk_id']}", headers=book["teacher"]
    )
    assert source["quote"] in preview.json()["data"]["content"]
    approved = client.post(
        f"/api/v1/teacher/book-analyses/{row['id']}/review",
        headers=book["teacher"],
        json=dict(revision=row["revision"], approve_pending=True, reason="test_mock：已逐块核对知识与先修"),
    )
    assert approved.status_code == 200, approved.text
    plan = client.get(f"/api/v1/teacher/book-analyses/{row['id']}/planning-input", headers=book["teacher"])
    assert plan.status_code == 200 and len(plan.json()["data"]["nodes"]) == 3
    assert formal_counts(factory) == before
    assert not service.process_next(factory) and len(book["calls"]) == 3
    batch = items(client, book, row["id"], "batches")[0]
    assert (
        client.post(
            f"/api/v1/teacher/book-analyses/{row['id']}/batches/{batch['id']}/retry",
            headers=book["teacher"],
            json=dict(revision=approved.json()["data"]["revision"]),
        ).status_code
        == 409
    )


def test_pause_in_flight_save_result_resume_only_remaining(client, factory, book, monkeypatch):
    row = create(client, book)

    def pause(settings, messages, **kwargs):
        current = read(client, book, row["id"])
        response = client.post(
            f"/api/v1/teacher/book-analyses/{row['id']}/pause",
            headers=book["teacher"],
            json=dict(revision=current["revision"]),
        )
        assert response.status_code == 200
        return book["complete"](settings, messages, **kwargs)

    monkeypatch.setattr(service, "complete_with_usage", pause)
    assert service.process_next(factory)
    current = read(client, book, row["id"])
    assert current["status"] == "paused" and current["processed_chunks"] == 8
    assert not service.process_next(factory)
    resumed = client.post(
        f"/api/v1/teacher/book-analyses/{row['id']}/resume",
        headers=book["teacher"],
        json=dict(revision=current["revision"]),
    )
    assert resumed.status_code == 200
    monkeypatch.setattr(service, "complete_with_usage", book["complete"])
    drain(factory)
    assert read(client, book, row["id"])["coverage"] == 1 and len(book["calls"]) == 3


def test_failed_batch_retry_does_not_replay_successes(client, factory, book, monkeypatch):
    row = create(client, book)
    failures = []

    def fail_once(settings, messages, **kwargs):
        if not failures:
            failures.append(True)
            raise LLMUnavailable("test_mock provider failure")
        return book["complete"](settings, messages, **kwargs)

    monkeypatch.setattr(service, "complete_with_usage", fail_once)
    drain(factory)
    row = read(client, book, row["id"])
    assert row["status"] == "needs_retry" and row["processed_chunks"] == 9
    failed = next(b for b in items(client, book, row["id"], "batches") if b["status"] == "failed")
    response = client.post(
        f"/api/v1/teacher/book-analyses/{row['id']}/batches/{failed['id']}/retry",
        headers=book["teacher"],
        json=dict(revision=row["revision"]),
    )
    assert response.status_code == 200
    drain(factory)
    final = read(client, book, row["id"])
    assert final["status"] == "awaiting_review" and final["call_count"] == 4 and len(book["calls"]) == 3
    assert final["unknown_usage_calls"] == 1  # Failed request conservatively retains its reservation.


@pytest.mark.parametrize("saved_response", [False, True])
def test_restart_preserves_success_and_recovers_checkpoint_or_requires_unknown_ack(
    client, factory, book, saved_response
):
    row = create(client, book)
    with factory() as db:
        job = db.get(BookAnalysis, row["id"])
        batch = service.all_batches(db, job)[0]
        messages, _, _ = service.build_input(db, job, batch)
        response = json.dumps(model_output(json.loads(messages[1]["content"]))) if saved_response else None
        batch.status, batch.attempts, batch.claim_token = "running", 1, "test_mock-dead-worker"
        batch.lease_until = now() - timedelta(seconds=10)
        job.status = "running"
        db.add(
            BookCall(
                batch_id=batch.id,
                attempt=1,
                status="response_saved" if saved_response else "running",
                request_hash="test_mock",
                model="test_mock",
                response=response,
                reserved_cny=0.05,
            )
        )
        db.commit()
    drain(factory)
    row = read(client, book, row["id"])
    assert len(book["calls"]) == 2  # The checkpoint is local; unknown requests are never auto-replayed.
    if saved_response:
        assert row["status"] == "awaiting_review" and row["coverage"] == 1
    else:
        assert row["status"] == "needs_retry"
        batch = next(b for b in items(client, book, row["id"], "batches") if b["status"] == "uncertain")
        path = f"/api/v1/teacher/book-analyses/{row['id']}/batches/{batch['id']}/retry"
        assert client.post(path, headers=book["teacher"], json=dict(revision=row["revision"])).status_code == 409
        assert (
            client.post(
                path, headers=book["teacher"], json=dict(revision=row["revision"], acknowledge_uncertain=True)
            ).status_code
            == 200
        )
        drain(factory)
        assert read(client, book, row["id"])["coverage"] == 1
        assert len(book["calls"]) == 3


def test_worker_claim_prevents_concurrent_duplicate_provider_calls(client, factory, book, monkeypatch):
    create(client, book)

    def concurrent(settings, messages, **kwargs):
        assert not service.process_next(factory)
        return book["complete"](settings, messages, **kwargs)

    monkeypatch.setattr(service, "complete_with_usage", concurrent)
    drain(factory)
    assert len(book["calls"]) == 3


def test_retry_repairs_only_bad_relations_using_immutable_node_checkpoint(client, factory, book, monkeypatch):
    row = create(client, book)

    def bad_endpoint(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        output = model_output(context)
        output["relations"][0]["source_key"] = "chapter"
        return CompletionReceipt(
            json.dumps(output), {"prompt_tokens": 100, "completion_tokens": 50}, "test_mock", "test_mock-bad-edge"
        )

    monkeypatch.setattr(service, "complete_with_usage", bad_endpoint)
    service.process_next(factory)
    row = read(client, book, row["id"])
    first = items(client, book, row["id"], "batches")[0]
    assert first["error_code"] == "invalid_relation_endpoint"
    assert first["status"] == "queued" and first["result"]["stage"] == "relation_repair"
    checked = []

    def repair(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        assert "json" in messages[0]["content"].lower()  # Required by compatible providers in JSON mode.
        assert context["immutable_nodes"] and "chapter" not in context["allowed_knowledge_keys"]
        assert context["server_validation_feedback"]["issues"][0]["error"] == "relation_endpoint_must_be_KnowledgePoint"
        checked.append(context)
        return CompletionReceipt(
            json.dumps(dict(relations=model_output(context)["relations"])),
            {"prompt_tokens": 70, "completion_tokens": 40},
            "test_mock",
            "test_mock-repaired-edges",
        )

    monkeypatch.setattr(service, "complete_with_usage", repair)
    assert service.process_next(factory)
    row = read(client, book, row["id"])
    assert row["processed_chunks"] == 8 and row["node_counts"]["KnowledgePoint"] == 2
    assert len(checked) == 1 and row["call_count"] == 2


def test_prompt_is_pinned_until_teacher_explicitly_upgrades_failed_retry(client, factory, book, monkeypatch):
    row = create(client, book)
    with factory() as db:
        job = db.get(BookAnalysis, row["id"])
        initial = job.snapshot["prompt"]
        batch = service.all_batches(db, job)[0]
        monkeypatch.setattr(service, "PROMPT", "test_mock newly deployed prompt")
        messages, _, _ = service.build_input(db, job, batch)
        assert messages[0]["content"].startswith(initial)
        batch.status, batch.error_code = "failed", "invalid_schema"
        db.commit()
    response = client.post(
        f"/api/v1/teacher/book-analyses/{row['id']}/batches/{batch.id}/retry",
        headers=book["teacher"],
        json=dict(revision=row["revision"], use_current_prompt=True),
    )
    assert response.status_code == 200
    with factory() as db:
        snapshot = db.get(BookAnalysis, row["id"]).snapshot
        assert snapshot["prompt"] == "test_mock newly deployed prompt" and snapshot["prompt_history"]


@pytest.mark.parametrize(
    "bad", ["coverage_missing", "coverage_lie", "fake_quote", "unknown_endpoint", "bad_parent", "json"]
)
def test_bad_output_never_partially_aggregates_but_records_usage(client, factory, book, monkeypatch, bad):
    row = create(client, book)

    def invalid(settings, messages, **kwargs):
        output = model_output(json.loads(messages[1]["content"]))
        if bad == "coverage_missing":
            output["coverage"].pop()
        elif bad == "coverage_lie":
            output["coverage"][0]["status"] = "no_knowledge"
        elif bad == "fake_quote":
            output["nodes"][1]["source"]["quote"] = "test_mock fabricated quote"
        elif bad == "unknown_endpoint":
            output["relations"][0]["target_key"] = "foreign-knowledge"
        elif bad == "bad_parent":
            output["nodes"][1]["parent_key"] = "i0"
        return CompletionReceipt(
            "{}" if bad == "json" else json.dumps(output),
            {"prompt_tokens": 70, "completion_tokens": 40},
            "test_mock",
            "test_mock-invalid",
        )

    monkeypatch.setattr(service, "complete_with_usage", invalid)
    assert service.process_next(factory)
    row = read(client, book, row["id"])
    assert row["processed_chunks"] == 0 and row["node_counts"] == {} and row["relation_count"] == 0
    assert row["input_tokens"] == 70 and row["unknown_usage_calls"] == 0
    expected = {
        "coverage_missing": "coverage_incomplete",
        "coverage_lie": "coverage_evidence_mismatch",
        "fake_quote": "name_without_quote",
        "unknown_endpoint": "invalid_relation_endpoint",
        "bad_parent": "invalid_parent",
        "json": "invalid_schema",
    }
    assert items(client, book, row["id"], "batches")[0]["error_code"] == expected[bad]


def test_budget_stops_before_any_call_and_reservations_survive_retry(client, factory, book):
    row = create(client, book, budget_cny=0.000001)
    assert row["status"] == "paused" and "budget" in row["pause_reason"]
    assert not service.process_next(factory) and not book["calls"]
    resumed = client.post(
        f"/api/v1/teacher/book-analyses/{row['id']}/resume",
        headers=book["teacher"],
        json=dict(revision=row["revision"]),
    )
    assert resumed.status_code == 200
    assert service.process_next(factory)
    assert read(client, book, row["id"])["status"] == "paused" and not book["calls"]


def test_source_changes_during_request_protect_workspace_and_original_graph(client, factory, book, monkeypatch):
    row = create(client, book)
    before = formal_counts(factory)

    def changed(settings, messages, **kwargs):
        result = book["complete"](settings, messages, **kwargs)
        context = json.loads(messages[1]["content"])
        with factory() as db:
            db.get(DocumentChunk, context["chunks"][0]["id"]).content = "test_mock withdrawn source"
            db.commit()
        return result

    monkeypatch.setattr(service, "complete_with_usage", changed)
    assert service.process_next(factory)
    row = read(client, book, row["id"])
    assert row["status"] == "paused" and row["processed_chunks"] == 0 and row["node_counts"] == {}
    assert row["input_tokens"] == 100 and formal_counts(factory) == before


def test_teacher_edits_merge_preserve_target_and_final_review_freezes(client, factory, book):
    row = create(client, book)
    drain(factory)
    row = read(client, book, row["id"])
    nodes = items(client, book, row["id"], "nodes")
    variable, input_node = (next(n for n in nodes if n["name"] == name) for name in ["Variables", "Input"])
    path = f"/api/v1/teacher/book-analyses/{row['id']}"
    payload = dict(
        revision=row["revision"],
        name=variable["name"],
        description="教师已经修改的说明",
        parent_id=variable["parent_id"],
        status="approved",
        teacher_note="test_mock：保留教师文本",
    )
    changed = client.put(path + f"/nodes/{variable['id']}", headers=book["teacher"], json=payload)
    assert changed.status_code == 200
    assert client.put(path + f"/nodes/{variable['id']}", headers=book["teacher"], json=payload).status_code == 409
    response = client.post(
        path + f"/nodes/{input_node['id']}/merge",
        headers=book["teacher"],
        json=dict(
            revision=changed.json()["data"]["revision"], target_id=variable["id"], reason="test_mock：教师明确决定合并"
        ),
    )
    assert response.status_code == 200, response.text
    target = next(n for n in items(client, book, row["id"], "nodes") if n["id"] == variable["id"])
    assert target["description"] == "教师已经修改的说明" and target["status"] == "approved"
    reviewed = client.post(
        path + "/review",
        headers=book["teacher"],
        json=dict(revision=response.json()["data"]["revision"], approve_pending=True, reason="test_mock：知识审核完成"),
    )
    assert reviewed.status_code == 200, reviewed.text
    payload["revision"] = reviewed.json()["data"]["revision"]
    assert client.put(path + f"/nodes/{variable['id']}", headers=book["teacher"], json=payload).status_code == 409
    assert not service.process_next(factory)


def test_permission_boundary_foreign_sources_and_request_id_conflict(client, headers, factory, book):
    from app.models import User
    from app.security import hash_password
    from .conftest import PASSWORD

    with factory() as db:
        db.add(
            User(
                username="teacher2",
                display_name="test_mock foreign teacher",
                role="teacher",
                password_hash=hash_password(PASSWORD),
            )
        )
        db.commit()
    row = create(client, book)
    for user in ["student", "student2", "teacher2"]:
        assert client.get(f"/api/v1/teacher/book-analyses/{row['id']}", headers=headers(user)).status_code in {403, 404}
    assert (
        client.get(f"/api/v1/teacher/book-analyses/{row['id']}/chunks/foreign", headers=book["teacher"]).status_code
        == 404
    )
    conflict = client.post(
        "/api/v1/teacher/courses/course-c/book-analyses",
        headers=book["teacher"],
        json=dict(request_id="test_mock-whole-book", document_ids=[book["document_id"]], model="different-model"),
    )
    assert conflict.status_code == 409
    assert not book["calls"]


def test_workspace_not_limited_to_single_request_node_count(client, factory, book, monkeypatch):
    with factory() as db:
        for chunk in db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == book["document_id"])):
            chunk.content = chunk.content.replace("Variables", f"Variables_{chunk.page}").replace(
                "Input", f"Input_{chunk.page}"
            )
        db.commit()
    row = create(client, book)

    def distinct_nodes(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        output = model_output(context)
        for i, chunk in enumerate(context["chunks"]):
            for n in output["nodes"][1 + 2 * i : 3 + 2 * i]:
                n["name"] += f"_{chunk['page']}"
                n["source"]["quote"] = (
                    n["source"]["quote"]
                    .replace("Variables", f"Variables_{chunk['page']}")
                    .replace("Input", f"Input_{chunk['page']}")
                )
            output["relations"][i]["source"]["quote"] = f"Input_{chunk['page']} needs Variables_{chunk['page']}."
        return CompletionReceipt(
            json.dumps(output), {"prompt_tokens": 100, "completion_tokens": 50}, "test_mock", "test_mock-large"
        )

    monkeypatch.setattr(service, "complete_with_usage", distinct_nodes)
    drain(factory)
    row = read(client, book, row["id"])
    assert row["node_counts"]["KnowledgePoint"] == 34 and row["relation_count"] == 17
    assert row["status"] == "awaiting_review" and row["coverage"] == 1


def test_pending_review_requires_ack_and_cycle_is_rejected(client, factory, book):
    row = create(client, book)
    drain(factory)
    row = read(client, book, row["id"])
    path = f"/api/v1/teacher/book-analyses/{row['id']}/review"
    assert (
        client.post(path, headers=book["teacher"], json=dict(revision=row["revision"], reason="test_mock")).status_code
        == 422
    )
    with factory() as db:
        edge = db.scalar(select(BookRelation).where(BookRelation.analysis_id == row["id"]))
        db.add(
            BookRelation(
                analysis_id=row["id"],
                canonical_key="test_mock-cycle",
                source_id=edge.target_id,
                target_id=edge.source_id,
                kind="PREREQUISITE_OF",
                reason="test_mock：冲突候选",
                sources=edge.sources,
            )
        )
        db.commit()
    result = client.post(
        path, headers=book["teacher"], json=dict(revision=row["revision"], approve_pending=True, reason="test_mock")
    )
    assert result.status_code == 422 and "有环" in result.text
    assert read(client, book, row["id"])["status"] == "awaiting_review"
    assert all(n["status"] == "pending" for n in items(client, book, row["id"], "nodes"))


@pytest.mark.parametrize("bad", [False, True])
def test_usage_receipt_even_when_provider_output_is_rejected(monkeypatch, bad):
    settings = Settings(llm_base_url="https://test.invalid/v1", llm_api_key="test_mock", llm_model="test_mock")
    data = dict(
        id="test_mock-receipt",
        model="test_mock",
        usage=dict(prompt_tokens=120, completion_tokens=40),
        choices=[dict(message=dict(content="test_mock"), finish_reason="length" if bad else "stop")],
    )
    monkeypatch.setattr(
        httpx,
        "post",
        lambda *a, **kw: httpx.Response(200, json=data, request=httpx.Request("POST", "https://test.invalid")),
    )
    if bad:
        with pytest.raises(LLMUnavailable) as caught:
            complete_with_usage(settings, [])
        result = caught.value.receipt
    else:
        result = complete_with_usage(settings, [])
    assert result.usage["prompt_tokens"] == 120 and result.request_id == "test_mock-receipt"


def test_citation_relocation_restores_exact_original_without_fuzzy_facts():
    doc = dict(id="document", revision="test_mock-hash", filename="test_mock.pdf")
    selected = {
        "a": dict(page=1, locator="第1页", content="one unrelated chunk"),
        "b": dict(page=2, locator="第2页", content="Variables\n  define values. CaseSensitive();"),
    }
    source = service.evidence(doc, selected, Quote(chunk_id="a", quote="Variables define values."))
    assert source["chunk_id"] == "b" and source["page"] == 2
    assert source["quote"] == "Variables\n  define values." and source["citation_adjustment"] == "chunk_location"
    assert selected["b"]["content"][source["char_start"] : source["char_end"]] == source["quote"]
    from fastapi import HTTPException

    for quote in [
        Quote(chunk_id="foreign", quote="Variables define values."),
        Quote(chunk_id="b", quote="variables define values."),
        Quote(chunk_id="b", quote="Variables allocate memory."),
    ]:
        with pytest.raises(HTTPException):
            service.evidence(doc, selected, quote)


def test_migration_preserves_original_rows_and_matches_metadata(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext
    from app.db import Base, make_engine

    url = "sqlite:///" + str(tmp_path / "test_mock-book-migration.db")
    monkeypatch.setenv("DATABASE_URL", url)
    get_settings.cache_clear()
    config = Config("alembic.ini")
    command.upgrade(config, "0011")
    engine = make_engine(url)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO courses (id,created_at,updated_at,title,description) VALUES ('test_mock','2026-01-01','2026-01-01','preserved','original')"
        )
    command.upgrade(config, "head")
    with engine.connect() as conn:
        assert conn.exec_driver_sql("SELECT title FROM courses WHERE id='test_mock'").scalar() == "preserved"
        assert not compare_metadata(MigrationContext.configure(conn), Base.metadata)
    command.downgrade(config, "0011")
    with engine.connect() as conn:
        assert conn.exec_driver_sql("SELECT title FROM courses WHERE id='test_mock'").scalar() == "preserved"
    engine.dispose()
