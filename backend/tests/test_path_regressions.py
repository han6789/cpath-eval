"""All learner/assessment records in this module live in a newly created tmp DB."""

from collections import Counter

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker

from app.algorithms.planner import build_plan
from app.algorithms.planning_policy import PlanningPolicy, knowledge_status
from app.db import Base, make_engine
from app.models import (
    Classroom,
    Course,
    Enrollment,
    GraphEdge,
    GraphNode,
    KnowledgeState,
    LearningPath,
    MasteryEvidence,
    PathItem,
    Problem,
    ProblemKnowledge,
    Project,
    ProjectKnowledge,
    Submission,
    TestCase as AssessmentCase,
    User,
)
from app.security import hash_password
from app.services.judging import process_one
from app.services.learning import path_public
from .test_api import TestJudge
from .conftest import PASSWORD

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("legacy_learning")]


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


def request_path(client, h, goal="c", load=6):
    response = client.post("/api/v1/learning/path", headers=h, json={"goals": [goal], "max_load": load})
    assert response.status_code == 200, response.text
    return response.json()["data"]


def assess(client, h, factory, problem="problem-001", code="version1", passed=True):
    r = client.post("/api/v1/submissions", headers=h, json={"problem_id": problem, "code": code})
    assert r.status_code == 201, r.text
    id = r.json()["data"]["id"]
    assert process_one(factory, TestJudge(passed))
    result = client.get("/api/v1/submissions/" + id, headers=h).json()["data"]
    assert result["status"] == ("accepted" if passed else "wrong_answer"), result
    return result


def record(cases, name, inputs, path, expected):
    cases.append(
        {
            "scenario": name,
            "input": inputs,
            "expected": expected,
            "actual": {
                "path_id": path["id"],
                "status": path["planning"]["status"],
                "tasks": [
                    {"type": t["task_type"], "target": t["target_id"], "title": t["title"], "reason": t["reason"]}
                    for t in path["items"]
                ],
                "stats": path["planning"]["stats"],
                "warnings": path["planning"]["warnings"],
            },
        }
    )


def test_new_learner_has_real_foundation_diagnostic(client, headers, factory, path_cases):
    path = request_path(client, headers())
    assert [i["target_id"] for i in path["items"][:3]] == ["a", "b", "c"]
    assert any(t["task_type"] == "diagnostic" and t["target_id"] == "problem-001" for t in path["items"])
    assert all(t["target_id"] != "problem-003" for t in path["items"])
    assert not any(t["task_type"] == "project" for t in path["items"])
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(KnowledgeState)) == 0
    record(
        path_cases,
        "新学生",
        {"goal": "c", "observations": 0, "load": 6},
        path,
        "真实基础诊断可用；综合应用和项目受必要先修限制",
    )


def test_reading_keeps_evidence_unchanged_and_diagnostic_available(client, headers, factory, path_cases):
    h = headers()
    request_path(client, h)
    for k in ("a", "b", "c"):
        current = client.get("/api/v1/learning/path", headers=h).json()["data"]
        task = next(i for i in current["items"] if i["task_type"] == "knowledge" and i["target_id"] == k)
        r = client.post(f"/api/v1/learning/items/{task['id']}/complete", headers=h)
        assert r.status_code == 200, r.text
    after = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert any(t["task_type"] == "diagnostic" for t in after["items"])
    assert all(
        s["observations"] == 0
        and s["mastery"] == 0.5
        and s["knowledge_status"] == "unobserved"
        and s["reading_completed"]
        for s in client.get("/api/v1/learning/states", headers=h).json()["data"]
    )
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(KnowledgeState)) == 0
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
    record(
        path_cases,
        "读完知识卡仍可继续诊断",
        {"goal": "c", "read": ["a", "b", "c"], "observations": 0},
        after,
        "阅读不提高掌握度；移除已读知识任务，保留基础诊断",
    )


