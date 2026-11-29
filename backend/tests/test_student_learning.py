"""I4 course learning summary, real learner facts and resumable reading position."""

import csv
import io

from sqlalchemy import select

from app.models import Course, CourseEdition, CourseLearningProgress
from .student_learning_support import (
    COURSE,
    EXTRA_SECTION,
    force_llm_path_with_missing_admission,
    make_accepted_submission,
    position_body,
    progress_count,
    publish_learning_course,
    section_view,
    set_document_published,
    summary,
    write_position,
)
from .test_lesson_content import SECTION


def test_legacy_course_has_no_fabricated_progress_and_rejects_writes(client, headers, factory):
    student = headers()
    response = summary(client, student)
    data = response.json()["data"]
    assert response.headers["cache-control"] == "no-store"
    assert data["version"] == "course-learning.v1"
    assert data["status"] == "legacy_compatibility"
    assert data["edition_id"] is None and data["number"] is None
    assert data["sections"] == [] and data["knowledge"] == [] and data["practices"] == []
    assert data["totals"] == {"sections": 0, "available_sections": 0, "read_sections": 0}
    assert data["position"] is None and data["resume"]["status"] == "none"
    assert data["progress_revision"] == 0 and data["last_write_id"] is None
    assert progress_count(factory) == 0

    assert client.get(
        f"/api/v1/courses/{COURSE}/learning", headers=student, params={"expected_edition_id": "missing-edition"}
    ).status_code == 409
    assert client.get(
        f"/api/v1/courses/{COURSE}/learning", headers=student, params={"expected_edition_id": "bad id"}
    ).status_code == 422
    body = {
        "version": "course-position-write.v1",
        "edition_id": "missing-edition",
        "revision": 0,
        "write_id": "legacy-write-001",
        "section_id": SECTION,
        "content_revision": 1,
        "block_id": "legacy-block",
        "offset_ratio": 0,
        "read_block_ids": [],
    }
    assert write_position(client, student, body).status_code == 409
    assert progress_count(factory) == 0
    assert client.get(f"/api/v1/courses/{COURSE}/learning").status_code == 401

    with factory() as db:
        db.add(Course(id="course-x", title="外部课程", description="未选课"))
        db.commit()
    assert client.get("/api/v1/courses/course-x/learning", headers=student).status_code == 404
    assert client.put("/api/v1/courses/course-x/learning-position", headers=student, json=body).status_code == 404


def test_published_summary_directory_and_empty_learner_facts(client, headers, factory, monkeypatch):
    teacher, published = publish_learning_course(client, headers, factory, monkeypatch)
    student, other = headers(), headers("student2")
    response = summary(client, student, expected_edition_id=published["id"])
    data = response.json()["data"]
    assert response.headers["cache-control"] == "no-store"
    assert data["status"] == "published"
    assert data["edition_id"] == published["id"] and data["number"] == published["number"]
    assert data["progress_revision"] == 0 and data["last_write_id"] is None
    assert data["position"] is None and data["resume"]["status"] == "none"
    assert data["totals"] == {"sections": 2, "available_sections": 1, "read_sections": 0}
    assert [row["section_id"] for row in data["sections"]] == [SECTION, EXTRA_SECTION]

    section = section_view(data)
    assert section["availability"] == "available"
    assert section["content_revision"] == 1 and len(section["block_ids"]) == 5
    assert section["read_block_ids"] == [] and section["reading_state"] == "not_started"
    assert section["previously_read"] is False
    empty = section_view(data, EXTRA_SECTION)
    assert empty["availability"] == "not_authored"
    assert empty["content_revision"] is None and empty["block_ids"] == []
    assert empty["reading_state"] is None and empty["previously_read"] is False

    assert [row["knowledge_id"] for row in data["knowledge"]] == ["kp-02-06", "kp-02-07", "kp-02-15"]
    assert all(row["mastery"] is None and row["observations"] == 0 for row in data["knowledge"])
    assert all(row["knowledge_status"] == "unobserved" for row in data["knowledge"])
    assert all(row["data_source"] == "unobserved_prior" for row in data["knowledge"])
    assert all(row["has_pass_evidence"] is False for row in data["knowledge"])
    assert len(data["practices"]) == 1
    practice = data["practices"][0]
    assert practice["section_id"] == SECTION and practice["problem_id"] == "problem-005"
    assert practice["latest"] is None and practice["has_accepted"] is False
    assert practice["admission"]["ready"] is True
    assert progress_count(factory) == 0

    assert client.get(
        f"/api/v1/courses/{COURSE}/learning", headers=student, params={"expected_edition_id": "stale"}
    ).status_code == 409
    other_data = summary(client, other).json()["data"]
    assert other_data["progress_revision"] == 0 and other_data["totals"]["read_sections"] == 0
    assert teacher is not None


