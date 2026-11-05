"""Offline acceptance budget tests: no external calls or real credentials."""

import json

import pytest

from tools.evaluate_rag36 import BudgetExceeded, Ledger, query_vector
from app.adapters.llm_pricing import estimate_cny, token_rates
from app.config import Settings


def test_shared_ledger_reload_preserves_other_runs_and_cumulative_cap(tmp_path):
    path = tmp_path / "cost.json"
    a, b = Ledger(path, "dataset", "run-a"), Ledger(path, "dataset", "run-b")
    first = a.reserve("llm", "same-question", 1.5)
    second = b.reserve("llm", "same-question", 1.0)
    a.settle(first, dict(prompt_tokens=10), 0.2)
    b.settle(second, None, 0)
    data = json.loads(path.read_text())
    assert [r["key"] for r in data["calls"]] == ["run-a:same-question", "run-b:same-question"]
    assert data["calls"][1]["charge_cny"] == 1.0
    assert data["calls"][0]["charge_cny"] == 0.2
    with pytest.raises(BudgetExceeded):
        a.reserve("llm", "over-budget", 1.71)
    with pytest.raises(RuntimeError, match="already attempted"):
        b.reserve("llm", "same-question", 0.1)


def test_paused_shared_budget_cannot_be_bypassed_by_new_namespace(tmp_path):
    path = tmp_path / "cost.json"
    ledger = Ledger(path, "dataset")
    data = json.loads(path.read_text())
    data["paid_calls_paused"] = True
    path.write_text(json.dumps(data))
    with pytest.raises(BudgetExceeded, match="paused"):
        ledger.reserve("llm", "new-run-question", 0.1)


def test_qwen_pricing_is_model_and_provider_specific():
    settings = Settings(llm_model="qwen3.8-flash", llm_base_url="https://dashscope.aliyuncs.com/compatible-mode/v1")
    assert estimate_cny(settings, 1000000, 1000000) == 3.5
    assert token_rates(settings)[2] == "aliyun-beijing-list-2026-11-04"
    assert "conservative" in token_rates(settings.model_copy(update=dict(llm_base_url="https://other.test")))[2]


def test_mock_all_schemes_reuse_identical_real_adapter_vector_receipt(tmp_path):
    calls = []
    def embed(settings, texts, on_response):
        calls.append(texts)
        on_response(dict(usage=dict(total_tokens=4)))
        return [[0.6, 0.8]]
    settings = Settings(embedding_base_url="https://embedding.test", embedding_model="test_mock")
    ledger = Ledger(tmp_path / "cost.json", "dataset", "test_mock")
    question = dict(id="test_mock", question="integer division")
    vectors = [query_vector(settings, question, tmp_path, ledger, embed_fn=embed)[0] for _ in range(4)]
    assert vectors == [[0.6, 0.8]] * 4 and len(calls) == 1
    assert len(ledger.data["calls"]) == 1
    with pytest.raises(ValueError, match="identity changed"):
        query_vector(settings, dict(id="test_mock", question="different question"), tmp_path, ledger, embed_fn=embed)
    assert len(calls) == 1
