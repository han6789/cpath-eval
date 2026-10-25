"""I2 backend decisions: same-course mapping, withdrawal, sources, outline, duplicate/concurrency.

All models and embeddings are test_mock; every test uses an isolated temporary SQLite copy.
"""

import hashlib
import json

import pytest
from sqlalchemy import func, select

from app.config import get_settings
from app.extraction_contract import ExtractRequest
from app.models import (
    Classroom,
    Course,
    CourseDocument,
    CourseEdition,
    DocumentChunk,
    GraphEdge,
    GraphNode,
    User,
)
from app.services import course_extraction
from .test_curriculum import draft as course_draft, pilot, publish, source as manual_source


TEXT = (
    "# 整数基础\n整数基础介绍声明与输入输出。\n"
    "## 基础输入输出\n变量声明用于定义变量。格式说明符控制输入和输出的类型。"
    "必须先理解变量声明，才能正确使用格式说明符。"
)
REPEATED = "# 变量\n变量声明用于定义变量。变量声明用于定义变量。\n"


def configure_model(monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "test_mock")
    monkeypatch.setenv("LLM_BASE_URL", "https://test.invalid/v1")
    monkeypatch.setenv("LLM_MODEL", "test_mock")
    get_settings.cache_clear()


def upload(client, header, text=TEXT, *, course_id="course-c", knowledge_ids=None, filename="i2试点.md"):
    data = {"course_id": course_id}
    if knowledge_ids is not None:
        data["knowledge_ids"] = json.dumps(knowledge_ids)
    return client.post(
        "/api/v1/teacher/materials",
        headers=header,
        data=data,
        files={"file": (filename, text.encode("utf-8"), "text/plain")},
    )


def document_chunks(client, header, document_id):
    response = client.get(f"/api/v1/teacher/materials/{document_id}/curriculum-chunks", headers=header)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def second_course(factory):
    with factory() as db:
        if db.get(Course, "course-d"):
            return
        db.add(Course(id="course-d", title="第二门课程", description="隔离测试"))
        db.flush()
        db.add(Classroom(id="class-d", title="第二门课班级", teacher_id="teacher", course_id="course-d"))
        db.add_all(
            [
                GraphNode(id="course-d", kind="Course", name="第二门课程", description="隔离测试"),
                GraphNode(id="course-d-chapter", kind="Chapter", name="第二门章", description="隔离测试"),
                GraphNode(id="course-d-kp", kind="KnowledgePoint", name="第二门知识点", description="隔离测试"),
            ]
        )
        db.flush()
        db.add_all(
            [
                GraphEdge(source="course-d-chapter", target="course-d", kind="PART_OF"),
                GraphEdge(source="course-d-kp", target="course-d-chapter", kind="PART_OF"),
            ]
        )
        db.commit()


def model_output(context, *, knowledge_points=True):
    first, second = context["chunks"]

    def citation(chunk, quote):
        return dict(chunk_id=chunk["id"], quote=quote)

    nodes = [
        dict(
            key="chapter",
            kind="Chapter",
            name="整数基础",
            parent_key=None,
            confidence=0.9,
            source=citation(first, "整数基础介绍声明与输入输出。"),
        ),
        dict(
            key="section",
            kind="Section",
            name="基础输入输出",
            parent_key="chapter",
            confidence=0.9,
            source=citation(second, "基础输入输出"),
        ),
    ]
    if knowledge_points:
        nodes.append(
            dict(
                key="variable",
                kind="KnowledgePoint",
                name="变量声明",
                description="定义变量",
                parent_key="section",
                confidence=0.8,
                source=citation(second, "变量声明用于定义变量。"),
            )
        )
    return dict(version="course-extraction.v1", nodes=nodes, relations=[], warnings=[])


