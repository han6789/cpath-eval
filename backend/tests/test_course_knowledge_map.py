"""Isolated SQL publication tests; no AI/Embedding/Neo4j mocks presented as real data."""

from copy import deepcopy

from sqlalchemy import select

from app.models import Classroom, Course, CourseEdition, GraphNode, User
from .test_curriculum import draft, pilot, publish


def test_published_map_is_complete_read_only_and_strictly_versioned(client, headers, factory):
    teacher, student = headers("teacher"), headers()
    unpublished = client.get("/api/v1/courses/course-c/knowledge-map", headers=student).json()["data"]
    assert unpublished["status"] == "unpublished" and unpublished["nodes"] == []
    assert client.get("/api/v1/courses", headers=student).json()["data"] == []
    row = publish(client, teacher, draft(client, teacher, pilot(factory)))
    with factory() as db:
        payload = deepcopy(db.get(CourseEdition, row["id"]).payload)
        graph = [(n.id, n.name) for n in db.scalars(select(GraphNode).order_by(GraphNode.id))]
    result = client.get(f"/api/v1/courses/course-c/knowledge-map?expected_edition_id={row['id']}", headers=student)
    assert result.status_code == 200
    assert "course-c" in {c["id"] for c in client.get("/api/v1/courses", headers=student).json()["data"]}
    data = result.json()["data"]
    assert data["counts"] == dict(chapters=1, sections=1, knowledge_points=2)
    assert len(data["nodes"]) == 5 and len(data["edges"]) == 4
    assert {e["kind"] for e in data["edges"]} == {"CONTAINS"}
    expected_relations = [r for r in payload["relations"] if r["kind"] in {"PREREQUISITE_OF", "SIMILAR_TO"}]
    assert [(r["source"], r["target"], r["kind"]) for r in data["relations"]] == [(r["source"], r["target"], r["kind"]) for r in expected_relations]
    kid = next(n for n in data["nodes"] if n["kind"] == "KnowledgePoint")
    assert kid["chapter_id"] == "pilot-chapter" and kid["section_ids"] == ["pilot-section"]
    assert client.get("/api/v1/courses/course-c/knowledge-map?expected_edition_id=another-version", headers=student).status_code == 409
    assert client.get(f"/api/v1/courses/course-c/knowledge-map?expected_edition_id={row['id']}", headers=teacher).status_code == 200
    with factory() as db:
        assert db.get(CourseEdition, row["id"]).payload == payload
        assert [(n.id, n.name) for n in db.scalars(select(GraphNode).order_by(GraphNode.id))] == graph


def test_map_rejects_foreign_courses_before_exposing_version(client, headers, factory):
    with factory() as db:
        db.add(Course(id="foreign-map", title="NEVER_EXPOSE", description="private"))
        db.flush()
        # A different teacher owns the classroom; current student and teacher have no membership.
        other = User(id="map-other", username="map-other", display_name="other", role="teacher", password_hash="test_mock")
        db.add(other)
        db.flush()
        db.add(Classroom(id="map-other-class", title="private", course_id="foreign-map", teacher_id=other.id))
        db.commit()
    for account in ("student", "teacher"):
        response = client.get("/api/v1/courses/foreign-map/knowledge-map?expected_edition_id=secret", headers=headers(account))
        assert response.status_code == 404 and "NEVER_EXPOSE" not in response.text


def test_map_never_invents_missing_hierarchy(client, headers, factory):
    teacher = headers("teacher")
    row = publish(client, teacher, draft(client, teacher, pilot(factory)))
    with factory() as db:
        # Fault injection in isolated SQL, not an accepted authoring operation.
        edition = db.get(CourseEdition, row["id"])
        data = deepcopy(edition.payload)
        next(n for n in data["nodes"] if n["kind"] == "KnowledgePoint")["parent_id"] = "missing"
        edition.payload = data
        db.commit()
    result = client.get("/api/v1/courses/course-c/knowledge-map", headers=headers())
    assert result.status_code == 409


def test_new_publication_does_not_mix_old_names_with_new_version(client, headers, factory):
    teacher, student = headers("teacher"), headers()
    first = publish(client, teacher, draft(client, teacher, pilot(factory)))
    data = pilot(factory)
    data["nodes"][0]["name"] = "新发布章节"
    second = publish(client, teacher, draft(client, teacher, data, base=first["id"]))
    stale = client.get(f"/api/v1/courses/course-c/knowledge-map?expected_edition_id={first['id']}", headers=student)
    assert stale.status_code == 409 and "新发布章节" not in stale.text
    current = client.get(f"/api/v1/courses/course-c/knowledge-map?expected_edition_id={second['id']}", headers=student).json()["data"]
    assert current["edition_id"] == second["id"] and any(n["name"] == "新发布章节" for n in current["nodes"])
    with factory() as db:
        assert db.get(CourseEdition, first["id"]).payload["nodes"][0]["name"] == "试点章"
