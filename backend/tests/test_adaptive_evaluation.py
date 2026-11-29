"""Synthetic test_mock diagnostics verify evaluation mechanics, not learning gains."""

import json
import math
import subprocess
import sys
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from app.algorithms import adaptive
from app.algorithms.adaptive_evaluation import EvaluationInputError, _metrics, _window, evaluate, load_input

AT = datetime(2026, 11, 29, tzinfo=timezone.utc)


def task(key="one", **changes):
    return dict(key=key, revision_key="r1", kind="objective", question_kind="fill_blank",
                difficulty=3, knowledge_keys=["concept"], **changes)


def event(key="one", number=0, **changes):
    return dict(event_key=f"e{number}", learner_key="anonymous-1", task_key=key, revision_key="r1",
                at=(AT + timedelta(days=number)).isoformat(), passed=True, first_attempt=True, **changes)


def dataset(tasks=None, events=None):
    return dict(schema_version="adaptive-evaluation.v1", data_source="test_mock", evaluation_start=AT.isoformat(),
                scopes=[dict(course_key="course", edition_key="edition", tasks=tasks or [task()],
                             events=events if events is not None else [event()])])


def mixed_kind_dataset():
    return dataset([task() | {"kind": "programming", "question_kind": None}, task("two"), task("three")],
                   [event() | {"code_fingerprint": "a" * 64}, event("two", 1), event("three", 2)])


def run(data):
    return evaluate(load_input(json.dumps(data)))


def test_metrics_have_hand_calculated_losses_calibration_and_learner_macro():
    result = _metrics([((0, 0), .8, True), ((0, 0), .4, False), ((0, 1), .2, True)])
    assert result["brier"] == pytest.approx((.04 + .16 + .64) / 3)
    assert result["log_loss"] == pytest.approx(-(math.log(.8) + math.log(.6) + math.log(.2)) / 3)
    assert result["ece"] == pytest.approx((.2 + .4 + .8) / 3)
    assert result["learner_scope_macro"]["brier"] == pytest.approx((.1 + .64) / 2)
    assert result["count"] == 3


def test_cold_start_uses_actual_item_prior_and_equal_time_responses_cannot_leak():
    data = dataset([task(), task("two")], [event(), event("two", 1) | {"at": AT.isoformat()}])
    report = run(data)
    assert report["metrics"]["adaptive"] == report["metrics"]["item_prior"]
    assert report["metrics"]["adaptive"]["cold_start"]["count"] == 2
    actual = adaptive.estimate([dict(key="one", kind="objective", question_kind="fill_blank", difficulty=3,
                                    knowledge_ids=["concept"])], [], AT)
    p = sum(adaptive.probability(theta, dict(kind="objective", question_kind="fill_blank", difficulty=3)) * mass
            for theta, mass in zip(adaptive.GRID, actual["_distribution"], strict=True))
    assert report["metrics"]["adaptive"]["all"]["brier"] == pytest.approx((p - 1) ** 2)


def test_context_informs_predictions_and_cutoff_does_not_score_it():
    data = dataset([task(), task("two")], [event(), event("two", 1)])
    data["evaluation_start"] = (AT + timedelta(days=1)).isoformat()
    report = run(data)
    assert report["context_observations"] == 1 and report["target_observations"] == 1
    assert report["metrics"]["adaptive"]["all"]["brier"] < report["metrics"]["item_prior"]["all"]["brier"]
    assert report["metrics"]["concept_rate"]["all"]["brier"] == pytest.approx((2 / 3 - 1) ** 2)


def test_mixed_programming_and_objective_history_matches_production_task_contract():
    data = mixed_kind_dataset()
    data["evaluation_start"] = (AT + timedelta(days=2)).isoformat()
    report = run(data)
    # Production programming tasks omit question_kind; objective tasks supply it.
    model_tasks = [dict(key="one", kind="programming", difficulty=3, knowledge_ids=["concept"]),
                   dict(key="two", kind="objective", question_kind="fill_blank", difficulty=3,
                        knowledge_ids=["concept"]),
                   dict(key="three", kind="objective", question_kind="fill_blank", difficulty=3,
                        knowledge_ids=["concept"])]
    history = [dict(key=key, event_id=f"e{i}", at=AT + timedelta(days=i), passed=True, first_attempt=True)
               for i, key in enumerate(("one", "two"))]
    ability = adaptive.estimate(model_tasks, history, AT + timedelta(days=2))
    probability = sum(adaptive.probability(theta, model_tasks[2]) * weight
                      for theta, weight in zip(adaptive.GRID, ability["_distribution"], strict=True))
    assert ability["formats"] == ["fill_blank", "programming"]
    assert report["context_observations"] == 2 and report["target_observations"] == 1
    assert report["metrics"]["adaptive"]["all"]["brier"] == pytest.approx((probability - 1) ** 2)