def source_curriculum(
    doc, chunk, *, locator=None, quote=None, chunk_id=None, char_start=None, char_end=None, revision=None
):
    text = "变量声明" if quote is None else quote
    start = chunk["content"].find(text)
    start = 0 if start < 0 else start
    if char_start is not None:
        start = char_start
    source = dict(
        kind="document",
        reference_id=doc["id"],
        revision=revision or doc["content_revision"],
        locator=chunk["locator"] if locator is None else locator,
        quote=text,
        chunk_id=chunk["id"] if chunk_id is None else chunk_id,
        char_start=start,
        char_end=start + len(text) if char_end is None else char_end,
    )
    return dict(
        nodes=[
            dict(id="src-chapter", kind="Chapter", name="资料章", parent_id="course-c", source=manual_source()),
            dict(
                id="src-kp",
                kind="KnowledgePoint",
                name="资料知识点",
                parent_id="src-chapter",
                source=source,
            ),
        ],
        relations=[],
        resources=[],
    )


def test_knowledge_mapping_is_limited_to_the_uploaded_course(client, headers, factory):
    second_course(factory)
    teacher, admin = headers("teacher"), headers("admin")
    foreign = "kp-01-01"

    response = upload(client, teacher, course_id="course-d", knowledge_ids=[foreign])
    assert response.status_code == 422, response.text
    assert foreign not in response.text and "不属于本课程" in response.json()["error"]["message"]

    unknown = upload(client, teacher, course_id="course-d", knowledge_ids=["not-a-real-node"])
    assert unknown.status_code == 422 and "not-a-real-node" not in unknown.text

    own = upload(client, teacher, course_id="course-d", knowledge_ids=["course-d-kp"])
    assert own.status_code == 201, own.text
    document = own.json()["data"]

    # A teacher with both courses and an admin still cannot mark a foreign ID.
    assert upload(client, admin, course_id="course-d", knowledge_ids=[foreign]).status_code == 422
    assert upload(client, admin, course_id="course-d", knowledge_ids=["course-d-kp"]).status_code == 201
    assert upload(client, teacher, course_id="course-d", knowledge_ids=[]).status_code == 201

    # PUT remapping is validated by the same course membership rule.
    remap = client.put(
        f"/api/v1/teacher/materials/{document['id']}",
        headers=teacher,
        json={"published": False, "knowledge_ids": [foreign]},
    )
    assert remap.status_code == 422, remap.text
    same = client.put(
        f"/api/v1/teacher/materials/{document['id']}",
        headers=teacher,
        json={"published": False, "knowledge_ids": ["course-d-kp"]},
    )
    assert same.status_code == 200 and same.json()["data"]["knowledge_ids"] == ["course-d-kp"]


def test_published_edition_is_the_membership_baseline(client, headers, factory):
    teacher = headers("teacher")
    data = pilot(factory)
    publish(client, teacher, course_draft(client, teacher, data))
    published_knowledge = data["resources"][0]["knowledge_ids"][0]

    assert upload(client, teacher, knowledge_ids=[published_knowledge]).status_code == 201
    legacy_only = upload(client, teacher, knowledge_ids=["kp-02-01"])
    assert legacy_only.status_code == 422, legacy_only.text
    assert "kp-02-01" not in legacy_only.text
    assert upload(client, teacher, knowledge_ids=[]).status_code == 201


def test_duplicate_upload_reuses_document_without_remapping(client, headers, factory):
    teacher = headers("teacher")
    first = upload(client, teacher, knowledge_ids=["kp-01-01"], filename="first.md")
    assert first.status_code == 201 and first.json()["meta"].get("duplicate") is not True
    second = upload(client, teacher, knowledge_ids=["kp-02-01"], filename="renamed.md")
    assert second.status_code == 201
    assert second.json()["meta"]["duplicate"] is True
    assert second.json()["data"]["id"] == first.json()["data"]["id"]
    with factory() as db:
        stored = db.get(CourseDocument, first.json()["data"]["id"])
        assert stored.filename == "first.md" and stored.knowledge_ids == ["kp-01-01"]

    # Same bytes in another course are a separate document, not a duplicate.
    second_course(factory)
    other = upload(client, teacher, course_id="course-d", knowledge_ids=["course-d-kp"], filename="first.md")
    assert other.status_code == 201
    assert other.json()["meta"].get("duplicate") is not True
    assert other.json()["data"]["id"] != first.json()["data"]["id"]


