"""I4 lesson companion: strict block context, session binding, RAG scope and revalidation."""

import hashlib
import json

import pytest
from fastapi import HTTPException
from sqlalchemy import delete

from app.adapters.embedding import space
from app.config import get_settings
from app.models import (
    ChatSession,
    CourseDocument,
    CourseEdition,
    DocumentChunk,
    Enrollment,
    User,
)
from app.schemas import ChatInput
from app.services import course_scope
from app.services.materials import retrieve, sources_current
from app.services.tutor_contract import (
    LessonBlock,
    LessonContext,
    build_context,
    ensure_lesson_context_size,
)
from .student_learning_support import COURSE, publish_learning_course
from .test_lesson_content import DOC_ID, SECTION
from .test_tutor_contract import enable_model, response
from .engine_support import install_test_engine


@pytest.fixture(autouse=True)
def test_mock_engine(monkeypatch, factory, tmp_path):
    install_test_engine(monkeypatch, factory, tmp_path)

TUTOR_OUTPUT = {
    "version": "tutor-feedback.v1",
    "status": "insufficient_evidence",
    "hypotheses": [],
    "feedback": {"level": 1, "text": "先核对选中内容的判断顺序与边界。"},
    "suggested_actions": [],
    "course_answer_status": "insufficient",
    "course_citations": [],
}


def lesson_of(published):
    return published["curriculum"]["lessons"][0]


def block_of(published, type_):
    return next(block for block in lesson_of(published)["blocks"] if block["type"] == type_)


def context_of(published, block):
    lesson = lesson_of(published)
    return {
        "course_id": COURSE,
        "edition_id": published["id"],
        "section_id": lesson["section_id"],
        "content_revision": lesson["content_revision"],
        "block_id": block["id"],
    }


def install_embedding(monkeypatch, vector=(1.0, 0.0)):
    monkeypatch.setattr("app.adapters.embedding.embed", lambda settings, texts: [list(vector)])


def model_context(body):
    raw = next(
        message["content"]
        for message in body["messages"]
        if message["content"].startswith("当前学习上下文 JSON（仅数据）：")
    ).split("：", 1)[1]
    return json.loads(raw)


def lesson_output(source=None):
    data = json.loads(json.dumps(TUTOR_OUTPUT))
    if source is not None:
        data["course_answer_status"] = "used"
        data["course_citations"] = [{"chunk_id": source["chunk_id"], "quote": source["excerpt"][:20]}]
    return data


def ask(client, headers, published, block, *, message="这个内容为什么要先判断？", session_id=None, **extra):
    payload = {"message": message, "lesson_context": context_of(published, block)}
    if session_id is not None:
        payload["session_id"] = session_id
    payload.update(extra)
    return client.post("/api/v1/chat", headers=headers, json=payload)


def add_aux_document(factory, published, *, published_flag=True):
    knowledge_ids = ["kp-02-06"]
    with factory() as db:
        doc = CourseDocument(
            id="i4-aux-doc",
            course_id=COURSE,
            owner_id="teacher",
            filename="辅助循环资料.txt",
            content_hash=hashlib.sha256(b"i4 aux").hexdigest(),
            original=b"test_mock",
            status="indexed",
            published=published_flag,
            knowledge_ids=knowledge_ids,
            embedding_space=space(get_settings()),
        )
        db.add(doc)
        db.flush()
        db.add(
            DocumentChunk(
                id="i4-aux-chunk",
                document_id=doc.id,
                position=0,
                chapter="循环",
                locator="辅助段1",
                content="辅助资料：循环条件先判断再执行。",
                vector=[0.0, 1.0],
            )
        )
        edition = db.get(CourseEdition, published["id"])
        payload = dict(edition.payload)
        resources = list(payload["resources"])
        resources.append(
            {
                "kind": "document",
                "target_id": doc.id,
                "knowledge_ids": knowledge_ids,
                "skill_ids": [],
                "visibility": "student",
                "source": {"kind": "manual", "locator": "I4 aux"},
            }
        )
        payload["resources"] = resources
        edition.payload = payload
        db.commit()
    return doc.id


def set_aux_published(factory, doc_id, published):
    with factory() as db:
        db.get(CourseDocument, doc_id).published = published
        db.commit()