def test_mock_release_submission_records_pass_without_mastery_or_adaptive_admission(client, headers, factory, monkeypatch):
    teacher, published = publish_learning_course(client, headers, factory, monkeypatch)
    student = headers()
    submission_id = make_accepted_submission(client, student, factory)
    data = summary(client, student).json()["data"]
    states = {row["knowledge_id"]: row for row in data["knowledge"]}
    assert states["kp-02-06"]["observations"] == 0
    assert states["kp-02-06"]["mastery"] is None
    assert states["kp-02-06"]["has_pass_evidence"] is True
    assert states["kp-02-15"]["has_pass_evidence"] is True
    assert states["kp-02-07"]["observations"] == 0
    assert states["kp-02-07"]["mastery"] is None
    assert states["kp-02-07"]["has_pass_evidence"] is False
    practice = data["practices"][0]
    assert practice["latest"]["id"] == submission_id
    assert practice["latest"]["status"] == "accepted"
    assert practice["latest"]["judge_mode"] == "test_mock"
    assert practice["has_accepted"] is True
    assert practice["admission"]["ready"] is True

    force_llm_path_with_missing_admission(factory)
    blocked = summary(client, student).json()["data"]["practices"][0]
    assert blocked["admission"]["ready"] is True
    assert "先修" not in blocked["admission"]["message"]
    assert blocked["has_accepted"] is True
    assert teacher is not None and published is not None


