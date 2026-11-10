"""I3 lesson generation, adoption, editing and v2 compatibility (isolated SQL, fake model)."""

import copy
import hashlib
import json

import pytest
from sqlalchemy import select

from app.adapters.embedding import space
from app.adapters.llm import LLMUnavailable
from app.config import get_settings
from app.models import CourseDocument, DocumentChunk, GraphNode, ProblemKnowledge, Resource
from app.models import TestCase as HiddenTestCase
from app.services import lesson_content

SECTION = "i3-section-while"
SECTION_NAME = "4.2 while 循环：先判断再执行"
DOC_ID = "i3-doc-loops"
DOC_HASH = hashlib.sha256(b"i3 loops document").hexdigest()
TITLE_QUOTE = SECTION_NAME
WHILE_QUOTE = "while 循环先判断条件，条件为假时一次也不执行。"
CODE_QUOTE = "int i = 1;\nwhile (i <= 1000000) {\n    i++;\n}"
KNOWLEDGE = ["kp-02-07", "kp-02-06"]
RELATION = {"source": "kp-02-06", "target": "kp-02-07", "kind": "SIMILAR_TO"}


def source():
    return dict(kind="manual", locator="I3 隔离试点教师编排")


def transition(client, header, row, action, **extra):
    response = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/{action}",
        headers=header,
        json=dict(revision=row["revision"], **extra),
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


def publish_row(client, header, row):
    row = transition(client, header, row, "submit")
    row = transition(client, header, row, "review", approved=True, reason="核对小节正文、来源与练习映射")
    return transition(client, header, row, "publish")


def lesson_of(edition):
    lessons = edition["curriculum"].get("lessons", [])
    return next((lesson for lesson in lessons if lesson["section_id"] == SECTION), None)


def prepare_base(client, headers, factory, *, with_card=False):
    teacher = headers("teacher")
    with factory() as db:
        doc = CourseDocument(
            id=DOC_ID,
            course_id="course-c",
            owner_id="teacher",
            filename="C_Programming_Loops_Chapter.docx",
            content_hash=DOC_HASH,
            original=b"test_mock",
            status="indexed",
            published=True,
            knowledge_ids=["kp-02-06", "kp-02-07"],
            embedding_space=space(get_settings()),
            warnings=[],
        )
        db.add(doc)
        db.flush()
        db.add_all(
            [
                DocumentChunk(
                    id="i3-chunk-title",
                    document_id=DOC_ID,
                    position=0,
                    page=23,
                    chapter="第四章 循环",
                    locator="第23段",
                    content=TITLE_QUOTE,
                    vector=[1.0, 0.0],
                ),
                DocumentChunk(
                    id="i3-chunk-while",
                    document_id=DOC_ID,
                    position=1,
                    page=23,
                    chapter="第四章 循环",
                    locator="第24段",
                    content=WHILE_QUOTE,
                    vector=[1.0, 0.0],
                ),
                DocumentChunk(
                    id="i3-chunk-code",
                    document_id=DOC_ID,
                    position=2,
                    page=24,
                    chapter="第四章 循环",
                    locator="表6",
                    content=CODE_QUOTE,
                    vector=[1.0, 0.0],
                ),
            ]
        )
        db.commit()
        names = {
            node.id: node.name
            for node in db.scalars(select(GraphNode).where(GraphNode.id.in_(["kp-02-06", "kp-02-07", "kp-02-15"])))
        }
        tags = sorted(
            db.scalars(select(ProblemKnowledge.knowledge_id).where(ProblemKnowledge.problem_id == "problem-005"))
        )
        if with_card:
            db.add(
                Resource(
                    id="i3-card-loop",
                    knowledge_id="kp-02-07",
                    title="while 循环边界复习卡",
                    content="教师私有卡片正文不得进入模型上下文。",
                    is_demo=False,
                )
            )
            db.commit()
    data = {
        "nodes": [
            dict(id="i3-chapter", kind="Chapter", name="第四章 循环", parent_id="course-c", source=source()),
            dict(id=SECTION, kind="Section", name=SECTION_NAME, parent_id="i3-chapter", source=source()),
            *[
                dict(id=k, kind="KnowledgePoint", name=names[k], parent_id=SECTION, source=source())
                for k in ["kp-02-06", "kp-02-07", "kp-02-15"]
            ],
        ],
        "relations": [dict(**RELATION, reason="两种循环结构并列，不构成硬先修", provenance=source())],
        "resources": [
            dict(
                kind="document",
                target_id=DOC_ID,
                knowledge_ids=["kp-02-06", "kp-02-07"],
                visibility="student",
                source=source(),
            ),
            dict(kind="problem", target_id="problem-005", knowledge_ids=tags, visibility="student", source=source()),
        ]
        + (
            [
                dict(
                    kind="card",
                    target_id="i3-card-loop",
                    knowledge_ids=["kp-02-07"],
                    visibility="student",
                    source=source(),
                )
            ]
            if with_card
            else []
        ),
    }
    created = client.post(
        "/api/v1/teacher/courses/course-c/editions",
        headers=teacher,
        json=dict(expected_edition_id=None, curriculum=data),
    )
    assert created.status_code == 201, created.text
    head = publish_row(client, teacher, created.json()["data"])
    return teacher, head, data