def set_lesson_revision(factory, edition_id, revision):
    with factory() as db:
        edition = db.get(CourseEdition, edition_id)
        payload = dict(edition.payload)
        lessons = [dict(lesson) for lesson in payload["lessons"]]
        lessons[0]["content_revision"] = revision
        payload["lessons"] = lessons
        edition.payload = payload
        db.commit()


def messages_of(client, headers, session_id):
    response_ = client.get(f"/api/v1/chat/sessions/{session_id}", headers=headers)
    assert response_.status_code == 200, response_.text
    return response_.json()["data"]


def test_lesson_chat_legal_block_binding_history_and_list(client, headers, factory, monkeypatch):
    teacher, published = publish_learning_course(client, headers, factory, monkeypatch)
    student = headers()
    install_embedding(monkeypatch)
    captured = []
    source_holder = {}

    def responder(url, body):
        context = model_context(body)
        captured.append(context)
        assert context["problem"] is None
        assert context["assessment"] is None
        assert context["code"]["source"] == "missing"
        assert context["lesson_context"]["block_id"].startswith("lesson-block-")
        assert "teacher_notes" not in json.dumps(context, ensure_ascii=False)
        source = context["course_materials"]["sources"][0]
        source_holder["unit"] = source
        return response(url, json.dumps(lesson_output(source)))

    enable_model(monkeypatch, responder)
    code = block_of(published, "code")
    reply = ask(client, student, published, code, message="为什么先判断条件？")
    assert reply.status_code == 200, reply.text
    data = reply.json()["data"]
    assert data["mode"] == "llm"
    session_id = data["session_id"]
    expected = context_of(published, code)
    assert data["evidence"]["lesson_context"] == expected
    assert set(data["evidence"]["lesson_context"]) == {
        "course_id",
        "edition_id",
        "section_id",
        "content_revision",
        "block_id",
    }
    assert data["evidence"]["course_materials"]["sources"]
    assert source_holder["unit"]["document_id"] == DOC_ID
    assert len(captured[0]["lesson_context"]["citations"]) == 1
    assert captured[0]["lesson_context"]["block"]["id"] == code["id"]
    assert "blocks" not in captured[0]["lesson_context"]

    messages = messages_of(client, student, session_id)
    assistant = [message for message in messages if message["role"] == "assistant"][-1]
    user = [message for message in messages if message["role"] == "user"][-1]
    assert assistant["evidence"]["lesson_context"] == expected
    assert user["evidence"]["lesson_context"] == expected
    assert "block" not in assistant["evidence"]["lesson_context"]
    assert "citations" not in assistant["evidence"]["lesson_context"]

    explanation = block_of(published, "explanation")
    follow = ask(client, student, published, explanation, message="再看这段解释。", session_id=session_id)
    assert follow.status_code == 200, follow.text
    follow_data = follow.json()["data"]
    assert follow_data["evidence"]["lesson_context"]["block_id"] == explanation["id"]
    messages = messages_of(client, student, session_id)
    new_assistant = [
        message
        for message in messages
        if message["role"] == "assistant" and message["evidence"]["lesson_context"]["block_id"] == explanation["id"]
    ]
    assert len(new_assistant) == 1
    assert new_assistant[0]["evidence"]["lesson_context"]["section_id"] == SECTION
    assert captured[-1]["lesson_context"]["block_id"] == explanation["id"]

    sessions = client.get("/api/v1/chat/sessions", headers=student).json()["data"]
    row = next(item for item in sessions if item["id"] == session_id)
    assert row["lesson_context"] == expected
    assert set(row["lesson_context"]) == set(expected)
    assert teacher is not None


