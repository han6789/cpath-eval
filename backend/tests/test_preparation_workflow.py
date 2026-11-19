"""test_mock: isolated SQL verifies editing reuse and atomic teacher review; no services."""

import pytest
from sqlalchemy import func, select

from app.models import CourseEdition, CourseReview, Enrollment
from app.services import curriculum
from tests.test_curriculum import draft, pilot, publish


def edit(client, teacher, baseline=None, course="course-c"):
    return client.post(f"/api/v1/teacher/course-management/{course}/editing-draft", headers=teacher,
                       json={"expected_edition_id": baseline})


def prepare(client, teacher, row, **overrides):
    return client.post(f"/api/v1/teacher/course-editions/{row['id']}/prepare-publication", headers=teacher,
                       json={"revision": row["revision"], "acknowledge_review": True,
                             "reason": "test_mock explicit teacher review", **overrides})


def test_editing_current_publication_reuses_draft_without_changing_students(client, headers, factory):
    teacher = headers("teacher")
    head = publish(client, teacher, draft(client, teacher, pilot(factory)))
    first = edit(client, teacher, head["id"])
    assert first.status_code == 200, first.text
    row = first.json()["data"]
    assert row["status"] == "draft" and row["base_id"] == head["id"]
    assert row["curriculum"] == head["curriculum"]
    for _ in range(2):
        assert edit(client, teacher, head["id"]).json()["data"]["id"] == row["id"]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CourseEdition)) == 2
    view = client.get("/api/v1/courses/course-c/structure", headers=headers()).json()["data"]
    assert view["edition_id"] == head["id"]
    assert edit(client, teacher).status_code == 409
    assert edit(client, headers(), head["id"]).status_code == 403
    assert edit(client, teacher, head["id"], "test_mock-other").status_code == 404


def test_blank_course_edit_reuses_one_draft(client, headers, factory):
    teacher = headers("teacher")
    assert client.post("/api/v1/teacher/course-management", headers=teacher,
                       json={"id": "test_mock-blank", "title": "test_mock blank"}).status_code == 201
    first = edit(client, teacher, course="test_mock-blank").json()["data"]
    assert first["status"] == "draft" and first["curriculum"]["nodes"] == []
    assert edit(client, teacher, course="test_mock-blank").json()["data"]["id"] == first["id"]


def test_course_settings_can_be_filled_after_creation_without_duplicate_enrollment(client, headers, factory):
    teacher = headers("teacher")
    course_id = "test_mock-settings"
    assert client.post("/api/v1/teacher/course-management", headers=teacher,
                       json={"id": course_id, "title": "test_mock course settings"}).status_code == 201
    path = f"/api/v1/teacher/course-management/{course_id}/settings"
    assert client.get(path, headers=headers()).status_code == 403
    assert client.get("/api/v1/teacher/course-management/no-course/settings", headers=teacher).status_code == 404
    settings = client.get(path, headers=teacher).json()["data"]
    assert settings["description"] == "" and settings["classes"][0]["student_ids"] == []
    assert "student" in {row["id"] for row in settings["students"]}
    class_id = settings["classes"][0]["id"]
    change = {"expected_description": "", "description": "First lesson", "class_id": class_id,
              "add_student_ids": ["student"]}
    assert client.put(path, headers=teacher, json={**change, "class_id": "outside-course"}).status_code == 422
    assert client.put(path, headers=teacher, json={**change, "add_student_ids": ["outside-scope"]}).status_code == 422
    for _ in range(2):
        updated = client.put(path, headers=teacher, json=change)
        assert updated.status_code == 200, updated.text
        assert updated.json()["data"]["classes"][0]["student_ids"] == ["student"]
    assert client.put(path, headers=teacher, json={**change, "description": "Stale change"}).status_code == 409
    assert client.get(path, headers=teacher).json()["data"]["description"] == "First lesson"
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Enrollment).where(Enrollment.class_id == class_id)) == 1


def test_one_teacher_confirmation_prepares_but_does_not_publish(client, headers, factory):
    teacher = headers("teacher")
    row = draft(client, teacher, pilot(factory))
    assert prepare(client, teacher, row, acknowledge_review=False).status_code == 422
    assert prepare(client, teacher, row, reason="   ").status_code == 422
    assert prepare(client, headers(), row).status_code == 403
    response = prepare(client, teacher, row)
    assert response.status_code == 200, response.text
    approved = response.json()["data"]
    assert approved["status"] == "approved" and approved["revision"] == row["revision"] + 2
    assert len(approved["reviews"]) == 1
    assert approved["reviews"][0]["reason"] == "test_mock explicit teacher review"
    view = client.get("/api/v1/courses/course-c/structure", headers=headers()).json()["data"]
    assert view["edition_id"] is None
    assert prepare(client, teacher, row).status_code == 409
    assert client.post(f"/api/v1/teacher/course-editions/{row['id']}/publish", headers=teacher,
                       json={"revision": approved["revision"]}).status_code == 200


def test_review_failure_rolls_back_submission(client, headers, factory, monkeypatch):
    teacher = headers("teacher")
    row = draft(client, teacher, pilot(factory))
    original = curriculum.validate
    calls = []

    def fail_second(*args, **kwargs):
        calls.append(True)
        if len(calls) == 2:
            raise RuntimeError("test_mock second validation failure")
        return original(*args, **kwargs)

    monkeypatch.setattr(curriculum, "validate", fail_second)
    with pytest.raises(RuntimeError, match="test_mock second validation failure"):
        prepare(client, teacher, row)
    with factory() as db:
        actual = db.get(CourseEdition, row["id"])
        assert actual.status == "draft" and actual.revision == row["revision"]
        assert db.scalar(select(func.count()).select_from(CourseReview)) == 0


def test_preparing_invalid_course_keeps_draft_and_supports_existing_submission(client, headers, factory):
    teacher = headers("teacher")
    invalid = draft(client, teacher, {"nodes": [], "relations": [], "resources": []})
    assert prepare(client, teacher, invalid).status_code == 422
    with factory() as db:
        assert db.get(CourseEdition, invalid["id"]).status == "draft"
    row = draft(client, teacher, pilot(factory))
    submitted = client.post(f"/api/v1/teacher/course-editions/{row['id']}/submit", headers=teacher,
                            json={"revision": row["revision"]}).json()["data"]
    assert prepare(client, teacher, submitted).json()["data"]["status"] == "approved"