def new_draft(client, teacher, head):
    response = client.post(
        "/api/v1/teacher/courses/course-c/editions",
        headers=teacher,
        json=dict(expected_edition_id=head["id"]),
    )
    assert response.status_code == 201, response.text
    return response.json()["data"]


def sample_output():
    return {
        "version": "lesson-generation.v1",
        "title": SECTION_NAME,
        "knowledge_ids": KNOWLEDGE,
        "relation_refs": [dict(RELATION)],
        "citations": [
            {"key": "cite-title", "chunk_id": "i3-chunk-title", "quote": TITLE_QUOTE},
            {"key": "cite-while", "chunk_id": "i3-chunk-while", "quote": WHILE_QUOTE},
            {"key": "cite-code", "chunk_id": "i3-chunk-code", "quote": CODE_QUOTE},
        ],
        "blocks": [
            {
                "key": "b-objective",
                "type": "objective",
                "body": {
                    "text": "能说明 while 循环先判断条件、条件为假时零次执行。",
                    "origin": "textbook_based",
                    "citation_ids": ["cite-while"],
                    "note": "",
                },
            },
            {
                "key": "b-explanation",
                "type": "explanation",
                "body": {
                    "text": "进入循环前先求值条件，只有条件为真才执行循环体，因此存在零次执行。",
                    "origin": "textbook_based",
                    "citation_ids": ["cite-while"],
                    "note": "",
                },
            },
            {
                "key": "b-code",
                "type": "code",
                "language": "c",
                "code": {
                    "text": CODE_QUOTE,
                    "origin": "textbook_quote",
                    "citation_ids": ["cite-code"],
                    "note": "",
                },
                "explanation": {
                    "text": "示例从 1 累加到 1000000；教师需说明它与既有练习输入范围的差异。",
                    "origin": "textbook_based",
                    "citation_ids": ["cite-code"],
                    "note": "",
                },
            },
            {
                "key": "b-pitfall",
                "type": "pitfall",
                "mistake": {
                    "text": "把 while 条件误写成赋值表达式，或循环体内漏掉更新计数变量。",
                    "origin": "ai_supplement",
                    "citation_ids": [],
                    "note": "",
                },
                "correction": {
                    "text": "先检查条件表达式，再确认循环体每轮都朝终止条件推进。",
                    "origin": "textbook_based",
                    "citation_ids": ["cite-while"],
                    "note": "",
                },
                "counterexample": None,
            },
            {
                "key": "b-check",
                "type": "check",
                "mode": "open_response",
                "prompt": {
                    "text": "如果初始值已经超过上界，这个循环体执行几次？请说明判断顺序。",
                    "origin": "textbook_based",
                    "citation_ids": ["cite-while"],
                    "note": "",
                },
                "teacher_notes": "教师专用：追问零次执行。",
            },
        ],
        "resource_links": [{"kind": "problem", "target_id": "problem-005"}],
        "warnings": [],
    }


