import pytest
from app.algorithms.assessment import score_submission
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


def test_weighted_score_gated_by_correctness():
    rows = [{"passed": True, "weight": 3, "time": 0.1}, {"passed": False, "weight": 1}]
    assert score_submission(rows, {"correctness": 1}, "", 2) == (75, 0.75)
    assert score_submission([{"passed": False}], {"correctness": 0.5, "style": 0.5}, "return 0;\n", 2) == (0, 0)
    with pytest.raises(ValueError):
        score_submission(rows, {"correctness": 2}, "", 2)
