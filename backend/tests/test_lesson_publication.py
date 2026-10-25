"""I3 publication, source privacy, withdrawal and version isolation."""

import copy
import hashlib
import json

from sqlalchemy import func, select

from app.adapters.embedding import space
from app.config import get_settings
from app.models import (
    CourseDocument,
    DocumentChunk,
    KnowledgeState,
    MasteryEvidence,
    Problem,
    Resource,
    Submission,
)
from .test_lesson_content import (
    DOC_HASH,
    DOC_ID,
    SECTION,
    SECTION_NAME,
    WHILE_QUOTE,
    generate,
    install_model,
    lesson_of,
    new_draft,
    prepare_base,
    publish_row,
    request_for,
    resolve,
    sample_output,
    source,
    transition,
    writable_content,
)

PRIVATE_ID = "i3-doc-private"
PRIVATE_QUOTE = "while 循环补充：条件一开始为假时，循环体一次也不执行。"
PRIVATE_HASH = hashlib.sha256(b"i3 private supplement").hexdigest()


def add_private_document(factory):
    with factory() as db:
        db.add(
            CourseDocument(
                id=PRIVATE_ID,
                course_id="course-c",
                owner_id="teacher",
                filename="教师私有补充.docx",
                content_hash=PRIVATE_HASH,
                original=b"test_mock",
                status="indexed",
                published=False,
                knowledge_ids=["kp-02-07"],
                embedding_space=space(get_settings()),
                warnings=[],
            )
        )
        db.flush()
        db.add(
            DocumentChunk(
                id="i3-private-chunk",
                document_id=PRIVATE_ID,
                position=0,
                page=25,
                chapter="第四章 循环",
                locator="补充第1段",
                content=PRIVATE_QUOTE,
                vector=[1.0, 0.0],
            )
        )
        db.commit()


def published_lesson(client, headers, factory, monkeypatch, *, with_card=False, output=None):
    teacher, head, base_v1 = prepare_base(client, headers, factory, with_card=with_card)
    draft = new_draft(client, teacher, head)
    out = copy.deepcopy(output or sample_output())
    extra = {}
    if with_card:
        out["resource_links"].append({"kind": "card", "target_id": "i3-card-loop"})
        extra["resource_refs"] = [
            {"kind": "problem", "target_id": "problem-005"},
            {"kind": "card", "target_id": "i3-card-loop"},
        ]
    install_model(monkeypatch, out)
    row = generate(client, teacher, draft, head, **extra).json()["data"]
    row = resolve(client, teacher, row, lesson_of(row), "adopt").json()["data"]
    row = publish_row(client, teacher, row)
    return teacher, head, base_v1, row


def test_private_source_blocks_submit_until_student_binding(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    add_private_document(factory)
    draft = new_draft(client, teacher, head)
    output = sample_output()
    output["citations"][1] = {"key": "cite-while", "chunk_id": "i3-private-chunk", "quote": PRIVATE_QUOTE}
    calls = []
    install_model(monkeypatch, output, calls)
    request = request_for(
        draft,
        head,
        materials=[
            {
                "document_id": DOC_ID,
                "document_revision": DOC_HASH,
                "chunk_ids": ["i3-chunk-title", "i3-chunk-code"],
            },
            {
                "document_id": PRIVATE_ID,
                "document_revision": PRIVATE_HASH,
                "chunk_ids": ["i3-private-chunk"],
            },
        ],
    )
    generated = client.post(
        f"/api/v1/teacher/course-editions/{draft['id']}/sections/{SECTION}/generate-lesson",
        headers=teacher,
        json=request,
    )
    assert generated.status_code == 200, generated.text
    row = resolve(client, teacher, generated.json()["data"], lesson_of(generated.json()["data"]), "adopt").json()["data"]
    assert any(c["source"]["reference_id"] == PRIVATE_ID for c in lesson_of(row)["citations"])
    assert PRIVATE_QUOTE in json.dumps(calls[0], ensure_ascii=False)

    blocked = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/submit",
        headers=teacher,
        json=dict(revision=row["revision"]),
    )
    assert blocked.status_code == 422

    edition = client.get(f"/api/v1/teacher/course-editions/{row['id']}", headers=teacher).json()["data"]
    payload = copy.deepcopy(edition["curriculum"])
    payload["resources"].append(
        dict(
            kind="document",
            target_id=PRIVATE_ID,
            knowledge_ids=["kp-02-07"],
            visibility="student",
            source=source(),
        )
    )
    bound = client.put(
        f"/api/v1/teacher/course-editions/{row['id']}",
        headers=teacher,
        json=dict(revision=edition["revision"], curriculum=payload),
    )
    assert bound.status_code == 200, bound.text
    row = bound.json()["data"]
    assert client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/submit",
        headers=teacher,
        json=dict(revision=row["revision"]),
    ).status_code == 422

    published_doc = client.put(
        f"/api/v1/teacher/materials/{PRIVATE_ID}",
        headers=teacher,
        json=dict(published=True, knowledge_ids=["kp-02-07"]),
    )
    assert published_doc.status_code == 200, published_doc.text
    row = publish_row(client, teacher, row)
    student = headers()
    view = client.get(f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=student)
    assert view.status_code == 200 and view.json()["data"]["availability"] == "available"
    assert PRIVATE_QUOTE in view.text
    assert client.get(f"/api/v1/materials/{PRIVATE_ID}/source", headers=student).status_code == 200