def test_position_first_write_idempotency_union_and_read_state(client, headers, factory, monkeypatch):
    _, published = publish_learning_course(client, headers, factory, monkeypatch)
    student, other = headers(), headers("student2")
    data = summary(client, student).json()["data"]
    section = section_view(data)
    blocks = section["block_ids"]

    body = position_body(data)
    first = write_position(client, student, body)
    assert first.status_code == 200, first.text
    assert first.headers["cache-control"] == "no-store"
    saved = first.json()["data"]
    assert saved["version"] == "course-position.v1"
    assert saved["course_id"] == COURSE and saved["edition_id"] == published["id"]
    assert saved["progress_revision"] == 1 and saved["last_write_id"] == body["write_id"]
    assert saved["position"]["section_id"] == SECTION
    assert saved["position"]["block_id"] == blocks[0]
    assert saved["position"]["offset_ratio"] == 0.25
    assert saved["position"]["updated_at"].endswith("+00:00")
    assert saved["section"]["read_block_ids"] == [blocks[0]]
    assert saved["section"]["reading_state"] == "in_progress"
    assert progress_count(factory) == 1

    replay = write_position(client, student, body)
    assert replay.status_code == 200 and replay.json()["data"]["progress_revision"] == 1
    assert progress_count(factory) == 1
    conflict = write_position(client, student, {**body, "offset_ratio": 0.5})
    assert conflict.status_code == 409

    second_body = position_body(
        data,
        revision=1,
        write_id="i4-write-0002",
        block_id=blocks[1],
        offset_ratio=0.4,
        read_block_ids=[blocks[0], blocks[1], blocks[1]],
    )
    second = write_position(client, student, second_body)
    assert second.status_code == 200, second.text
    assert second.json()["data"]["progress_revision"] == 2
    assert second.json()["data"]["section"]["read_block_ids"] == [blocks[0], blocks[1]]
    assert write_position(client, student, body).status_code == 409

    third_body = position_body(data, revision=2, write_id="i4-write-0003", read_block_ids=[])
    third = write_position(client, student, third_body)
    assert third.status_code == 200, third.text
    assert third.json()["data"]["section"]["read_block_ids"] == [blocks[0], blocks[1]]
    assert third.json()["data"]["section"]["reading_state"] == "in_progress"

    all_body = position_body(
        data,
        revision=3,
        write_id="i4-write-0004",
        block_id=blocks[-1],
        offset_ratio=1,
        read_block_ids=blocks,
    )
    all_read = write_position(client, student, all_body)
    assert all_read.status_code == 200, all_read.text
    assert all_read.json()["data"]["section"]["reading_state"] == "read"
    assert all_read.json()["data"]["position"]["offset_ratio"] == 1

    persisted = summary(client, headers()).json()["data"]
    assert persisted["progress_revision"] == 4
    assert persisted["last_write_id"] == "i4-write-0004"
    assert persisted["position"]["section_id"] == SECTION
    assert persisted["totals"]["read_sections"] == 1
    assert section_view(persisted)["reading_state"] == "read"
    assert persisted["resume"]["status"] == "current"
    assert persisted["resume"]["block_id"] == blocks[-1]
    assert persisted["resume"]["href"].endswith(f"#block-{blocks[-1]}")
    other_data = summary(client, other).json()["data"]
    assert other_data["progress_revision"] == 0
    assert other_data["totals"]["read_sections"] == 0

    stale = write_position(client, student, position_body(data, revision=0, write_id="i4-write-stale"))
    assert stale.status_code == 409
    wrong_revision = write_position(
        client, student, position_body(data, revision=4, write_id="i4-write-bad-rev", content_revision=99)
    )
    assert wrong_revision.status_code == 409
    bad_block = write_position(
        client, student, position_body(data, revision=4, write_id="i4-write-bad-block", block_id="not-a-block")
    )
    assert bad_block.status_code == 422
    bad_read = write_position(
        client,
        student,
        position_body(data, revision=4, write_id="i4-write-bad-read", read_block_ids=["not-a-block"]),
    )
    assert bad_read.status_code == 422
    bad_section = write_position(
        client,
        student,
        {
            **position_body(data, revision=4, write_id="i4-write-bad-section"),
            "section_id": "missing",
        },
    )
    assert bad_section.status_code == 422
    empty_section = write_position(
        client,
        student,
        {
            **position_body(data, revision=4, write_id="i4-write-empty"),
            "section_id": EXTRA_SECTION,
        },
    )
    assert empty_section.status_code == 409
    assert write_position(client, student, {**body, "offset_ratio": 1.5}).status_code == 422
    assert write_position(client, student, {**body, "user_id": "student"}).status_code == 422
    assert write_position(client, student, {**body, "version": "other.v1"}).status_code == 422
    assert progress_count(factory) == 1