def install_model(monkeypatch, payload, calls=None):
    monkeypatch.setenv("LLM_API_KEY", "test_mock")
    monkeypatch.setenv("LLM_BASE_URL", "https://test.invalid/v1")
    monkeypatch.setenv("LLM_MODEL", "test_mock")
    get_settings.cache_clear()

    def model(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        if calls is not None:
            calls.append(context)
        value = payload(context) if callable(payload) else payload
        if isinstance(value, BaseException):
            raise value
        return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)

    monkeypatch.setattr(lesson_content, "complete", model)


def request_for(row, head, request_id="i3-request-001", **extra):
    payload = dict(
        revision=row["revision"],
        expected_edition_id=head["id"],
        request_id=request_id,
        materials=[
            {
                "document_id": DOC_ID,
                "document_revision": DOC_HASH,
                "chunk_ids": ["i3-chunk-title", "i3-chunk-while", "i3-chunk-code"],
            }
        ],
        knowledge_ids=KNOWLEDGE,
        resource_refs=[{"kind": "problem", "target_id": "problem-005"}],
        teaching_focus="讲清先判断再执行及零次执行的边界",
    )
    payload.update(extra)
    return payload


def generate(client, teacher, row, head, **extra):
    return client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/sections/{SECTION}/generate-lesson",
        headers=teacher,
        json=request_for(row, head, **extra),
    )


def resolve_id(client, teacher, row, generation_id, action, reason="核对模型提案"):
    return client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/sections/{SECTION}"
        f"/lesson-generations/{generation_id}/resolve",
        headers=teacher,
        json=dict(revision=row["revision"], action=action, reason=reason),
    )


def resolve(client, teacher, row, lesson, action, reason="核对模型提案"):
    generation = next(g for g in lesson["generations"] if g["disposition"] == "pending")
    return resolve_id(client, teacher, row, generation["id"], action, reason)


def writable_content(lesson):
    content = {key: copy.deepcopy(lesson[key]) for key in ("title", "knowledge_ids", "relation_refs", "citations", "blocks", "resource_links")}
    for block in content["blocks"]:
        block.pop("execution_status", None)
    return content