def test_later_outcomes_do_not_change_prior_scored_targets():
    data = dataset([task(), task("two")], [event(), event("two", 1)])
    # Earlier target losses can be recovered from the mean of two losses.
    first = run(dataset())["metrics"]["adaptive"]["all"]["brier"]
    for outcome in (True, False):
        data["scopes"][0]["events"][1]["passed"] = outcome
        data["evaluation_start"] = AT.isoformat()
        both = run(data)["metrics"]["adaptive"]["all"]["brier"]
        data["evaluation_start"] = (AT + timedelta(days=1)).isoformat()
        later = run(data)["metrics"]["adaptive"]["all"]["brier"]
        assert 2 * both - later == pytest.approx(first)


def test_learners_editions_and_concepts_do_not_share_evidence():
    data = dataset([task(), task("two")], [event(), event("two", 1) | {"learner_key": "anonymous-2"}])
    second = deepcopy(data["scopes"][0])
    second["edition_key"] = "edition-2"
    second["events"] = [event("two", 2)]
    data["scopes"].append(second)
    data["scopes"][0]["tasks"][1]["knowledge_keys"] = ["other"]
    report = run(data)
    assert report["metrics"]["adaptive"]["all"] == report["metrics"]["item_prior"]["all"]
    assert report["metrics"]["adaptive"]["all"]["learner_scope_macro"]["count"] == 3


def test_repeats_are_separate_and_multi_concept_targets_are_not_joint_predictions():
    data = dataset([task(), task("two") | {"knowledge_keys": ["concept", "other"]}],
                   [event(), event(number=1) | {"first_attempt": False}, event("two", 2)])
    report = run(data)
    assert report["target_observations"] == 3 and report["excluded_multi_concept_targets"] == 1
    assert report["metrics"]["adaptive"]["first_seen"]["count"] == 1
    assert report["metrics"]["adaptive"]["spaced_repeat"]["count"] == 1


def test_old_context_expires_and_empty_metrics_are_unavailable():
    data = dataset([task(), task("two")], [event(), event("two", 181)])
    data["evaluation_start"] = (AT + timedelta(days=181)).isoformat()
    report = run(data)
    assert report["metrics"]["adaptive"]["all"] == report["metrics"]["item_prior"]["all"]
    empty = run(dataset(events=[]))["metrics"]["adaptive"]["all"]
    assert empty["count"] == 0 and empty["brier"] is None and empty["ece"] is None


def test_known_exposure_outside_input_and_window_is_never_promoted_to_first_attempt():
    data = dataset([task(), task("two")], [event() | {"first_attempt": False}, event("two", 1)])
    data["evaluation_start"] = (AT + timedelta(days=1)).isoformat()
    repeat_loss = run(data)["metrics"]["adaptive"]["all"]["brier"]
    data["scopes"][0]["events"][0]["first_attempt"] = True
    assert repeat_loss > run(data)["metrics"]["adaptive"]["all"]["brier"]
    history = [dict(key="one", event_id=str(i), at=AT + timedelta(days=i), passed=True, first_attempt=i == 0)
               for i in range(33)]
    recent = _window(history, AT + timedelta(days=33))
    assert len(recent) == 32 and not any(value["first_attempt"] for value in recent)
    model_task = dict(key="one", kind="objective", question_kind="fill_blank", difficulty=3,
                      knowledge_ids=["concept"])
    ability = adaptive.estimate([model_task], recent, AT + timedelta(days=33))
    expected = sum(.25 * 2 ** (-(33 - i) / adaptive.HALF_LIFE_DAYS) for i in range(1, 33))
    assert ability["effective_evidence"] == pytest.approx(round(expected, 3))


@pytest.mark.parametrize("kind,count", [("objective", 30), ("programming", 100)])
def test_input_covers_production_option_and_concept_limits(kind, count):
    item = task() | dict(kind=kind, question_kind="single_choice" if kind == "objective" else None,
                         option_count=20, knowledge_keys=[f"concept-{i}" for i in range(count)])
    observation = event() | ({"code_fingerprint": "a" * 64} if kind == "programming" else {})
    assert run(dataset([item], [observation]))["excluded_multi_concept_targets"] == 1


