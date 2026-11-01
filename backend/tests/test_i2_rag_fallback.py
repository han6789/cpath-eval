"""I2 course-only chat must not invent failed tests when real-model output fails.

Unconfigured service and invalid test_mock output exercise the normal HTTP API;
the shared fixtures isolate SQL and block all actual provider traffic.
"""

import pytest
from sqlalchemy import func, select

from app.config import get_settings
from app.models import MasteryEvidence, KnowledgeState, Submission
from app.services import chat


@pytest.mark.parametrize("invalid_model", [False, True])
def test_course_chat_fallback_does_not_claim_unobserved_test_failures(
    client, headers, factory, monkeypatch, invalid_model,
):
    if invalid_model:
        monkeypatch.setenv("LLM_API_KEY", "test_mock")
        monkeypatch.setenv("LLM_BASE_URL", "https://test.invalid/v1")
        monkeypatch.setenv("LLM_MODEL", "test_mock")
        get_settings.cache_clear()
        monkeypatch.setattr(chat, "complete", lambda *args, **kwargs: "{}")

    def counts():
        with factory() as db:
            return [db.scalar(select(func.count()).select_from(model))
                    for model in (MasteryEvidence, KnowledgeState, Submission)]

    before = counts()
    response = client.post("/api/v1/chat", headers=headers(), json={"message": "请核对教材中的循环关系。"})
    assert response.status_code == 200
    reply = response.json()["data"]
    assert reply["mode"] == "rules"
    assert reply["evidence"]["assessment_applicability"] == "missing"
    assert "当前模型服务未提供可用回答" in reply["content"]
    assert "不要求先提交代码" in reply["content"]
    assert "部分测试未通过" not in reply["content"]
    assert "全部通过" not in reply["content"]
    assert counts() == before
    if invalid_model:
        assert "合同校验" in reply["warning"]
