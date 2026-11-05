"""test_mock: isolated workspace permissions, scoped conversations and real SSE parsing."""

import json

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.adapters.llm import complete
from app.config import Settings
from app.models import ChatMessage, Classroom, Course, User
from app.lesson_contract import Lesson


def test_course_creation_is_scoped_idempotent_and_enrolls(client, headers, factory):
    teacher = headers("teacher")
    with factory() as db:
        student = db.scalar(select(User).where(User.username == "student"))
        student_id = student.id
    payload = {"id": "test-course", "title": "新课程", "description": "课程说明", "student_ids": [student_id]}
    assert client.post("/api/v1/teacher/course-management", headers=headers(), json=payload).status_code == 403
    for _ in range(2):
        response = client.post("/api/v1/teacher/course-management", headers=teacher, json=payload)
        assert response.status_code == 201, response.text
    courses = client.get("/api/v1/teacher/course-management", headers=teacher).json()["data"]
    created = next(c for c in courses if c["id"] == "test-course")
    assert created["student_count"] == 1
    assert created["workflow"]["stage"] == "materials"
    with factory() as db:
        assert len(list(db.scalars(select(Classroom).where(Classroom.course_id == "test-course")))) == 1
    student_courses = client.get("/api/v1/courses", headers=headers()).json()["data"]
    assert "test-course" not in [c["id"] for c in student_courses]
    from app.services.course_scope import course_ids
    with factory() as db:
        assert "test-course" in course_ids(db, db.get(User, student_id))
    payload["title"] = "不能重写已创建课程"
    assert client.post("/api/v1/teacher/course-management", headers=teacher, json=payload).status_code == 409
    payload.update(id="not-allowed", student_ids=["foreign-student"])
    assert client.post("/api/v1/teacher/course-management", headers=teacher, json=payload).status_code == 422
    with factory() as db:
        assert db.get(Course, "not-allowed") is None


def test_course_chat_binding_cannot_be_switched_or_leaked(client, headers, factory):
    auth = headers()
    response = client.post("/api/v1/chat", headers=auth, json={"message": "解释变量", "course_id": "course-c"})
    assert response.status_code == 200, response.text
    session_id = response.json()["data"]["session_id"]
    sessions = client.get("/api/v1/chat/sessions", headers=auth).json()["data"]
    assert next(s for s in sessions if s["id"] == session_id)["course_id"] == "course-c"
    assert client.get(f"/api/v1/chat/sessions/{session_id}", headers=headers("student2")).status_code == 404
    assert client.post("/api/v1/chat", headers=auth, json={"message": "切换", "session_id": session_id,
                                                         "course_id": "other"}).status_code == 422
    assert client.post("/api/v1/chat", headers=auth, json={"message": "越权", "course_id": "other"}).status_code == 404
    with factory() as db:
        messages = list(db.scalars(select(ChatMessage).where(ChatMessage.session_id == session_id)))
        assert len(messages) == 2


def test_stream_transport_uses_checked_contract_and_reports_errors(client, headers):
    response = client.post("/api/v1/chat/stream", headers=headers(), json={"message": "变量是什么"})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert "event: result" in response.text and "event: done" in response.text
    result = next(json.loads(part.split("data: ")[1]) for part in response.text.split("\n\n")
                  if part.startswith("event: result"))
    assert result["mode"] == "rules"
    assert result["evidence"]["validated_output"] is None
    response = client.post("/api/v1/chat/stream", headers=headers(), json={"message": "越权", "course_id": "other"})
    assert "event: error" in response.text and '"status": 404' in response.text
    assert "event: result" not in response.text


def test_provider_stream_is_not_simulated_and_rejects_truncation(monkeypatch):
    settings = Settings(_env_file=None, llm_base_url="https://test.invalid/v1", llm_model="test_mock")
    chunks = []

    def transport(request):
        assert json.loads(request.content)["stream"] is True
        body = "".join("data: " + json.dumps(part) + "\n\n" for part in [
            {"choices": [{"delta": {"content": '{"answer":'}, "finish_reason": None}]},
            {"choices": [{"delta": {"content": '"中文"}'}, "finish_reason": None}]},
            {"choices": [{"delta": {}, "finish_reason": "stop"}]},
        ]) + "data: [DONE]\n\n"
        return httpx.Response(200, text=body)

    original = httpx.stream
    monkeypatch.setattr("app.adapters.llm.httpx.stream", lambda *a, **kw:
                        httpx.Client(transport=httpx.MockTransport(transport)).stream(*a, **kw))
    assert complete(settings, [], json_output=True, on_delta=chunks.append) == '{"answer":"中文"}'
    assert chunks == ['{"answer":', '"中文"}']
    def truncated(request):
        return httpx.Response(200, text='data: {"choices":[{"delta":{"content":"partial"},"finish_reason":null}]}\n\ndata: [DONE]\n\n')
    monkeypatch.setattr("app.adapters.llm.httpx.stream", lambda *a, **kw:
                        httpx.Client(transport=httpx.MockTransport(truncated)).stream(*a, **kw))
    from app.adapters.llm import LLMUnavailable
    with pytest.raises(LLMUnavailable):
        complete(settings, [], on_delta=chunks.append)
    monkeypatch.setattr("app.adapters.llm.httpx.stream", original)


def test_demo_is_repeatable_real_manual_content_without_fake_results(client, headers, factory):
    from app.models import CourseEdition, CoursePublication, Submission, MasteryEvidence
    from seed.product_demo import COURSE_ID, install_demo
    from .conftest import PASSWORD
    with factory() as db:
        first = install_demo(db, PASSWORD)
        assert first["reused"] is False
        current = db.get(CourseEdition, db.get(CoursePublication, COURSE_ID).edition_id)
        payload = current.payload
        assert len(payload["lessons"]) == 6
        for lesson in payload["lessons"]:
            assert lesson["authoring_mode"] == "teacher"
            assert lesson["active_generation_id"] is None and lesson["generations"] == []
            assert lesson["last_edit"]["actor_id"] == "demo-teacher"
        assert not list(db.scalars(select(Submission)))
        assert not list(db.scalars(select(MasteryEvidence)))
        revision = current.revision
        assert install_demo(db, "do-not-overwrite-password")["reused"] is True
        assert current.revision == revision
        damaged = dict(payload["lessons"][0], authoring_mode="ai_assisted")
        with pytest.raises(ValidationError):
            Lesson.model_validate(damaged)
        damaged = dict(payload["lessons"][0], last_edit=None)
        with pytest.raises(ValidationError):
            Lesson.model_validate(damaged)
    student = headers("demo-student")
    result = client.get(f"/api/v1/courses/{COURSE_ID}/learning", headers=student)
    assert result.status_code == 200, result.text
    summary = result.json()["data"]
    assert summary["totals"] == {"sections": 6, "available_sections": 6, "read_sections": 0}
    for i in range(1, 7):
        lesson = client.get(f"/api/v1/courses/{COURSE_ID}/sections/demo-sec-{i}/lesson", headers=student)
        assert lesson.status_code == 200, lesson.text
        assert lesson.json()["data"]["availability"] == "available"
        assert "teacher_notes" not in lesson.text