def test_failure_and_proficient_students_get_different_paths(client, headers, factory, path_cases):
    failed, good = headers(), headers("student2")
    request_path(client, failed)
    request_path(client, good)
    assess(client, failed, factory, code="failed-v1", passed=False)
    assess(client, failed, factory, code="failed-v2", passed=False)
    assess(client, good, factory, code="success-v1")
    assess(client, good, factory, problem="problem-004", code="success-v2")
    # Keep the explicit target identical for the comparison, independently of
    # automatic remediation goals added by previous assessment events.
    weak = request_path(client, failed)
    ready = request_path(client, good)
    assert weak["goals"] == ready["goals"] == ["c"]
    weak_state = client.get("/api/v1/learning/states", headers=failed).json()["data"][0]
    good_state = client.get("/api/v1/learning/states", headers=good).json()["data"][0]
    assert weak_state["knowledge_status"] == "weak" and good_state["knowledge_status"] == "proficient"
    assert any(i["task_type"] == "exercise" and i["target_id"] == "problem-001" for i in weak["items"])
    assert not any(i["target_id"] == "problem-002" for i in weak["items"])
    assert any(i["task_type"] == "diagnostic" and i["target_id"] == "problem-002" for i in ready["items"])
    assert not any(i["target_id"] == "problem-003" for i in ready["items"])
    record(
        path_cases,
        "已有两次失败证据",
        {"goal": "c", "a_mastery": weak_state["mastery"], "a_observations": 2},
        weak,
        "补学a与a专项，b/c继续受先修保护",
    )
    record(
        path_cases,
        "已有两次通过证据",
        {"goal": "c", "a_mastery": good_state["mastery"], "a_observations": 2},
        ready,
        "转入b诊断，c仍需b准备证据",
    )


def test_load_changes_tasks_without_waiving_prerequisites(client, headers, path_cases):
    h = headers()
    low = request_path(client, h, load=1)
    high = request_path(client, h, load=3)
    assert not any(i["task_type"] != "knowledge" for i in low["items"])
    assert low["planning"]["status"] == "resources_insufficient"
    assert low["planning"]["warnings"][0]["code"] == "LOAD_LIMIT"
    assert any(i["task_type"] == "diagnostic" for i in high["items"])
    assert not any(i["target_id"] == "problem-003" for i in high["items"])
    record(path_cases, "负荷上限1", {"goal": "c", "load": 1}, low, "明确负荷限制，不伪造题目或绕过先修")
    record(path_cases, "负荷上限3", {"goal": "c", "load": 3}, high, "基础诊断进入路径，综合任务仍受保护")


def test_effective_assessment_changes_path_and_marks_diagnostic_done(client, headers, factory, path_cases):
    h = headers()
    before = request_path(client, h)
    task = next(i for i in before["items"] if i["target_id"] == "problem-001")
    result = assess(client, h, factory)
    after = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert after["id"] != before["id"] and result["feedback"]["mastery_updated"]
    assert any(i["target_id"] == "problem-002" and i["task_type"] == "diagnostic" for i in after["items"])
    with factory() as db:
        old = db.get(PathItem, task["id"])
        assert old.completed and old.submission_id == result["id"]
        assert not db.get(LearningPath, before["id"]).active
    record(
        path_cases,
        "有效评测后的动态路径",
        {"before_path": before["id"], "a_observations": 1, "a_mastery": 0.75},
        after,
        "a诊断完成，进入b诊断，新版本保留旧任务完成证据",
    )


def test_duplicate_code_and_replanning_reuse_version_and_keep_history(client, headers, factory):
    h = headers()
    before = request_path(client, h)
    again = request_path(client, h)
    assert again["id"] == before["id"]
    result = assess(client, h, factory)
    first = client.get("/api/v1/learning/path", headers=h).json()["data"]
    with factory() as db:
        snapshot = [
            (i.id, i.completed, i.submission_id, i.updated_at)
            for i in db.scalars(select(PathItem).where(PathItem.path_id == before["id"]))
        ]
        count = db.scalar(select(func.count()).select_from(LearningPath))
    duplicate = assess(client, h, factory)
    final = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert not duplicate["feedback"]["mastery_updated"] and first["id"] == final["id"]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(LearningPath)) == count
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 1
        assert db.scalar(select(func.count()).select_from(Submission)) == 2
        assert snapshot == [
            (i.id, i.completed, i.submission_id, i.updated_at)
            for i in db.scalars(select(PathItem).where(PathItem.path_id == before["id"]))
        ]
        assert (
            db.get(PathItem, next(i["id"] for i in before["items"] if i["target_id"] == "problem-001")).submission_id
            == result["id"]
        )


