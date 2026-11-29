"""test_mock resource selection and atomic linking in isolated temporary SQL only."""

import copy
import hashlib

import pytest
from sqlalchemy import event, select

from app.adapters.embedding import space
from app.config import get_settings
from app.models import (
    Classroom, Course, CourseDocument, CourseEdition, DocumentChunk, GraphEdge, GraphNode,
    Problem, ProblemKnowledge, Project, ProjectKnowledge, Resource, User,
)
from app.models import TestCase as Case
from app.services import lesson_resources
from tests.test_lesson_content import (
    KNOWLEDGE, SECTION, SECTION_NAME, generate, install_model, lesson_of, new_draft,
    prepare_base, sample_output, source, writable_content,
)

IDS = {"problem": "resource-test-problem", "document": "resource-test-document",
       "project": "resource-test-project", "card": "resource-test-card"}
HIDDEN = "HIDDEN_RESOURCE_CASE_SENTINEL"
PRIVATE = "PRIVATE_RUBRIC_ORIGINAL_SENTINEL"


def ref(kind, target_id=None):
    return dict(kind=kind, target_id=target_id or IDS[kind])


@pytest.fixture
def resources(client, headers, factory):
    teacher, head, _ = prepare_base(client, headers, factory)
    row = new_draft(client, teacher, head)
    with factory() as db:
        db.add(Problem(id=IDS["problem"], course_id="course-c", title="test_mock resource problem",
                       description="<script>alert('unsafe')</script>\n题面 " + "P" * 7000,
                       input_description="公开输入说明", output_description="公开输出说明", starter_code="int main() {}",
                       difficulty=2, source_type="test_mock", is_demo=True))
        db.add(Project(id=IDS["project"], course_id="course-c", title="test_mock resource project",
                       description="公开项目说明", difficulty=2, cognitive_load=2, skills=[],
                       recommendation_conditions={}, rubric={"private": PRIVATE}, source_type="test_mock", is_demo=True))
        db.add(Resource(id=IDS["card"], knowledge_id=KNOWLEDGE[0], title="test_mock resource card",
                        content="<img src=x onerror=alert(1)>\n" + "K" * 7000, source_type="test_mock", is_demo=True))
        db.add(CourseDocument(id=IDS["document"], course_id="course-c", owner_id="teacher",
                              filename="test_mock resource document.txt", original=PRIVATE.encode(),
                              content_hash=hashlib.sha256(b"test_mock resource document").hexdigest(),
                              status="indexed", published=True, knowledge_ids=KNOWLEDGE,
                              embedding_space=space(get_settings())))
        db.flush()
        for kind, mapping in [("problem", ProblemKnowledge), ("project", ProjectKnowledge)]:
            for kid in KNOWLEDGE:
                db.add(mapping(**{f"{kind}_id": IDS[kind], "knowledge_id": kid}))
        db.add_all([
            Case(problem_id=IDS["problem"], stdin="public-input", expected_output="public-output", hidden=False,
                 weight=1, knowledge_ids=KNOWLEDGE),
            Case(problem_id=IDS["problem"], stdin=HIDDEN, expected_output=HIDDEN, hidden=True,
                 weight=1, knowledge_ids=KNOWLEDGE),
            DocumentChunk(document_id=IDS["document"], position=0, locator="test_mock 段落1",
                          content="公开资料片段 " + "D" * 7000, vector=[1.0, 0.0]),
        ])
        db.commit()
    return teacher, row, head


def path(row, suffix="resource-options"):
    return f"/api/v1/teacher/course-editions/{row['id']}/sections/{SECTION}/{suffix}"


def options(client, teacher, row, **params):
    return client.get(path(row), headers=teacher, params={"expected_revision": row["revision"], **params})


def content(links=()):
    return dict(title=SECTION_NAME, knowledge_ids=KNOWLEDGE, relation_refs=[], citations=[],
                blocks=[dict(id="resource-lecture", type="explanation", body=dict(
                    text="test_mock 教师正文", origin="teacher", citation_ids=[], note=""))], resource_links=list(links))


