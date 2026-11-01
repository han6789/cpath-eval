"""test_mock: unit checks of the demo budget guard, NOT real-service acceptance."""

import json
from types import SimpleNamespace

import httpx
import pytest

from tools import stage2_demo_runtime as runtime
from tools.build_stage2_demo import Demo
from tools.stage2_demo_content import materials, normalize_code


@pytest.fixture
def test_mock_provider(tmp_path, monkeypatch):
    original = httpx.Client.send
    settings = SimpleNamespace(llm_base_url="https://llm.test/v1", embedding_base_url="https://embed.test/v1",
                               judge0_url="https://judge.test")
    received = []

    def handle(request):
        body = json.loads(request.content)
        received.append(body)
        return httpx.Response(200, json={"usage": {"prompt_tokens": 100, "completion_tokens": 200, "total_tokens": 300},
                                         "choices": [{"message": {"content": "actual test_mock response"}}]})

    ledger = runtime.install(tmp_path, settings)
    yield ledger, received, httpx.MockTransport(handle), tmp_path
    monkeypatch.setattr(httpx.Client, "send", original)
    runtime.release(tmp_path)


def test_mock_transport_forwards_and_accounts_without_secrets(test_mock_provider):
    ledger, received, transport, directory = test_mock_provider
    with httpx.Client(transport=transport) as client:
        response = client.post("https://llm.test/v1/chat/completions", headers={"Authorization": "Bearer test-secret"},
                               json={"model": "deepseek-flash", "messages": [{"role": "system", "content": "test_mock"}],
                                     "max_tokens": 500})
    assert response.json()["choices"][0]["message"]["content"] == "actual test_mock response"
    assert received[0]["thinking"] == {"type": "disabled"}
    assert ledger["charged_upper_cny"] == pytest.approx(0.0018)
    assert "test-secret" not in (directory / "provider-calls.private.json").read_text(encoding="utf-8")


def test_mock_budget_blocks_before_network(test_mock_provider):
    ledger, received, transport, _ = test_mock_provider
    ledger["charged_upper_cny"] = 2.9999
    with httpx.Client(transport=transport) as client, pytest.raises(httpx.RequestError, match="预算"):
        client.post("https://llm.test/v1/chat/completions", json={"model": "deepseek-flash", "max_tokens": 1000,
                                                               "messages": [{"content": "test_mock"}]})
    assert not received
    assert ledger["charged_upper_cny"] == 2.9999


def test_mock_rejects_unapproved_model(test_mock_provider):
    _, received, transport, _ = test_mock_provider
    with httpx.Client(transport=transport) as client, pytest.raises(httpx.RequestError, match="仅授权"):
        client.post("https://llm.test/v1/chat/completions", json={"model": "another-model", "messages": []})
    assert not received


def test_builder_refuses_existing_unmarked_directory(tmp_path):
    with pytest.raises(ValueError):
        Demo(tmp_path)
    assert not list(tmp_path.iterdir())


def test_teacher_inputs_preserve_manual_provenance():
    docs = materials()
    assert len(docs) == 4
    assert all("教师自编" in text for text in docs.values())
    assert normalize_code('printf("%d\\\\n", value);') == 'printf("%d\\n", value);'
