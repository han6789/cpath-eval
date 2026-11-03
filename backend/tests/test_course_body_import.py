"""Reviewed course body import: explicit draft, review/publication, student read."""

from sqlalchemy import select

from app.adapters.embedding import space
from app.config import get_settings
from app.models import CourseDocument, CourseEdition, DocumentChunk
from tests.test_book_analysis import book  # noqa: F401 -- dependency of planning/body fixtures
from tests.test_course_plans import planning  # noqa: F401 -- dependency of body fixture
from tests.test_course_bodies import body, drain, queue, read, review  # noqa: F401 -- isolated fixtures/helpers


def index_document(factory):
    with factory() as db:
        document = db.scalar(select(CourseDocument).where(CourseDocument.course_id == "course-c"))
        document.status, document.published = "indexed", True
        document.embedding_space = space(get_settings())
        for chunk in db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == document.id)):
            chunk.vector = [1.0, 0.0]
        db.commit()
        return document.id


def imported(client, workspace, **changes):
    return client.post(
        f"/api/v1/teacher/course-bodies/{workspace['id']}/import-edition",
        headers=workspace["teacher"],
        json={"expected_edition_id": None, "reason": "test_mock import", **changes},
    )


def transition(client, teacher, edition_id, action, revision, **payload):
    return client.post(
        f"/api/v1/teacher/course-editions/{edition_id}/{action}",
        headers=teacher,
        json={"revision": revision, **payload},
    )


def test_reviewed_body_imports_reviews_publishes_and_students_read(client, factory, body, headers):  # noqa: F811
    assert queue(client, body).status_code == 201
    drain(factory)
    assert review(client, body).status_code == 200
    assert imported(client, body).status_code == 422  # document not indexed yet
    document_id = index_document(factory)

    response = imported(client, body)
    assert response.status_code == 201, response.text
    data = response.json()["data"]
    assert data["counts"]["sections"] == 2 and data["counts"]["blocks"] == 10
    assert data["counts"]["citations"] == 34
    assert data["counts"]["documents"] == ["test_mock-whole-book.txt"]
    assert data["edition"]["origin"] == "course_body_import"
    assert data["edition"]["source_body_id"] == body["id"]
    assert data["already_imported"] is False
    edition_id = data["edition"]["id"]

    replay = imported(client, body)
    assert replay.status_code == 201
    assert replay.json()["data"]["edition"]["id"] == edition_id
    assert replay.json()["data"]["already_imported"] is True

    teacher = body["teacher"]
    view = client.get(f"/api/v1/teacher/course-editions/{edition_id}", headers=teacher)
    assert view.status_code == 200
    edition = view.json()["data"]
    assert edition["source_body_id"] == body["id"]
    assert len(edition["curriculum"]["lessons"]) == 2
    assert edition["curriculum"]["resources"] == [
        {
            "kind": "document",
            "target_id": document_id,
            "knowledge_ids": sorted(
                node["id"] for node in edition["curriculum"]["nodes"] if node["kind"] == "KnowledgePoint"
            ),
            "skill_ids": [],
            "visibility": "student",
            "source": {
                "kind": "existing",
                "reference_id": document_id,
                "revision": "",
                "locator": "已审核正文引用的课程教材",
                "quote": "",
                "chunk_id": None,
                "char_start": None,
                "char_end": None,
            },
        }
    ]
    for lesson in edition["curriculum"]["lessons"]:
        assert lesson["content_revision"] == 1
        assert lesson["active_generation_id"] in {g["id"] for g in lesson["generations"]}
        generation = next(g for g in lesson["generations"] if g["id"] == lesson["active_generation_id"])
        assert generation["disposition"] == "adopted"
        assert generation["prompt_version"] == "course-body-import.v1"
        assert generation["candidate"]["blocks"] == lesson["blocks"]
        assert lesson["resource_links"] == [{"kind": "document", "target_id": document_id}]

    submitted = transition(client, teacher, edition_id, "submit", 0)
    assert submitted.status_code == 200, submitted.text
    reviewed = transition(
        client, teacher, edition_id, "review", submitted.json()["data"]["revision"],
        approved=True, reason="test_mock import reviewed",
    )
    assert reviewed.status_code == 200, reviewed.text
    published = transition(client, teacher, edition_id, "publish", reviewed.json()["data"]["revision"])
    assert published.status_code == 200, published.text
    assert published.json()["data"]["status"] == "published"
    replay_published = imported(client, body, expected_edition_id=edition_id)
    assert replay_published.status_code == 201, replay_published.text
    replay_data = replay_published.json()["data"]
    assert replay_data["edition"]["id"] == edition_id and replay_data["already_imported"] is True

    student = headers()
    assert client.post(
        f"/api/v1/teacher/course-bodies/{body['id']}/import-edition",
        headers=student,
        json={"expected_edition_id": edition_id, "reason": "test_mock student"},
    ).status_code == 403
    structure = client.get("/api/v1/courses/course-c/structure", headers=student).json()["data"]
    assert structure["status"] == "published" and structure["edition_id"] == edition_id
    assert len([n for n in structure["nodes"] if n["kind"] == "Section"]) == 2
    assert structure["resources"][0]["target_id"] == document_id
    for section_id in body["sections"]:
        lesson = client.get(
            f"/api/v1/courses/course-c/sections/{section_id}/lesson?expected_edition_id={edition_id}",
            headers=student,
        )
        assert lesson.status_code == 200, lesson.text
        payload = lesson.json()["data"]
        assert payload["availability"] == "available"
        assert len(payload["lesson"]["blocks"]) == 5
        assert payload["lesson"]["citations"]
        assert "teacher_notes" not in lesson.text
    learning = client.get("/api/v1/courses/course-c/learning", headers=student).json()["data"]
    assert learning["status"] == "published"
    assert learning["totals"] == {"sections": 2, "available_sections": 2, "read_sections": 0}
    assert client.get(f"/api/v1/teacher/course-editions/{edition_id}", headers=student).status_code == 403
    with factory() as db:
        assert db.scalar(select(CourseEdition).where(CourseEdition.source_body_id == body["id"])).id == edition_id


def test_import_requires_reviewed_body_and_current_head(client, factory, body):  # noqa: F811
    index_document(factory)
    assert imported(client, body).status_code == 409
    assert queue(client, body).status_code == 201
    drain(factory)
    assert review(client, body).status_code == 200
    first = imported(client, body)
    assert first.status_code == 201
    assert imported(client, body, expected_edition_id="other-edition").status_code == 409
    assert read(client, body)["status"] == "reviewed"