def write(client, teacher, row, *, links=(), additions=(), create=True, body=None, **extra):
    payload = dict(revision=row["revision"], content_revision=0 if create else lesson_of(row)["content_revision"],
                   reason="test_mock explicit resource link", content=body or content(links), add_resources=list(additions))
    payload.update(extra)
    return client.request("POST" if create else "PUT", path(row, "teacher-lesson" if create else "lesson"),
                          headers=teacher, json=payload)


def snapshot(factory, row):
    with factory() as db:
        actual = db.get(CourseEdition, row["id"])
        return copy.deepcopy(actual.payload), actual.revision, actual.status


def test_options_metadata_scope_and_read_only(client, resources, factory):
    teacher, row, _ = resources
    before = snapshot(factory, row)
    response = options(client, teacher, row, q="test_mock resource")
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    result = response.json()["data"]
    assert result["total"] == 4
    assert result["scope"] == dict(course_id="course-c", edition_id=row["id"], section_id=SECTION,
                                   edition_revision=row["revision"],
                                   knowledge_ids=["kp-02-06", "kp-02-07", "kp-02-15"])
    assert {item["kind"] for item in result["items"]} == set(IDS)
    for item in result["items"]:
        assert item["selectable"] and item["binding_visibility"] is None and not item["in_lesson"]
        assert isinstance(item["revision"], str) and len(item["description_excerpt"]) <= 200
        assert "preview" not in item
        assert item["authoring_verification"] == ("legacy_unverified" if item["kind"] == "problem" else None)
        if item["kind"] == "document":
            assert item["is_demo"] is None and item["source_type"] is None
    assert HIDDEN not in response.text and PRIVATE not in response.text
    assert snapshot(factory, row) == before


@pytest.mark.parametrize("kind", IDS)
def test_bounded_plain_text_previews_do_not_read_private_columns(client, resources, factory, kind):
    teacher, row, _ = resources
    queries = []
    engine = factory.kw["bind"]

    def capture(connection, cursor, statement, parameters, context, executemany):
        queries.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        response = client.get(path(row) + f"/{kind}/{IDS[kind]}", headers=teacher,
                              params={"expected_revision": row["revision"]})
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert response.status_code == 200, response.text
    result = response.json()["data"]
    assert set(result) == {"item", "scope"}
    preview = result["item"]["preview"]
    assert all(set(section) == {"label", "text"} and len(section["text"]) <= 6000 for section in preview["sections"])
    assert sum(len(section["text"]) for section in preview["sections"]) <= 18000
    assert all(section["label"] in {"题面", "输入说明", "输出说明", "初始代码", "公开样例", "资料片段", "项目说明", "知识卡正文"}
               for section in preview["sections"])
    assert HIDDEN not in response.text and PRIVATE not in response.text
    assert "vector" not in response.text and "original" not in response.text and "rubric" not in response.text
    assert all("course_documents.original" not in query and "projects.rubric" not in query for query in queries)
    if kind == "problem":
        assert "public-input" in response.text and "public-output" in response.text
        assert preview["truncated"]
        case_reads = [query for query in queries if "test_cases.stdin" in query or "test_cases.expected_output" in query]
        assert case_reads and all("test_cases.hidden IS 0" in query for query in case_reads)
    elif kind in {"document", "card"}:
        assert preview["truncated"]


def test_hidden_and_private_text_never_searchable(client, resources):
    teacher, row, _ = resources
    for query in [HIDDEN, PRIVATE, "%_no_literal_match"]:
        response = options(client, teacher, row, q=query)
        assert response.status_code == 200
        assert response.json()["data"]["total"] == 0


