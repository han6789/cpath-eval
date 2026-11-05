"""test_mock: complete answers, bounded recovery and accurate provider errors."""

from contextlib import contextmanager
import json

import httpx
import pytest

from app.adapters.llm import LLMUnavailable, complete_with_usage
from app.config import Settings
from .test_tutor_contract import enable_model, response


@pytest.mark.parametrize("streaming", [False, True])
@pytest.mark.parametrize("reason,code", [("length", "output_truncated"), ("content_filter", "content_filtered")])
def test_mock_failed_generation_retains_terminal_usage(monkeypatch, streaming, reason, code):
    usage = dict(prompt_tokens=123, completion_tokens=1000)
    def post(url, **kw):
        return httpx.Response(200, json=dict(choices=[dict(message=dict(content="partial"), finish_reason=reason)],
                                            usage=usage), request=httpx.Request("POST", url))

    @contextmanager
    def stream(method, url, **kw):
        chunks = [dict(choices=[dict(delta=dict(content="partial"), finish_reason=reason)]),
                  dict(choices=[], usage=usage)]
        yield httpx.Response(200, text="".join("data: "+json.dumps(c)+"\n\n" for c in chunks)+"data: [DONE]\n\n",
                             request=httpx.Request(method, url))

    monkeypatch.setattr(httpx, "post", post)
    monkeypatch.setattr(httpx, "stream", stream)
    with pytest.raises(LLMUnavailable) as caught:
        complete_with_usage(Settings(llm_base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
                                     llm_model="qwen3.8-flash"), [],
                            **({"on_delta": lambda _: None} if streaming else {}))
    assert caught.value.code == code and caught.value.receipt.usage == usage
    assert "配置" not in str(caught.value)


@pytest.mark.parametrize("status,code", [(401, "provider_auth"), (429, "provider_rate_limit"), (503, "provider_unavailable")])
def test_mock_http_failures_are_classified(monkeypatch, status, code):
    monkeypatch.setattr(httpx, "post", lambda url, **kw: httpx.Response(status, request=httpx.Request("POST", url)))
    with pytest.raises(LLMUnavailable) as caught:
        complete_with_usage(Settings(llm_base_url="https://model.test"), [])
    assert caught.value.code == code


def test_mock_long_free_answer_keeps_complete_body(client, headers, monkeypatch):
    text = "完整的解释与示例。" * 300 + "\n结论：释放后不再使用该地址。"
    def responder(url, body):
        assert body["max_tokens"] == 4096
        return response(url, json.dumps(dict(version="tutor-feedback.v1", status="insufficient_evidence",
            hypotheses=[], feedback=dict(level=1, text=text), suggested_actions=[])))
    enable_model(monkeypatch, responder)
    data = client.post("/api/v1/chat", headers=headers(), json={"message": "详细解释 malloc 和 free"}).json()["data"]
    assert data["mode"] == "llm" and text in data["content"]
    assert data["evidence"]["model_attempts"] == 1


@pytest.mark.parametrize("enabled", [False, True])
def test_mock_quality_guidance_never_claims_semantic_verification(client, headers, monkeypatch, enabled):
    from app.services import chat
    monkeypatch.setattr(chat, "get_settings", lambda: Settings(
        llm_base_url="https://model.test/v1", llm_model="test_mock", chat_answer_quality_enabled=enabled))
    monkeypatch.setattr(chat, "complete", lambda *a, **k: json.dumps(dict(
        version="tutor-feedback.v1", status="insufficient_evidence", hypotheses=[],
        feedback=dict(level=1, text="test_mock 直接解释，不冒充教师复核。"), suggested_actions=[])))
    data = client.post("/api/v1/chat", headers=headers(), json={"message": "解释指针"}).json()["data"]
    assert data["mode"] == "llm"
    audit = data["evidence"]["answer_quality"]
    assert (audit is not None) == enabled
    if enabled:
        assert audit["semantic_verification"] == audit["independent_teacher_review"] == "NOT_RUN"