def test_teacher_read_completion_uses_current_available_blocks_and_matches_export(
    client, headers, factory, monkeypatch
):
    _, original = publish_learning_course(client, headers, factory, monkeypatch)
    teacher = headers("teacher")
    data = summary(client, headers()).json()["data"]
    section = section_view(data)
    blocks = section["block_ids"]

    # Keep a real prior publication in history, then point the course head at a
    # new immutable edition. Its progress row must not be counted as current.
    with factory() as db:
        old = db.get(CourseEdition, original["id"])
        historical = CourseEdition(
            id="teacher-read-historical-edition",
            course_id=old.course_id,
            number=old.number + 1,
            author_id=old.author_id,
            base_id=old.id,
            revision=old.revision,
            status="published",
            origin="teacher",
            payload=old.payload,
            reviewed_fingerprint=old.reviewed_fingerprint,
        )
        db.add(historical)
        db.flush()
        from app.models import CoursePublication, Enrollment, User

        publication = db.get(CoursePublication, "course-c")
        publication.edition_id = historical.id
        db.add(User(id="read-progress-student", username="read-progress-student",
                    display_name="进度测试学生", role="student", password_hash="test_mock"))
        db.flush()
        db.add(Enrollment(user_id="read-progress-student", class_id="class-demo"))

        db.add_all([
            # Partial read and a stale block ID cannot count as completion.
            CourseLearningProgress(user_id="student", course_id="course-c", edition_id=historical.id,
                revision=1, sections={section["section_id"]: {"content_revision": section["content_revision"],
                    "read_block_ids": [blocks[0], "removed-block"]}, "i4-empty-section": {
                    "content_revision": 1, "read_block_ids": ["stale-empty-block"]}}),
            # One valid full current read counts exactly once.
            CourseLearningProgress(user_id="student2", course_id="course-c", edition_id=historical.id,
                revision=1, sections={section["section_id"]: {"content_revision": section["content_revision"],
                    "read_block_ids": blocks}}),
            # The same student's old edition is ignored even though its block IDs match.
            CourseLearningProgress(user_id="student2", course_id="course-c", edition_id=original["id"],
                revision=1, sections={section["section_id"]: {"content_revision": section["content_revision"],
                    "read_block_ids": blocks}}),
            # Full block coverage under a stale content revision is invalid.
            CourseLearningProgress(user_id="read-progress-student", course_id="course-c", edition_id=historical.id,
                revision=1, sections={section["section_id"]: {"content_revision": section["content_revision"] + 1,
                    "read_block_ids": blocks}, "i4-empty-section": {"content_revision": 1,
                    "read_block_ids": ["stale-empty-block"]}}),
        ])
        db.commit()

    overview = client.get("/api/v1/teacher/overview?course_id=course-c", headers=teacher)
    assert overview.status_code == 200, overview.text
    data = overview.json()["data"]
    assert data["progress"]["courses"] == [
        {"course_id": "course-c", "students": 3, "tracked_sections": 6, "read_sections": 1}
    ]
    learners = {row["id"]: row["read_sections"] for row in data["students"]}
    assert learners == {"read-progress-student": 0, "student": 0, "student2": 1}

    detail = client.get("/api/v1/teacher/students/student2?course_id=course-c", headers=teacher)
    assert detail.status_code == 200
    assert detail.json()["data"]["progress"]["courses"][0]["read_sections"] == 1
    partial = client.get("/api/v1/teacher/students/student?course_id=course-c", headers=teacher)
    assert partial.status_code == 200
    assert partial.json()["data"]["progress"]["courses"][0]["read_sections"] == 0

    report = client.get("/api/v1/teacher/report.csv?course_id=course-c", headers=teacher)
    rows = list(csv.DictReader(io.StringIO(report.text.lstrip("\ufeff"))))
    assert {row["学生ID"]: int(row["已阅小节数"]) for row in rows} == learners

    # With no publication head, saved history is not presented as current reads.
    with factory() as db:
        from app.models import CoursePublication

        db.delete(db.get(CoursePublication, "course-c"))
        db.commit()
    unpublished = client.get("/api/v1/teacher/overview?course_id=course-c", headers=teacher)
    assert unpublished.status_code == 200
    assert all(row["read_sections"] == 0 for row in unpublished.json()["data"]["students"])
    detail = client.get("/api/v1/teacher/students/student2?course_id=course-c", headers=teacher)
    assert detail.json()["data"]["progress"]["courses"][0]["read_sections"] == 0
    report = client.get("/api/v1/teacher/report.csv?course_id=course-c", headers=teacher)
    rows = list(csv.DictReader(io.StringIO(report.text.lstrip("\ufeff"))))
    assert all(int(row["已阅小节数"]) == 0 for row in rows)


