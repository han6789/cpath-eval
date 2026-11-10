"""test_mock: read-only progress over real isolated SQL workflows, no external services."""

from datetime import timedelta

from sqlalchemy import func, select

from app.models import BookAnalysis, CourseBody, CourseEdition, CoursePlan, User, now
from app.services import course_plans, course_scope
from tests.test_book_analysis import book, create  # noqa: F401 -- isolated source fixture
from tests.test_course_plans import planning, generate, get, confirm  # noqa: F401 -- isolated reviewed knowledge fixture
from tests.test_course_bodies import body, queue, drain, detail, adopt, review, read  # noqa: F401 -- isolated body fixture
from tests.test_lesson_content import prepare_base, new_draft
from tests.test_course_body_import import index_document


def progress(client, teacher, course="course-c", edition=None):
    response = client.get(f"/api/v1/teacher/course-management/{course}/preparation",
                          headers=teacher, params={"edition_id": edition} if edition else {})
    assert response.status_code == 200, response.text
    return response.json()["data"]


def test_empty_and_parsed_course_do_not_require_paid_indexing(client, headers, factory, book):  # noqa: F811
    teacher = book["teacher"]
    response = client.post("/api/v1/teacher/course-management", headers=teacher,
                           json=dict(id="test_mock-empty", title="test_mock course"))
    assert response.status_code == 201
    empty = progress(client, teacher, "test_mock-empty")
    assert empty["next"]["target"]["params"] == {"panel": "upload"}
    assert not empty["active"] and empty["published_number"] is None
    parsed = progress(client, teacher)
    assert parsed["next"]["target"]["params"] == {"panel": "fullbook"}
    assert parsed["edition_id"] is None
    assert not book["calls"]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(BookAnalysis)) == 0
        assert db.scalar(select(func.count()).select_from(CourseEdition)) == 0
    assert client.get("/api/v1/teacher/course-management/course-c/preparation", headers=headers()).status_code == 403
    assert client.get("/api/v1/teacher/course-management/unknown/preparation", headers=teacher).status_code == 404
    with factory() as db:
        original = db.scalar(select(User).where(User.username == "teacher"))
        db.add(User(id="test_mock-outsider", username="test_mock-outsider", display_name="test_mock", role="teacher",
                    password_hash=original.password_hash))
        db.commit()
    assert client.get("/api/v1/teacher/course-management/course-c/preparation",
                      headers=headers("test_mock-outsider")).status_code == 404


def test_analysis_and_outline_resume_existing_ids_without_calls(client, factory, book, planning):  # noqa: F811
    teacher = planning["teacher"]
    row = progress(client, teacher)
    assert row["next"]["target"]["params"] == {"tool": "extract", "analysis": planning["source"]}
    plan = generate(client, planning).json()["data"]
    row = progress(client, teacher)
    assert row["active"] and row["next"]["target"]["params"]["plan"] == plan["id"]
    assert not planning["calls"]
    assert course_plans.process_next(factory)
    plan = get(client, planning, plan["id"])
    row = progress(client, teacher)
    assert not row["active"] and row["next"]["target"]["params"]["plan"] == plan["id"]
    assert confirm(client, planning, plan).status_code == 200
    row = progress(client, teacher)
    assert row["next"]["target"]["params"] == {"tool": "body", "body_plan": plan["id"]}
    assert len(planning["calls"]) == 1
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CourseBody)) == 0


def test_body_adoption_review_import_and_release_remain_explicit(client, factory, body):  # noqa: F811
    teacher = body["teacher"]
    assert progress(client, teacher)["steps"][2]["detail"].startswith("0/2")
    assert queue(client, body).status_code == 201
    assert progress(client, teacher)["active"]
    drain(factory)
    assert not progress(client, teacher)["active"]
    adopt(client, body, detail(client, body))
    assert progress(client, teacher)["steps"][2]["detail"].startswith("1/2")
    assert review(client, body).status_code == 200
    row = progress(client, teacher)
    assert row["next"]["target"]["params"]["body_plan"] == body["plan"]
    assert row["edition_id"] is None
    with factory() as db:
        head = course_scope.published(db, "course-c")
        expected = head.id if head else None
    imported = client.post(f"/api/v1/teacher/course-bodies/{body['id']}/import-edition", headers=teacher,
                          json=dict(expected_edition_id=expected, reason="test_mock explicit import"))
    assert imported.status_code == 422  # Existing source/index guards still apply at import.
    index_document(factory)  # test_mock index receipt only; no embedding request.
    imported = client.post(f"/api/v1/teacher/course-bodies/{body['id']}/import-edition", headers=teacher,
                          json=dict(expected_edition_id=expected, reason="test_mock explicit import"))
    assert imported.status_code == 201, imported.text
    edition = imported.json()["data"]["edition"]
    row = progress(client, teacher)
    assert row["edition_id"] == edition["id"]
    assert row["next"]["target"]["params"] == {"tool": "edit", "editor": "release"}
    assert row["published_number"] is None
    assert len(body["calls"]) == 2
    assert read(client, body)["status"] == "reviewed"


def test_published_course_prefers_new_draft_and_preserves_explicit_history(client, headers, factory):
    teacher, head, _ = prepare_base(client, headers, factory)
    row = progress(client, teacher)
    assert row["edition_id"] == head["id"]
    draft = new_draft(client, teacher, head)
    row = progress(client, teacher)
    assert row["edition_id"] == draft["id"]
    assert row["next"]["target"]["params"]["editor"] == "lessons"
    assert row["published_number"] == head["number"]
    explicit = progress(client, teacher, edition=head["id"])
    assert explicit["edition_id"] == head["id"]
    assert explicit["next"]["target"]["params"]["editor"] == "release"
    assert client.post("/api/v1/teacher/course-management", headers=teacher,
                       json=dict(id="test_mock-other", title="test_mock other")).status_code == 201
    assert client.get("/api/v1/teacher/course-management/test_mock-other/preparation", headers=teacher,
                      params={"edition_id": head["id"]}).status_code == 404


def test_new_plan_using_older_knowledge_is_not_hidden_by_publication(client, headers, factory, planning):  # noqa: F811
    plan = generate(client, planning).json()["data"]
    teacher, head, _ = prepare_base(client, headers, factory)
    with factory() as db:
        db.get(BookAnalysis, planning["source"]).created_at = now() - timedelta(days=1)
        db.get(CoursePlan, plan["id"]).created_at = now() + timedelta(seconds=1)
        db.commit()
    row = progress(client, teacher)
    assert row["published_number"] == head["number"]
    assert row["next"]["target"]["params"]["plan"] == plan["id"]
    assert row["active"]
    assert not planning["calls"]


def test_queued_analysis_is_resumed_not_recreated(client, book):  # noqa: F811
    analysis = create(client, book)
    for _ in range(2):
        row = progress(client, book["teacher"])
        assert row["next"]["target"]["params"] == {"panel": "fullbook", "analysis": analysis["id"]}
        assert row["active"]
    assert not book["calls"]
