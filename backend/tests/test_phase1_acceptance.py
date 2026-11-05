"""Acceptance probes: tmp SQLite + fake Judge0, never the development services.

Only the explicitly labelled fingerprint boundary test controls planner snapshots.
All evidence/chain tests use real API -> worker -> scoring -> learner -> planner.
"""

import copy

import pytest
from sqlalchemy import func, select

from app.adapters.judge0 import JudgeUnavailable
from app.models import GraphNode, KnowledgeState, LearningPath, MasteryEvidence, PathItem, Submission
from app.services import learning
from app.services.judging import process_one
from .test_api import TestJudge
from .test_path_regressions import assess, factory as factory, record, request_path

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("legacy_learning")]


def current(client, h):
    return client.get("/api/v1/learning/path", headers=h).json()["data"]


def task_order(path):
    return [(i["task_type"], i["target_id"]) for i in path["items"]]


def read(client, h, path, knowledge):
    item = next(i for i in path["items"] if i["task_type"] == "knowledge" and i["target_id"] == knowledge)
    response = client.post(f"/api/v1/learning/items/{item['id']}/complete", headers=h)
    assert response.status_code == 200, response.text
    return response.json()["data"]


@pytest.mark.parametrize("read_a", [False, True])
def test_chain_is_adaptive_without_reading_b_or_c(client, headers, factory, path_cases, read_a):
    h = headers()
    path = request_path(client, h)
    assert task_order(path) == [
        ("knowledge", "a"),
        ("knowledge", "b"),
        ("knowledge", "c"),
        ("diagnostic", "problem-004"),
        ("diagnostic", "problem-001"),
    ]
    record(path_cases, f"验收-零观测-阅读a={read_a}", {"observations": 0}, path, "a诊断立即可执行")
    if read_a:
        path = read(client, h, path, "a")
        record(
            path_cases,
            "验收-只阅读a",
            {"read": ["a"], "observations": 0},
            path,
            "只更新阅读进度；不要求先阅读b/c，a诊断仍可执行",
        )
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(KnowledgeState)) == 0
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0

    problem = "problem-004" if read_a else "problem-001"
    a_diagnostic = next(i for i in path["items"] if i["target_id"] == problem)
    assert client.post(f"/api/v1/learning/items/{a_diagnostic['id']}/complete", headers=h).status_code == 409
    # Submit immediately: b/c are still unread. No direct writes to learner/path state.
    a_result = assess(client, h, factory, problem=problem, code="int main(void){return 0;} /* a-pass */")
    after_a = current(client, h)
    assert after_a["id"] != path["id"] and a_result["feedback"]["mastery_updated"]
    assert ("diagnostic", "problem-002") in task_order(after_a)
    assert all(i["target_id"] not in {"problem-003", "project-002", "project-003"} for i in after_a["items"])
    record(path_cases, f"验收-a通过-阅读a={read_a}", {"a": "Beta(3,1), 1 evidence"}, after_a, "进入b，c受先修保护")

    b_result = assess(client, h, factory, problem="problem-002", code="int main(void){return 0;} /* b-pass */")
    after_b = current(client, h)
    assert b_result["feedback"]["mastery_updated"] and after_b["id"] != after_a["id"]
    c_task = next(i for i in after_b["items"] if i["target_id"] == "problem-003")
    assert c_task["task_type"] == "exercise" and set(c_task["prerequisites"]) == {"a", "b"}
    assert c_task["evidence"]["knowledge_states"]["c"]["status"] == "unobserved"
    states = {s["knowledge_id"]: s for s in client.get("/api/v1/learning/states", headers=h).json()["data"]}
    assert all(states[k]["mastery"] == 0.75 and states[k]["observations"] == 1 for k in ("a", "b"))
    assert not states["b"]["reading_completed"] and not states["c"]["reading_completed"]
    assert states["c"]["observations"] == 0
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 2
        completed = db.get(PathItem, a_diagnostic["id"])
        assert completed.completed and completed.submission_id == a_result["id"]
        active = db.scalar(select(LearningPath).where(LearningPath.active.is_(True)))
        assert learning.path_public(db, active)["items"] == after_b["items"]
    assert current(client, headers()) == after_b
    record(
        path_cases,
        f"验收-b通过-阅读a={read_a}",
        {"a": 0.75, "b": 0.75, "c_observations": 0},
        after_b,
        "a/b有效证据解锁c专项；刷新仍返回保存顺序",
    )


