"""JSON fence normalization for OpenAI-compatible gateways (e.g. local magpie)."""

from app.adapters.llm import _unwrap_json


def test_strips_outer_json_fence():
    raw = '```json\n{"answer": "ok", "points": ["a"]}\n```'
    assert _unwrap_json(raw) == '{"answer": "ok", "points": ["a"]}'


def test_strips_plain_outer_fence():
    assert _unwrap_json('```\n{"a": 1}\n```') == '{"a": 1}'


def test_preserves_inner_code_fences():
    raw = '```json\n{"feedback": {"text": "示例：\\n```c\\nint main(){}\\n```\\n结束"}}\n```'
    out = _unwrap_json(raw)
    assert out.startswith("{") and out.endswith("}")
    assert "```c" in out  # inner code fence must survive


def test_plain_json_unchanged():
    raw = '{"a": 1}'
    assert _unwrap_json(raw) == raw


def test_non_json_fence_unchanged():
    raw = "```python\nprint('hi')\n```"
    assert _unwrap_json(raw) == raw