def test_invalid_goal_and_missing_resource_are_explicit(client, headers, factory, path_cases):
    h = headers()
    assert client.post("/api/v1/learning/path", headers=h, json={"goals": ["absent"]}).status_code == 422
    # Isolated test DB only: add a knowledge target with no question at all.
    with factory() as db:
        db.add(GraphNode(id="no-question", kind="KnowledgePoint", name="缺题知识", description="测试专用"))
        db.commit()
    path = request_path(client, h, goal="no-question")
    assert path["planning"]["status"] == "resources_insufficient"
    assert path["planning"]["warnings"][0]["code"] == "RESOURCE_GAP"
    assert all(i["task_type"] == "knowledge" and i["target_id"] == "no-question" for i in path["items"])
    # Reading the existing card cannot make an absent diagnostic appear.
    item = path["items"][0]
    response = client.post(f"/api/v1/learning/items/{item['id']}/complete", headers=h)
    assert response.status_code == 200
    advice = response.json()["data"]
    assert advice["planning"]["warnings"] and advice["items"][0]["evidence"]["resource_gap"]
    assert client.post(f"/api/v1/learning/items/{advice['items'][0]['id']}/complete", headers=h).status_code == 409
    record(
        path_cases,
        "缺少诊断资源",
        {"goal": "no-question", "observations": 0},
        advice,
        "返回资源缺口与真实知识ID的补题建议，不构造题目ID",
    )


def test_refresh_and_second_client_return_persisted_active_version(client, headers, factory):
    h = headers()
    path = request_path(client, h, load=3)
    for _ in range(3):
        assert client.get("/api/v1/learning/path", headers=h).json()["data"] == path
    # A fresh Session and a fresh authentication session must see the same version.
    assert client.get("/api/v1/learning/path", headers=headers()).json()["data"]["id"] == path["id"]
    with factory() as db:
        active = db.scalar(select(LearningPath).where(LearningPath.active.is_(True)))
        assert active.id == path["id"]
        assert path_public(db, active)["items"][0]["evidence"] == path["items"][0]["evidence"]


def test_task_balance_and_configurable_project_cap(path_cases):
    candidates = [
        {
            "task_type": kind,
            "target_id": f"{kind}-{n}",
            "title": f"{kind}{n}",
            "knowledge_ids": ["a"],
            "difficulty": 3,
            "cognitive_load": 3,
        }
        for kind, size in [("exercise", 22), ("project", 52)]
        for n in range(size)
    ]
    result = build_plan({"a": "基础"}, [], {"a": 0.8}, candidates, ["a"], 6, observations={"a": 3})
    selected = Counter(t["task_type"] for t in result.tasks)
    assert selected["project"] == 2 and selected["exercise"] == 16
    none = build_plan(
        {"a": "基础"},
        [],
        {"a": 0.8},
        candidates,
        ["a"],
        6,
        observations={"a": 3},
        policy=PlanningPolicy(project_limit=0),
    )
    assert not any(t["task_type"] == "project" for t in none.tasks)
    path_cases.append(
        {
            "scenario": "22题与52项目的候选池平衡",
            "input": {"exercise": 22, "project": 52, "mastery": 0.8, "observations": 3},
            "expected": "项目最多2，专项练习仍有保障；配额可关闭项目",
            "actual": {"default": result.stats, "project_limit_0": none.stats},
        }
    )


@pytest.mark.parametrize(
    "mean,count,expected", [(0.5, 0, "unobserved"), (0.25, 1, "uncertain"), (1 / 6, 2, "weak"), (0.75, 1, "proficient")]
)
def test_four_observation_states(mean, count, expected):
    assert knowledge_status(mean, count, PlanningPolicy()) == expected


def test_historical_unfinished_tasks_are_not_rewritten_by_later_assessment(client, headers, factory):
    h = headers()
    old = request_path(client, h, load=6)
    task = next(i for i in old["items"] if i["target_id"] == "problem-001")
    current = request_path(client, h, load=5)
    assert current["id"] != old["id"]
    new_task = next(i for i in current["items"] if i["target_id"] == "problem-001")
    assess(client, h, factory)
    with factory() as db:
        assert not db.get(PathItem, task["id"]).completed
        assert db.get(PathItem, task["id"]).submission_id is None
        assert db.get(PathItem, new_task["id"]).completed


