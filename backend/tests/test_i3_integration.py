"""Integration regressions use isolated SQL and explicit test_mock model output."""

import pytest

from app.models import CourseEdition, DocumentChunk, Problem
from .test_lesson_content import (
    generate, install_model, lesson_of, new_draft, prepare_base, publish_row,
    resolve, sample_output,
)
from .test_lesson_publication import published_lesson


def test_request_id_is_scoped_to_edition_even_when_history_is_copied(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    first, second = new_draft(client, teacher, head), new_draft(client, teacher, head)
    calls = []
    install_model(monkeypatch, sample_output(), calls)
    generated = generate(client, teacher, first, head).json()["data"]
    response = generate(client, teacher, second, head)
    assert response.status_code == 200, response.text
    assert response.json()["data"]["id"] == second["id"]
    assert len(calls) == 2
    adopted = resolve(client, teacher, generated, lesson_of(generated), "adopt").json()["data"]
    head = publish_row(client, teacher, adopted)
    third = new_draft(client, teacher, head)
    response = generate(client, teacher, third, head)
    assert response.status_code == 200, response.text
    history = lesson_of(response.json()["data"])["generations"]
    assert len(history) == 2
    assert {g["edition_id"] for g in history} == {first["id"], third["id"]}
    assert len(calls) == 3


@pytest.mark.parametrize("change", ["resource", "locator"])
def test_generation_rechecks_resource_and_chunk_metadata_after_model_wait(
    client, headers, factory, monkeypatch, change,
):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)

    def changed_context(context):
        with factory() as db:
            if change == "resource":
                db.get(Problem, "problem-005").description += " test_mock changed statement"
            else:
                db.get(DocumentChunk, "i3-chunk-while").locator += " test_mock changed locator"
            db.commit()
        return sample_output()

    install_model(monkeypatch, changed_context)
    response = generate(client, teacher, draft, head)
    assert response.status_code == 409, response.text
    with factory() as db:
        row = db.get(CourseEdition, draft["id"])
        assert row.revision == 0 and row.payload["version"] == "course-ontology.v1"


@pytest.mark.parametrize("change", ["resource", "uncited_tail"])
def test_adoption_rechecks_complete_original_context_not_just_quote_presence(
    client, headers, factory, monkeypatch, change,
):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)
    install_model(monkeypatch, sample_output())
    row = generate(client, teacher, draft, head).json()["data"]
    with factory() as db:
        if change == "resource":
            db.get(Problem, "problem-005").description += " test_mock changed statement"
        else:
            db.get(DocumentChunk, "i3-chunk-while").content += " test_mock changed outside quote"
        db.commit()
    response = resolve(client, teacher, row, lesson_of(row), "adopt")
    assert response.status_code == 409, response.text
    saved = client.get(f"/api/v1/teacher/course-editions/{row['id']}", headers=teacher).json()["data"]
    assert lesson_of(saved)["content_revision"] == 0
    assert lesson_of(saved)["generations"][0]["disposition"] == "pending"


def test_student_resource_link_obeys_binding_visibility_without_hiding_valid_text(
    client, headers, factory, monkeypatch,
):
    _, _, _, row = published_lesson(client, headers, factory, monkeypatch)
    with factory() as db:
        edition = db.get(CourseEdition, row["id"])
        import copy
        payload = copy.deepcopy(edition.payload)
        next(r for r in payload["resources"] if r["kind"] == "problem")["visibility"] = "teacher"
        edition.payload = payload
        db.commit()
    from .test_lesson_content import SECTION
    result = client.get(f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=headers()).json()["data"]
    assert result["availability"] == "available"
    problem = next(r for r in result["lesson"]["resources"] if r["kind"] == "problem")
    assert not problem["available"] and problem["href"] is None
    assert all(c["source"]["chunk_id"] and c["source"]["revision"] for c in result["lesson"]["citations"])
