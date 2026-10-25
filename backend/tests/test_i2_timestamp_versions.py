"""UTC identity across SQLite expiration; no external services."""

from datetime import datetime, timedelta, timezone

import pytest

from app.models import CourseDocument, CourseEdition, Problem
from app.services.curriculum import validate
from app.services.source_versions import timestamp_key, timestamp_matches
from .test_curriculum import draft, pilot


@pytest.mark.parametrize("revision", [
    "2026-10-25T10:20:30.123456", "2026-10-25T10:20:30.123456+00:00",
    "2026-10-25T10:20:30.123456Z", "2026-10-25T18:20:30.123456+08:00",
])
def test_same_timestamp_accepts_naive_utc_and_equivalent_offsets(revision):
    value = datetime(2026, 10, 25, 10, 20, 30, 123456)
    assert timestamp_matches(revision, value)
    assert timestamp_matches(revision, value.replace(tzinfo=timezone.utc))
    assert not timestamp_matches(revision, value + timedelta(microseconds=1))


def test_content_hash_and_malformed_values_are_not_timestamp_versions():
    value = datetime.now(timezone.utc)
    assert not timestamp_matches("a" * 64, value)
    assert not timestamp_matches("invalid", value)
    assert timestamp_key(value) == timestamp_key(value.replace(tzinfo=None))


def test_resource_fingerprint_survives_sqlite_timezone_round_trip(client, headers, factory):
    data = pilot(factory)
    row = draft(client, headers("teacher"), data)
    with factory() as db:
        edition = db.get(CourseEdition, row["id"])
        problem = db.get(Problem, data["resources"][0]["target_id"])
        timestamp = problem.updated_at
        problem.updated_at = timestamp.replace(tzinfo=timezone.utc)
        with db.no_autoflush:
            _, before = validate(db, edition)
        db.expire(problem, ["updated_at"])
        _, after = validate(db, edition)
        assert before == after
        problem.updated_at = timestamp + timedelta(seconds=1)
        with db.no_autoflush:
            _, changed = validate(db, edition)
        assert changed != after
        db.rollback()


@pytest.mark.parametrize("offset_hours", [0, 8])
def test_api_document_timestamp_source_accepts_equivalent_zone_but_rejects_real_change(
    client, headers, factory, offset_hours,
):
    teacher = headers("teacher")
    uploaded = client.post("/api/v1/teacher/materials", headers=teacher,
        data={"course_id": "course-c"}, files={"file": ("version.txt", "变量声明".encode())})
    assert uploaded.status_code == 201
    doc = uploaded.json()["data"]
    instant = datetime.fromisoformat(doc["updated_at"])
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=timezone.utc)
    revision = instant.astimezone(timezone(timedelta(hours=offset_hours))).isoformat()
    chunks = client.get(f"/api/v1/teacher/materials/{doc['id']}/curriculum-chunks", headers=teacher).json()["data"]
    chunk = chunks["chunks"][0]
    data = pilot(factory)
    data["nodes"][2]["source"] = dict(kind="document", reference_id=doc["id"], revision=revision,
        locator=chunk["locator"], quote=chunk["content"], chunk_id=chunk["id"],
        char_start=0, char_end=len(chunk["content"]))
    row = draft(client, teacher, data)
    endpoint = f"/api/v1/teacher/course-editions/{row['id']}/submit"
    assert client.post(endpoint, headers=teacher, json={"revision": row["revision"]}).status_code == 200
    another = draft(client, teacher, data)
    with factory() as db:
        source_doc = db.get(CourseDocument, doc["id"])
        source_doc.updated_at += timedelta(seconds=1)
        db.commit()
    assert client.post(f"/api/v1/teacher/course-editions/{another['id']}/submit", headers=teacher,
        json={"revision": another["revision"]}).status_code == 409