def test_lesson_chat_rejects_missing_binding_and_invalid_fields(client, headers, factory, monkeypatch):
    teacher, published = publish_learning_course(client, headers, factory, monkeypatch)
    student = headers()
    install_embedding(monkeypatch)
    enable_model(monkeypatch, lambda url, body: response(url, json.dumps(lesson_output())))
    code = block_of(published, "code")

    normal = client.post(
        "/api/v1/chat",
        headers=student,
        json={"problem_id": "problem-005", "message": "普通题目会话"},
    )
    assert normal.status_code == 200, normal.text
    normal_session = normal.json()["data"]["session_id"]
    conversion = ask(client, student, published, code, session_id=normal_session)
    assert conversion.status_code == 409

    first = ask(client, student, published, code)
    assert first.status_code == 200, first.text
    session_id = first.json()["data"]["session_id"]
    missing = client.post(
        "/api/v1/chat", headers=student, json={"session_id": session_id, "message": "漏传定位"}
    )
    assert missing.status_code == 409

    wrong = {
        **context_of(published, code),
        "section_id": "missing-section",
    }
    assert client.post(
        "/api/v1/chat", headers=student, json={"message": "跨节", "lesson_context": wrong}
    ).status_code == 404
    wrong_edition = {**context_of(published, code), "edition_id": "missing-edition"}
    assert client.post(
        "/api/v1/chat", headers=student, json={"message": "跨版", "lesson_context": wrong_edition}
    ).status_code == 409
    wrong_revision = {**context_of(published, code), "content_revision": 99}
    assert client.post(
        "/api/v1/chat", headers=student, json={"message": "跨修订", "lesson_context": wrong_revision}
    ).status_code == 409
    wrong_course = {**context_of(published, code), "course_id": "course-x"}
    assert client.post(
        "/api/v1/chat", headers=student, json={"message": "跨课", "lesson_context": wrong_course}
    ).status_code == 404
    wrong_block = {**context_of(published, code), "block_id": "missing-block"}
    assert client.post(
        "/api/v1/chat", headers=student, json={"message": "错误块", "lesson_context": wrong_block}
    ).status_code == 422
    extra = {**context_of(published, code), "extra": "not-allowed"}
    assert client.post(
        "/api/v1/chat", headers=student, json={"message": "额外字段", "lesson_context": extra}
    ).status_code == 422
    assert client.post(
        "/api/v1/chat", headers=student, json={"message": "空定位", "lesson_context": {}}
    ).status_code == 422
    zero_revision = {**context_of(published, code), "content_revision": 0}
    assert client.post(
        "/api/v1/chat", headers=student, json={"message": "非法修订", "lesson_context": zero_revision}
    ).status_code == 422

    for override in (
        {"problem_id": "problem-005"},
        {"guided": True},
        {"current_code": "int main(void){return 0;}"},
        {"focus": "submission", "analysis_submission_id": "submission-id"},
        {"focus": "self_test", "self_test_receipt": "receipt"},
        {"selection": {"start": 0, "end": 1}},
        {"expected_submission_id": "submission-id"},
        {"activity_id": "activity", "activity_revision": 0},
    ):
        payload = {"message": "非法组合", "lesson_context": context_of(published, code), **override}
        assert client.post("/api/v1/chat", headers=student, json=payload).status_code == 422, override

    session_bound = ask(
        client,
        student,
        published,
        code,
        session_id=session_id,
        lesson_context={**context_of(published, code), "section_id": "missing-section"},
    )
    assert session_bound.status_code == 409
    assert teacher is not None


def test_lesson_projection_size_and_old_contract_compatibility(client, headers, factory):
    block = LessonBlock(id="block", type="explanation", content={"text": "x" * 16000}, citation_ids=[])
    context = LessonContext(
        course_id="course-c",
        edition_id="edition",
        section_id="section",
        content_revision=1,
        block_id="block",
        section_title="title",
        block=block,
        knowledge_ids=["kp-01-01"],
        citations=[],
    )
    with pytest.raises(HTTPException) as error:
        ensure_lesson_context_size(context)
    assert error.value.status_code == 422

    old = ChatInput(message="旧聊天")
    assert "lesson_context" not in old.model_dump(exclude={"session_id"})
    guided = ChatInput(
        problem_id="problem-001",
        message="旧引导",
        guided=True,
        request_id="legacy-request",
        teaching_action="start",
    )
    dumped = guided.model_dump(exclude={"session_id"})
    assert "lesson_context" not in dumped
    assert set(dumped) == {
        "context_version",
        "problem_id",
        "current_code",
        "expected_path_id",
        "expected_submission_id",
        "message",
        "hint_level",
        "focus",
        "analysis_submission_id",
        "self_test_receipt",
        "selection",
        "guided",
        "activity_id",
        "activity_revision",
        "request_id",
        "teaching_action",
    }

    with factory() as db:
        user = db.get(User, "student")
        session = ChatSession(id="legacy-session", user_id="student", problem_id="problem-001")
        context = build_context(db, user, session, ChatInput(problem_id="problem-001", message="旧题目"))
        assert context.lesson_context is None
        assert "lesson_context" not in context.model_dump()
        assert "lesson_context" not in context.model_dump_json()
        expected = hashlib.sha256(
            json.dumps(
                context.model_dump(exclude={"history", "guidance"}), sort_keys=True, ensure_ascii=False
            ).encode()
        ).hexdigest()
        assert context.revision() == expected