def test_optional_markdown_proposal_and_teacher_revision_publish(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    output = sample_output()
    output["blocks"] = [b for b in output["blocks"] if b["type"] == "explanation"]
    # Above the former 2000-character field limit, below the lecture limit.
    markdown = "## 先判断再执行\n\n- **零次执行**也是正常情况。\n\n" + "循环先判断条件。" * 300
    output["blocks"][0]["body"]["text"] = markdown
    output["blocks"][0]["body"]["origin"] = "textbook_based"
    install_model(monkeypatch, output)
    row = generate(client, teacher, new_draft(client, teacher, head), head)
    assert row.status_code == 200, row.text
    row = row.json()["data"]
    row = resolve(client, teacher, row, lesson_of(row), "adopt").json()["data"]
    content = writable_content(lesson_of(row))
    content["blocks"][0]["body"]["text"] = markdown + "\n\n教师补充总结。"
    content["blocks"][0]["body"]["origin"] = "teacher"
    saved = client.put(
        f"/api/v1/teacher/course-editions/{row['id']}/sections/{SECTION}/lesson",
        headers=teacher,
        json=dict(revision=row["revision"], content_revision=1, reason="改为连续讲义", content=content),
    )
    assert saved.status_code == 200, saved.text
    row = publish_row(client, teacher, saved.json()["data"])
    view = client.get(f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=headers())
    assert view.status_code == 200, view.text
    blocks = view.json()["data"]["lesson"]["blocks"]
    assert len(blocks) == 1 and blocks[0]["type"] == "explanation"
    assert blocks[0]["body"]["text"] == markdown + "\n\n教师补充总结。"
    assert blocks[0]["body"]["origin"] == "teacher"
    assert "execution_status" not in view.text and "generations" not in view.text
    assert row["status"] == "published"


def test_teacher_can_start_with_one_lecture_without_model(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    row = new_draft(client, teacher, head)

    def forbidden(*args, **kwargs):
        raise AssertionError("Manual writing must not call a model")

    monkeypatch.setattr(lesson_content, "complete", forbidden)
    content = dict(
        title=SECTION_NAME, knowledge_ids=KNOWLEDGE, relation_refs=[], citations=[], resource_links=[],
        blocks=[dict(id="teacher-lecture", type="explanation", body=dict(
            text="## 循环\n\n- 先判断条件。", origin="teacher", citation_ids=[], note=""))],
    )
    response = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/sections/{SECTION}/teacher-lesson",
        headers=teacher,
        json=dict(revision=row["revision"], content_revision=0, reason="教师自编讲义", content=content),
    )
    assert response.status_code == 201, response.text
    lesson = lesson_of(response.json()["data"])
    assert lesson["authoring_mode"] == "teacher" and lesson["generations"] == []
    assert lesson["blocks"] == content["blocks"]


def test_generate_adopt_edit_review_publish_and_student_read(client, headers, factory, monkeypatch):
    teacher, head, base_v1 = prepare_base(client, headers, factory)
    student = headers()
    with factory() as db:
        db.add(
            HiddenTestCase(
                problem_id="problem-005",
                stdin="HIDDEN_SENTINEL_INPUT",
                expected_output="HIDDEN_SENTINEL_OUTPUT",
                hidden=True,
                knowledge_ids=[],
                weight=1.0,
            )
        )
        db.commit()
    draft = new_draft(client, teacher, head)
    assert draft["curriculum"]["version"] == "course-ontology.v1"
    calls = []
    install_model(monkeypatch, sample_output(), calls)
    response = generate(client, teacher, draft, head)
    assert response.status_code == 200, response.text
    row = response.json()["data"]
    assert row["revision"] == 1 and row["curriculum"]["version"] == "course-ontology.v2"
    lesson = lesson_of(row)
    assert lesson["content_revision"] == 0 and lesson["blocks"] == []
    generation = lesson["generations"][0]
    assert generation["disposition"] == "pending" and generation["model"] == "test_mock"
    assert len(generation["candidate"]["blocks"]) == 5
    assert {c["source"]["chunk_id"] for c in generation["candidate"]["citations"]} == {
        "i3-chunk-title",
        "i3-chunk-while",
        "i3-chunk-code",
    }
    assert len(calls) == 1 and calls[0]["section"]["name"] == SECTION_NAME
    assert "HIDDEN_SENTINEL_INPUT" not in json.dumps(calls[0], ensure_ascii=False)
    assert "HIDDEN_SENTINEL_OUTPUT" not in json.dumps(calls[0], ensure_ascii=False)

    replay = generate(client, teacher, draft, head)
    assert replay.status_code == 200 and replay.json()["data"]["id"] == row["id"]
    assert replay.json()["data"]["revision"] == 1
    assert len(calls) == 1
    conflict = generate(client, teacher, draft, head, teaching_focus="另一个不同的教学重点")
    assert conflict.status_code == 409
    changed_revision = generate(client, teacher, row, head, request_id="i3-request-001")
    assert changed_revision.status_code == 409
    pending_block = generate(client, teacher, row, head, request_id="i3-request-002")
    assert pending_block.status_code == 409

    assert client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/submit",
        headers=teacher,
        json=dict(revision=row["revision"]),
    ).status_code == 422
    assert client.get(
        f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=student
    ).status_code == 404

    adopted = resolve(client, teacher, row, lesson, "adopt")
    assert adopted.status_code == 200, adopted.text
    row = adopted.json()["data"]
    lesson = lesson_of(row)
    assert lesson["content_revision"] == 1 and len(lesson["blocks"]) == 5
    assert lesson["active_generation_id"] == generation["id"]
    assert lesson["generations"][0]["disposition"] == "adopted"
    assert lesson["last_edit"]["reason"] == "核对模型提案"
    assert resolve_id(client, teacher, row, generation["id"], "adopt").status_code == 409

    content = writable_content(lesson)
    explanation = next(b for b in content["blocks"] if b["type"] == "explanation")
    explanation["body"] = {
        "text": "教师修订：先判断条件，条件为假时零次执行。",
        "origin": "teacher",
        "citation_ids": [],
        "note": "教师核对后改写",
    }
    saved = client.put(
        f"/api/v1/teacher/course-editions/{row['id']}/sections/{SECTION}/lesson",
        headers=teacher,
        json=dict(revision=row["revision"], content_revision=1, reason="教师实质改写讲解", content=content),
    )
    assert saved.status_code == 200, saved.text
    row = saved.json()["data"]
    lesson = lesson_of(row)
    assert lesson["content_revision"] == 2
    assert next(b for b in lesson["blocks"] if b["type"] == "explanation")["body"]["origin"] == "teacher"
    assert lesson["generations"][0]["candidate"]["blocks"][1]["body"]["origin"] == "textbook_based"

    assert client.put(
        f"/api/v1/teacher/course-editions/{row['id']}/sections/{SECTION}/lesson",
        headers=teacher,
        json=dict(revision=row["revision"], content_revision=1, reason="旧版本重试", content=content),
    ).status_code == 409

    incomplete = copy.deepcopy(content)
    incomplete["blocks"] = []
    assert client.put(
        f"/api/v1/teacher/course-editions/{row['id']}/sections/{SECTION}/lesson",
        headers=teacher,
        json=dict(revision=row["revision"], content_revision=2, reason="清空正文", content=incomplete),
    ).status_code == 422

    row = publish_row(client, teacher, row)
    assert row["status"] == "published" and row["curriculum"]["version"] == "course-ontology.v2"
    assert client.put(
        f"/api/v1/teacher/course-editions/{row['id']}",
        headers=teacher,
        json=dict(revision=row["revision"], curriculum=row["curriculum"]),
    ).status_code == 409

    view = client.get(f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=student)
    assert view.status_code == 200 and view.headers["cache-control"] == "no-store"
    data = view.json()["data"]
    assert data["version"] == "lesson-read.v1" and data["availability"] == "available"
    assert data["edition_id"] == row["id"] and data["content_revision"] == 2
    assert len(data["lesson"]["blocks"]) == 5
    assert "教师专用" not in view.text
    assert "candidate" not in view.text and "teacher_notes" not in view.text
    assert "HIDDEN_SENTINEL_INPUT" not in view.text and "HIDDEN_SENTINEL_OUTPUT" not in view.text
    code = next(b for b in data["lesson"]["blocks"] if b["type"] == "code")
    assert code["execution_status"] == "not_run" and CODE_QUOTE in code["code"]["text"]
    assert data["lesson"]["citations"][0]["quote"] in {TITLE_QUOTE, WHILE_QUOTE, CODE_QUOTE}
    problem = next(r for r in data["lesson"]["resources"] if r["kind"] == "problem")
    assert problem["href"] == "/practice/problem-005" and problem["available"] is True
    assert "video" in {gap["kind"] for gap in data["lesson"]["resource_gaps"]}
    teacher_view = client.get(f"/api/v1/courses/course-c/sections/{SECTION}/lesson", headers=teacher)
    assert teacher_view.status_code == 200
    assert teacher_view.json()["data"]["lesson"] == data["lesson"]
    assert "teacher_notes" not in teacher_view.text
    structure = client.get("/api/v1/courses/course-c/structure", headers=student).json()["data"]
    assert "lessons" not in structure
    assert structure["edition_id"] == row["id"]
    replay_after_publish = generate(client, teacher, draft, head)
    assert replay_after_publish.status_code == 200
    assert replay_after_publish.json()["data"]["id"] == row["id"]
    assert replay_after_publish.json()["data"]["status"] == "published"
    assert len(calls) == 1
    assert client.get(
        f"/api/v1/courses/course-c/sections/{SECTION}/lesson?expected_edition_id={head['id']}",
        headers=student,
    ).status_code == 409