@pytest.mark.parametrize("mutation", [
    lambda d: d.update(raw_code="secret-value"),
    lambda d: d["scopes"][0]["events"][0].update(answer="secret-value"),
    lambda d: d["scopes"][0]["tasks"][0].update(hidden_tests=["secret-value"]),
    lambda d: d["scopes"][0]["events"][0].update(at="2026-11-29T00:00:00"),
    lambda d: d["scopes"][0]["events"][0].update(passed=1),
    lambda d: d["scopes"][0]["events"][0].update(revision_key="wrong"),
    lambda d: d["scopes"][0]["events"].append(event(number=1) | {"first_attempt": False,
                                                               "at": (AT + timedelta(hours=23)).isoformat()}),
    lambda d: d["scopes"][0]["events"].append(event(number=1)),
])
def test_rejects_sensitive_fields_invalid_facts_and_ambiguous_exposure_without_echo(mutation):
    data = dataset()
    mutation(data)
    with pytest.raises(EvaluationInputError) as error:
        run(data)
    assert "secret-value" not in str(error.value)


def test_programming_requires_unique_fingerprints_but_never_source_or_results():
    data = dataset([task() | {"kind": "programming", "question_kind": None}], [event()])
    with pytest.raises(EvaluationInputError, match="fingerprint"):
        run(data)
    data["scopes"][0]["events"][0]["code_fingerprint"] = "a" * 64
    assert run(data)["target_observations"] == 1
    data["scopes"][0]["events"].append(event(number=1) | {"first_attempt": False, "code_fingerprint": "a" * 64})
    with pytest.raises(EvaluationInputError, match="duplicate programming"):
        run(data)


def test_unknown_field_names_values_and_duplicate_json_fields_are_not_echoed():
    data = dataset()
    data["scopes"][0]["events"][0]["sensitive-name"] = "secret-value"
    with pytest.raises(EvaluationInputError) as error:
        run(data)
    assert "sensitive-name" not in str(error.value) and "secret-value" not in str(error.value)
    with pytest.raises(EvaluationInputError, match="duplicate JSON"):
        load_input('{"secret-value": 1, "secret-value": 2}')


def test_oversized_json_integer_has_fixed_sanitized_error():
    raw = '{"test_mock_private_field":"test_mock_private_value","integer":' + "7" * 5000 + "}"
    previous_limit = sys.get_int_max_str_digits()
    try:
        sys.set_int_max_str_digits(4300)
        with pytest.raises(EvaluationInputError) as error:
            load_input(raw)
    finally:
        sys.set_int_max_str_digits(previous_limit)
    assert str(error.value) == "invalid JSON document"


@pytest.mark.parametrize("prior_report", [None, '{"test_mock_previous_report":true}\n'],
                         ids=["new-output", "existing-output"])
def test_cli_oversized_json_integer_is_sanitized_and_preserves_files(tmp_path, prior_report):
    raw = '{"test_mock_private_field":"test_mock_private_value","integer":' + "7" * 5000 + "}"
    source = tmp_path / "test_mock_integer.json"
    source.write_text(raw, encoding="utf-8")
    output = tmp_path / "report.json"
    if prior_report is not None:
        output.write_text(prior_report, encoding="utf-8")
    tool = Path(__file__).resolve().parents[1] / "tools" / "evaluate_adaptive.py"
    result = subprocess.run([sys.executable, "-X", "int_max_str_digits=4300", str(tool),
                             str(source), "--output", str(output)], capture_output=True, text=True, check=False)
    assert result.returncode == 2
    assert result.stdout == ""
    assert result.stderr == "Invalid evaluation input: invalid JSON document\n"
    assert source.read_text(encoding="utf-8") == raw
    if prior_report is None:
        assert not output.exists()
    else:
        assert output.read_text(encoding="utf-8") == prior_report


@pytest.mark.parametrize("input_factory", [dataset, mixed_kind_dataset], ids=["objective", "mixed"])
def test_cli_writes_only_aggregate_report_without_overwriting_input_or_prior_result(tmp_path, input_factory):
    source = tmp_path / "test_mock.json"
    source.write_text(json.dumps(input_factory()), encoding="utf-8")
    output = tmp_path / "report.json"
    tool = Path(__file__).resolve().parents[1] / "tools" / "evaluate_adaptive.py"
    command = [sys.executable, str(tool), str(source), "--output", str(output)]
    first = subprocess.run(command, capture_output=True, text=True, check=False)
    assert first.returncode == 0, first.stderr
    report = output.read_text(encoding="utf-8")
    assert "anonymous-1" not in report and "event_key" not in report and "test_mock" in report
    second = subprocess.run(command, capture_output=True, text=True, check=False)
    assert second.returncode == 2 and output.read_text(encoding="utf-8") == report
    assert json.loads(source.read_text(encoding="utf-8"))["scopes"][0]["events"][0]["learner_key"] == "anonymous-1"