def test_lesson_chat_revalidates_source_and_version_during_call(client, headers, factory, monkeypatch):
    teacher, published = publish_learning_course(client, headers, factory, monkeypatch)
    student = headers()
    code = block_of(published, "code")
    aux = add_aux_document(factory, published)
    install_embedding(monkeypatch, (0.0, 1.0))

    def withdraw_source(url, body):
        context = model_context(body)
        source = context["course_materials"]["sources"][0]
        set_aux_published(factory, source["document_id"], False)
        return response(url, json.dumps(lesson_output(source)))

    enable_model(monkeypatch, withdraw_source)
    result = ask(client, student, published, code, message="来源撤回时？")
    assert result.status_code == 409
    sessions = client.get("/api/v1/chat/sessions", headers=student).json()["data"]
    assert not [row for row in sessions if row["lesson_context"]]

    set_aux_published(factory, aux, True)

    def change_revision(url, body):
        context = model_context(body)
        source = context["course_materials"]["sources"][0]
        set_lesson_revision(factory, published["id"], lesson_of(published)["content_revision"] + 1)
        return response(url, json.dumps(lesson_output(source)))

    enable_model(monkeypatch, change_revision)
    result = ask(client, student, published, code, message="版本变化时？")
    assert result.status_code == 409
    with factory() as db:
        edition = db.get(CourseEdition, published["id"])
        payload = dict(edition.payload)
        lessons = [dict(lesson) for lesson in payload["lessons"]]
        lessons[0]["content_revision"] = lesson_of(published)["content_revision"]
        payload["lessons"] = lessons
        edition.payload = payload
        db.commit()

    def remove_permission(url, body):
        with factory() as db:
            db.execute(delete(Enrollment).where(Enrollment.user_id == "student"))
            db.commit()
        return response(url, json.dumps(lesson_output(model_context(body)["course_materials"]["sources"][0])))

    enable_model(monkeypatch, remove_permission)
    result = ask(client, student, published, code, message="权限变化时？")
    assert result.status_code == 404
    assert teacher is not None


def test_lesson_history_hides_answer_after_aux_source_withdrawal(client, headers, factory, monkeypatch):
    teacher, published = publish_learning_course(client, headers, factory, monkeypatch)
    student = headers()
    code = block_of(published, "code")
    aux = add_aux_document(factory, published)
    install_embedding(monkeypatch, (0.0, 1.0))
    enable_model(
        monkeypatch,
        lambda url, body: response(
            url, json.dumps(lesson_output(model_context(body)["course_materials"]["sources"][0]))
        ),
    )
    reply = ask(client, student, published, code)
    assert reply.status_code == 200, reply.text
    session_id = reply.json()["data"]["session_id"]
    assert messages_of(client, student, session_id)

    set_aux_published(factory, aux, False)
    assert client.get(f"/api/v1/chat/sessions/{session_id}", headers=student).status_code == 409
    assert ask(
        client, student, published, code, message="撤回来源后继续问", session_id=session_id
    ).status_code == 409
    assert teacher is not None