@pytest.mark.parametrize("case", ["bad_json", "quote", "missing_block", "fake_resource", "title", "extra_field"])
def test_model_failures_never_upgrade_v1_or_save_proposal(client, headers, factory, monkeypatch, case):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)
    output = sample_output()
    if case == "bad_json":
        payload = "{not valid json"
    elif case == "quote":
        output["citations"][2]["quote"] = "教材中不存在的编造原文"
        payload = output
    elif case == "missing_block":
        output["blocks"] = []
        payload = output
    elif case == "fake_resource":
        output["resource_links"] = [{"kind": "problem", "target_id": "problem-001"}]
        payload = output
    elif case == "title":
        output["title"] = "模型擅自改名的小节"
        payload = output
    else:
        next(b for b in output["blocks"] if b["type"] == "code")["execution_status"] = "not_run"
        payload = output
    install_model(monkeypatch, payload)
    response = generate(client, teacher, draft, head)
    assert response.status_code == 502, response.text
    edition = client.get(f"/api/v1/teacher/course-editions/{draft['id']}", headers=teacher).json()["data"]
    assert edition["revision"] == 0 and edition["curriculum"]["version"] == "course-ontology.v1"
    assert "lessons" not in edition["curriculum"]


def test_model_unavailable_is_503_without_state_change(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)
    install_model(monkeypatch, LLMUnavailable("test_mock timeout"))
    assert generate(client, teacher, draft, head).status_code == 503
    edition = client.get(f"/api/v1/teacher/course-editions/{draft['id']}", headers=teacher).json()["data"]
    assert edition["revision"] == 0 and edition["curriculum"]["version"] == "course-ontology.v1"