def test_completed_read_is_idempotent_and_stale_unfinished_task_is_rejected(client, headers, factory):
    h = headers()
    old = request_path(client, h)
    a = next(i for i in old["items"] if i["target_id"] == "a")
    b = next(i for i in old["items"] if i["target_id"] == "b")
    response = client.post(f"/api/v1/learning/items/{a['id']}/complete", headers=h)
    assert response.status_code == 200
    current = response.json()["data"]
    with factory() as db:
        stamp = db.get(PathItem, a["id"]).updated_at
    again = client.post(f"/api/v1/learning/items/{a['id']}/complete", headers=h)
    assert again.status_code == 200 and again.json()["data"]["id"] == current["id"]
    assert client.post(f"/api/v1/learning/items/{b['id']}/complete", headers=h).status_code == 409
    with factory() as db:
        assert db.get(PathItem, a["id"]).updated_at == stamp
        assert db.scalar(select(func.count()).select_from(LearningPath)) == 2


def test_multiple_unready_prerequisite_levels_cannot_hide_inside_task_tags():
    candidate = {
        "task_type": "exercise",
        "target_id": "compound",
        "title": "跨越多层的题",
        "knowledge_ids": ["a", "b", "c"],
        "difficulty": 1,
        "cognitive_load": 2,
    }
    result = build_plan(
        {"a": "基础", "b": "进阶", "c": "综合"}, [("a", "b"), ("b", "c")], {}, [candidate], ["c"], 6, observations={}
    )
    assert not any(t["target_id"] == "compound" for t in result.tasks)
    assert result.warnings and result.stats["excluded"]["unresolved_prerequisite_chain"] == 1


def test_explanations_have_actual_goal_state_prerequisite_load_and_scores():
    candidate = {
        "task_type": "exercise",
        "target_id": "p",
        "title": "基础数组题",
        "knowledge_ids": ["b"],
        "difficulty": 2,
        "cognitive_load": 3,
    }
    new = build_plan(
        {"a": "变量", "b": "数组"}, [("a", "b")], {"a": 0.75}, [candidate], ["b"], 3, observations={"a": 1}
    )
    task = next(t for t in new.tasks if t["target_id"] == "p")
    evidence = task["evidence"]
    assert evidence["related_goals"] == ["b"] and evidence["knowledge_states"]["b"]["mastery"] is None
    assert evidence["prerequisite_states"]["a"]["observations"] == 1
    assert evidence["cognitive_load"] == {"task": 3, "limit": 3}
    assert evidence["difficulty"]["basis"] == "prior_for_ordering_only"
    assert set(evidence["score_parts"]) == {"weak_coverage", "readiness", "goal_match", "difficulty_fit", "diversity"}
    for fragment in ("数组", "未观测", "1次证据", "负荷3/3", "选择原因", "先验"):
        assert fragment in task["reason"]


def test_reading_budget_cannot_starve_the_only_diagnostic():
    candidate = {
        "task_type": "exercise",
        "target_id": "p",
        "title": "基础诊断",
        "knowledge_ids": ["a"],
        "difficulty": 1,
        "cognitive_load": 2,
    }
    result = build_plan(
        {"a": "基础", "b": "应用"},
        [("a", "b")],
        {},
        [candidate],
        ["b"],
        3,
        observations={},
        policy=PlanningPolicy(max_items=2, knowledge_limit=2, diagnostic_limit=1, project_limit=0, exercise_reserve=1),
    )
    assert len(result.tasks) == 2
    assert any(t["task_type"] == "diagnostic" for t in result.tasks)
    assert result.tasks[0]["target_id"] == "a"


def test_duplicate_failure_after_reading_does_not_reopen_review_or_add_version(client, headers, factory):
    h = headers()
    request_path(client, h)
    assess(client, h, factory, code="same-failure", passed=False)
    current = client.get("/api/v1/learning/path", headers=h).json()["data"]
    a = next(i for i in current["items"] if i["task_type"] == "knowledge" and i["target_id"] == "a")
    current = client.post(f"/api/v1/learning/items/{a['id']}/complete", headers=h).json()["data"]
    with factory() as db:
        count = db.scalar(select(func.count()).select_from(LearningPath))
    result = assess(client, h, factory, code="same-failure", passed=False)
    after = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert not result["feedback"]["mastery_updated"] and after["id"] == current["id"]
    assert not any(i["task_type"] == "knowledge" and i["target_id"] == "a" for i in after["items"])
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(LearningPath)) == count


