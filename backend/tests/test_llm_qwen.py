"""test_mock: Bailian Qwen uses its own bounded non-thinking and stream usage contract."""

from contextlib import contextmanager
import json
import httpx
import pytest
from app.adapters.llm import complete
from app.config import Settings


@pytest.mark.parametrize(
    "base",
    [
        "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
        "https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    ],
)
@pytest.mark.parametrize("streaming", [False, True])
def test_mock_qwen_json_and_stream_usage(monkeypatch, base, streaming):
    def check(body):
        assert body["model"] == "qwen3.8-flash" and body["enable_thinking"] is False
        assert "thinking" not in body and body["response_format"] == {"type": "json_object"}
        assert body["max_tokens"] == 1000

    def post(url, **kw):
        check(kw["json"])
        assert "stream_options" not in kw["json"]
        return httpx.Response(
            200,
            json=dict(
                choices=[dict(message=dict(content='{"answer":"test_mock"}'), finish_reason="stop")],
                usage=dict(prompt_tokens=10, completion_tokens=8),
            ),
            request=httpx.Request("POST", url),
        )

    @contextmanager
    def stream(method, url, **kw):
        check(kw["json"])
        assert kw["json"]["stream_options"] == {"include_usage": True}
        chunks = [
            dict(choices=[dict(delta=dict(content='{"answer":"test_mock"}'), finish_reason="stop")]),
            dict(choices=[], usage=dict(prompt_tokens=10, completion_tokens=8)),
        ]
        content = "".join("data: " + json.dumps(c) + "\n\n" for c in chunks) + "data: [DONE]\n\n"
        yield httpx.Response(200, text=content, request=httpx.Request(method, url))

    monkeypatch.setattr(httpx, "post", post)
    monkeypatch.setattr(httpx, "stream", stream)
    receipts = []
    deltas = []
    value = complete(
        Settings(llm_base_url=base, llm_api_key="test_mock", llm_model="qwen3.8-flash"),
        [],
        json_output=True,
        on_response=receipts.append,
        on_delta=deltas.append if streaming else None,
    )
    assert json.loads(value) == {"answer": "test_mock"}
    assert receipts[-1]["usage"] == dict(prompt_tokens=10, completion_tokens=8)


def test_mock_qwen_name_on_unrelated_provider_keeps_standard_request(monkeypatch):
    def post(url, **kw):
        assert "enable_thinking" not in kw["json"] and "thinking" not in kw["json"]
        return httpx.Response(
            200, json=dict(choices=[dict(message=dict(content="{}"))]), request=httpx.Request("POST", url)
        )

    monkeypatch.setattr(httpx, "post", post)
    assert (
        complete(Settings(llm_base_url="https://other.test/v1", llm_model="qwen3.8-flash", llm_api_key="test_mock"), [])
        == "{}"
    )


def test_mock_citation_copy_aids_preserve_exact_source_substrings():
    from types import SimpleNamespace
    from app.services.chat import citation_candidates
    text='  Arrays are contiguous.\nPointers store addresses.\nshort\n'+'a'*220
    candidates=citation_candidates([SimpleNamespace(chunk_id='test_mock-chunk',excerpt=text)])
    assert len(candidates['test_mock-chunk'])==3
    assert all(8<=len(q)<=160 and q in text for q in candidates['test_mock-chunk'])
    assert 'Arrays are contiguous.Pointers store addresses.' not in candidates['test_mock-chunk']