def test_material_change_during_model_wait_is_not_saved(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)

    def mutate(context):
        with factory() as db:
            db.get(CourseDocument, DOC_ID).content_hash = "f" * 64
            db.commit()
        return sample_output()

    install_model(monkeypatch, mutate)
    assert generate(client, teacher, draft, head).status_code == 409
    edition = client.get(f"/api/v1/teacher/course-editions/{draft['id']}", headers=teacher).json()["data"]
    assert edition["revision"] == 0 and edition["curriculum"]["version"] == "course-ontology.v1"


def test_generation_limit_and_discard_do_not_change_content_revision(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)
    install_model(monkeypatch, sample_output())
    row = draft
    for index in range(8):
        response = generate(client, teacher, row, head, request_id=f"i3-limit-{index}")
        assert response.status_code == 200, response.text
        row = response.json()["data"]
        lesson = lesson_of(row)
        assert lesson["content_revision"] == 0
        discarded = resolve(client, teacher, row, lesson, "discard", reason="本轮不采纳")
        assert discarded.status_code == 200, discarded.text
        row = discarded.json()["data"]
        assert lesson_of(row)["content_revision"] == 0
    denied = generate(client, teacher, row, head, request_id="i3-limit-8")
    assert denied.status_code == 422
    assert len(lesson_of(row)["generations"]) == 8


def test_schema_exposes_v2_and_generation_contract(client, headers):
    data = client.get("/api/v1/teacher/curriculum/schema", headers=headers("teacher")).json()["data"]
    assert data["version"] == "course-ontology.v1"
    assert data["supported_versions"] == ["course-ontology.v1", "course-ontology.v2"]
    assert "lessons" in data["curriculum_v2"]["properties"]
    assert "lessons" in data["curriculum_v2"]["required"]
    assert {"blocks", "citations", "resource_links"} <= set(data["lesson_generation"]["properties"])
    assert set(data["lesson_requests"]) == {"generate", "resolve", "save"}


