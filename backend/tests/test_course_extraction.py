"""I2 vertical slice with test_mock model/embeddings and temporary SQL only."""

from copy import deepcopy
import json

import pytest
from sqlalchemy import select, func

from app.adapters.llm import LLMUnavailable
from app.config import get_settings
from app.models import (
    CourseDocument,
    CourseEdition,
    GraphEdge,
    GraphNode,
    KnowledgeState,
    MasteryEvidence,
    Problem,
    User,
)
from app.services import course_extraction, materials
from .engine_support import install_test_engine
from .test_curriculum import publish


TEXT = "# 整数基础\n整数基础介绍声明与输入输出。\n## 基础输入输出\n变量声明用于定义变量。格式说明符控制输入和输出的类型。必须先理解变量声明，才能正确使用格式说明符。"


def output(context):
    first, second = context["chunks"]

    def citation(chunk, quote):
        return dict(chunk_id=chunk["id"], quote=quote)

    return dict(
        version="course-extraction.v1",
        nodes=[
            dict(
                key="chapter",
                kind="Chapter",
                name="整数基础",
                parent_key=None,
                confidence=0.9,
                source=citation(first, "整数基础介绍声明与输入输出。"),
            ),
            dict(
                key="section",
                kind="Section",
                name="基础输入输出",
                parent_key="chapter",
                confidence=0.9,
                source=citation(second, "基础输入输出"),
            ),
            dict(
                key="variable",
                kind="KnowledgePoint",
                name="变量声明",
                description="定义变量",
                parent_key="section",
                confidence=0.8,
                source=citation(second, "变量声明用于定义变量。"),
            ),
            dict(
                key="format",
                kind="KnowledgePoint",
                name="格式说明符",
                description="输入输出的类型",
                parent_key="section",
                confidence=0.8,
                source=citation(second, "格式说明符控制输入和输出的类型。"),
            ),
        ],
        relations=[
            dict(
                source_key="variable",
                target_key="format",
                kind="PREREQUISITE_OF",
                reason="资料明确要求先理解变量声明",
                confidence=0.8,
                source=citation(second, "必须先理解变量声明，才能正确使用格式说明符。"),
            )
        ],
        warnings=[],
    )


@pytest.fixture
def extraction(client, headers, factory, monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "test_mock")
    monkeypatch.setenv("LLM_BASE_URL", "https://test.invalid/v1")
    monkeypatch.setenv("LLM_MODEL", "test_mock")
    get_settings.cache_clear()
    teacher = headers("teacher")
    with factory() as db:
        if not db.get(GraphNode, "existing-variable"):
            parent = db.scalar(select(GraphNode.id).where(GraphNode.kind == "Chapter").limit(1))
            db.add(
                GraphNode(id="existing-variable", kind="KnowledgePoint", name="变量声明", description="既有教师说明")
            )
            db.flush()
            db.add(GraphEdge(source="existing-variable", target=parent, kind="PART_OF"))
            db.commit()
    r = client.post(
        "/api/v1/teacher/materials",
        headers=teacher,
        data=dict(course_id="course-c"),
        files={"file": ("隔离试点大纲.md", TEXT.encode(), "text/plain")},
    )
    assert r.status_code == 201, r.text
    doc = r.json()["data"]
    chunks = client.get(f"/api/v1/teacher/materials/{doc['id']}/curriculum-chunks", headers=teacher).json()["data"]
    request = dict(
        document_revision=chunks["document_revision"],
        expected_edition_id=None,
        chunk_ids=[c["id"] for c in chunks["chunks"]],
        intent="concepts",
    )
    calls = []

    def model(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        assert "student" not in context and "code" not in context
        calls.append(context)
        return json.dumps(output(context), ensure_ascii=False)

    monkeypatch.setattr(course_extraction, "complete", model)
    return teacher, doc, request, calls


def extract(client, fixture):
    teacher, doc, request, _ = fixture
    r = client.post(f"/api/v1/teacher/materials/{doc['id']}/extract-curriculum", headers=teacher, json=request)
    assert r.status_code == 201, r.text
    return r.json()["data"]


def decisions(row):
    trace = row["curriculum"]["extraction"]
    return dict(
        revision=row["revision"],
        nodes=[
            dict(
                node_id=n["node_id"],
                action="merge" if n["name"] == "变量声明" else "keep",
                target_id="existing-variable" if n["name"] == "变量声明" else None,
            )
            for n in trace["nodes"]
        ],
        relations=[dict(relation_id=e["id"], action="keep") for e in trace["relations"]],
    )


def test_extract_resolve_publish_and_student_rag_without_evidence_writes(
    client, headers, factory, monkeypatch, extraction, tmp_path
):
    teacher, doc, request, calls = extraction
    student = headers()
    row = extract(client, extraction)
    trace = row["curriculum"]["extraction"]
    new_ids = {n["node_id"] for n in trace["nodes"]}
    with factory() as db:
        assert not list(db.scalars(select(GraphNode).where(GraphNode.id.in_(new_ids))))
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
    assert extract(client, extraction)["id"] == row["id"] and len(calls) == 1
    assert (
        client.post(
            f"/api/v1/teacher/course-editions/{row['id']}/submit", headers=teacher, json=dict(revision=row["revision"])
        ).status_code
        == 422
    )
    r = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/resolve-candidates", headers=teacher, json=decisions(row)
    )
    assert r.status_code == 200, r.text
    row = r.json()["data"]
    assert (
        next(n for n in row["curriculum"]["nodes"] if n["id"] == "existing-variable")["description"] == "既有教师说明"
    )
    assert (
        next(e for e in row["curriculum"]["relations"] if e["reason"] == "资料明确要求先理解变量声明")["source"]
        == "existing-variable"
    )
    # Explicitly prepare student-visible source; indexing/publication metadata
    # changes must not invalidate the immutable content-hash provenance.
    monkeypatch.setattr("app.api.materials.embed", lambda settings, texts: [[1.0, 0.0] for _ in texts])
    assert client.post(f"/api/v1/teacher/materials/{doc['id']}/index", headers=teacher).status_code == 200
    assert (
        client.put(
            f"/api/v1/teacher/materials/{doc['id']}", headers=teacher, json=dict(published=True, knowledge_ids=[])
        ).status_code
        == 200
    )
    data = deepcopy(row["curriculum"])
    next(r for r in data["resources"] if r["kind"] == "document" and r["target_id"] == doc["id"])["visibility"] = (
        "student"
    )
    r = client.put(
        f"/api/v1/teacher/course-editions/{row['id']}",
        headers=teacher,
        json=dict(revision=row["revision"], curriculum=data),
    )
    assert r.status_code == 200, r.text
    row = publish(client, teacher, r.json()["data"])
    view = client.get("/api/v1/courses/course-c/structure", headers=student).json()["data"]
    assert view["edition_id"] == row["id"]
    assert any(n["name"] == "格式说明符" for n in view["nodes"])
    assert "extraction" not in view
    install_test_engine(monkeypatch, factory, tmp_path, [1.0, 0.0])
    with factory() as db:
        retrieval = materials.retrieve(
            db, db.get(User, "student"), query="格式说明符", problem=db.get(Problem, "problem-001")
        )
        assert retrieval.status == "available" and {s.document_id for s in retrieval.sources} == {doc["id"]}
        assert all(s.excerpt in TEXT for s in retrieval.sources)
        assert db.get(CourseDocument, doc["id"]).knowledge_ids == next(
            r["knowledge_ids"] for r in data["resources"] if r["target_id"] == doc["id"]
        )
        assert db.scalar(select(func.count()).select_from(KnowledgeState)) == 0
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0