@pytest.mark.parametrize("long_side", ["stdin", "expected_output"])
def test_one_sided_long_public_sample_marks_preview_truncated(client, resources, factory, long_side):
    teacher, row, _ = resources
    with factory() as db:
        problem = db.get(Problem, IDS["problem"])
        problem.description = "test_mock short prompt"
        sample = db.scalar(select(Case).where(Case.problem_id == IDS["problem"], Case.hidden.is_(False)))
        setattr(sample, long_side, "S" * 4000)
        db.commit()
    response = client.get(path(row) + f"/problem/{IDS['problem']}", headers=teacher,
                          params={"expected_revision": row["revision"]})
    assert response.status_code == 200
    preview = response.json()["data"]["item"]["preview"]
    assert preview["truncated"]
    sample = next(section["text"] for section in preview["sections"] if section["label"] == "公开样例")
    assert "S" * 3000 in sample and "S" * 3001 not in sample


def test_pagination_beyond_one_thousand_is_complete_and_stable(client, resources, factory):
    teacher, row, _ = resources
    with factory() as db:
        db.add_all(Resource(id=f"resource-page-{index:04d}", knowledge_id=KNOWLEDGE[0], title="test_mock pagination",
                            content="test_mock", source_type="test_mock", is_demo=True) for index in range(1005))
        db.commit()
    first = options(client, teacher, row, q="test_mock pagination", kind="card", page_size=100).json()["data"]
    last = options(client, teacher, row, q="test_mock pagination", kind="card", page=11, page_size=100).json()["data"]
    empty = options(client, teacher, row, q="test_mock pagination", kind="card", page=12, page_size=100).json()["data"]
    assert first["total"] == last["total"] == empty["total"] == 1005
    assert len(first["items"]) == 100 and len(last["items"]) == 5 and empty["items"] == []
    assert [item["id"] for item in last["items"]] == [f"resource-page-{index:04d}" for index in range(1000, 1005)]


@pytest.mark.parametrize("params", [
    {"page": 0}, {"page_size": 101}, {"kind": "answer"}, {"q": "x" * 101},
    {"knowledge_ids": ""}, {"knowledge_ids": [KNOWLEDGE[0], KNOWLEDGE[0]]},
    {"knowledge_ids": ["missing-knowledge"]}, {"knowledge_ids": [f"too-many-{index}" for index in range(11)]},
])
def test_query_validation(client, resources, params):
    teacher, row, _ = resources
    assert options(client, teacher, row, **params).status_code == 422


def test_local_knowledge_changes_eligibility_and_response_scope(client, resources):
    teacher, row, _ = resources
    response = options(client, teacher, row, q="test_mock resource", knowledge_ids=["kp-02-15"])
    assert response.status_code == 200
    result = response.json()["data"]
    assert result["total"] == 4 and result["scope"]["knowledge_ids"] == ["kp-02-15"]
    assert all(not item["selectable"] and item["blocked_reasons"] for item in result["items"])


def test_options_permissions_missing_scope_and_cas(client, headers, resources, factory):
    teacher, row, _ = resources
    assert client.get(path(row), headers=teacher).status_code == 422
    assert options(client, teacher, row, expected_revision=row["revision"] + 1).status_code == 409
    assert options(client, headers(), row).status_code == 403
    assert client.get(path(row).replace(SECTION, "wrong-section"), headers=teacher,
                      params={"expected_revision": row["revision"]}).status_code == 404
    with factory() as db:
        teacher_hash = db.get(User, "teacher").password_hash
        db.add(User(id="resource-other-teacher", username="resource-other-teacher", display_name="test_mock other",
                    role="teacher", password_hash=teacher_hash))
        db.commit()
    assert options(client, headers("resource-other-teacher"), row).status_code == 404
    assert client.get(path(row) + "/problem/missing-resource", headers=teacher,
                      params={"expected_revision": row["revision"]}).status_code == 404


