"""test_mock: reproduce a provider exhausting the output budget on default reasoning."""

from contextlib import contextmanager
import json

import httpx
import pytest

from app.adapters.llm import complete
from app.config import Settings


@pytest.mark.parametrize("streaming", [False, True])
@pytest.mark.parametrize("model", ["deepseek-flash", "deepseek-chat", "deepseek-v4-pro"])
def test_mock_deepseek_final_content_fits_bounded_reply(monkeypatch, streaming, model):
    settings = Settings(llm_base_url="https://api.deepseek.com/v1", llm_model=model, llm_api_key="test_mock")

    def answer(body):
        if body.get("thinking") != {"type": "disabled"}:
            return {"finish_reason": "length", "message": {"content": ""}, "delta": {}}
        return {"finish_reason": "stop", "message": {"content": "{}"}, "delta": {"content": "{}"}}

    def post(url, **kwargs):
        assert kwargs["json"]["max_tokens"] == 1000
        return httpx.Response(200, json={"choices": [answer(kwargs["json"])]}, request=httpx.Request("POST", url))

    @contextmanager
    def stream(method, url, **kwargs):
        assert kwargs["json"]["stream"] is True
        content = "data: " + json.dumps({"choices": [answer(kwargs["json"])]}) + "\n\ndata: [DONE]\n\n"
        yield httpx.Response(200, text=content, request=httpx.Request(method, url))

    monkeypatch.setattr(httpx, "post", post)
    monkeypatch.setattr(httpx, "stream", stream)
    deltas = []
    assert complete(settings, [], json_output=True, on_delta=deltas.append if streaming else None) == "{}"
    if streaming:
        assert deltas == ["{}"]


def test_mock_other_compatible_providers_keep_their_request_contract(monkeypatch):
    def post(url, **kwargs):
        assert "thinking" not in kwargs["json"]
        return httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}]},
                              request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", post)
    settings = Settings(llm_base_url="https://other.test/v1", llm_model="deepseek-flash", llm_api_key="test_mock")
    assert complete(settings, []) == "{}"


def test_mock_streaming_retains_real_provider_usage_receipt(monkeypatch):
    @contextmanager
    def stream(method,url,**kwargs):
        chunks=[dict(choices=[dict(delta=dict(content='{}'),finish_reason=None)]),
                dict(choices=[dict(delta={},finish_reason='stop')],usage=dict(prompt_tokens=123,completion_tokens=8))]
        text=''.join('data: '+json.dumps(c)+'\n\n' for c in chunks)+'data: [DONE]\n\n'
        yield httpx.Response(200,text=text,request=httpx.Request(method,url))
    monkeypatch.setattr(httpx,'stream',stream)
    receipts=[]
    value=complete(Settings(llm_base_url='https://api.deepseek.com/v1',llm_model='deepseek-flash',llm_api_key='test_mock'),
                   [],on_delta=lambda text:None,on_response=receipts.append)
    assert value=='{}' and receipts[-1]['usage']==dict(prompt_tokens=123,completion_tokens=8)
