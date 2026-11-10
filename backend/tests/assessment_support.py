"""Shared isolated test_mock course and Judge0 fixture; no external execution."""

import pytest
from sqlalchemy.orm import sessionmaker
from app.db import Base, make_engine
from app.models import (
    Course,
    User,
    Classroom,
    Enrollment,
    GraphNode,
    GraphEdge,
    Problem,
    ProblemKnowledge,
    Project,
    ProjectKnowledge,
    TestCase as AssessmentCase,
)
from app.security import hash_password
from app.services.judging import process_one
from .conftest import PASSWORD
from .test_api import TestJudge


def prompt_context(raw):
    """Inspect the actual public model payload, not the historical internal DTO."""
    import json

    class View(dict):
        def __getattr__(self, name):
            try:
                return self[name]
            except KeyError as exc:
                raise AttributeError(name) from exc

        def model_dump_json(self):
            return json.dumps(self, ensure_ascii=False)

    data = json.loads(raw, object_hook=View)
    assert data.path is None and data.guidance is None
    for item in data.knowledge:
        assert not {"mastery", "confidence_interval", "observations", "knowledge_status"} & item.keys()
    if data.assessment:
        assert "effective_mastery_evidence_id" not in data.assessment
    return data


@pytest.fixture
def factory(tmp_path):
    engine = make_engine("sqlite:///" + str(tmp_path / "path-regression.db"))
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory() as db:
        db.add(Course(id="course-c", title="隔离路径测试课程", description="测试专用"))
        for id in ("student", "student2"):
            db.add(User(id=id, username=id, display_name=id, role="student", password_hash=hash_password(PASSWORD)))
        db.flush()
        db.add(Classroom(id="class-path", title="test_mock path class", teacher_id="student2", course_id="course-c"))
        db.flush()
        db.add_all([Enrollment(user_id=id, class_id="class-path") for id in ("student", "student2")])
        db.add_all(
            [
                GraphNode(id=k, kind="KnowledgePoint", name=n, description="测试专用知识", chapter="测试")
                for k, n in [("a", "变量基础"), ("b", "数组基础"), ("c", "综合应用")]
            ]
        )
        db.flush()
        db.add_all(
            [
                GraphEdge(source="a", target="b", kind="PREREQUISITE_OF"),
                GraphEdge(source="b", target="c", kind="PREREQUISITE_OF"),
            ]
        )
        for n, (tag, difficulty) in enumerate([("a", 1), ("b", 2), ("c", 3), ("a", 2)], 1):
            p = Problem(
                id=f"problem-{n:03}",
                course_id="course-c",
                title=f"{tag}练习{n}",
                description="测试题",
                input_description="整数",
                output_description="整数",
                starter_code="int main(void){return 0;}",
                difficulty=difficulty,
            )
            db.add(p)
            db.flush()
            db.add(ProblemKnowledge(problem_id=p.id, knowledge_id=tag))
            for j in range(3):
                db.add(
                    AssessmentCase(
                        problem_id=p.id, stdin=f"{j}\n", expected_output=f"{j}\n", hidden=j > 0, knowledge_ids=[tag]
                    )
                )
        for n, tag in enumerate(("a", "b", "c"), 1):
            p = Project(
                id=f"project-{n:03}",
                course_id="course-c",
                title=f"{tag}项目",
                description="测试项目",
                difficulty=3,
                cognitive_load=5,
                skills=["测试"],
                recommendation_conditions={},
                rubric={"功能": 100},
            )
            db.add(p)
            db.flush()
            db.add(ProjectKnowledge(project_id=p.id, knowledge_id=tag))
        db.commit()
    yield factory
    engine.dispose()


def assess(client, h, factory, problem="problem-001", code="version1", passed=True):
    r = client.post("/api/v1/submissions", headers=h, json={"problem_id": problem, "code": code})
    assert r.status_code == 201, r.text
    id = r.json()["data"]["id"]
    assert process_one(factory, TestJudge(passed))
    result = client.get("/api/v1/submissions/" + id, headers=h).json()["data"]
    assert result["status"] == ("accepted" if passed else "wrong_answer"), result
    return result