def test_concurrent_duplicate_upload_returns_conflict_and_keeps_one_document(client, headers, factory):
    from sqlalchemy import event
    from sqlalchemy.orm import Session

    teacher = headers("teacher")
    raw = TEXT.encode("utf-8")
    digest = hashlib.sha256(raw).hexdigest()
    raced = []

    def win_race(session, flush_context, instances):
        # Insert the competing row after the handler's lookup and before its INSERT.
        if raced or not any(isinstance(o, CourseDocument) and o.filename == "mine.md" for o in session.new):
            return
        raced.append(True)
        with factory() as db:
            db.add(
                CourseDocument(
                    id="racing-doc",
                    course_id="course-c",
                    owner_id="teacher",
                    filename="racing.md",
                    content_hash=digest,
                    original=raw,
                    knowledge_ids=[],
                )
            )
            db.commit()

    event.listen(Session, "before_flush", win_race)
    try:
        response = upload(client, teacher, filename="mine.md")
    finally:
        event.remove(Session, "before_flush", win_race)
    assert response.status_code == 409, response.text
    with factory() as db:
        assert [d.id for d in db.scalars(select(CourseDocument).where(CourseDocument.course_id == "course-c"))] == [
            "racing-doc"
        ]


def test_withdrawal_with_unchanged_irregular_mapping_stays_available(client, headers, factory):
    teacher = headers("teacher")
    with factory() as db:
        db.add(
            CourseDocument(
                id="legacy-doc",
                course_id="course-c",
                owner_id="teacher",
                filename="legacy.txt",
                content_hash="legacy-hash",
                original=b"test_mock",
                knowledge_ids=["legacy-kp"],
            )
        )
        db.commit()

    withdrawn = client.put(
        "/api/v1/teacher/materials/legacy-doc",
        headers=teacher,
        json={"published": False, "knowledge_ids": ["legacy-kp"]},
    )
    assert withdrawn.status_code == 200, withdrawn.text
    assert withdrawn.json()["data"]["knowledge_ids"] == ["legacy-kp"]

    remap = client.put(
        "/api/v1/teacher/materials/legacy-doc",
        headers=teacher,
        json={"published": False, "knowledge_ids": ["legacy-kp-2"]},
    )
    assert remap.status_code == 422 and "legacy-kp-2" not in remap.text
    with factory() as db:
        assert db.get(CourseDocument, "legacy-doc").knowledge_ids == ["legacy-kp"]


def test_referenced_document_withdrawal_and_republish_membership(client, headers, factory):
    from app.adapters.embedding import space

    teacher, student = headers("teacher"), headers()
    data = pilot(factory)
    tags = data["resources"][0]["knowledge_ids"]
    with factory() as db:
        db.add(
            CourseDocument(
                id="shared-doc",
                course_id="course-c",
                owner_id="teacher",
                filename="shared.txt",
                content_hash="shared-hash",
                original=b"test_mock",
                knowledge_ids=tags,
                status="indexed",
                published=True,
                embedding_space=space(get_settings()),
            )
        )
        db.flush()
        db.add(
            DocumentChunk(
                id="shared-chunk",
                document_id="shared-doc",
                position=0,
                content="课程资料说明整数输入输出。",
                locator="第 1 行",
                vector=[1.0, 0.0],
            )
        )
        db.commit()
    data["resources"].append(
        dict(kind="document", target_id="shared-doc", knowledge_ids=tags, visibility="student", source=manual_source())
    )
    publish(client, teacher, course_draft(client, teacher, data))
    assert client.get("/api/v1/materials/shared-doc/source", headers=student).status_code == 200

    # Simulate historical mapping drift that pre-dates this validation.
    with factory() as db:
        db.get(CourseDocument, "shared-doc").knowledge_ids = ["legacy-irregular"]
        db.commit()

    url = "/api/v1/teacher/materials/shared-doc"
    withdrawn = client.put(url, headers=teacher, json={"published": False, "knowledge_ids": ["legacy-irregular"]})
    assert withdrawn.status_code == 200, withdrawn.text
    assert client.get("/api/v1/materials/shared-doc/source", headers=student).status_code == 404

    changed = client.put(url, headers=teacher, json={"published": False, "knowledge_ids": ["legacy-irregular-2"]})
    assert changed.status_code == 409  # published edition still references this document
    republished = client.put(url, headers=teacher, json={"published": True, "knowledge_ids": ["legacy-irregular"]})
    assert republished.status_code == 422  # publishing always re-checks the full mapping


