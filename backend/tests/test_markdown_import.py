"""Teacher Markdown import: isolated SQL and test_mock course content only."""

from copy import deepcopy

import pytest
from fastapi import HTTPException
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from app.models import CourseEdition, GraphNode, LessonWorkingDraft, User
from app.services import lesson_content

KNOWLEDGE = "test_mock-import-knowledge"
CHAPTER = "test_mock-import-existing-chapter"
MARKDOWN = "# 新讲义\n## 变量\n变量用于保存值。\n\n### 例子\n\n```c\n#define VALUE 1\n## not_a_section\n```\n"


@pytest.fixture
def workspace(client, headers):
    teacher = headers("teacher")
    payload = dict(nodes=[
        dict(id=CHAPTER, kind="Chapter", name="已有章", parent_id="course-c",
             source=dict(kind="manual", locator="test_mock 教师课程")),
        dict(id=KNOWLEDGE, kind="KnowledgePoint", name="变量知识", parent_id=CHAPTER,
             source=dict(kind="manual", locator="test_mock 教师课程")),
    ], relations=[], resources=[])
    response = client.post("/api/v1/teacher/courses/course-c/editions", headers=teacher,
                           json=dict(expected_edition_id=None, curriculum=payload))
    assert response.status_code == 201, response.text
    return teacher, response.json()["data"]


def request(markdown=MARKDOWN, **changes):
    value = dict(revision=0, markdown=markdown, source_note="test_mock 教师提供并核对的讲义",
                 reason="test_mock 核对拆分、知识点与来源后追加", chapter_mappings=[],
                 section_knowledge=[dict(line=2, knowledge_ids=[KNOWLEDGE])])
    value.update(changes)
    return value


def invoke(client, workspace, action="preview", payload=None):
    teacher, edition = workspace
    return client.post(f"/api/v1/teacher/course-editions/{edition['id']}/markdown-import/{action}",
                       headers=teacher, json=payload or request())


def ready(client, workspace, payload=None):
    response = invoke(client, workspace, payload=payload)
    assert response.status_code == 200, response.text
    value = response.json()["data"]
    assert value["can_apply"], value["issues"]
    return value


def read(factory, workspace):
    with factory() as db:
        row = db.get(CourseEdition, workspace[1]["id"])
        return row.revision, deepcopy(row.payload)


def apply(client, workspace, payload=None):
    payload = payload or request()
    preview = ready(client, workspace, payload)
    response = invoke(client, workspace, "apply", {**payload, "fingerprint": preview["fingerprint"]})
    assert response.status_code == 200, response.text
    return preview, response.json()["data"]