def test_create_teacher_lesson_links_four_real_resources_atomically(client, resources, factory):
    teacher, row, head = resources
    formal_before = snapshot(factory, head)
    refs = [ref(kind) for kind in IDS]
    response = write(client, teacher, row, links=refs, additions=refs)
    assert response.status_code == 201, response.text
    saved = response.json()["data"]
    assert saved["revision"] == row["revision"] + 1 and lesson_of(saved)["content_revision"] == 1
    assert lesson_of(saved)["resource_links"] == refs
    for selected in refs:
        binding = next(item for item in saved["curriculum"]["resources"]
                       if (item["kind"], item["target_id"]) == (selected["kind"], selected["target_id"]))
        assert binding["visibility"] == "student" and binding["source"]["kind"] == "manual"
        assert set(binding["knowledge_ids"]) == (set(KNOWLEDGE[:1]) if selected["kind"] == "card" else set(KNOWLEDGE))
    assert snapshot(factory, head) == formal_before
    listed = options(client, teacher, saved, q="test_mock resource").json()["data"]["items"]
    assert all(item["in_lesson"] and item["binding_visibility"] == "student" for item in listed)


def test_existing_lesson_can_add_without_rewriting_old_student_binding(client, resources):
    teacher, row, _ = resources
    created = write(client, teacher, row).json()["data"]
    old_binding = copy.deepcopy(created["curriculum"]["resources"][0])
    refs = [ref("problem"), dict(kind=old_binding["kind"], target_id=old_binding["target_id"])]
    body = writable_content(lesson_of(created))
    body["resource_links"] = refs
    response = write(client, teacher, created, create=False, body=body, additions=refs)
    assert response.status_code == 200, response.text
    saved = response.json()["data"]
    assert saved["revision"] == created["revision"] + 1 and lesson_of(saved)["content_revision"] == 2
    assert saved["curriculum"]["resources"][0] == old_binding
    assert len(saved["curriculum"]["resources"]) == len(created["curriculum"]["resources"]) + 1


@pytest.mark.parametrize("bad", ["missing", "no-explicit", "duplicate", "not-subset", "teacher-only", "body", "mapping"])
def test_failed_creation_never_leaves_partial_bindings(client, resources, factory, bad):
    teacher, row, _ = resources
    refs, additions = [ref("problem")], [ref("problem")]
    body = content(refs)
    if bad == "missing":
        refs.append(ref("card", "missing-card"))
        additions.append(refs[-1])
        body["resource_links"] = refs
    elif bad == "no-explicit":
        additions = []
    elif bad == "duplicate":
        additions *= 2
    elif bad == "not-subset":
        additions.append(ref("card"))
    elif bad == "teacher-only":
        with factory() as db:
            actual = db.get(CourseEdition, row["id"])
            payload = copy.deepcopy(actual.payload)
            payload["resources"].append(dict(kind="problem", target_id=IDS["problem"], knowledge_ids=KNOWLEDGE,
                                              visibility="teacher", source=source()))
            actual.payload = payload
            db.commit()
    elif bad == "body":
        body["blocks"][0]["body"]["origin"] = "ai_supplement"
    elif bad == "mapping":
        with factory() as db:
            db.add(ProblemKnowledge(problem_id=IDS["problem"], knowledge_id="kp-01-01"))
            db.commit()
    before = snapshot(factory, row)
    response = write(client, teacher, row, links=refs, additions=additions, body=body)
    assert response.status_code == 422, response.text
    assert snapshot(factory, row) == before


@pytest.mark.parametrize("bad", ["edition-cas", "lesson-cas", "readonly", "citation"])
def test_failed_existing_save_preserves_body_and_resources(client, resources, factory, bad):
    teacher, row, _ = resources
    saved = write(client, teacher, row).json()["data"]
    body = writable_content(lesson_of(saved))
    body["resource_links"] = [ref("problem")]
    extra = {}
    expected = 409
    if bad == "edition-cas":
        extra["revision"] = saved["revision"] + 1
    elif bad == "lesson-cas":
        extra["content_revision"] = 2
    elif bad == "readonly":
        with factory() as db:
            actual = db.get(CourseEdition, saved["id"])
            actual.status = "in_review"
            db.commit()
    else:
        body["blocks"][0]["body"]["citation_ids"] = ["missing-citation"]
        expected = 422
    before = snapshot(factory, saved)
    response = write(client, teacher, saved, create=False, body=body, additions=[ref("problem")], **extra)
    assert response.status_code == expected, response.text
    assert snapshot(factory, saved) == before