def test_outline_without_knowledge_point_is_rejected_without_draft(client, headers, factory, monkeypatch):
    configure_model(monkeypatch)
    teacher = headers("teacher")
    doc = upload(client, teacher).json()["data"]
    payload = document_chunks(client, teacher, doc["id"])
    request = dict(
        document_revision=payload["document_revision"],
        expected_edition_id=None,
        chunk_ids=[c["id"] for c in payload["chunks"]],
        intent="outline",
    )
    url = f"/api/v1/teacher/materials/{doc['id']}/extract-curriculum"

    def directory_only(settings, messages, **kwargs):
        return json.dumps(model_output(json.loads(messages[1]["content"]), knowledge_points=False), ensure_ascii=False)

    monkeypatch.setattr(course_extraction, "complete", directory_only)
    rejected = client.post(url, headers=teacher, json=request)
    assert rejected.status_code == 502, rejected.text
    assert "知识点" in rejected.json()["error"]["message"]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CourseEdition)) == 0

    def with_knowledge(settings, messages, **kwargs):
        return json.dumps(model_output(json.loads(messages[1]["content"])), ensure_ascii=False)

    monkeypatch.setattr(course_extraction, "complete", with_knowledge)
    accepted = client.post(url, headers=teacher, json=request)
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["data"]["curriculum"]["extraction"]["intent"] == "outline"


def test_repeated_quote_uses_first_exact_span_and_passes_submit(client, headers, factory, monkeypatch):
    configure_model(monkeypatch)
    teacher = headers("teacher")
    doc = upload(client, teacher, text=REPEATED).json()["data"]
    payload = document_chunks(client, teacher, doc["id"])
    assert len(payload["chunks"]) == 1
    chunk = payload["chunks"][0]
    quote = "变量声明用于定义变量。"
    first = chunk["content"].index(quote)
    assert chunk["content"].count(quote) == 2

    def model(settings, messages, **kwargs):
        return json.dumps(
            dict(
                version="course-extraction.v1",
                nodes=[
                    dict(
                        key="chapter",
                        kind="Chapter",
                        name="变量",
                        parent_key=None,
                        confidence=0.9,
                        source=dict(chunk_id=chunk["id"], quote="# 变量"),
                    ),
                    dict(
                        key="kp",
                        kind="KnowledgePoint",
                        name="变量声明",
                        parent_key="chapter",
                        confidence=0.9,
                        source=dict(chunk_id=chunk["id"], quote=quote),
                    ),
                ],
                relations=[],
                warnings=[],
            ),
            ensure_ascii=False,
        )

    monkeypatch.setattr(course_extraction, "complete", model)
    response = client.post(
        f"/api/v1/teacher/materials/{doc['id']}/extract-curriculum",
        headers=teacher,
        json=dict(
            document_revision=payload["document_revision"],
            expected_edition_id=None,
            chunk_ids=[chunk["id"]],
            intent="concepts",
        ),
    )
    assert response.status_code == 201, response.text
    row = response.json()["data"]
    source = next(
        n["source"] for n in row["curriculum"]["extraction"]["nodes"] if n["name"] == "变量声明"
    )
    assert (source["char_start"], source["char_end"]) == (first, first + len(quote))
    assert chunk["content"][source["char_start"] : source["char_end"]] == quote

    trace = row["curriculum"]["extraction"]
    resolved = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/resolve-candidates",
        headers=teacher,
        json=dict(
            revision=row["revision"],
            nodes=[dict(node_id=n["node_id"], action="keep", target_id=None) for n in trace["nodes"]],
            relations=[],
        ),
    )
    assert resolved.status_code == 200, resolved.text
    submitted = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/submit",
        headers=teacher,
        json=dict(revision=resolved.json()["data"]["revision"]),
    )
    assert submitted.status_code == 200, submitted.text


