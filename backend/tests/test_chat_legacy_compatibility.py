"""Legacy chat fingerprints/history, with an isolated DB and a test_mock model."""

import hashlib
import json

import pytest

from app.models import ChatMessage, ChatSession, User
from app.schemas import ChatInput
from app.services.tutor_contract import build_context
from .test_tutor_contract import enable_model, response
from .test_workbench_tutor import read_context


def legacy_request(**changes):
    # Frozen v1 fields/defaults, independent of the current ChatInput serializer.
    data = dict(
        context_version="tutor-context.v1",
        problem_id=None,
        current_code=None,
        expected_path_id=None,
        expected_submission_id=None,
        message="旧请求",
        hint_level=1,
        focus="draft",
        analysis_submission_id=None,
        self_test_receipt=None,
        selection=None,
        guided=False,
        activity_id=None,
        activity_revision=None,
        request_id=None,
        teaching_action="start",
    )
    data.update(changes)
    return data


def fingerprint(data):
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


@pytest.mark.parametrize("explicit_null", [False, True])
@pytest.mark.parametrize("guided", [False, True])
def test_legacy_request_serialization_and_fingerprint_are_unchanged(explicit_null, guided):
    expected = legacy_request(
        problem_id="problem-001" if guided else None,
        guided=guided,
        request_id="legacy-request-001" if guided else None,
    )
    body = {**expected, "session_id": "legacy-session"}
    if explicit_null:
        body["course_id"] = None
    payload = ChatInput.model_validate(body)
    assert payload.model_dump(exclude={"session_id"}) == expected
    assert json.loads(payload.model_dump_json(exclude={"session_id"})) == expected
    assert fingerprint(payload.model_dump(exclude={"session_id"})) == fingerprint(expected)
    assert payload.model_dump(include={"message", "course_id"}) == {"message": expected["message"]}


def test_explicit_course_still_serializes_and_changes_the_fingerprint():
    plain = ChatInput(message="旧请求")
    scoped = ChatInput(message="旧请求", course_id="course-c")
    assert scoped.course_id == "course-c"
    assert scoped.model_dump()["course_id"] == "course-c"
    assert json.loads(scoped.model_dump_json())["course_id"] == "course-c"
    assert fingerprint(scoped.model_dump()) != fingerprint(plain.model_dump())
    assert "course_id" not in scoped.model_dump(exclude={"course_id"})


def test_old_chat_history_and_context_revision_survive_new_optional_fields(client, headers, factory, monkeypatch):
    h = headers()
    with factory() as db:
        session = ChatSession(id="legacy-chat", user_id="student", problem_id=None)
        db.add(session)
        db.flush()
        for i, (role, content) in enumerate([("user", "旧问题"), ("assistant", "旧回答")]):
            db.add(
                ChatMessage(
                    id=f"legacy-message-{i}",
                    session_id=session.id,
                    role=role,
                    content=content,
                    mode="rules",
                    evidence={},
                )
            )
        db.commit()
        context = build_context(db, db.get(User, "student"), session, ChatInput(message="继续", session_id=session.id))
        old_context = context.model_dump(exclude={"history", "guidance"})
        assert "lesson_context" not in old_context and "course_id" not in old_context
        assert context.revision() == fingerprint(old_context)

    before = client.get("/api/v1/chat/sessions/legacy-chat", headers=h)
    assert before.status_code == 200
    assert [row["content"] for row in before.json()["data"]] == ["旧问题", "旧回答"]
    seen = []

    def respond(url, body):
        context = read_context(body)
        seen.extend((turn.role, turn.content) for turn in context.history)
        return response(
            url,
            json.dumps(
                dict(
                    version="tutor-feedback.v1",
                    status="insufficient_evidence",
                    hypotheses=[],
                    feedback=dict(level=1, text="这是继续回答。"),
                    suggested_actions=[],
                    course_answer_status="insufficient",
                    course_citations=[],
                ),
                ensure_ascii=False,
            ),
        )

    enable_model(monkeypatch, respond)
    result = client.post("/api/v1/chat", headers=h, json={"session_id": "legacy-chat", "message": "继续"})
    assert result.status_code == 200, result.text
    assert result.json()["data"]["session_id"] == "legacy-chat"
    assert result.json()["data"]["mode"] == "llm"
    assert seen == [("user", "旧问题"), ("assistant", "旧回答")]
    after = client.get("/api/v1/chat/sessions/legacy-chat", headers=h).json()["data"]
    assert after[:2] == before.json()["data"]
    assert len(after) == 4


# Historical research contracts are tested explicitly; production defaults remain off.