@pytest.mark.parametrize("bad", ["json", "confidence", "quote", "chunk", "name", "parent", "endpoint", "extra"])
def test_invalid_model_never_creates_candidate_or_graph(client, factory, monkeypatch, extraction, bad):
    teacher, doc, request, _ = extraction

    def model(settings, messages, **kwargs):
        if bad == "json":
            return "not json"
        data = output(json.loads(messages[1]["content"]))
        if bad == "confidence":
            data["nodes"][0]["confidence"] = 2
        elif bad == "quote":
            data["nodes"][0]["source"]["quote"] = "资料不存在的句子"
        elif bad == "chunk":
            data["nodes"][0]["source"]["chunk_id"] = "other-course-chunk"
        elif bad == "name":
            data["nodes"][0]["name"] = "虚构知识"
        elif bad == "parent":
            data["nodes"][2]["parent_key"] = "missing"
        elif bad == "endpoint":
            data["relations"][0]["target_key"] = "missing"
        elif bad == "extra":
            data["score"] = 100
        return json.dumps(data, ensure_ascii=False)

    monkeypatch.setattr(course_extraction, "complete", model)
    r = client.post(f"/api/v1/teacher/materials/{doc['id']}/extract-curriculum", headers=teacher, json=request)
    assert r.status_code == 502, r.text
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CourseEdition)) == 0


def test_provider_failure_unauthorized_chunk_and_stale_state(client, headers, factory, monkeypatch, extraction):
    teacher, doc, request, calls = extraction
    url = f"/api/v1/teacher/materials/{doc['id']}/extract-curriculum"
    assert client.post(url, headers=headers(), json=request).status_code == 403
    assert client.post(url, headers=teacher, json={**request, "chunk_ids": ["foreign-chunk"]}).status_code == 422
    assert client.post(url, headers=teacher, json={**request, "document_revision": "stale"}).status_code == 409
    assert not calls

    def fail(*args, **kwargs):
        raise LLMUnavailable("test_mock timeout")

    monkeypatch.setattr(course_extraction, "complete", fail)
    assert client.post(url, headers=teacher, json=request).status_code == 503

    def stale(settings, messages, **kwargs):
        with factory() as db:
            db.get(GraphNode, "existing-variable").description = "test_mock changed while waiting"
            db.commit()
        return json.dumps(output(json.loads(messages[1]["content"])), ensure_ascii=False)

    monkeypatch.setattr(course_extraction, "complete", stale)
    assert client.post(url, headers=teacher, json=request).status_code == 409
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CourseEdition)) == 0


def test_teacher_must_resolve_all_candidates_and_cannot_forge_review_trace(client, headers, extraction):
    teacher, _, _, _ = extraction
    row = extract(client, extraction)
    payload = decisions(row)
    url = f"/api/v1/teacher/course-editions/{row['id']}"
    assert client.post(url + "/resolve-candidates", headers=headers(), json=payload).status_code == 403
    assert client.post(url + "/resolve-candidates", headers=teacher, json={**payload, "nodes": []}).status_code == 422
    bad = deepcopy(payload)
    bad["nodes"][0].update(action="merge", target_id="existing-variable")
    assert client.post(url + "/resolve-candidates", headers=teacher, json=bad).status_code == 422
    data = deepcopy(row["curriculum"])
    data["extraction"] = None
    assert client.put(url, headers=teacher, json=dict(revision=row["revision"], curriculum=data)).status_code == 409