@pytest.mark.parametrize("state", ["unpublished", "not-indexed", "wrong-space", "no-chunks", "empty-chunks"])
def test_unavailable_documents_visible_but_not_linkable(client, resources, factory, state):
    teacher, row, _ = resources
    with factory() as db:
        document = db.get(CourseDocument, IDS["document"])
        if state == "unpublished":
            document.published = False
        elif state == "not-indexed":
            document.status = "parsed"
        elif state == "wrong-space":
            document.embedding_space = "test_mock_old_space"
        else:
            for chunk in db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == document.id)):
                if state == "no-chunks":
                    db.delete(chunk)
                else:
                    chunk.content = ""
        db.commit()
    listed = options(client, teacher, row, kind="document", q="test_mock resource").json()["data"]["items"]
    assert len(listed) == 1 and not listed[0]["selectable"] and listed[0]["blocked_reasons"]
    before = snapshot(factory, row)
    response = write(client, teacher, row, links=[ref("document")], additions=[ref("document")])
    assert response.status_code == 422, response.text
    assert snapshot(factory, row) == before


def test_missing_cases_and_knowledge_mismatch_never_claim_verified(client, resources, factory):
    teacher, row, _ = resources
    with factory() as db:
        for case in db.scalars(select(Case).where(Case.problem_id == IDS["problem"])):
            db.delete(case)
        db.commit()
    item = options(client, teacher, row, q="test_mock resource", kind="problem").json()["data"]["items"][0]
    assert not item["selectable"] and item["authoring_verification"] == "legacy_unverified"
    assert write(client, teacher, row, links=[ref("problem")], additions=[ref("problem")]).status_code == 422


def test_pending_generation_blocks_additions_without_writes(client, resources, factory, monkeypatch):
    teacher, row, head = resources
    install_model(monkeypatch, sample_output())
    response = generate(client, teacher, row, head)
    assert response.status_code == 200, response.text
    pending = response.json()["data"]
    before = snapshot(factory, pending)
    response = write(client, teacher, pending, links=[ref("problem")], additions=[ref("problem")])
    assert response.status_code == 409
    assert snapshot(factory, pending) == before


def test_draft_cannot_inject_foreign_card_even_for_multi_course_teacher(client, resources, factory):
    teacher, row, _ = resources
    with factory() as db:
        db.add(Course(id="resource-foreign-course", title="test_mock foreign", description="test_mock"))
        db.flush()
        db.add(Classroom(id="resource-foreign-class", title="test_mock", teacher_id="teacher", course_id="resource-foreign-course"))
        db.add_all([
            GraphNode(id="resource-foreign-course", kind="Course", name="test_mock foreign", description=""),
            GraphNode(id="resource-foreign-chapter", kind="Chapter", name="test_mock foreign", description=""),
            GraphNode(id="resource-foreign-kp", kind="KnowledgePoint", name="test_mock foreign", description=""),
        ])
        db.flush()
        db.add_all([
            GraphEdge(source="resource-foreign-chapter", target="resource-foreign-course", kind="PART_OF", description="test_mock"),
            GraphEdge(source="resource-foreign-kp", target="resource-foreign-chapter", kind="PART_OF", description="test_mock"),
            Resource(id="resource-foreign-card", knowledge_id="resource-foreign-kp", title="FOREIGN_CARD_SENTINEL",
                     content="FOREIGN_CARD_SENTINEL", source_type="test_mock", is_demo=True),
        ])
        db.commit()
    curriculum = copy.deepcopy(row["curriculum"])
    curriculum["nodes"].append(dict(id="resource-foreign-kp", kind="KnowledgePoint", name="injected", parent_id=SECTION, source=source()))
    edited = client.put(f"/api/v1/teacher/course-editions/{row['id']}", headers=teacher,
                        json=dict(revision=row["revision"], curriculum=curriculum))
    assert edited.status_code == 200, edited.text
    injected = edited.json()["data"]
    listed = options(client, teacher, injected, kind="card", q="FOREIGN_CARD_SENTINEL")
    assert listed.status_code == 200 and listed.json()["data"]["total"] == 0
    preview = client.get(path(injected) + "/card/resource-foreign-card", headers=teacher,
                         params={"expected_revision": injected["revision"]})
    assert preview.status_code == 404 and "FOREIGN_CARD_SENTINEL" not in preview.text
    body = content([ref("card", "resource-foreign-card")])
    body["knowledge_ids"] = ["resource-foreign-kp"]
    before = snapshot(factory, injected)
    response = write(client, teacher, injected, body=body, additions=body["resource_links"])
    assert response.status_code == 422 and snapshot(factory, injected) == before


