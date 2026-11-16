"""test_mock: isolated SQL/API acceptance; no C runtime, model, or external service."""

import copy

import pytest
from pydantic import TypeAdapter, ValidationError

from app.lesson_contract import VisualizationBlock
from app.services import lesson_content
from app.visualization_contract import VisualizationSpec
from .test_lesson_content import (
    KNOWLEDGE, SECTION, SECTION_NAME, lesson_of, new_draft, prepare_base, publish_row, writable_content,
)
from .test_lesson_publication import published_lesson

SPECS = [
    dict(version="c-visual.v1", template="loop", start=1, end=4, step=1, condition="le"),
    dict(version="c-visual.v1", template="array_sum", values=[3, -1, 4, 0]),
    dict(version="c-visual.v1", template="pointer", values=[10, 20, 30], initial_index=0, move_to=1, write_value=99),
]


def text(value):
    return dict(text=value, origin="teacher", citation_ids=[], note="")


def content():
    return dict(
        title=SECTION_NAME, knowledge_ids=KNOWLEDGE, relation_refs=[], citations=[], resource_links=[],
        blocks=[
            dict(id=f"visual-{i}", type="visualization", title=f"test_mock 演示 {i}", caption=text("逐步观察"), spec=s)
            for i, s in enumerate(copy.deepcopy(SPECS))
        ] + [dict(id="private-check", type="check", activity_id="check", mode="open_response",
                  prompt=text("解释指针与值的区别"), teacher_notes="test_mock 私有参考答案")],
    )


@pytest.mark.parametrize("spec", SPECS)
def test_visualization_spec_roundtrip(spec):
    assert TypeAdapter(VisualizationSpec).validate_python(spec).model_dump() == spec


@pytest.mark.parametrize("index,change", [
    (0, {"step": 0}), (0, {"step": -1}), (0, {"start": True}), (0, {"end": 21}),
    (0, {"start": 1.0}), (0, {"condition": "gt"}), (0, {"frames": []}),
    (0, {"version": "c-visual.v2"}), (0, {"template": "html"}),
    (1, {"values": []}), (1, {"values": [1] * 13}), (1, {"values": [100]}),
    (1, {"values": ["1"]}), (1, {"values": [True]}),
    (2, {"values": [1]}), (2, {"initial_index": -1}), (2, {"move_to": 3}),
    (2, {"write_value": 100}), (2, {"code": "<script>"}),
])
def test_reject_unbounded_executable_and_ambiguous_spec(index, change):
    with pytest.raises(ValidationError):
        TypeAdapter(VisualizationSpec).validate_python({**SPECS[index], **change})


def test_caption_provenance_and_text_limits_are_not_bypassed():
    block = content()["blocks"][0]
    for caption in [text("<iframe src='x'>"), text("x" * 2001),
                    {**text("教材引文"), "origin": "textbook_quote"},
                    {**text("猜测"), "origin": "inference"}]:
        with pytest.raises(ValidationError):
            VisualizationBlock.model_validate({**block, "caption": caption})


def test_save_preview_publish_student_projection_and_revision_isolation(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)

    def forbidden(*args, **kwargs):
        raise AssertionError("Teaching visualization must not call a model")

    monkeypatch.setattr(lesson_content, "complete", forbidden)
    path = f"/api/v1/teacher/course-editions/{draft['id']}/sections/{SECTION}"
    request = dict(revision=draft["revision"], content_revision=0, reason="test_mock 可视化", content=content())
    assert client.post(path + "/teacher-lesson", headers=headers(), json=request).status_code == 403
    response = client.post(path + "/teacher-lesson", headers=teacher, json=request)
    assert response.status_code == 201, response.text
    row = response.json()["data"]
    assert lesson_of(row)["blocks"] == request["content"]["blocks"]
    student_path = f"/api/v1/courses/course-c/sections/{SECTION}/lesson"
    before = client.get(student_path, headers=headers()).json()["data"]
    assert before is None or before.get("lesson") is None
    edited = writable_content(lesson_of(row))
    edited["blocks"][0]["spec"]["end"] = 0  # Valid zero-iteration loop.
    payload = dict(revision=row["revision"], content_revision=1, reason="test_mock 修改边界", content=edited)
    saved = client.put(path + "/lesson", headers=teacher, json=payload)
    assert saved.status_code == 200, saved.text
    row = saved.json()["data"]
    assert client.put(path + "/lesson", headers=teacher, json=payload).status_code == 409
    row = publish_row(client, teacher, row)
    view = client.get(student_path, headers=headers())
    assert view.status_code == 200, view.text
    data = view.json()["data"]
    assert data["availability"] == "available"
    assert data["lesson"]["blocks"][:3] == edited["blocks"][:3]
    assert "teacher_notes" not in view.text and "generations" not in view.text
    assert "test_mock 私有参考答案" not in view.text
    # Editing the next version cannot change the current student's visualization.
    next_row = new_draft(client, teacher, row)
    next_content = writable_content(lesson_of(next_row))
    next_content["blocks"][0]["spec"]["end"] = 10
    next_path = f"/api/v1/teacher/course-editions/{next_row['id']}/sections/{SECTION}/lesson"
    changed = client.put(next_path, headers=teacher, json=dict(
        revision=next_row["revision"], content_revision=lesson_of(next_row)["content_revision"],
        reason="test_mock 下一版", content=next_content))
    assert changed.status_code == 200, changed.text
    assert client.get(student_path, headers=headers()).json()["data"]["lesson"]["blocks"][0]["spec"]["end"] == 0
    assert head["id"] != row["id"]


def test_visual_caption_still_requires_real_citations_and_verified_public_content(client, headers, factory, monkeypatch):
    teacher, _, _, head = published_lesson(client, headers, factory, monkeypatch)
    draft = new_draft(client, teacher, head)
    value = writable_content(lesson_of(draft))
    block = copy.deepcopy(content()["blocks"][0])
    block["caption"] = {**text("据来源讲解"), "origin": "textbook_based", "citation_ids": ["missing"]}
    value["blocks"].append(block)
    path = f"/api/v1/teacher/course-editions/{draft['id']}/sections/{SECTION}/lesson"
    payload = dict(revision=draft["revision"], content_revision=lesson_of(draft)["content_revision"],
                   reason="test_mock 来源检查", content=value)
    invalid = client.put(path, headers=teacher, json=payload)
    assert invalid.status_code == 422, invalid.text
    block["caption"] = {**text("待核实的教学解释"), "origin": "inference", "note": "test_mock 待核实"}
    response = client.put(path, headers=teacher, json=payload)
    assert response.status_code == 200, response.text
    row = response.json()["data"]
    assert client.post(f"/api/v1/teacher/course-editions/{row['id']}/submit", headers=teacher,
                       json=dict(revision=row["revision"])).status_code == 422
    student = client.get(f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=headers())
    assert "待核实的教学解释" not in student.text