def test_card_unavailable_keeps_lesson_but_withdrawal_makes_it_unavailable(client, headers, factory, monkeypatch):
    teacher, head, base_v1, row = published_lesson(client, headers, factory, monkeypatch, with_card=True)
    student = headers()
    assert client.get(
        f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=student
    ).json()["data"]["availability"] == "available"

    with factory() as db:
        card = db.get(Resource, "i3-card-loop")
        db.delete(card)
        db.commit()
        knowledge_ids = list(db.get(CourseDocument, DOC_ID).knowledge_ids)

    view = client.get(f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=student)
    data = view.json()["data"]
    assert data["availability"] == "available" and data["lesson"] is not None
    card = next(r for r in data["lesson"]["resources"] if r["kind"] == "card")
    assert card["available"] is False and card["href"] is None and card["title"] == "资源已不可用"
    assert next(r for r in data["lesson"]["resources"] if r["kind"] == "problem")["available"] is True

    assert client.put(
        f"/api/v1/teacher/materials/{DOC_ID}",
        headers=teacher,
        json=dict(published=False, knowledge_ids=knowledge_ids),
    ).status_code == 200
    hidden = client.get(f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=student)
    assert hidden.status_code == 200
    hidden_data = hidden.json()["data"]
    assert hidden_data["availability"] == "unavailable" and hidden_data["lesson"] is None
    assert SECTION_NAME not in _body(hidden) and WHILE_QUOTE not in _body(hidden)

    assert client.put(
        f"/api/v1/teacher/materials/{DOC_ID}",
        headers=teacher,
        json=dict(published=True, knowledge_ids=knowledge_ids),
    ).status_code == 200
    assert client.get(
        f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=student
    ).json()["data"]["availability"] == "available"

    with factory() as db:
        student_id = "student"
        assert db.scalar(select(func.count()).select_from(Submission).where(Submission.user_id == student_id)) == 0
        assert db.scalar(select(func.count()).select_from(MasteryEvidence).where(MasteryEvidence.user_id == student_id)) == 0
        assert db.scalar(select(func.count()).select_from(KnowledgeState).where(KnowledgeState.user_id == student_id)) == 0


def _body(response):
    return response.content.decode("utf-8")


