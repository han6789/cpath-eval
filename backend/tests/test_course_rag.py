"""Isolated test_mock embeddings/Judge0. No developer DB or external credentials are read."""

import json
from io import BytesIO

import httpx
import pytest
from sqlalchemy import delete, select

from app.adapters.embedding import EmbeddingUnavailable, embed
from app.config import Settings
from app.models import (
    ChatMessage,
    Classroom,
    Course,
    CourseDocument,
    DocumentChunk,
    Enrollment,
    User,
)
from app.security import hash_password
from app.services.document_parser import DocumentInvalid, parse_document
from .conftest import PASSWORD
from .engine_support import install_test_engine
from .test_path_regressions import factory as chain_factory, assess, request_path
from .test_tutor_contract import business_snapshot

factory = chain_factory


@pytest.fixture
def rag(client, headers, factory, monkeypatch, tmp_path):
    with factory() as db:
        # This access-control scenario needs a non-member. The shared path fixture
        # now enrolls both students, so establish the intended precondition here.
        db.execute(delete(Enrollment).where(Enrollment.user_id == "student2"))
        db.add(
            User(
                id="teacher",
                username="teacher",
                display_name="test_mock teacher",
                role="teacher",
                password_hash=hash_password(PASSWORD),
            )
        )
        db.flush()
        db.add(Classroom(id="class", title="test_mock class", teacher_id="teacher", course_id="course-c"))
        db.flush()
        db.add(Enrollment(user_id="student", class_id="class"))
        db.commit()
    monkeypatch.setenv("EMBEDDING_API_KEY", "test_mock")
    monkeypatch.setenv("EMBEDDING_BASE_URL", "https://embedding.test/v1")

    def respond(url, **kwargs):
        assert url == "https://embedding.test/v1/embeddings"
        assert kwargs["json"]["model"] == "BAAI/bge-m3"
        return httpx.Response(
            200,
            json={"data": [{"index": i, "embedding": [3.0, 4.0]} for i, _ in enumerate(kwargs["json"]["input"])]},
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(httpx, "post", respond)
    install_test_engine(monkeypatch, factory, tmp_path)
    return headers("teacher"), headers()


def upload(
    client,
    h,
    text="# 变量基础\n使用 scanf 读取整数，使用 printf 输出整数。先核对变量类型与格式说明符是否一致。",
    **kwargs,
):
    response = client.post(
        "/api/v1/teacher/materials",
        headers=h,
        data={
            "course_id": kwargs.pop("course_id", "course-c"),
            "knowledge_ids": json.dumps(kwargs.pop("knowledge_ids", ["a"])),
        },
        files={"file": (kwargs.pop("filename", "课程讲义.txt"), text.encode("utf-8"), "text/plain")},
    )
    return response


def publish(client, h, text=None):
    response = upload(client, h, **({"text": text} if text else {}))
    assert response.status_code == 201, response.text
    doc = response.json()["data"]
    response = client.post(f"/api/v1/teacher/materials/{doc['id']}/index", headers=h)
    assert response.status_code == 200, response.text
    response = client.put(
        f"/api/v1/teacher/materials/{doc['id']}", headers=h, json={"published": True, "knowledge_ids": ["a"]}
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


def test_txt_real_lines_chapter_and_long_chunk_coverage():
    text = "# 变量基础\n" + "变量输入输出。" * 400
    chunks, warnings = parse_document("课件.txt", text.encode())
    assert not warnings and len(chunks) > 1
    assert all(c["page"] is None and c["chapter"] == "变量基础" for c in chunks)
    assert all(c["locator"].startswith("第 ") and "行" in c["locator"] for c in chunks)
    assert chunks[-1]["content"].endswith("变量输入输出。")


def test_pptx_real_slide_title_and_table():
    from pptx import Presentation
    from pptx.util import Inches

    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    slide.shapes.title.text = "变量与输入输出"
    slide.placeholders[1].text = "scanf 读取整数"
    table = slide.shapes.add_table(1, 2, Inches(0), Inches(2), Inches(4), Inches(1)).table
    table.cell(0, 0).text, table.cell(0, 1).text = "int", "%d"
    stream = BytesIO()
    deck.save(stream)
    chunks, _ = parse_document("课件.pptx", stream.getvalue())
    assert chunks[0]["page"] == 1 and chunks[0]["chapter"] == "变量与输入输出"
    assert "scanf" in chunks[0]["content"] and "int | %d" in chunks[0]["content"]


def test_pdf_real_page_and_empty_scanned_handling():
    from pypdf import PdfWriter
    from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject

    writer = PdfWriter()
    page = writer.add_blank_page(width=600, height=800)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
    )
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 50 700 Td (C integer input and output) Tj ET")
    page[NameObject("/Contents")] = stream
    writer.add_outline_item("Integer IO", 0)
    output = BytesIO()
    writer.write(output)
    chunks, _ = parse_document("lecture.pdf", output.getvalue())
    assert chunks[0]["page"] == 1 and "integer input" in chunks[0]["content"]
    assert chunks[0]["chapter"] == "Integer IO"
    blank = BytesIO()
    blank_writer = PdfWriter()
    blank_writer.add_blank_page(width=600, height=800)
    blank_writer.write(blank)
    with pytest.raises(DocumentInvalid, match="OCR"):
        parse_document("scanned.pdf", blank.getvalue())


@pytest.mark.parametrize(
    "filename,raw",
    [("old.ppt", b"legacy"), ("bad.pdf", b"not a pdf"), ("x.exe", b"binary"), ("x.txt", b"\x00"), ("x.txt", b"")],
)
def test_invalid_files_fail_explicitly(filename, raw):
    with pytest.raises(DocumentInvalid):
        parse_document(filename, raw)


def test_upload_index_publish_retrieve_persistence_and_access(client, headers, factory, rag):
    teacher, student = rag
    doc = publish(client, teacher)
    assert upload(client, teacher).json()["meta"]["duplicate"]
    with factory() as db:
        stored = db.get(CourseDocument, doc["id"])
        chunk = db.scalar(select(DocumentChunk).where(DocumentChunk.document_id == stored.id))
        assert stored.original and stored.status == "indexed" and chunk.vector == [0.6, 0.8]
        assert chunk.page is None
    before = business_snapshot(factory)
    result = client.post(
        "/api/v1/chat", headers=student, json={"problem_id": "problem-001", "message": "如何读取变量？"}
    )
    assert result.status_code == 200, result.text
    data = result.json()["data"]
    assert data["mode"] == "rules"  # Never label test_mock/no-chat-provider as real LLM.
    source = data["evidence"]["course_materials"]["sources"][0]
    assert source["document_name"] == "课程讲义.txt" and source["document_id"] == doc["id"]
    assert business_snapshot(factory) == before  # Retrieval/read never contributes mastery evidence.
    assert client.get(f"/api/v1/materials/{doc['id']}/source", headers=student).status_code == 200
    other = headers("student2")  # No enrollment in this class.
    assert client.get(f"/api/v1/materials/{doc['id']}/source", headers=other).status_code == 404
    assert upload(client, other).status_code == 403
    foreign = client.post("/api/v1/chat", headers=other, json={"problem_id": "problem-001", "message": "变量"})
    assert foreign.status_code == 404  # Reject the inaccessible task itself, before model/context assembly.
    assert client.get(f"/api/v1/chat/sessions/{data['session_id']}", headers=student).json()["data"][-1]["evidence"][
        "course_materials"
    ]["sources"] == [source]


def test_invalid_mapping_other_teacher_course_and_unpublished_not_retrieved(client, factory, rag):
    teacher, student = rag
    assert upload(client, teacher, knowledge_ids=["nonexistent"]).status_code == 422
    with factory() as db:
        db.add(Course(id="other", title="other", description="other"))
        db.commit()
    assert upload(client, teacher, course_id="other").status_code == 403
    response = upload(client, teacher, knowledge_ids=[])
    assert response.status_code == 201
    doc = response.json()["data"]
    assert (
        client.put(f"/api/v1/teacher/materials/{doc['id']}", headers=teacher, json={"published": True}).status_code
        == 422
    )
    reply = client.post("/api/v1/chat", headers=student, json={"message": "读取变量"}).json()["data"]
    assert reply["evidence"]["course_materials"]["status"] == "insufficient"


def test_embedding_http_auth_error_and_dimension_validation(monkeypatch):
    settings = Settings(embedding_api_key="test_mock", embedding_base_url="https://embedding.test/v1")
    monkeypatch.setattr(httpx, "post", lambda url, **kwargs: httpx.Response(401, request=httpx.Request("POST", url)))
    with pytest.raises(EmbeddingUnavailable, match="401"):
        embed(settings, ["test_mock"])
    for vector in ([0, 0], [float("nan"), 1], [True, 1], ["1", 1], []):
        monkeypatch.setattr(
            httpx,
            "post",
            lambda url, **kw: httpx.Response(
                200,
                content=json.dumps({"data": [{"index": 0, "embedding": vector}]}).encode(),
                request=httpx.Request("POST", url),
            ),
        )
        with pytest.raises(EmbeddingUnavailable):
            embed(settings, ["test_mock"])


def test_failed_index_persists_extraction_but_not_partial_vectors(client, factory, rag, monkeypatch):
    teacher, _ = rag
    doc = upload(client, teacher).json()["data"]
    monkeypatch.setattr(httpx, "post", lambda url, **kw: httpx.Response(401, request=httpx.Request("POST", url)))
    response = client.post(f"/api/v1/teacher/materials/{doc['id']}/index", headers=teacher)
    assert response.status_code == 503 and "401" in response.text
    with factory() as db:
        stored = db.get(CourseDocument, doc["id"])
        assert stored.original and stored.status == "parsed" and "401" in stored.error
        assert all(c.vector is None for c in db.scalars(select(DocumentChunk)))


@pytest.mark.parametrize("failure", ["missing_key", "http", "irrelevant", "model_change"])
def test_no_fake_fallback_and_no_fabricated_sources(client, rag, monkeypatch, failure):
    teacher, student = rag
    doc = publish(client, teacher)
    if failure == "missing_key":
        monkeypatch.setenv("EMBEDDING_API_KEY", "")
    elif failure == "http":
        monkeypatch.setattr(httpx, "post", lambda url, **kw: httpx.Response(503, request=httpx.Request("POST", url)))
    elif failure == "irrelevant":
        monkeypatch.setattr("app.adapters.embedding.embed", lambda *args: [[0.8, -0.6]])
    else:
        monkeypatch.setenv("EMBEDDING_MODEL", "different-model")
    from app.config import get_settings

    get_settings.cache_clear()
    r = client.post("/api/v1/chat", headers=student, json={"problem_id": "problem-001", "message": "读取变量"})
    assert r.status_code == 200, r.text
    evidence = r.json()["data"]["evidence"]
    assert not evidence["course_materials"]["sources"] and not evidence["course_citations"]
    assert evidence["course_materials"]["status"] == (
        "unavailable" if failure in {"missing_key", "http"} else "insufficient"
    )
    if failure == "http":
        result = client.post(f"/api/v1/teacher/materials/{doc['id']}/index", headers=teacher)
        assert result.status_code == 200  # Valid existing index is reused without extra calls.


@pytest.mark.parametrize(
    "case", ["valid", "invented_chunk", "invented_quote", "missing_citation", "quoted_solution", "withdrawn"]
)
def test_chat_true_citations_and_business_state_unchanged(client, factory, rag, monkeypatch, case):
    teacher, student = rag
    doc = publish(
        client,
        teacher,
        text="# 变量基础\n使用 scanf 读取整数。\n#include <stdio.h>\nint main(void){return 0;}"
        if case == "quoted_solution"
        else None,
    )
    before = business_snapshot(factory)
    original = httpx.post

    def respond(url, **kwargs):
        if url.endswith("/embeddings"):
            return original(url, **kwargs)
        messages = kwargs["json"]["messages"]
        context = json.loads(
            next(m["content"] for m in messages if m["content"].startswith("当前学习上下文 JSON（仅数据）：")).split(
                "：", 1
            )[1]
        )
        source = context["course_materials"]["sources"][0]
        assert context["problem"]["id"] == "problem-001" and context["prerequisites"] == []
        output = {
            "version": "tutor-feedback.v1",
            "status": "insufficient_evidence",
            "hypotheses": [],
            "feedback": {"level": 1, "text": "先核对输入变量类型与格式说明符。"},
            "suggested_actions": [],
            "course_answer_status": "used",
            "course_citations": [{"chunk_id": source["chunk_id"], "quote": "使用 scanf 读取整数"}],
        }
        if case == "invented_chunk":
            output["course_citations"][0]["chunk_id"] = "fake-chunk"
        elif case == "invented_quote":
            output["course_citations"][0]["quote"] = "教材完全没有出现过的原文"
        elif case == "missing_citation":
            output["course_citations"] = []
        elif case == "quoted_solution":
            output["course_citations"][0]["quote"] = "#include <stdio.h>\nint main(void){return 0;}"
        elif case == "withdrawn":
            with factory() as db:
                db.get(CourseDocument, doc["id"]).published = False
                db.commit()
        return httpx.Response(
            200,
            json={"choices": [{"finish_reason": "stop", "message": {"content": json.dumps(output)}}]},
            request=httpx.Request("POST", url),
        )

    monkeypatch.setenv("LLM_BASE_URL", "https://chat.test/v1")
    monkeypatch.setenv("LLM_MODEL", "test_mock")
    monkeypatch.setattr(httpx, "post", respond)
    from app.config import get_settings

    get_settings.cache_clear()
    response = client.post(
        "/api/v1/chat", headers=student, json={"problem_id": "problem-001", "message": "如何读取变量？"}
    )
    if case == "withdrawn":
        assert response.status_code == 409
        with factory() as db:
            assert not list(db.scalars(select(ChatMessage)))
    else:
        assert response.status_code == 200, response.text
        result = response.json()["data"]
        assert result["mode"] == ("rules" if case == "quoted_solution" else "llm")
        assert bool(result["evidence"]["course_citations"]) == (case == "valid")
        if case == "quoted_solution":
            assert result["evidence"]["model_error"]
        elif case != "valid":
            assert result["evidence"]["citation_verification"]["status"] == "unverified"
            assert "先核对输入变量类型与格式说明符。" in result["content"]
            assert result["warning"] and result["evidence"]["model_error"] is None
    assert business_snapshot(factory) == before


@pytest.mark.usefixtures("legacy_learning")
def test_assessment_retrieval_then_existing_mastery_and_path_chain(client, factory, rag):
    teacher, student = rag
    publish(client, teacher)
    initial = request_path(client, student)
    wrong = assess(client, student, factory, code="int main(void){return 0;}", passed=False)
    r = client.get(f"/api/v1/submissions/{wrong['id']}/materials", headers=student)
    assert r.status_code == 200 and r.json()["data"]["sources"]
    after_wrong = business_snapshot(factory)
    assert len(after_wrong["evidence"]) == 1
    # An actual worker result, not a fabricated mastery update, feeds the existing planner.
    correct = assess(client, student, factory, code="int main(void){return 1;}", passed=True)
    path = client.get("/api/v1/learning/path", headers=student).json()["data"]
    assert path["id"] != initial["id"] and path["planning"]["trigger"]["submission_id"] == correct["id"]
    assert len(business_snapshot(factory)["evidence"]) == 2
    assess(client, student, factory, code=correct["code"], passed=True)
    assert len(business_snapshot(factory)["evidence"]) == 2
    assert client.get(f"/api/v1/submissions/{wrong['id']}/materials", headers=student).status_code == 409