def test_student_cannot_write_and_unknown_section_is_404(client, headers, factory):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)
    student = headers()
    payload = request_for(draft, head)
    assert client.post(
        f"/api/v1/teacher/course-editions/{draft['id']}/sections/{SECTION}/generate-lesson",
        headers=student,
        json=payload,
    ).status_code == 403
    assert client.put(
        f"/api/v1/teacher/course-editions/{draft['id']}/sections/{SECTION}/lesson",
        headers=student,
        json=dict(revision=0, content_revision=0, reason="越权", content={}),
    ).status_code == 403
    payload["request_id"] = "i3-unknown-section"
    assert client.post(
        f"/api/v1/teacher/course-editions/{draft['id']}/sections/missing-section/generate-lesson",
        headers=teacher,
        json=payload,
    ).status_code == 404


def test_v2_edit_protection_and_copied_lessons(client, headers, factory, monkeypatch):
    teacher, head, base_v1 = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)
    install_model(monkeypatch, sample_output())
    row = generate(client, teacher, draft, head).json()["data"]
    row = resolve(client, teacher, row, lesson_of(row), "adopt").json()["data"]
    row = publish_row(client, teacher, row)

    explicit_v1 = client.post(
        "/api/v1/teacher/courses/course-c/editions",
        headers=teacher,
        json=dict(expected_edition_id=row["id"], curriculum=base_v1),
    )
    assert explicit_v1.status_code == 409
    copied = new_draft(client, teacher, row)
    assert copied["curriculum"]["version"] == "course-ontology.v2"
    assert lesson_of(copied)["content_revision"] == 1

    removed_dependency = copy.deepcopy(copied["curriculum"])
    removed_dependency["resources"] = [
        r for r in removed_dependency["resources"] if not (r["kind"] == "document" and r["target_id"] == DOC_ID)
    ]
    assert client.put(
        f"/api/v1/teacher/course-editions/{copied['id']}",
        headers=teacher,
        json=dict(revision=0, curriculum=removed_dependency),
    ).status_code == 422

    changed_lessons = copy.deepcopy(copied["curriculum"])
    changed_lessons["lessons"][0]["title"] = "绕过专用接口改名"
    assert client.put(
        f"/api/v1/teacher/course-editions/{copied['id']}",
        headers=teacher,
        json=dict(revision=0, curriculum=changed_lessons),
    ).status_code == 409

    missing_lessons = copy.deepcopy(copied["curriculum"])
    missing_lessons.pop("lessons")
    assert client.put(
        f"/api/v1/teacher/course-editions/{copied['id']}",
        headers=teacher,
        json=dict(revision=0, curriculum=missing_lessons),
    ).status_code == 422

    downgraded = copy.deepcopy(copied["curriculum"])
    downgraded["version"] = "course-ontology.v1"
    downgraded.pop("lessons")
    assert client.put(
        f"/api/v1/teacher/course-editions/{copied['id']}",
        headers=teacher,
        json=dict(revision=0, curriculum=downgraded),
    ).status_code == 409

    removed_section = copy.deepcopy(copied["curriculum"])
    removed_section["nodes"] = [n for n in removed_section["nodes"] if n["id"] != SECTION]
    assert client.put(
        f"/api/v1/teacher/course-editions/{copied['id']}",
        headers=teacher,
        json=dict(revision=0, curriculum=removed_section),
    ).status_code == 422

    harmless = copy.deepcopy(copied["curriculum"])
    harmless["nodes"][0]["name"] = "第四章 循环（教师修订）"
    accepted = client.put(
        f"/api/v1/teacher/course-editions/{copied['id']}",
        headers=teacher,
        json=dict(revision=0, curriculum=harmless),
    )
    assert accepted.status_code == 200, accepted.text
    assert lesson_of(accepted.json()["data"])["content_revision"] == 1