def test_withdrawn_document_hides_content_and_recovers_read_marks(client, headers, factory, monkeypatch):
    teacher, _ = publish_learning_course(client, headers, factory, monkeypatch)
    student = headers()
    data = summary(client, student).json()["data"]
    all_body = position_body(data, write_id="i4-withdraw-001", read_block_ids=section_view(data)["block_ids"])
    assert write_position(client, student, all_body).status_code == 200
    assert summary(client, student).json()["data"]["totals"]["read_sections"] == 1

    set_document_published(client, teacher, False)
    withdrawn = summary(client, student).json()["data"]
    section = section_view(withdrawn)
    assert section["availability"] == "unavailable"
    assert section["block_ids"] == [] and section["read_block_ids"] == []
    assert section["reading_state"] is None and section["previously_read"] is True
    assert withdrawn["totals"]["available_sections"] == 0
    assert withdrawn["totals"]["read_sections"] == 0
    assert withdrawn["resume"]["status"] == "unavailable"
    assert withdrawn["position"] is not None
    lesson = client.get(f"/api/v1/courses/{COURSE}/sections/{SECTION}/lesson", headers=student)
    assert lesson.status_code == 200
    assert lesson.json()["data"]["availability"] == "unavailable"
    assert lesson.json()["data"]["lesson"] is None

    set_document_published(client, teacher, True)
    restored = summary(client, student).json()["data"]
    section = section_view(restored)
    assert section["availability"] == "available"
    assert section["reading_state"] == "read"
    assert section["previously_read"] is True
    assert restored["totals"]["read_sections"] == 1
    assert restored["resume"]["status"] == "current"


def test_new_edition_resume_and_block_edge_states(client, headers, factory, monkeypatch):
    teacher, published = publish_learning_course(client, headers, factory, monkeypatch)
    student = headers()
    data = summary(client, student).json()["data"]
    body = position_body(data, write_id="i4-resume-001")
    assert write_position(client, student, body).status_code == 200
    old_edition = published["id"]

    created = client.post(
        f"/api/v1/teacher/courses/{COURSE}/editions",
        headers=teacher,
        json={"expected_edition_id": old_edition},
    )
    assert created.status_code == 201, created.text
    row = created.json()["data"]
    for action, extra in (
        ("submit", {}),
        ("review", {"approved": True, "reason": "I4 续学版本迁移测试"}),
        ("publish", {}),
    ):
        response = client.post(
            f"/api/v1/teacher/course-editions/{row['id']}/{action}",
            headers=teacher,
            json={"revision": row["revision"], **extra},
        )
        assert response.status_code == 200, response.text
        row = response.json()["data"]
    new_edition = row["id"]
    assert new_edition != old_edition

    moved = summary(client, student).json()["data"]
    assert moved["edition_id"] == new_edition
    assert moved["progress_revision"] == 0
    assert moved["position"] is None
    assert moved["resume"]["status"] == "edition_changed"
    assert moved["resume"]["source_edition_id"] == old_edition
    assert moved["resume"]["section_id"] == SECTION
    assert moved["resume"]["block_id"] is None
    assert moved["resume"]["offset_ratio"] == 0
    assert moved["resume"]["href"] == f"/courses/{COURSE}/sections/{SECTION}?edition={new_edition}"
    assert progress_count(factory) == 1

    current_body = position_body(moved, write_id="i4-resume-new")
    current = write_position(client, student, current_body)
    assert current.status_code == 200, current.text
    assert current.json()["data"]["progress_revision"] == 1

    with factory() as db:
        progress = db.scalar(
            select(CourseLearningProgress).where(CourseLearningProgress.edition_id == new_edition)
        )
        position = dict(progress.position)
        position["section_id"] = "removed-section"
        progress.position = position
        db.commit()
    removed = summary(client, student).json()["data"]
    assert removed["resume"]["status"] == "section_removed"
    assert removed["resume"]["href"] == f"/courses/{COURSE}/chapters"
    assert removed["position"]["section_id"] == "removed-section"

    with factory() as db:
        progress = db.scalar(
            select(CourseLearningProgress).where(CourseLearningProgress.edition_id == new_edition)
        )
        position = dict(progress.position)
        position["section_id"] = SECTION
        position["block_id"] = "removed-block"
        progress.position = position
        db.commit()
    changed = summary(client, student).json()["data"]
    assert changed["resume"]["status"] == "block_changed"
    assert changed["resume"]["href"] == f"/courses/{COURSE}/sections/{SECTION}?edition={new_edition}"