def test_mock_quality_guidance_does_not_bypass_unsupported_diagnosis(client, headers, monkeypatch):
    enable_model(monkeypatch, lambda url, body: response(url, json.dumps(dict(
        version="tutor-feedback.v1", status="insufficient_evidence", hypotheses=[],
        feedback=dict(level=1, text="你肯定完全没有掌握数组。"), suggested_actions=[]))))
    data = client.post("/api/v1/chat", headers=headers(), json={"message": "解释数组"}).json()["data"]
    assert data["mode"] == "rules" and data["evidence"]["answer_quality"] is None
    assert data["evidence"]["model_error"]["code"] == "unsupported_certainty_claim"


@pytest.mark.parametrize("always_fail", [False, True])
def test_mock_truncated_chat_regenerates_once_and_never_publishes_partial_json(client, headers, monkeypatch, always_fail):
    from app.services import chat

    attempts = []
    def provider(settings, messages, **kw):
        attempts.append(kw["max_output_tokens"])
        kw["on_response"](dict(usage=dict(prompt_tokens=100, completion_tokens=30)))
        if always_fail or len(attempts) == 1:
            raise LLMUnavailable("回答长度达到上限", code="output_truncated")
        return json.dumps(dict(version="tutor-feedback.v1", status="insufficient_evidence", hypotheses=[],
                               feedback=dict(level=1, text="test_mock 完整解释"), suggested_actions=[]))
    monkeypatch.setattr(chat, "get_settings", lambda: Settings(llm_base_url="https://model.test", llm_model="test_mock"))
    monkeypatch.setattr(chat, "complete", provider)
    result = client.post("/api/v1/chat", headers=headers(), json={"message": "解释 malloc"}).json()["data"]
    assert attempts == [4096, 8192]
    assert result["mode"] == ("rules" if always_fail else "llm")
    assert result["evidence"]["model_attempts"] == 2
    assert result["evidence"]["model_attempt_errors"][0] == "output_truncated"
    if always_fail:
        assert result["evidence"]["model_error"]["code"] == "output_truncated"
        assert "配置" not in result["warning"]


def test_mock_overlong_text_is_repaired_once_without_relaxing_schema(client, headers, monkeypatch):
    lengths = []
    def responder(url, body):
        lengths.append(body["max_tokens"])
        text = "字" * 16001 if len(lengths) == 1 else "test_mock 已保留完整核心结论。"
        return response(url, json.dumps(dict(version="tutor-feedback.v1", status="insufficient_evidence",
                hypotheses=[], feedback=dict(level=1, text=text), suggested_actions=[])))
    enable_model(monkeypatch, responder)
    data = client.post("/api/v1/chat", headers=headers(), json={"message": "解释一下"}).json()["data"]
    assert data["mode"] == "llm" and lengths == [4096, 8192]


@pytest.mark.parametrize("refuses_repair", [False, True])
def test_mock_ordinary_chat_does_not_create_guided_activity(client, headers, monkeypatch, refuses_repair):
    attempts = []
    def responder(url, body):
        attempts.append(body)
        guidance = dict(version="guided-step.v1", strategy="direct_explanation", strategy_reason="test_mock",
                        error_kind="unknown", evidence_ids=[], knowledge_ids=["test_mock"],
                        understanding="not_checked", check_reason="test_mock", question=None,
                        next_action="continue", resource_ids=[])
        return response(url, json.dumps(dict(version="tutor-feedback.v1", status="insufficient_evidence",
            hypotheses=[], feedback=dict(level=1, text="test_mock 完整回答"), suggested_actions=[],
            guidance=guidance if len(attempts) == 1 or refuses_repair else None)))
    enable_model(monkeypatch, responder)
    data = client.post("/api/v1/chat", headers=headers(), json={"message": "解释数组布局"}).json()["data"]
    assert len(attempts) == 2 and data["evidence"]["model_attempts"] == 2
    assert data["mode"] == ("rules" if refuses_repair else "llm")
    if refuses_repair:
        assert data["evidence"]["model_error"]["code"] == "unexpected_teaching_activity"
    else:
        assert data["evidence"]["validated_output"]["guidance"] is None