def test_failure_changes_reasons_even_when_task_order_is_unchanged(client, headers, factory, path_cases):
    h = headers()
    # Include the possible remediation goal up front, so automatic goal
    # augmentation cannot explain the evidence-only version change.
    payload = {"goals": ["c", "a"], "max_load": 6}
    response = client.post("/api/v1/learning/path", headers=h, json=payload)
    assert response.status_code == 200
    before = response.json()["data"]
    assess(client, h, factory, passed=False, code="int main(void){return 1;} /* failure-1 */")
    first = current(client, h)
    assert first["goals"] == before["goals"]
    assert task_order(first) == task_order(before)
    assert first["id"] != before["id"]
    first_a = next(i for i in first["items"] if i["target_id"] == "problem-001")
    old_a = next(i for i in before["items"] if i["target_id"] == "problem-001")
    assert first_a["reason"] != old_a["reason"] and "1次证据" in first_a["reason"]
    assert first_a["evidence"]["knowledge_states"]["a"]["status"] == "uncertain"
    assert first_a["evidence"]["score_parts"] != old_a["evidence"]["score_parts"]
    record(
        path_cases,
        "验收-a首次失败，列表未变",
        {"a": "Beta(1,3), observations=1"},
        first,
        "列表不变但理由/评分/证据更新，必须保存新版本",
    )
    assert client.post("/api/v1/learning/path", headers=h, json=payload).json()["data"]["id"] == first["id"]
    assess(client, h, factory, passed=False, code="int main(void){return 2;} /* failure-2 */")
    weak = current(client, h)
    assert ("exercise", "problem-001") in task_order(weak)
    assert all(i["target_id"] not in {"problem-002", "problem-003"} for i in weak["items"])
    record(path_cases, "验收-a两次失败", {"a": "Beta(1,5), observations=2"}, weak, "优先a补学/专项，不放行b或c评测")


def test_b_failure_keeps_c_blocked_and_duplicate_does_not_replan(client, headers, factory, path_cases):
    h = headers()
    request_path(client, h)
    assess(client, h, factory, code="int main(void){return 0;} /* a-pass */")
    for n in (1, 2):
        assess(client, h, factory, problem="problem-002", passed=False, code=f"int main(void){{return {n};}}")
        path = current(client, h)
        expected_type = "diagnostic" if n == 1 else "exercise"
        assert (expected_type, "problem-002") in task_order(path)
        assert all(i["target_id"] not in {"problem-003", "project-002", "project-003"} for i in path["items"])
        record(
            path_cases,
            f"验收-b第{n}次失败",
            {"a": 0.75, "b_observations": n},
            path,
            "b继续诊断或补学；c评测与b/c项目保持阻断",
        )
    with factory() as db:
        versions = db.scalar(select(func.count()).select_from(LearningPath))
    duplicate = assess(client, h, factory, problem="problem-002", passed=False, code="int main(void){return 2;}")
    assert not duplicate["feedback"]["mastery_updated"] and current(client, h) == path
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(LearningPath)) == versions
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 3


