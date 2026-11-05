import pytest
import hashlib

from sqlalchemy import select
from app.models import Course, KnowledgeState, Project, ProjectKnowledge, ProjectWork
from seed.build import build_seed
from seed.import_data import import_seed


def problem_payload():
    original = build_seed()["problems"][0]
    return {k: v for k, v in original.items() if k not in {"id", "is_demo", "source_type"}} | {
        "tests": [{k: v for k, v in t.items() if k != "id"} for t in original["tests"]]
    }


def test_seed_repeatable_and_does_not_reset_password(factory):
    from app.models import User

    with factory() as db:
        before = db.get(User, "student").password_hash
        report = import_seed(db, demo=True, password="Another-Password!")
        assert report["knowledge_points"] == 224
        assert db.get(User, "student").password_hash == before


def test_legacy_problem_writes_are_blocked_and_private_reads_remain(client, headers):
    teacher = headers("teacher")
    payload = problem_payload()
    assert client.post("/api/v1/teacher/problems", headers=teacher, json=payload).status_code == 409
    assert client.put("/api/v1/teacher/problems/problem-001", headers=teacher, json=payload).status_code == 409
    detail = client.get("/api/v1/teacher/problems/problem-001", headers=teacher).json()["data"]
    assert len(detail["tests"]) == len(payload["tests"])
    assert client.get("/api/v1/teacher/problems/problem-001", headers=headers()).status_code == 403
    payload["knowledge_ids"] = ["invalid"]
    assert client.post("/api/v1/teacher/problems", headers=teacher, json=payload).status_code == 409


def test_problem_evidence_immutable(client, headers):
    client.post(
        "/api/v1/submissions",
        headers=headers(),
        json={"problem_id": "problem-001", "code": "int main(void){return 0;}"},
    )
    r = client.put("/api/v1/teacher/problems/problem-001", headers=headers("teacher"), json=problem_payload())
    assert r.status_code == 409


def test_teacher_project_create_edit(client, headers):
    teacher = headers("teacher")
    p = build_seed()["projects"][0]
    payload = {k: v for k, v in p.items() if k not in {"id", "is_demo", "source_type"}}
    response = client.post("/api/v1/teacher/projects", headers=teacher, json=payload)
    assert response.status_code == 201, response.text
    id = response.json()["data"]["id"]
    payload["title"] = "新的项目说明"
    assert client.put(f"/api/v1/teacher/projects/{id}", headers=teacher, json=payload).status_code == 200
    assert client.get(f"/api/v1/projects/{id}", headers=headers()).json()["data"]["title"] == payload["title"]


def test_project_review_updates_mastery_and_is_idempotent(client, headers, factory):
    student, teacher = headers(), headers("teacher")
    payload = {"artifact": "/* 单位换算实现与测试说明，这是独立编写的示例作品。 */"}
    a = client.post("/api/v1/projects/project-001/works", headers=student, json=payload)
    assert a.status_code == 201, a.text
    id = a.json()["data"]["id"]
    assert client.post("/api/v1/projects/project-001/works", headers=student, json=payload).json()["data"]["id"] == id
    rubric = a.json()["data"]["rubric_snapshot"]
    r = client.post(
        f"/api/v1/teacher/project-works/{id}/review",
        headers=teacher,
        json={"scores": rubric, "review": "代码与边界测试经教师审核符合要求"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["data"]["score"] == 100
    assert (
        client.post(
            f"/api/v1/teacher/project-works/{id}/review",
            headers=teacher,
            json={"scores": rubric, "review": "再次尝试审核作品"},
        ).status_code
        == 409
    )
    with factory() as db:
        observed = list(db.scalars(select(KnowledgeState)))
        assert observed and all(s.observations == 1 for s in observed)
    assert client.get("/api/v1/project-works", headers=headers("student2")).json()["data"] == []


def test_projects_and_teacher_review_queue_respect_course_membership(client, headers, factory):
    artifact = "test_mock legacy project from another course"
    with factory() as db:
        db.add(Course(id="course-other", title="其他课程", description="test_mock"))
        db.flush()
        p = Project(
            id="project-other",
            course_id="course-other",
            title="其他课程项目",
            description="test_mock project",
            difficulty=1,
            cognitive_load=2,
            skills=["test_mock"],
            recommendation_conditions={},
            rubric={"功能": 100},
        )
        db.add(p)
        db.flush()
        db.add(ProjectKnowledge(project_id=p.id, knowledge_id="kp-01-01"))
        work = ProjectWork(
            user_id="student",
            project_id=p.id,
            artifact=artifact,
            artifact_hash=hashlib.sha256(artifact.encode()).hexdigest(),
            rubric_snapshot=p.rubric,
        )
        db.add(work)
        db.commit()
        work_id = work.id
    student, teacher, admin = headers(), headers("teacher"), headers("admin")
    assert "project-other" not in {p["id"] for p in client.get("/api/v1/projects", headers=student).json()["data"]}
    assert "project-other" not in {p["id"] for p in client.get("/api/v1/projects", headers=teacher).json()["data"]}
    assert client.get("/api/v1/projects/project-other", headers=student).status_code == 404
    assert client.get("/api/v1/projects/project-other", headers=teacher).status_code == 404
    assert client.get("/api/v1/projects/project-other", headers=admin).status_code == 200
    assert (
        client.post("/api/v1/projects/project-other/works", headers=student, json={"artifact": artifact}).status_code
        == 404
    )
    assert work_id not in {w["id"] for w in client.get("/api/v1/teacher/project-works", headers=teacher).json()["data"]}
    assert (
        client.post(
            f"/api/v1/teacher/project-works/{work_id}/review",
            headers=teacher,
            json={"scores": {"功能": 100}, "review": "test_mock should be denied"},
        ).status_code
        == 404
    )
    with factory() as db:
        assert db.get(ProjectWork, work_id).status == "pending_review"


def test_knowledge_crud_and_non_cycles(client, headers):
    teacher = headers("teacher")
    p = {"name": "新知识点", "chapter": "补充章节", "knowledge_type": "策略", "description": "人工配置的教学说明"}
    r = client.post("/api/v1/teacher/knowledge", headers=teacher, json=p)
    assert r.status_code == 201
    id = r.json()["data"]["id"]
    p["name"] = "修改知识点"
    assert client.put(f"/api/v1/teacher/knowledge/{id}", headers=teacher, json=p).status_code == 200
    edge = client.post(
        "/api/v1/teacher/graph/edges",
        headers=teacher,
        json={
            "source": "kp-01-01",
            "target": id,
            "kind": "PREREQUISITE_OF",
            "description": "需要理解变量再学习扩展策略",
        },
    )
    assert edge.status_code == 201
    assert client.delete("/api/v1/teacher/graph/edges/" + edge.json()["data"]["id"], headers=teacher).status_code == 200


# test_mock: legacy authoring and project contracts are archival compatibility only.
pytestmark = pytest.mark.usefixtures("legacy_learning")
