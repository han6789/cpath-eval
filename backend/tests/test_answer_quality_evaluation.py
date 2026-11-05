"""test_mock: paired experiments preserve evidence and never consume teacher answers."""

from copy import deepcopy

import pytest

from tools.evaluate_rag36b_quality import paired_messages


def test_mock_paired_generation_changes_only_system_instruction():
    row = {"generation_input": {"messages": [
        {"role": "system", "content": "original output contract"},
        {"role": "user", "content": '{"question":"test_mock","context":{"sources":[]}}'}]},
        "quality_review": {"score": 0, "note": "private reviewer annotation"}}
    original = deepcopy(row)
    before, after = paired_messages(row, "before"), paired_messages(row, "after")
    assert before == original["generation_input"]["messages"]
    assert before[1:] == after[1:] and before[0]["role"] == after[0]["role"]
    assert row == original
    assert "private reviewer annotation" not in str(after)
    assert after[0]["content"].startswith(before[0]["content"])


def test_mock_unknown_variant_cannot_silently_run_baseline():
    with pytest.raises(ValueError):
        paired_messages({"generation_input": {"messages": []}}, "unknown")


def test_mock_deepseek_limit_includes_other_runs_and_unknown_reservations(tmp_path):
    import json
    from tools.evaluate_rag36 import BudgetExceeded, Ledger
    from tools.quality_budget import QualityLedger

    path = tmp_path / "shared.json"
    Ledger(path, "test_mock")
    data = json.loads(path.read_text())
    data["budget_cny"] = 20
    path.write_text(json.dumps(data))
    a = QualityLedger(path, "test_mock", "quality36b-deepseek-experiment")
    b = QualityLedger(path, "test_mock", "quality36b-deepseek-browser")
    first = a.reserve("llm", "one", 3)
    a.settle(first, None, 0)
    with pytest.raises(BudgetExceeded, match="CNY5"):
        b.reserve("llm", "two", 2.01)
    b.reserve("llm", "two", 2)
    assert json.loads(path.read_text())["budget_cny"] == 20