def test_same_id_different_kinds_remain_distinct(client, resources, factory):
    teacher, row, _ = resources
    with factory() as db:
        db.add(Resource(id=IDS["problem"], knowledge_id=KNOWLEDGE[0], title="test_mock shared stable id",
                        content="test_mock", source_type="test_mock", is_demo=True))
        db.commit()
    refs = [ref("problem"), ref("card", IDS["problem"])]
    response = write(client, teacher, row, links=refs, additions=refs)
    assert response.status_code == 201, response.text
    assert lesson_of(response.json()["data"])["resource_links"] == refs


def test_revision_change_during_read_returns_conflict(client, resources, factory, monkeypatch):
    teacher, row, _ = resources
    original = lesson_resources._item
    changed = False

    def concurrent_edit(db, context, kind, record):
        nonlocal changed
        item = original(db, context, kind, record)
        if not changed:
            with factory() as other:
                actual = other.get(CourseEdition, row["id"])
                actual.revision += 1
                other.commit()
            changed = True
        return item

    monkeypatch.setattr(lesson_resources, "_item", concurrent_edit)
    assert options(client, teacher, row).status_code == 409


def test_course_binding_capacity_rejects_without_truncation_or_partial_save(client, resources, factory):
    teacher, row, _ = resources
    with factory() as db:
        actual = db.get(CourseEdition, row["id"])
        payload = copy.deepcopy(actual.payload)
        payload["resources"] = [dict(kind="problem", target_id=f"test-mock-capacity-{index}",
                                      knowledge_ids=KNOWLEDGE, visibility="student", source=source())
                                for index in range(1000)]
        actual.payload = payload
        db.commit()
    before = snapshot(factory, row)
    response = write(client, teacher, row, links=[ref("problem")], additions=[ref("problem")])
    assert response.status_code == 422 and "1000" in response.text
    assert snapshot(factory, row) == before


@pytest.mark.parametrize("kind", ["problem", "project", "document"])
def test_foreign_course_entities_never_preview_or_bind(client, resources, factory, kind):
    teacher, row, _ = resources
    model = {"problem": Problem, "project": Project, "document": CourseDocument}[kind]
    with factory() as db:
        db.add(Course(id="resource-foreign-entity-course", title="test_mock foreign", description="test_mock"))
        db.flush()
        actual = db.get(model, IDS[kind])
        actual.course_id = "resource-foreign-entity-course"
        db.commit()
    listed = options(client, teacher, row, q="test_mock resource", kind=kind)
    assert listed.status_code == 200 and listed.json()["data"]["total"] == 0
    response = client.get(path(row) + f"/{kind}/{IDS[kind]}", headers=teacher,
                          params={"expected_revision": row["revision"]})
    assert response.status_code == 404
    before = snapshot(factory, row)
    response = write(client, teacher, row, links=[ref(kind)], additions=[ref(kind)])
    assert response.status_code == 422 and snapshot(factory, row) == before