def test_ready_prerequisites_unlock_unobserved_target_without_requiring_self_mastery(
    client, headers, factory, path_cases
):
    h = headers()
    request_path(client, h)
    assess(client, h, factory, code="root-pass")
    assess(client, h, factory, problem="problem-002", code="array-pass")
    path = client.get("/api/v1/learning/path", headers=h).json()["data"]
    target = next(t for t in path["items"] if t["target_id"] == "problem-003")
    assert target["task_type"] == "exercise" and target["difficulty"] == 3
    assert set(target["prerequisites"]) == {"a", "b"}
    assert target["evidence"]["knowledge_states"]["c"]["status"] == "unobserved"
    assert target["evidence"]["knowledge_states"]["c"]["mastery"] is None
    record(
        path_cases,
        "先修已达标而目标未观测",
        {"goal": "c", "a_mastery": 0.75, "b_mastery": 0.75, "c_observations": 0},
        path,
        "允许c的3级专项取得首次目标证据；不要求目标先掌握自身",
    )
    result = assess(client, h, factory, problem="problem-003", code="target-pass")
    assert result["feedback"]["mastery_updated"]
    state = next(s for s in client.get("/api/v1/learning/states", headers=h).json()["data"] if s["knowledge_id"] == "c")
    assert state["observations"] == 1 and state["mastery"] == 0.75


def test_project_only_target_can_obtain_first_evidence_after_real_prerequisites():
    project = {
        "task_type": "project",
        "target_id": "project-b",
        "title": "数组项目",
        "knowledge_ids": ["b"],
        "difficulty": 3,
        "cognitive_load": 5,
    }
    knowledge = {"a": "变量", "b": "数组"}
    graph = [("a", "b")]
    blocked = build_plan(knowledge, graph, {}, [project], ["b"], 6, observations={})
    assert not any(t["target_id"] == "project-b" for t in blocked.tasks)
    assert blocked.stats["excluded"]["prerequisite_not_ready"] == 1

    posterior_only = build_plan(
        knowledge,
        graph,
        {"a": 0.75},
        [project],
        ["b"],
        6,
        observations={"a": 1},
        admitted_knowledge_ids=set(),
    )
    assert not any(t["target_id"] == "project-b" for t in posterior_only.tasks)
    ready = build_plan(
        knowledge,
        graph,
        {"a": 0.75},
        [project],
        ["b"],
        6,
        observations={"a": 1},
        admitted_knowledge_ids={"a"},
    )
    task = next(t for t in ready.tasks if t["target_id"] == "project-b")
    assert task["task_type"] == "project" and task["prerequisites"] == ["a"]
    assert task["evidence"]["knowledge_states"]["b"]["status"] == "unobserved"
    assert task["evidence"]["strict_prerequisites"] == ["a"]
    assert not any(w["knowledge_id"] == "b" for w in ready.warnings)


def test_project_cannot_hide_unready_ancestor_inside_its_own_tags():
    project = {
        "task_type": "project",
        "target_id": "project-ab",
        "title": "变量与数组项目",
        "knowledge_ids": ["a", "b"],
        "difficulty": 3,
        "cognitive_load": 5,
    }
    blocked = build_plan({"a": "变量", "b": "数组"}, [("a", "b")], {}, [project], ["b"], 6, observations={})
    assert not any(t["target_id"] == "project-ab" for t in blocked.tasks)
    assert blocked.stats["excluded"]["prerequisite_not_ready"] == 1


def test_rule_path_does_not_offer_project_without_objective_prerequisite_pass(client, headers, factory):
    with factory() as db:
        db.add(KnowledgeState(user_id="student", knowledge_id="a", alpha=7, beta=1, observations=3))
        db.commit()
    h = headers()
    path = request_path(client, h, goal="b")
    assert not any(t["target_id"] == "project-002" for t in path["items"])
    assert (
        client.post(
            "/api/v1/projects/project-002/works",
            headers=h,
            json={"artifact": "test_mock project without accepted prerequisite"},
        ).status_code
        == 409
    )