def test_queued_or_unavailable_diagnostic_adds_no_mastery_or_path_version(client, headers, factory):
    class Unavailable(TestJudge):
        def poll(self, token):
            raise JudgeUnavailable("验收fake服务不可用")

    h = headers()
    path = request_path(client, h)
    response = client.post(
        "/api/v1/submissions", headers=h, json={"problem_id": "problem-001", "code": "int main(void){return 0;}"}
    )
    assert response.status_code == 201
    submission_id = response.json()["data"]["id"]
    assert current(client, h) == path
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
        assert db.scalar(select(func.count()).select_from(KnowledgeState)) == 0
    assert process_one(factory, Unavailable())
    result = client.get("/api/v1/submissions/" + submission_id, headers=h).json()["data"]
    assert result["status"] == "service_error" and result["score"] is None
    assert current(client, h) == path
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
        assert db.scalar(select(func.count()).select_from(KnowledgeState)) == 0
        assert db.scalar(select(func.count()).select_from(LearningPath)) == 1
        assert db.get(Submission, submission_id).pass_ratio is None


def test_real_goal_label_change_refreshes_reason_without_changing_tasks(client, headers, factory):
    h = headers()
    path = request_path(client, h)
    for k in ("a", "b", "c"):
        path = read(client, h, path, k)
    with factory() as db:
        db.get(GraphNode, "c").name = "验收目标新名称"
        db.commit()
    after = request_path(client, h)
    assert task_order(after) == task_order(path) and after["id"] != path["id"]
    assert all("验收目标新名称" in i["reason"] for i in after["items"])
    assert request_path(client, h)["id"] == after["id"]


@pytest.mark.parametrize("change", ["none", "order", "type", "target", "reason", "score", "evidence", "pool_count"])
def test_fingerprint_boundary_preserves_material_snapshots(factory, monkeypatch, change):
    """Controlled snapshots ONLY test dedup, not adaptive/evidence correctness.

    Order/type/target mutations are deliberately independent of score changes.
    The API/worker tests above never replace planner output or mastery results.
    """
    with factory() as db:
        before = learning.generate_path(db, "student", ["c"], 6)
        db.commit()
        # Compare persisted representations on both sides (SQLite reload drops
        # Python tzinfo; the API serializer restores UTC at the HTTP boundary).
        db.refresh(before)
        before_public = copy.deepcopy(learning.path_public(db, before))
    real_build = learning.build_plan

    def snapshot(*args, **kwargs):
        result = real_build(*args, **kwargs)
        if change == "order":
            result.tasks[-1], result.tasks[-2] = result.tasks[-2], result.tasks[-1]
        elif change == "type":
            result.tasks[-1]["task_type"] = "exercise"
        elif change == "target":
            result.tasks[-1]["target_id"] = "problem-002"
        elif change == "reason":
            result.tasks[-1]["reason"] += "；验收：补充实际推荐说明"
        elif change == "score":
            result.tasks[-1]["evidence"]["score_parts"]["readiness"] = 0.2499
        elif change == "evidence":
            result.tasks[-1]["evidence"]["knowledge_states"]["a"]["observations"] = 1
        elif change == "pool_count":
            result.stats["raw_candidates"]["exercise"] += 1
        return result

    monkeypatch.setattr(learning, "build_plan", snapshot)
    material = change not in {"none", "pool_count"}
    with factory() as db:
        after = learning.generate_path(db, "student", ["c"], 6, trigger={"kind": "different_audit_event"})
        db.commit()
        assert (after.id != before.id) is material
        assert learning.path_public(db, db.get(LearningPath, before.id)) == before_public
        after_public = copy.deepcopy(learning.path_public(db, after))
        repeated = learning.generate_path(db, "student", ["c"], 6, trigger={"kind": "another_event"})
        db.commit()
        assert repeated.id == after.id
        assert learning.path_public(db, repeated) == after_public
        assert db.scalar(select(func.count()).select_from(LearningPath)) == 1 + int(material)
        assert db.scalar(select(func.count()).select_from(LearningPath).where(LearningPath.active.is_(True))) == 1


def test_goal_change_is_not_deduplicated(client, headers):
    h = headers()
    before = request_path(client, h, goal="c")
    after = request_path(client, h, goal="b")
    assert before["id"] != after["id"] and after["goals"] == ["b"]
    assert request_path(client, h, goal="b")["id"] == after["id"]