def test_lesson_history_revalidates_version_and_permission(client, headers, factory, monkeypatch):
    teacher, published = publish_learning_course(client, headers, factory, monkeypatch)
    student = headers()
    code = block_of(published, "code")
    install_embedding(monkeypatch, (1.0, 0.0))
    enable_model(
        monkeypatch,
        lambda url, body: response(
            url, json.dumps(lesson_output(model_context(body)["course_materials"]["sources"][0]))
        ),
    )
    reply = ask(client, student, published, code)
    assert reply.status_code == 200, reply.text
    session_id = reply.json()["data"]["session_id"]
    assert messages_of(client, student, session_id)

    set_lesson_revision(factory, published["id"], lesson_of(published)["content_revision"] + 1)
    assert client.get(f"/api/v1/chat/sessions/{session_id}", headers=student).status_code == 409
    with factory() as db:
        edition = db.get(CourseEdition, published["id"])
        payload = dict(edition.payload)
        lessons = [dict(lesson) for lesson in payload["lessons"]]
        lessons[0]["content_revision"] = lesson_of(published)["content_revision"]
        payload["lessons"] = lessons
        edition.payload = payload
        db.commit()
    assert client.get(f"/api/v1/chat/sessions/{session_id}", headers=student).status_code == 200

    with factory() as db:
        db.get(CourseDocument, DOC_ID).published = False
        db.commit()
    assert client.get(f"/api/v1/chat/sessions/{session_id}", headers=student).status_code == 409
    with factory() as db:
        db.get(CourseDocument, DOC_ID).published = True
        db.commit()
    assert client.get(
        f"/api/v1/courses/{COURSE}/sections/{SECTION}/lesson", headers=student
    ).json()["data"]["availability"] == "available"
    assert client.get(f"/api/v1/chat/sessions/{session_id}", headers=student).status_code == 409

    with factory() as db:
        db.execute(delete(Enrollment).where(Enrollment.user_id == "student"))
        db.commit()
    assert client.get(f"/api/v1/chat/sessions/{session_id}", headers=student).status_code == 404
    assert teacher is not None


def test_rag_document_scope_limits_teacher_student_view(client, headers, factory, monkeypatch):
    teacher, published = publish_learning_course(client, headers, factory, monkeypatch)
    with factory() as db:
        doc = CourseDocument(
            id="i4-private-doc",
            course_id=COURSE,
            owner_id="teacher",
            filename="教师私有资料.txt",
            content_hash=hashlib.sha256(b"i4 private").hexdigest(),
            original=b"test_mock",
            status="indexed",
            published=True,
            knowledge_ids=["kp-02-06"],
            embedding_space=space(get_settings()),
        )
        db.add(doc)
        db.flush()
        db.add(
            DocumentChunk(
                id="i4-private-chunk",
                document_id=doc.id,
                position=0,
                chapter="循环",
                locator="私有段",
                content="教师私有资料：仅教师可见。",
                vector=[0.0, 1.0],
            )
        )
        db.commit()
        teacher_user = db.get(User, "teacher")
        head = course_scope.published(db, COURSE)
        student_documents = {
            row["target_id"]
            for row in head.payload["resources"]
            if row["kind"] == "document" and row["visibility"] == "student"
        }
        install_embedding(monkeypatch, (0.0, 1.0))
        unrestricted = retrieve(db, teacher_user, query="教师私有资料", course_scope=[COURSE])
        scoped = retrieve(
            db,
            teacher_user,
            query="教师私有资料",
            course_scope=[COURSE],
            document_scope=student_documents,
        )
        assert "i4-private-doc" in {source.document_id for source in unrestricted.sources}
        assert "i4-private-doc" not in {source.document_id for source in scoped.sources}
        assert not sources_current(db, teacher_user, unrestricted, document_scope=student_documents)
    assert teacher is not None


def test_normal_lesson_session_does_not_become_lesson_by_session_id(client, headers, factory, monkeypatch):
    teacher, published = publish_learning_course(client, headers, factory, monkeypatch)
    student = headers()
    install_embedding(monkeypatch)
    enable_model(monkeypatch, lambda url, body: response(url, json.dumps(lesson_output())))
    normal = client.post(
        "/api/v1/chat", headers=student, json={"problem_id": "problem-005", "message": "普通题"}
    )
    assert normal.status_code == 200
    session_id = normal.json()["data"]["session_id"]
    code = block_of(published, "code")
    result = ask(client, student, published, code, session_id=session_id)
    assert result.status_code == 409
    sessions = client.get("/api/v1/chat/sessions", headers=student).json()["data"]
    assert next(row for row in sessions if row["id"] == session_id)["lesson_context"] is None
    assert teacher is not None