def test_preview_is_read_only_deterministic_and_preserves_fences(client, workspace, factory, monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("test_mock Markdown import must not call models")

    monkeypatch.setattr(lesson_content, "complete", forbidden)
    writes = []

    def observe(connection, cursor, statement, parameters, context, executemany):
        if statement.lstrip().split()[0].upper() in {"INSERT", "UPDATE", "DELETE"}:
            writes.append(statement)

    engine = factory.kw["bind"]
    event.listen(engine, "before_cursor_execute", observe)
    try:
        first = ready(client, workspace)
        second = ready(client, workspace)
    finally:
        event.remove(engine, "before_cursor_execute", observe)
    assert first == second and not writes
    assert first["counts"] == dict(chapters=1, sections=1, blocks=1, new_nodes=2)
    section = first["chapters"][0]["sections"][0]
    assert (section["line"], section["end_line"]) == (2, 11)
    assert section["blocks"][0]["body"]["text"] == MARKDOWN.split("\n", 2)[2]
    assert section["blocks"][0]["start_line"] == 3
    assert section["blocks"][0]["end_line"] == 11
    assert read(factory, workspace) == (0, workspace[1]["curriculum"])
    assert "execution_status" not in str(first)


def test_apply_commits_once_preserves_old_content_and_requires_publication(client, headers, workspace, factory):
    commits = []

    def committed(session):
        commits.append(True)

    payload = request()
    preview = ready(client, workspace, payload)
    event.listen(Session, "after_commit", committed)
    try:
        response = invoke(client, workspace, "apply", {**payload, "fingerprint": preview["fingerprint"]})
    finally:
        event.remove(Session, "after_commit", committed)
    assert response.status_code == 200, response.text
    result = response.json()["data"]
    edition = result["edition"]
    assert commits == [True] and edition["revision"] == 1 and edition["status"] == "draft"
    assert result["import"]["fingerprint"] == preview["fingerprint"]
    assert edition["curriculum"]["nodes"][:2] == workspace[1]["curriculum"]["nodes"]
    assert edition["curriculum"]["relations"] == [] and edition["curriculum"]["resources"] == []
    lesson = edition["curriculum"]["lessons"][0]
    section_id = result["import"]["section_ids"][0]
    assert lesson["section_id"] == section_id and lesson["authoring_mode"] == "teacher"
    assert lesson["content_revision"] == 1 and lesson["active_generation_id"] is None
    assert lesson["generations"] == [] and lesson["citations"] == []
    assert lesson["last_edit"]["actor_id"] == "teacher" and lesson["last_edit"]["edition_revision"] == 1
    assert lesson["blocks"][0]["body"]["origin"] == "teacher"
    assert lesson["blocks"][0]["body"]["note"] == payload["source_note"]
    with factory() as db:
        assert db.get(GraphNode, section_id) is None
    student = headers()
    url = f"/api/v1/courses/course-c/sections/{section_id}/lesson"
    assert client.get(url, headers=student).status_code == 404
    for action, extra in [("submit", {}), ("review", dict(approved=True, reason="test_mock 核对导入讲义")), ("publish", {})]:
        response = client.post(f"/api/v1/teacher/course-editions/{edition['id']}/{action}",
                               headers=workspace[0], json=dict(revision=edition["revision"], **extra))
        assert response.status_code == 200, response.text
        edition = response.json()["data"]
    view = client.get(url, headers=student)
    assert view.status_code == 200, view.text
    assert view.json()["data"]["lesson"]["blocks"][0]["body"]["text"] == lesson["blocks"][0]["body"]["text"]


@pytest.mark.parametrize("fence", ["```", "````", "~~~", "~~~~~"])
@pytest.mark.parametrize("indent", ["", "   "])
def test_indented_headings_and_matching_long_fences(client, workspace, fence, indent):
    markdown = f"{indent}# 章\n{indent}## 节\n{indent}{fence}c\n# include\n## inner\n{indent}{fence + fence[0]}\n正文"
    preview = ready(client, workspace, request(markdown))
    assert preview["counts"]["sections"] == 1
    assert "## inner" in preview["chapters"][0]["sections"][0]["blocks"][0]["body"]["text"]


@pytest.mark.parametrize("markdown,code", [
    ("", "missing_structure"),
    ("前言\n# 章\n## 节\n正文", "unassigned_text"),
    ("# 章\n章前言\n## 节\n正文", "unassigned_text"),
    ("## 节\n正文", "missing_chapter"),
    ("# 空章", "empty_chapter"),
    ("# 章\n## 节\n  \n", "empty_section"),
    ("# 章\n## 节\n```c\n# nested", "unclosed_fence"),
    ("# 章\n## 节\n~~~~\n代码\n~~~", "unclosed_fence"),
    ("#\n## 节\n正文", "invalid_title"),
    ("# 章\n##\n正文", "invalid_title"),
    ("# " + "章" * 201 + "\n## 节\n正文", "invalid_title"),
    ("# 章\n## 节\n" + "a" * 6001, "block_too_large"),
])
def test_invalid_markdown_returns_actionable_issues_without_writes(client, workspace, factory, markdown, code):
    before = read(factory, workspace)
    response = invoke(client, workspace, payload=request(markdown, section_knowledge=[]))
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert not data["can_apply"] and code in {i["code"] for i in data["issues"]}
    assert all(i["line"] >= 1 and i["end_line"] >= i["line"] for i in data["issues"])
    rejected = invoke(client, workspace, "apply", {**request(markdown, section_knowledge=[]), "fingerprint": data["fingerprint"]})
    assert rejected.status_code == 422
    assert read(factory, workspace) == before


@pytest.mark.parametrize("field,value", [
    ("markdown", "# 章\n## 节\n<script>alert(1)</script>"),
    ("markdown", "# 章\n## 节\n正文\u0000"),
    ("source_note", "test_mock \u007f"),
    ("reason", "test_mock <iframe src=x>"),
])
def test_all_input_text_is_checked_for_scripts_and_controls(client, workspace, field, value):
    data = invoke(client, workspace, payload=request(**{field: value})).json()["data"]
    assert not data["can_apply"] and "unsafe_text" in {i["code"] for i in data["issues"]}


@pytest.mark.parametrize("changes,code", [
    (dict(chapter_mappings=[dict(line=3, target_chapter_id=CHAPTER)]), "unknown_chapter_line"),
    (dict(chapter_mappings=[dict(line=1, target_chapter_id=CHAPTER)] * 2), "duplicate_chapter_line"),
    (dict(chapter_mappings=[dict(line=1, target_chapter_id=KNOWLEDGE)]), "invalid_chapter_target"),
    (dict(chapter_mappings=[dict(line=1, target_chapter_id="another-course-chapter")]), "invalid_chapter_target"),
    (dict(section_knowledge=[dict(line=3, knowledge_ids=[KNOWLEDGE])]), "unknown_knowledge_line"),
    (dict(section_knowledge=[dict(line=2, knowledge_ids=[KNOWLEDGE])] * 2), "duplicate_knowledge_line"),
    (dict(section_knowledge=[dict(line=2, knowledge_ids=[KNOWLEDGE, KNOWLEDGE])]), "invalid_knowledge"),
    (dict(section_knowledge=[dict(line=2, knowledge_ids=[CHAPTER])]), "invalid_knowledge"),
    (dict(section_knowledge=[dict(line=2, knowledge_ids=["kp-02-06"])]), "invalid_knowledge"),
    (dict(section_knowledge=[]), "missing_knowledge"),
])
def test_explicit_bindings_require_unique_correct_title_lines_and_real_nodes(client, workspace, changes, code):
    data = invoke(client, workspace, payload=request(**changes)).json()["data"]
    assert not data["can_apply"] and code in {i["code"] for i in data["issues"]}


def test_existing_chapter_requires_explicit_mapping_and_never_changes_its_name(client, workspace):
    payload = request("# 已有章\n## 新小节\n正文")
    data = invoke(client, workspace, payload=payload).json()["data"]
    assert "duplicate_chapter_name" in {i["code"] for i in data["issues"]}
    payload["chapter_mappings"] = [dict(line=1, target_chapter_id=CHAPTER)]
    preview, result = apply(client, workspace, payload)
    assert preview["counts"]["new_nodes"] == 1
    assert preview["chapters"][0]["id"] == CHAPTER and not preview["chapters"][0]["is_new"]
    assert result["edition"]["curriculum"]["nodes"][0] == workspace[1]["curriculum"]["nodes"][0]


def test_same_parent_section_name_cannot_overwrite_or_duplicate(client, workspace, factory):
    with factory() as db:
        row = db.get(CourseEdition, workspace[1]["id"])
        value = deepcopy(row.payload)
        value["nodes"].append(dict(id="test_mock-existing-section", kind="Section", name="变量", parent_id=CHAPTER,
                                   source=dict(kind="manual", locator="test_mock")))
        row.payload = value
        db.commit()
    payload = request(chapter_mappings=[dict(line=1, target_chapter_id=CHAPTER)])
    data = invoke(client, workspace, payload=payload).json()["data"]
    assert not data["can_apply"] and "duplicate_section_name" in {i["code"] for i in data["issues"]}
    payload = request("# 章\n## 同名\n一\n## 同名\n二", section_knowledge=[
        dict(line=2, knowledge_ids=[KNOWLEDGE]), dict(line=4, knowledge_ids=[KNOWLEDGE])])
    assert "duplicate_section_name" in {i["code"] for i in invoke(client, workspace, payload=payload).json()["data"]["issues"]}


def test_long_lecture_splits_only_at_safe_boundaries_without_losing_text(client, workspace):
    body = "甲" * 5800 + "\n\n```c\nint main(void) { return 0; }\n```\n\n" + "乙" * 5800 + "\n"
    preview = ready(client, workspace, request("# 章\n## 节\n" + body))
    blocks = preview["chapters"][0]["sections"][0]["blocks"]
    assert len(blocks) == 2 and all(len(b["body"]["text"]) <= 6000 for b in blocks)
    assert "".join(b["body"]["text"] for b in blocks) == body


def test_limits_for_sections_blocks_and_payload_are_enforced(client, workspace, factory):
    data = invoke(client, workspace, payload=request("# 章\n" + "## 节\n正文\n" * 101, section_knowledge=[])).json()["data"]
    assert "too_many_sections" in {i["code"] for i in data["issues"]}
    data = invoke(client, workspace, payload=request("# 章\n## 节\n" + ("a" * 5998 + "\n\n") * 19)).json()["data"]
    assert "too_many_blocks" in {i["code"] for i in data["issues"]}
    with factory() as db:
        row = db.get(CourseEdition, workspace[1]["id"])
        value = deepcopy(row.payload)
        value["nodes"].extend(dict(id=f"test_mock-large-{i}", kind="KnowledgePoint", name=f"知识{i}",
                                   parent_id=CHAPTER, description="a" * 5000,
                                   source=dict(kind="manual", locator="test_mock")) for i in range(180))
        row.payload = value
        db.commit()
    before = read(factory, workspace)
    text = "# 章\n## 节一\n" + ("a" * 4998 + "\n\n") * 16 + "## 节二\n" + ("b" * 4998 + "\n\n") * 16
    payload = request(text, section_knowledge=[dict(line=2, knowledge_ids=[KNOWLEDGE]),
                                              dict(line=35, knowledge_ids=[KNOWLEDGE])])
    data = invoke(client, workspace, payload=payload).json()["data"]
    assert not data["can_apply"] and "invalid_content" in {i["code"] for i in data["issues"]}
    assert read(factory, workspace) == before


@pytest.mark.parametrize("prefix,occupied", [("md-chapter-", CHAPTER), ("md-section-", "kp-02-06"), ("md-chapter-", "course-c")])
def test_new_stable_ids_cannot_collide_with_draft_graph_or_course(client, workspace, monkeypatch, prefix, occupied):
    original = lesson_content._stable
    monkeypatch.setattr(lesson_content, "_stable", lambda p, *parts: occupied if p == prefix else original(p, *parts))
    data = invoke(client, workspace).json()["data"]
    assert not data["can_apply"] and "id_collision" in {i["code"] for i in data["issues"]}


def test_old_revision_replay_and_changed_input_cannot_duplicate_import(client, workspace, factory):
    payload = request()
    preview = ready(client, workspace, payload)
    bad = invoke(client, workspace, "apply", {**payload, "source_note": "test_mock 改变来源", "fingerprint": preview["fingerprint"]})
    assert bad.status_code == 409 and read(factory, workspace)[0] == 0
    response = invoke(client, workspace, "apply", {**payload, "fingerprint": preview["fingerprint"]})
    assert response.status_code == 200
    after = read(factory, workspace)
    assert invoke(client, workspace, "apply", {**payload, "fingerprint": preview["fingerprint"]}).status_code == 409
    assert read(factory, workspace) == after


def test_post_commit_competing_version_is_not_acknowledged_as_this_import(client, workspace, factory, monkeypatch):
    payload = request()
    preview = ready(client, workspace, payload)
    original_commit = Session.commit
    competed = []

    def competing_commit(session):
        original_commit(session)
        if competed:
            return
        competed.append(True)
        with factory() as other:
            row = other.get(CourseEdition, workspace[1]["id"])
            row.payload = deepcopy(workspace[1]["curriculum"])
            row.revision += 1
            original_commit(other)
        session.expire_all()  # test_mock production-like expiration forces a later read.

    monkeypatch.setattr(Session, "commit", competing_commit)
    response = invoke(client, workspace, "apply", {**payload, "fingerprint": preview["fingerprint"]})
    assert response.status_code == 200, response.text
    receipt = response.json()["data"]
    assert competed == [True] and receipt["edition"]["revision"] == 1
    assert receipt["edition"]["curriculum"]["lessons"][0]["section_id"] == receipt["import"]["section_ids"][0]
    assert read(factory, workspace) == (2, workspace[1]["curriculum"])


def test_last_section_failure_rolls_back_entire_import_and_preserves_private_working_draft(client, workspace, factory, monkeypatch):
    payload = request("# 章\n## 一\n正文一\n## 二\n正文二", section_knowledge=[
        dict(line=2, knowledge_ids=[KNOWLEDGE]), dict(line=4, knowledge_ids=[KNOWLEDGE])])
    preview = ready(client, workspace, payload)
    with factory() as db:
        working = LessonWorkingDraft(course_id="course-c", edition_id=workspace[1]["id"], section_id="test_mock-private-section",
                                     author_id="teacher", revision=3, editor_state={"test_mock": "private unfinished text"},
                                     base_edition_revision=0, base_content_revision=0, deleted=False,
                                     last_write_id="test_mock-write", last_write_hash="a" * 64)
        db.add(working)
        db.commit()
        working_id = working.id
    original, calls = lesson_content.build_teacher_lesson, []

    def reject_last(*args, **kwargs):
        calls.append(True)
        if len(calls) == 4:
            raise HTTPException(422, "test_mock final section rejected")
        return original(*args, **kwargs)

    monkeypatch.setattr(lesson_content, "build_teacher_lesson", reject_last)
    before = read(factory, workspace)
    response = invoke(client, workspace, "apply", {**payload, "fingerprint": preview["fingerprint"]})
    assert response.status_code == 422 and len(calls) == 4
    assert read(factory, workspace) == before
    with factory() as db:
        assert db.get(LessonWorkingDraft, working_id).editor_state == {"test_mock": "private unfinished text"}
        assert db.get(LessonWorkingDraft, working_id).revision == 3
        assert list(db.scalars(select(GraphNode.id).where(GraphNode.id.in_(preview["chapters"][0]["sections"][i]["id"] for i in range(2))))) == []


def test_permissions_non_draft_and_course_revision_are_enforced(client, headers, workspace, factory):
    path = f"/api/v1/teacher/course-editions/{workspace[1]['id']}/markdown-import/preview"
    assert client.post(path, headers=headers(), json=request()).status_code == 403
    with factory() as db:
        db.add(User(id="test_mock-outside-teacher", username="test_mock_outside_teacher", display_name="test_mock",
                    role="teacher", password_hash=db.get(User, "teacher").password_hash))
        db.commit()
    assert client.post(path, headers=headers("test_mock_outside_teacher"), json=request()).status_code == 404
    assert invoke(client, workspace, payload=request(revision=1)).status_code == 409
    with factory() as db:
        row = db.get(CourseEdition, workspace[1]["id"])
        row.status = "in_review"
        db.commit()
    assert invoke(client, workspace).status_code == 409


@pytest.mark.parametrize("changes", [dict(markdown="a" * 200001), dict(source_note=" "), dict(reason=""),
                                      dict(section_knowledge=[dict(line=2, knowledge_ids=[KNOWLEDGE] * 11)]),
                                      dict(chapter_mappings=[dict(line=0, target_chapter_id=CHAPTER)]),
                                      dict(revision=True), dict(unrecognized="test_mock")])
def test_strict_bounded_dto_rejects_invalid_requests(client, workspace, changes):
    assert invoke(client, workspace, payload=request(**changes)).status_code == 422
