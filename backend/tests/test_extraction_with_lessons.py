"""test_mock regressions: I2 extraction must preserve inherited I3 contexts."""

from copy import deepcopy
import json

import pytest
from sqlalchemy import func, select

from app.models import CourseEdition, CoursePublication, DocumentChunk, GraphNode
from app.services import course_extraction
from .test_lesson_content import (
    DOC_HASH,
    DOC_ID,
    SECTION,
    SECTION_NAME,
    WHILE_QUOTE,
    generate,
    install_model,
    lesson_of,
    new_draft,
    prepare_base,
    publish_row,
    resolve,
    sample_output,
    transition,
)


@pytest.fixture
def lesson_v8(client, headers, factory, monkeypatch):
    teacher, first, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, first)
    install_model(monkeypatch, sample_output())
    generated = generate(
        client, teacher, draft, first,
        resource_refs=[
            {"kind": "problem", "target_id": "problem-005"},
            {"kind": "document", "target_id": DOC_ID},
        ],
    )
    assert generated.status_code == 200, generated.text
    row = generated.json()["data"]
    adopted = resolve(client, teacher, row, lesson_of(row), "adopt")
    assert adopted.status_code == 200, adopted.text
    head = publish_row(client, teacher, adopted.json()["data"])
    # Use genuine edition transitions to reach V8, rather than overwriting a
    # version number or constructing a fake adopted generation/fingerprint.
    for _ in range(6):
        head = publish_row(client, teacher, new_draft(client, teacher, head))
    assert head["number"] == 8 and head["curriculum"]["version"] == "course-ontology.v2"
    request = dict(
        document_revision=DOC_HASH,
        expected_edition_id=head["id"],
        chunk_ids=["i3-chunk-title", "i3-chunk-while"],
        intent="concepts",
    )
    calls = []

    def model(settings, messages, **kwargs):
        calls.append(json.loads(messages[1]["content"]))
        return json.dumps(dict(
            version="course-extraction.v1",
            nodes=[
                dict(key="chapter", kind="Chapter", name=SECTION_NAME, parent_key=None,
                     confidence=0.9, source=dict(chunk_id="i3-chunk-title", quote=SECTION_NAME)),
                dict(key="while", kind="KnowledgePoint", name="while 循环", parent_key="chapter",
                     confidence=0.9, source=dict(chunk_id="i3-chunk-while", quote=WHILE_QUOTE)),
            ],
            relations=[], warnings=[],
        ), ensure_ascii=False)

    monkeypatch.setattr(course_extraction, "complete", model)
    return teacher, head, request, calls, model


def extraction_url():
    return f"/api/v1/teacher/materials/{DOC_ID}/extract-curriculum"


def test_v8_extraction_preserves_lessons_and_requires_review_before_publication(
    client, headers, factory, lesson_v8,
):
    teacher, head, request, calls, _ = lesson_v8
    original = deepcopy(head["curriculum"])
    response = client.post(extraction_url(), headers=teacher, json=request)
    assert response.status_code == 201, response.text
    candidate = response.json()["data"]
    assert candidate["number"] == 9 and candidate["status"] == "draft"
    assert candidate["base_id"] == head["id"]
    assert candidate["curriculum"]["lessons"] == original["lessons"]
    assert candidate["curriculum"]["resources"] == original["resources"]
    trace = candidate["curriculum"]["extraction"]
    assert all(n["resolution"] == "pending" for n in trace["nodes"])
    assert all(n["source"]["reference_id"] == DOC_ID for n in trace["nodes"])
    assert any("本次保留其知识点映射和可见性" in warning for warning in trace["warnings"])
    node_ids = [n["node_id"] for n in trace["nodes"]]
    with factory() as db:
        assert db.get(CoursePublication, "course-c").edition_id == head["id"]
        assert not list(db.scalars(select(GraphNode).where(GraphNode.id.in_(node_ids))))
    replay = client.post(extraction_url(), headers=teacher, json=request)
    assert replay.status_code == 201 and replay.json()["data"]["id"] == candidate["id"]
    assert len(calls) == 1
    url = f"/api/v1/teacher/course-editions/{candidate['id']}"
    assert client.post(url + "/submit", headers=teacher, json=dict(revision=0)).status_code == 422
    assert client.post(url + "/publish", headers=teacher, json=dict(revision=0)).status_code == 409
    choices = dict(
        revision=0,
        nodes=[dict(node_id=n["node_id"], action="keep") for n in trace["nodes"]],
        relations=[],
    )
    saved = client.post(url + "/resolve-candidates", headers=teacher, json=choices)
    assert saved.status_code == 200, saved.text
    resolved = saved.json()["data"]
    assert resolved["revision"] == 1 and resolved["status"] == "draft"
    assert resolved["curriculum"]["lessons"] == original["lessons"]
    assert resolved["curriculum"]["resources"] == original["resources"]
    assert all(n["resolution"] == "keep" for n in resolved["curriculum"]["extraction"]["nodes"])
    # Stale teacher decisions still conflict and never silently overwrite.
    assert client.post(url + "/resolve-candidates", headers=teacher, json=choices).status_code == 409
    in_review = transition(client, teacher, resolved, "submit")
    assert client.post(url + "/publish", headers=teacher, json=dict(revision=in_review["revision"])).status_code == 409
    approved = transition(client, teacher, in_review, "review", approved=True, reason="test_mock 核对原文及继承正文")
    view = client.get("/api/v1/courses/course-c/structure", headers=headers()).json()["data"]
    assert view["edition_id"] == head["id"]  # Approval does not publish.
    published = transition(client, teacher, approved, "publish")
    assert published["curriculum"]["lessons"] == original["lessons"]
    view = client.get(f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=headers())
    assert view.status_code == 200 and view.json()["data"]["availability"] == "available"


