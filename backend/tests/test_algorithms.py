import copy
import pytest
from app.algorithms.assessment import diagnose, posterior, score_submission, update_mastery
from app.algorithms.planner import plan
from seed.build import build_seed, validate_seed


def test_catalog_validation_and_dag():
    report = validate_seed(build_seed())
    assert report == dict(
        knowledge_points=224, relations=1102, projects=52, problems=22, tests=71, prerequisite_dag=True
    )


def test_validator_rejects_cycle():
    data = build_seed()
    data["edges"].append(
        dict(id="bad", source="kp-01-02", target="kp-01-01", kind="PREREQUISITE_OF", description="cycle")
    )
    with pytest.raises(AssertionError, match="环"):
        validate_seed(data)


def test_validator_rejects_invalid_edge():
    data = build_seed()
    data["edges"][0]["kind"] = "TESTS"
    with pytest.raises(AssertionError, match="类型"):
        validate_seed(data)


@pytest.mark.parametrize("ratio", [0, 0.3, 1])
def test_mastery_bounds_and_duplicate(ratio):
    a, b, changed = update_mastery(1, 1, ratio, 0)
    assert changed and 0 <= posterior(a, b)["mastery"] <= 1
    assert update_mastery(a, b, 1, 1, True) == (a, b, False)
    assert update_mastery(a, b, 1, 5) == (a, b, False)


def test_weighted_score_gated_by_correctness():
    rows = [{"passed": True, "weight": 3, "time": 0.1}, {"passed": False, "weight": 1}]
    assert score_submission(rows, {"correctness": 1}, "", 2) == (75, 0.75)
    assert score_submission([{"passed": False}], {"correctness": 0.5, "style": 0.5}, "return 0;\n", 2) == (0, 0)
    with pytest.raises(ValueError):
        score_submission(rows, {"correctness": 2}, "", 2)


def test_diagnosis_records_evidence_not_certainty():
    rows = [{"passed": False, "test_case_id": "t1", "knowledge_ids": ["b"], "status": "Wrong Answer"}]
    result = diagnose(rows, ["a"])
    assert result[0]["knowledge_id"] == "b"
    assert result[0]["confidence"] < 1 and result[0]["evidence"][0]["test_id"] == "t1"
    assert diagnose([{"passed": True}], []) == []


def candidate(id, tags, difficulty=2, load=3, type="exercise"):
    return dict(task_type=type, target_id=id, title=id, knowledge_ids=tags, difficulty=difficulty, cognitive_load=load)


def test_planner_prerequisites_and_adaptation():
    nodes = {"a": "基础", "b": "进阶", "c": "高阶"}
    edges = [("a", "b"), ("b", "c")]
    candidates = [candidate("basic", ["a"]), candidate("advanced", ["c"]), candidate("heavy", ["a"], 5, 9)]
    beginner = plan(nodes, edges, {}, copy.deepcopy(candidates), ["c"], 6)
    assert [i["target_id"] for i in beginner[:3]] == ["a", "b", "c"]
    assert "advanced" not in [i["target_id"] for i in beginner]
    advanced = plan(nodes, edges, {"a": 0.9, "b": 0.8}, copy.deepcopy(candidates), ["c"], 6)
    assert "advanced" in [i["target_id"] for i in advanced]
    assert "heavy" not in [i["target_id"] for i in advanced]
    assert beginner != advanced


def test_goal_match_and_diversity_ranking():
    items = plan(
        {"a": "a", "b": "b"},
        [],
        {"a": 0.7},
        [candidate("match", ["a"]), candidate("off", ["b"]), candidate("project", ["a"], 2, 3, "project")],
        ["a"],
        6,
    )
    assert "off" not in [i["target_id"] for i in items]
    assert {i["task_type"] for i in items} == {"exercise", "project"}
    assert all("score_parts" in i["evidence"] for i in items)


def test_planner_rejects_cycle_and_unknown():
    with pytest.raises(ValueError, match="环"):
        plan({"a": "a", "b": "b"}, [("a", "b"), ("b", "a")], {}, [], ["a"], 6)
    with pytest.raises(ValueError):
        plan({}, [], {}, [], ["unknown"], 6)