def test_inference_blocks_submit_until_teacher_revises(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)
    output = sample_output()
    code_block = next(b for b in output["blocks"] if b["type"] == "code")
    code_block["explanation"] = {
        "text": "推测：这个循环一定会在所有实现中得到相同结果。",
        "origin": "inference",
        "citation_ids": [],
        "note": "模型推断，尚未证实",
    }
    install_model(monkeypatch, output)
    row = generate(client, teacher, draft, head).json()["data"]
    row = resolve(client, teacher, row, lesson_of(row), "adopt").json()["data"]
    assert client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/submit",
        headers=teacher,
        json=dict(revision=row["revision"]),
    ).status_code == 422

    content = writable_content(lesson_of(row))
    code = next(b for b in content["blocks"] if b["type"] == "code")
    code["explanation"] = {
        "text": "示例只展示语法；是否成立需教师结合实现核对，本阶段不声称评测通过。",
        "origin": "teacher",
        "citation_ids": [],
        "note": "教师已核实并改写推测",
    }
    saved = client.put(
        f"/api/v1/teacher/course-editions/{row['id']}/sections/{SECTION}/lesson",
        headers=teacher,
        json=dict(revision=row["revision"], content_revision=1, reason="核实并改写推测", content=content),
    )
    assert saved.status_code == 200, saved.text
    row = saved.json()["data"]
    assert next(
        b for b in lesson_of(row)["generations"][0]["candidate"]["blocks"] if b["type"] == "code"
    )["explanation"]["origin"] == "inference"
    assert client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/submit",
        headers=teacher,
        json=dict(revision=row["revision"]),
    ).status_code == 200


def test_source_hash_change_after_approval_blocks_publish_and_copy_submit(client, headers, factory, monkeypatch):
    teacher, head, base_v1, row = published_lesson(client, headers, factory, monkeypatch)
    copy_row = new_draft(client, teacher, row)
    with factory() as db:
        db.get(CourseDocument, DOC_ID).content_hash = "e" * 64
        db.commit()
    changed = client.post(
        f"/api/v1/teacher/course-editions/{copy_row['id']}/submit",
        headers=teacher,
        json=dict(revision=copy_row["revision"]),
    )
    assert changed.status_code == 409
    structural = copy.deepcopy(copy_row["curriculum"])
    structural["nodes"][0]["name"] = "改名也不应绕过失效来源"
    edit = client.put(
        f"/api/v1/teacher/course-editions/{copy_row['id']}",
        headers=teacher,
        json=dict(revision=copy_row["revision"], curriculum=structural),
    )
    assert edit.status_code in {409, 422}


def test_problem_change_after_review_invalidates_fingerprint(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)
    install_model(monkeypatch, sample_output())
    row = generate(client, teacher, draft, head).json()["data"]
    row = resolve(client, teacher, row, lesson_of(row), "adopt").json()["data"]
    row = transition(client, teacher, row, "submit")
    row = transition(client, teacher, row, "review", approved=True, reason="核对内容与练习映射")
    with factory() as db:
        problem = db.get(Problem, "problem-005")
        problem.title = "test_mock 审核后修改的练习标题"
        db.commit()
    denied = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/publish",
        headers=teacher,
        json=dict(revision=row["revision"]),
    )
    assert denied.status_code == 409
    structure = client.get("/api/v1/courses/course-c/structure", headers=headers()).json()["data"]
    assert structure["edition_id"] == head["id"]


def test_new_publish_isolation_and_old_version_read(client, headers, factory, monkeypatch):
    teacher, head, base_v1, row = published_lesson(client, headers, factory, monkeypatch)
    student = headers()
    old = client.get(f"/api/v1/teacher/course-editions/{head['id']}", headers=teacher).json()["data"]
    assert old["curriculum"]["version"] == "course-ontology.v1" and old["current"] is False
    assert client.get(
        f"/api/v1/courses/course-c/sections/{SECTION}/lesson?expected_edition_id={head['id']}", headers=student
    ).status_code == 409

    copied = new_draft(client, teacher, row)
    structural = copy.deepcopy(copied["curriculum"])
    structural["nodes"][0]["name"] = "第四章 循环（第二版结构）"
    edited = client.put(
        f"/api/v1/teacher/course-editions/{copied['id']}",
        headers=teacher,
        json=dict(revision=0, curriculum=structural),
    )
    assert edited.status_code == 200, edited.text
    second = publish_row(client, teacher, edited.json()["data"])
    assert second["id"] != row["id"]
    view = client.get(f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=student).json()["data"]
    assert view["edition_id"] == second["id"]
    assert view["content_revision"] == 1
    assert client.get(
        f"/api/v1/courses/course-c/sections/{SECTION}/lesson?expected_edition_id={row['id']}", headers=student
    ).status_code == 409
    historical = client.get(f"/api/v1/teacher/course-editions/{row['id']}", headers=teacher).json()["data"]
    assert lesson_of(historical)["content_revision"] == 1
    assert historical["current"] is False