def test_stale_v8_baseline_is_rejected_before_model_call(client, factory, lesson_v8):
    teacher, head, request, calls, _ = lesson_v8
    response = client.post(extraction_url(), headers=teacher, json={**request, "expected_edition_id": head["base_id"]})
    assert response.status_code == 409 and response.json()["error"]["message"] == "课程发布版本已变化，请刷新"
    assert calls == []
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CourseEdition)) == 8


def test_publication_during_model_call_still_conflicts(client, factory, monkeypatch, lesson_v8):
    teacher, head, request, calls, model = lesson_v8

    def concurrent(settings, messages, **kwargs):
        raw = model(settings, messages, **kwargs)
        publish_row(client, teacher, new_draft(client, teacher, head))
        return raw

    monkeypatch.setattr(course_extraction, "complete", concurrent)
    response = client.post(extraction_url(), headers=teacher, json=request)
    assert response.status_code == 409
    assert response.json()["error"]["message"] == "模型调用期间资料、权限或课程状态已变化，未保存候选"
    assert len(calls) == 1
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CourseEdition)) == 9
        assert not list(db.scalars(select(CourseEdition).where(CourseEdition.origin == "extraction_candidate")))


def test_source_change_during_extraction_still_conflicts(client, factory, monkeypatch, lesson_v8):
    teacher, _, request, calls, model = lesson_v8

    def concurrent(settings, messages, **kwargs):
        raw = model(settings, messages, **kwargs)
        with factory() as db:
            db.get(DocumentChunk, "i3-chunk-while").content += "test_mock concurrent source edit"
            db.commit()
        return raw

    monkeypatch.setattr(course_extraction, "complete", concurrent)
    response = client.post(extraction_url(), headers=teacher, json=request)
    assert response.status_code == 409
    assert response.json()["error"]["message"] == "模型调用期间资料、权限或课程状态已变化，未保存候选"
    assert len(calls) == 1
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CourseEdition)) == 8


@pytest.mark.parametrize("change", ["section", "binding"])
def test_real_lesson_context_edits_remain_blocked(client, lesson_v8, change):
    teacher, head, _, _, _ = lesson_v8
    row = new_draft(client, teacher, head)
    payload = deepcopy(row["curriculum"])
    if change == "section":
        next(n for n in payload["nodes"] if n["id"] == SECTION)["description"] = "test_mock changed teaching context"
    else:
        next(r for r in payload["resources"] if r["target_id"] == DOC_ID)["knowledge_ids"].append("kp-02-15")
    response = client.put(
        f"/api/v1/teacher/course-editions/{row['id']}", headers=teacher,
        json=dict(revision=row["revision"], curriculum=payload),
    )
    assert response.status_code == 409
    assert response.json()["error"]["message"] == "生成所依据的教材或教学上下文已变化，请重新生成"
    reread = client.get(f"/api/v1/teacher/course-editions/{row['id']}", headers=teacher).json()["data"]
    assert reread["curriculum"] == row["curriculum"] and reread["revision"] == row["revision"]