def test_document_source_requires_locator_quote_span_and_version(client, headers, factory):
    teacher = headers("teacher")
    doc = upload(client, teacher).json()["data"]
    payload = document_chunks(client, teacher, doc["id"])
    chunk = next(c for c in payload["chunks"] if "变量声明" in c["content"])

    def submit(data):
        row = course_draft(client, teacher, data)
        return client.post(
            f"/api/v1/teacher/course-editions/{row['id']}/submit",
            headers=teacher,
            json=dict(revision=row["revision"]),
        )

    assert submit(source_curriculum(doc, chunk)).status_code == 200
    missing_quote = submit(source_curriculum(doc, chunk, quote="教材没有的引文"))
    assert missing_quote.status_code == 422 and "来源引文" in missing_quote.json()["error"]["message"]
    assert submit(source_curriculum(doc, chunk, locator=chunk["locator"] + "（另）")).status_code == 422
    start = chunk["content"].index("变量声明")
    assert (
        submit(source_curriculum(doc, chunk, char_start=start + 1, char_end=start + 1 + len("变量声明"))).status_code
        == 422
    )
    assert submit(source_curriculum(doc, chunk, chunk_id="other-chunk")).status_code == 422
    assert submit(source_curriculum(doc, chunk, revision="stale")).status_code == 409
    with factory() as db:
        updated_at = db.get(CourseDocument, doc["id"]).updated_at.isoformat()
    assert submit(source_curriculum(doc, chunk, revision=updated_at)).status_code == 200


def test_repeated_extraction_reuses_edition_status_and_rejects_changed_baseline(
    client, headers, factory, monkeypatch
):
    configure_model(monkeypatch)
    teacher = headers("teacher")
    doc = upload(client, teacher).json()["data"]
    payload = document_chunks(client, teacher, doc["id"])
    request = dict(
        document_revision=payload["document_revision"],
        expected_edition_id=None,
        chunk_ids=[c["id"] for c in payload["chunks"]],
        intent="concepts",
    )
    url = f"/api/v1/teacher/materials/{doc['id']}/extract-curriculum"
    calls = []

    def model(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        calls.append(context)
        return json.dumps(model_output(context), ensure_ascii=False)

    monkeypatch.setattr(course_extraction, "complete", model)
    first = client.post(url, headers=teacher, json=request)
    assert first.status_code == 201, first.text
    row = first.json()["data"]

    # event_key sorts chunk IDs, so selection order must not trigger a new call.
    reordered = {**request, "chunk_ids": list(reversed(request["chunk_ids"]))}
    assert client.post(url, headers=teacher, json=reordered).json()["data"]["id"] == row["id"]
    assert len(calls) == 1

    trace = row["curriculum"]["extraction"]
    resolved = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/resolve-candidates",
        headers=teacher,
        json=dict(
            revision=row["revision"],
            nodes=[dict(node_id=n["node_id"], action="keep", target_id=None) for n in trace["nodes"]],
            relations=[],
        ),
    )
    assert resolved.status_code == 200, resolved.text
    revision = resolved.json()["data"]["revision"]
    submitted = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/submit", headers=teacher, json=dict(revision=revision)
    )
    assert submitted.status_code == 200, submitted.text
    revision = submitted.json()["data"]["revision"]

    # Same key while in_review keeps the real status and never reopens the edition.
    again = client.post(url, headers=teacher, json=request)
    assert again.status_code == 201
    assert again.json()["data"]["id"] == row["id"]
    assert again.json()["data"]["status"] == "in_review"
    assert len(calls) == 1

    reviewed = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/review",
        headers=teacher,
        json=dict(revision=revision, approved=True, reason="test_mock 核对结构"),
    )
    assert reviewed.status_code == 200, reviewed.text
    published = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/publish",
        headers=teacher,
        json=dict(revision=reviewed.json()["data"]["revision"]),
    )
    assert published.status_code == 200, published.text

    # A cached event_key must not skip the changed publication baseline check.
    stale = client.post(url, headers=teacher, json=request)
    assert stale.status_code == 409
    assert len(calls) == 1


def test_concurrent_extraction_converges_to_one_candidate(client, headers, factory, monkeypatch):
    configure_model(monkeypatch)
    teacher = headers("teacher")
    doc = upload(client, teacher).json()["data"]
    payload = document_chunks(client, teacher, doc["id"])
    request = dict(
        document_revision=payload["document_revision"],
        expected_edition_id=None,
        chunk_ids=[c["id"] for c in payload["chunks"]],
        intent="concepts",
    )
    calls, nested = [], []

    def model(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        calls.append(context)
        if len(calls) == 1:
            # A competing request finishes while this one waits on the model; the
            # post-lock second lookup must converge on its edition.
            with factory() as db:
                row = course_extraction.extract(db, db.get(User, "teacher"), doc["id"], ExtractRequest(**request))
                nested.append(row["id"])
        return json.dumps(model_output(context), ensure_ascii=False)

    monkeypatch.setattr(course_extraction, "complete", model)
    response = client.post(
        f"/api/v1/teacher/materials/{doc['id']}/extract-curriculum", headers=teacher, json=request
    )
    assert response.status_code == 201, response.text
    assert response.json()["data"]["id"] == nested[0]
    assert len(calls) == 2  # The model may be called twice; only one draft may exist.
    with factory() as db:
        count = db.scalar(
            select(func.count())
            .select_from(CourseEdition)
            .where(CourseEdition.course_id == "course-c", CourseEdition.origin == "extraction_candidate")
        )
        assert count == 1


@pytest.mark.parametrize("change", ["document_hash", "chunk_content", "course_baseline"])
def test_state_change_during_model_call_returns_409_without_draft(client, headers, factory, monkeypatch, change):
    configure_model(monkeypatch)
    teacher = headers("teacher")
    doc = upload(client, teacher).json()["data"]
    payload = document_chunks(client, teacher, doc["id"])
    request = dict(
        document_revision=payload["document_revision"],
        expected_edition_id=None,
        chunk_ids=[c["id"] for c in payload["chunks"]],
        intent="concepts",
    )

    def model(settings, messages, **kwargs):
        with factory() as db:
            if change == "document_hash":
                db.get(CourseDocument, doc["id"]).content_hash = "test_mock-changed-during-call"
            elif change == "chunk_content":
                db.get(DocumentChunk, request["chunk_ids"][0]).content = "test_mock changed during call"
            else:
                db.get(GraphNode, "kp-01-01").description = "test_mock changed during call"
            db.commit()
        return json.dumps(model_output(json.loads(messages[1]["content"])), ensure_ascii=False)

    monkeypatch.setattr(course_extraction, "complete", model)
    response = client.post(
        f"/api/v1/teacher/materials/{doc['id']}/extract-curriculum", headers=teacher, json=request
    )
    assert response.status_code == 409, response.text
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(CourseEdition)) == 0
