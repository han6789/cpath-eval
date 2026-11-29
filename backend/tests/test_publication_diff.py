"""Publication previews use isolated SQL snapshots; no judge/provider or live resource reads."""

from copy import deepcopy

import pytest
from sqlalchemy import event, func, select

from app.models import Course, CourseEdition, CoursePublication
from app.services import curriculum, publication_diff


def source(**extra):
    return dict(kind="manual", locator="test_mock 教师编排", **extra)


def node(key, kind, parent, position=0):
    return dict(id=key, kind=kind, name=key, description="说明", parent_id=parent,
                position=position, knowledge_type="概念", is_demo=False, source=source())


def text(value):
    return dict(text=value, origin="teacher", citation_ids=[], note="")


def block(key, value="循环先判断"):
    return dict(id=key, type="explanation", body=text(value))


def citation(key, quote="真实引用"):
    return dict(id=key, source=dict(kind="document", reference_id="test-document", revision="revision-a",
                                   chunk_id="test-chunk", locator="第1段", quote=quote, char_start=0, char_end=len(quote)))


def lesson(key, knowledge, blocks=None):
    return dict(section_id=key, title=key, knowledge_ids=knowledge, content_revision=1,
                blocks=blocks if blocks is not None else [block("block-" + key)],
                relation_refs=[], resource_links=[], resource_gaps=[], citations=[], generations=[], last_edit=None)


def payload():
    return dict(
        version="course-ontology.v2",
        nodes=[node("chapter", "Chapter", "course-c"), node("section-a", "Section", "chapter", 1),
               node("section-b", "Section", "chapter", 2), node("section-c", "Section", "chapter", 3),
               node("knowledge-a", "KnowledgePoint", "section-a"),
               node("knowledge-b", "KnowledgePoint", "section-b"),
               node("knowledge-c", "KnowledgePoint", "section-c")],
        lessons=[lesson("section-a", ["knowledge-a"]), lesson("section-b", ["knowledge-b"])],
        relations=[], resources=[],
    )


def store(factory, value, *, published=False, base=None, revision=0, course_id="course-c"):
    with factory() as db:
        number = (db.scalar(select(func.max(CourseEdition.number)).where(CourseEdition.course_id == course_id)) or 0) + 1
        row = CourseEdition(course_id=course_id, number=number, author_id="teacher", base_id=base,
                            status="published" if published else "draft", revision=revision, payload=deepcopy(value))
        db.add(row)
        db.flush()
        if published:
            pointer = db.get(CoursePublication, course_id)
            if pointer:
                pointer.edition_id = row.id
            else:
                db.add(CoursePublication(course_id=course_id, edition_id=row.id))
        db.commit()
        return dict(id=row.id, number=number, revision=revision, status=row.status)


def pair(factory, before, after, **kwargs):
    head = store(factory, before, published=True)
    candidate = store(factory, after, base=head["id"], **kwargs)
    return head, candidate


def get_diff(client, headers, row, **params):
    return client.get(f"/api/v1/teacher/course-editions/{row['id']}/publication-diff", headers=headers,
                      params=dict(expected_revision=row["revision"], **params))


def result(client, headers, row):
    response = get_diff(client, headers, row)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def change_for(report, target, category=None):
    return next(item for item in report["changes"] if item["target_id"] == target
                and (category is None or item["category"] == category))


def test_first_publication_shows_additions_with_saved_scope_and_unknowns(client, headers, factory):
    row = store(factory, payload())
    report = result(client, headers("teacher"), row)
    assert report["schema_version"] == "publication-diff.v1" and report["course_id"] == "course-c"
    assert report["published"] is None and report["base_matches_published"] and not report["is_current"]
    assert report["candidate"] == row
    assert report["summary"]["total"] == report["summary"]["added"] == 11
    assert report["summary"]["affected_sections"] == 3
    assert all(item["sections_before"] == [] for item in report["changes"])
    assert any("首次发布" in notice for notice in report["notices"])
    assert any("尚未保存" in notice for notice in report["notices"])
    assert any("无法推断资源正文前值" in notice for notice in report["notices"])


def test_unchanged_current_and_metadata_only_are_zero(client, headers, factory):
    before = payload()
    before["lessons"][0]["knowledge_ids"] = ["knowledge-b", "knowledge-a"]
    before["lessons"][0]["blocks"][0]["body"]["citation_ids"] = ["citation-a", "citation-b"]
    before["lessons"][0]["citations"] = [citation("citation-a"), citation("citation-b")]
    before["resources"] = [dict(kind="document", target_id="test-document", knowledge_ids=["knowledge-a", "knowledge-b"],
                                skill_ids=[], visibility="student", source=source())]
    after = deepcopy(before)
    after["nodes"].reverse()
    after["lessons"][0]["content_revision"] = 99
    after["lessons"][0]["last_edit"] = dict(actor_id="teacher", reason="METADATA_ONLY", at="later")
    after["lessons"][0]["active_generation_id"] = "another-log"
    after["lessons"][0]["generations"] = [dict(id="new-log", disposition="adopted", candidate={"secret": "NEVER"})]
    after["lessons"][0]["knowledge_ids"].reverse()
    after["lessons"][0]["blocks"][0]["body"]["citation_ids"].reverse()
    after["lessons"][0]["citations"].reverse()
    after["resources"][0]["knowledge_ids"].reverse()
    head, candidate = pair(factory, before, after)
    teacher = headers("teacher")
    for row in (head, candidate):
        report = result(client, teacher, row)
        assert report["summary"] == dict(total=0, added=0, removed=0, renamed=0, moved=0, updated=0, affected_sections=0)
        assert report["changes"] == []
        assert report["is_current"] is (row == head)
    assert "METADATA_ONLY" not in str(result(client, teacher, candidate))


def test_exact_single_character_code_and_teacher_notes_are_distinct(client, headers, factory):
    before = payload()
    before["lessons"][0]["blocks"] = [
        block("body"), dict(id="code", type="code", language="c", code=text("while (i < 5) {\n  i++;\n}\n"),
                            explanation=text("代码说明"), execution_status="not_run"),
        dict(id="check", type="check", mode="open_response", activity_id="activity", prompt=text("条件为何先判断？"),
             teacher_notes="旧教师提示"),
    ]
    after = deepcopy(before)
    after["lessons"][0]["blocks"][0]["body"]["text"] = "循环后判断"
    after["lessons"][0]["blocks"][1]["code"]["text"] = "while (i <= 5) {\n  i++;\n}\n"
    after["lessons"][0]["blocks"][2]["teacher_notes"] = "新教师提示"
    _, row = pair(factory, before, after)
    report = result(client, headers("teacher"), row)
    assert report["summary"]["updated"] == 3 and report["summary"]["moved"] == 0
    field = change_for(report, "body")["fields"][0]
    assert field == dict(key="body.text", label="正文·文字", before="循环先判断", after="循环后判断", visibility="student")
    assert change_for(report, "code")["fields"][0]["before"] == before["lessons"][0]["blocks"][1]["code"]["text"]
    assert change_for(report, "code")["fields"][0]["after"] == after["lessons"][0]["blocks"][1]["code"]["text"]
    assert change_for(report, "check")["visibility"] == "teacher"
    assert change_for(report, "check")["fields"][0]["visibility"] == "teacher"


def test_node_insert_renumbering_and_block_insert_do_not_move_common_siblings(client, headers, factory):
    before = payload()
    after = deepcopy(before)
    after["nodes"].append(node("new-section", "Section", "chapter", 0))
    for item in after["nodes"]:
        if item["kind"] == "Section" and item["id"] != "new-section":
            item["position"] += 1
    after["lessons"][0]["blocks"].insert(0, block("new-block"))
    _, row = pair(factory, before, after)
    report = result(client, headers("teacher"), row)
    assert report["summary"]["added"] == report["summary"]["total"] == 2
    assert report["summary"]["moved"] == 0


def test_rename_move_removal_and_relative_reorder_preserve_old_locations(client, headers, factory):
    before = payload()
    before["nodes"].append(node("chapter-two", "Chapter", "course-c", 1))
    after = deepcopy(before)
    section = next(item for item in after["nodes"] if item["id"] == "section-a")
    section.update(name="重命名小节", parent_id="chapter-two")
    next(item for item in after["nodes"] if item["id"] == "section-c")["position"] = 0
    after["nodes"] = [item for item in after["nodes"] if item["id"] != "knowledge-b"]
    _, row = pair(factory, before, after)
    report = result(client, headers("teacher"), row)
    moved = change_for(report, "section-a")
    assert moved["change_types"] == ["renamed", "moved"]
    assert moved["sections_before"] == [dict(id="section-a", title="section-a")]
    assert moved["sections_after"] == [dict(id="section-a", title="重命名小节")]
    removed = change_for(report, "knowledge-b")
    assert removed["change_types"] == ["removed"]
    assert removed["sections_before"] == [dict(id="section-b", title="section-b")]
    assert report["summary"]["moved"] == 2
    assert any("悬空" in notice for notice in report["notices"])


def test_block_reorder_and_move_use_stable_ids(client, headers, factory):
    before = payload()
    before["lessons"][0]["blocks"] = [block("first"), block("second"), block("third")]
    after = deepcopy(before)
    after["lessons"][0]["blocks"] = [after["lessons"][0]["blocks"][1], after["lessons"][0]["blocks"][0]]
    after["lessons"][1]["blocks"].append(deepcopy(before["lessons"][0]["blocks"][2]))
    _, row = pair(factory, before, after)
    report = result(client, headers("teacher"), row)
    assert report["summary"]["added"] == report["summary"]["removed"] == 0
    assert report["summary"]["moved"] == 2
    moved = change_for(report, "third")
    assert moved["sections_before"][0]["id"] == "section-a"
    assert moved["sections_after"][0]["id"] == "section-b"
    assert moved["change_types"] == ["moved"]


def test_removed_section_and_lesson_keep_formal_location(client, headers, factory):
    before = payload()
    after = deepcopy(before)
    after["nodes"] = [item for item in after["nodes"] if item["id"] not in {"section-a", "knowledge-a"}]
    after["lessons"] = [item for item in after["lessons"] if item["section_id"] != "section-a"]
    _, row = pair(factory, before, after)
    report = result(client, headers("teacher"), row)
    assert report["summary"]["removed"] == report["summary"]["total"] == 4
    assert report["summary"]["affected_sections"] == 1
    for change in report["changes"]:
        assert change["sections_before"] == [dict(id="section-a", title="section-a")]
        assert change["sections_after"] == []


def test_reference_set_reordering_and_resource_kind_identity(client, headers, factory):
    before = payload()
    before["relations"] = [
        dict(source="knowledge-a", target=key, kind="SIMILAR_TO", reason="并列", provenance=source())
        for key in ("knowledge-b", "knowledge-c")
    ]
    before["resources"] = [dict(kind=kind, target_id="shared-local-id", knowledge_ids=["knowledge-a"],
                                skill_ids=[], visibility="student", source=source()) for kind in ("problem", "card")]
    before["lessons"][0]["relation_refs"] = [
        {key: relation[key] for key in ("source", "target", "kind")} for relation in before["relations"]]
    before["lessons"][0]["resource_links"] = [dict(kind=kind, target_id="shared-local-id") for kind in ("problem", "card")]
    after = deepcopy(before)
    after["resources"].reverse()
    after["relations"].reverse()
    after["lessons"][0]["relation_refs"].reverse()
    after["lessons"][0]["resource_links"].reverse()
    after["resources"][0]["visibility"] = "teacher"
    _, row = pair(factory, before, after)
    report = result(client, headers("teacher"), row)
    assert report["summary"]["total"] == 1
    changed = report["changes"][0]
    assert changed["category"] == "resource" and changed["visibility"] == "mixed"
    assert changed["target_id"] == "shared-local-id" and "card/" in changed["label"]


def test_student_visible_resource_gaps_are_real_changes_not_edit_metadata(client, headers, factory):
    before = payload()
    after = deepcopy(before)
    after["lessons"][0]["resource_gaps"] = [dict(kind="exercise", reason="本节尚未关联可用练习")]
    _, row = pair(factory, before, after)
    report = result(client, headers("teacher"), row)
    assert report["summary"]["total"] == report["summary"]["updated"] == 1
    change = report["changes"][0]
    assert change["category"] == "lesson" and change["visibility"] == "student"
    assert change["sections_after"] == [dict(id="section-a", title="section-a")]
    assert change["fields"] == [dict(key="resource_gaps", label="资源缺口", before="[]",
                                     after='[{"kind":"exercise","reason":"本节尚未关联可用练习"}]', visibility="student")]


def test_local_block_ids_remain_distinct_across_lessons_and_mixed_notes_are_marked(client, headers, factory):
    before = payload()
    before["lessons"][0]["blocks"] = [block("local")]
    before["lessons"][1]["blocks"] = [dict(id="local", type="check", activity_id="activity", mode="open_response",
                                          prompt=text("旧题干"), teacher_notes="旧备注")]
    after = deepcopy(before)
    after["lessons"][0]["blocks"][0]["body"]["text"] = "改后的讲解"
    after["lessons"][1]["blocks"][0]["prompt"]["text"] = "新题干"
    after["lessons"][1]["blocks"][0]["teacher_notes"] = "新备注"
    _, row = pair(factory, before, after)
    report = result(client, headers("teacher"), row)
    assert len({item["id"] for item in report["changes"]}) == 2
    assert {item["visibility"] for item in report["changes"]} == {"mixed", "student"}
    assert all(item["change_types"] == ["updated"] for item in report["changes"])


def test_relation_binding_citation_and_source_changes_locate_all_impacted_sections(client, headers, factory):
    before = payload()
    before["relations"] = [dict(source="knowledge-a", target="knowledge-b", kind="SIMILAR_TO", reason="旧说明", provenance=source())]
    before["resources"] = [dict(kind="document", target_id="test-document", knowledge_ids=["knowledge-a"],
                                skill_ids=[], visibility="student", source=source())]
    before["lessons"][1]["citations"] = [citation("citation", "旧引文")]
    next(item for item in before["nodes"] if item["id"] == "knowledge-c")["source"] = dict(
        kind="document", reference_id="test-document", revision="old", quote="定位", locator="第2段")
    after = deepcopy(before)
    after["resources"][0]["knowledge_ids"] = ["knowledge-b"]
    after["relations"][0]["reason"] = "新说明"
    after["lessons"][1]["citations"][0]["source"]["quote"] = "新引文"
    after["lessons"][0]["resource_links"] = [dict(kind="document", target_id="test-document")]
    after["nodes"][-1]["source"]["locator"] = "第3段"
    _, row = pair(factory, before, after)
    report = result(client, headers("teacher"), row)
    resource = next(item for item in report["changes"] if item["label"].startswith("资源绑定"))
    assert {item["id"] for item in resource["sections_before"]} == {"section-a", "section-b", "section-c"}
    assert {item["id"] for item in resource["sections_after"]} == {"section-a", "section-b", "section-c"}
    relation = next(item for item in report["changes"] if item["label"].startswith("知识关系"))
    assert {item["id"] for item in relation["sections_before"]} == {"section-a", "section-b"}
    assert change_for(report, "citation")["fields"][0]["before"] == "旧引文"
    assert change_for(report, "citation")["sections_after"] == [dict(id="section-b", title="section-b")]
    assert change_for(report, "knowledge-c")["sections_before"] == [dict(id="section-c", title="section-c")]


def test_pending_review_is_teacher_summary_and_never_copies_candidate_or_unknown_fields(client, headers, factory):
    before = payload()
    after = deepcopy(before)
    after["lessons"][0]["generations"] = [dict(id="pending-proposal", disposition="pending", candidate={
        "blocks": [block("secret", "NEVER_GENERATION_CANDIDATE")], "answers": "NEVER_ANSWERS"})]
    after["nodes"][0]["hidden_tests"] = "NEVER_HIDDEN_TESTS"
    after["lessons"][0]["blocks"][0]["answer"] = "NEVER_UNKNOWN_FIELD"
    after["lessons"][0]["blocks"][0]["language"] = "NEVER_INAPPLICABLE_FIELD"
    after["resources"] = [dict(kind="problem", target_id="problem-001", knowledge_ids=["knowledge-a"],
                               skill_ids=[], visibility="teacher", source=source(), content="NEVER_RESOURCE_SOURCE")]
    after["extraction"] = dict(nodes=[dict(node_id="candidate-node", resolution="pending", quote="NEVER_REVIEW_QUOTE")], relations=[])
    _, row = pair(factory, before, after)
    response = get_diff(client, headers("teacher"), row)
    assert response.status_code == 200
    assert "NEVER_" not in response.text
    report = response.json()["data"]
    reviews = [item for item in report["changes"] if item["category"] == "review"]
    assert len(reviews) == 2 and all(item["visibility"] == "teacher" for item in reviews)
    assert all(item["visibility"] == "teacher" for item in report["changes"])
    assert not any(item["category"] == "lesson" for item in report["changes"])


def test_stale_base_and_historical_publication_compare_against_current_head(client, headers, factory):
    original = payload()
    first = store(factory, original, published=True)
    draft = store(factory, original, base=first["id"])
    latest = deepcopy(original)
    latest["nodes"][0]["name"] = "当前正式章名"
    current = store(factory, latest, published=True, base=first["id"])
    teacher = headers("teacher")
    for row in (draft, first):
        report = result(client, teacher, row)
        assert report["published"] == current and not report["is_current"]
        assert report["base_matches_published"] is False
        assert change_for(report, "chapter")["fields"][0]["before"] == "当前正式章名"
    assert any("历史比较" in notice for notice in result(client, teacher, first)["notices"])
    assert not any("发布前需要核对基线" in notice for notice in result(client, teacher, first)["notices"])
    assert any("基线与当前正式头不一致" in notice for notice in result(client, teacher, draft)["notices"])


def test_required_revision_roles_foreign_course_and_admin_access(client, headers, factory):
    row = store(factory, payload(), revision=2)
    url = f"/api/v1/teacher/course-editions/{row['id']}/publication-diff"
    teacher = headers("teacher")
    assert client.get(url, headers=teacher).status_code == 422
    assert client.get(url, headers=teacher, params=dict(expected_revision=-1)).status_code == 422
    assert client.get(url, headers=teacher, params=dict(expected_revision=1)).status_code == 409
    assert client.get(url, params=dict(expected_revision=2)).status_code == 401
    assert get_diff(client, headers(), row).status_code == 403
    with factory() as db:
        db.add(Course(id="foreign-diff", title="NEVER_FOREIGN_COURSE", description="private"))
        db.commit()
    foreign = store(factory, {**payload(), "private": "NEVER_FOREIGN_PAYLOAD"}, course_id="foreign-diff")
    response = get_diff(client, teacher, foreign)
    assert response.status_code == 404 and "NEVER_" not in response.text
    assert get_diff(client, headers("admin"), foreign).status_code == 200


@pytest.mark.parametrize("duplicate", ["node", "binding", "relation", "block", "citation", "lesson"])
def test_duplicate_ids_are_explicitly_uncomparable(client, headers, factory, duplicate):
    data = payload()
    if duplicate == "node":
        data["nodes"].append(deepcopy(data["nodes"][0]))
    elif duplicate == "lesson":
        data["lessons"].append(deepcopy(data["lessons"][0]))
    elif duplicate == "binding":
        data["resources"] = [dict(kind="problem", target_id="problem-001", knowledge_ids=["knowledge-a"])] * 2
    elif duplicate == "relation":
        data["relations"] = [dict(source="knowledge-a", target="knowledge-b", kind="SIMILAR_TO")] * 2
    else:
        key = "blocks" if duplicate == "block" else "citations"
        item = block("duplicated") if duplicate == "block" else citation("duplicated")
        data["lessons"][0][key] = [item, deepcopy(item)]
    row = store(factory, data)
    response = get_diff(client, headers("teacher"), row)
    assert response.status_code == 422 and "无法可靠比较" in response.text


@pytest.mark.parametrize("fault", ["version", "node_kind", "position", "text", "block_kind", "knowledge_ids", "source"])
def test_unknown_versions_and_damaged_projected_fields_are_422(client, headers, factory, fault):
    data = payload()
    if fault == "version":
        data["version"] = "course-ontology.future"
    elif fault == "node_kind":
        data["nodes"][0]["kind"] = "UnknownNode"
    elif fault == "position":
        data["nodes"][0]["position"] = {"secret": "NEVER_BAD_FIELD"}
    elif fault == "text":
        data["lessons"][0]["blocks"][0]["body"] = "NEVER_BAD_TEXT"
    elif fault == "block_kind":
        data["lessons"][0]["blocks"][0]["type"] = "future-block"
    elif fault == "knowledge_ids":
        data["lessons"][0]["knowledge_ids"] = "NEVER_BAD_LIST"
    else:
        data["nodes"][0]["source"] = ["NEVER_BAD_SOURCE"]
    row = store(factory, data, published=True)
    response = get_diff(client, headers("teacher"), row)
    assert response.status_code == 422 and "无法可靠比较" in response.text
    assert "NEVER_" not in response.text


@pytest.mark.parametrize("name", ["blocks", "citations"])
def test_current_formal_snapshot_with_duplicate_local_content_is_not_silently_zero(client, headers, factory, name):
    data = payload()
    item = block("duplicate") if name == "blocks" else citation("duplicate")
    data["lessons"][0][name] = [item, deepcopy(item)]
    row = store(factory, data, published=True)
    response = get_diff(client, headers("teacher"), row)
    assert response.status_code == 422 and "无法可靠比较" in response.text


def test_legacy_v1_without_version_uses_existing_contract_default(client, headers, factory):
    data = payload()
    del data["version"]
    del data["lessons"]
    row = store(factory, data)
    report = result(client, headers("teacher"), row)
    assert report["summary"]["added"] == 7


@pytest.mark.parametrize("value", [None, [], "", False, 0])
def test_existing_head_with_invalid_falsy_payload_is_not_an_unpublished_baseline(client, headers, factory, value):
    head = store(factory, value, published=True)
    row = store(factory, payload(), base=head["id"])
    response = get_diff(client, headers("teacher"), row)
    assert response.status_code == 422 and "无法可靠比较" in response.text


def test_real_v1_authoring_workflow_is_compatible_with_preview(client, headers, factory):
    from .test_curriculum import draft, pilot, publish

    teacher = headers("teacher")
    head = publish(client, teacher, draft(client, teacher, pilot(factory)))
    candidate = draft(client, teacher, head["curriculum"], base=head["id"])
    report = result(client, teacher, candidate)
    assert report["summary"]["total"] == 0 and report["base_matches_published"] is True


def test_broken_references_can_be_previewed_without_lock_or_publication_validation(client, headers, factory, monkeypatch):
    data = payload()
    data["nodes"][-1]["parent_id"] = "missing-section"
    data["lessons"][0]["resource_links"] = [dict(kind="problem", target_id="missing-problem")]
    row = store(factory, data)
    def forbidden(*args, **kwargs):
        raise AssertionError("preview must not call write/locking validation")
    monkeypatch.setattr(curriculum, "lock", forbidden)
    monkeypatch.setattr(curriculum, "validate", forbidden)
    report = result(client, headers("teacher"), row)
    assert any("悬空" in notice for notice in report["notices"])


@pytest.mark.parametrize("mutation", ["revision", "payload", "head"])
def test_concurrent_candidate_or_head_change_is_409(client, headers, factory, monkeypatch, mutation):
    first, row = pair(factory, payload(), payload())
    second = store(factory, payload(), published=False)
    with factory() as db:
        other = db.get(CourseEdition, second["id"])
        other.status = "published"
        db.commit()
    original = publication_diff._snapshot
    calls = 0
    def changing(db, edition_id):
        nonlocal calls
        calls += 1
        if calls == 2:
            with factory() as other_db:
                if mutation == "head":
                    other_db.get(CoursePublication, "course-c").edition_id = second["id"]
                elif mutation == "revision":
                    other_db.get(CourseEdition, row["id"]).revision += 1
                else:
                    candidate = other_db.get(CourseEdition, row["id"])
                    changed = deepcopy(candidate.payload)
                    changed["nodes"][0]["name"] = "changed-without-revision"
                    candidate.payload = changed
                other_db.commit()
        return original(db, edition_id)
    monkeypatch.setattr(publication_diff, "_snapshot", changing)
    response = get_diff(client, headers("teacher"), row)
    assert response.status_code == 409 and calls == 2
    assert first["id"] not in response.text and second["id"] not in response.text


def test_preview_never_writes_commits_or_loads_resource_entities(client, headers, factory):
    _, row = pair(factory, payload(), payload())
    teacher = headers("teacher")
    engine = factory.kw["bind"]
    statements, commits = [], []
    def statement(connection, cursor, sql, parameters, context, executemany):
        statements.append(sql.lower())
    def commit(connection):
        commits.append(True)
    event.listen(engine, "before_cursor_execute", statement)
    event.listen(engine, "commit", commit)
    try:
        assert get_diff(client, teacher, row).status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", statement)
        event.remove(engine, "commit", commit)
    assert not commits
    assert not any(sql.lstrip().startswith(("insert", "update", "delete")) or "for update" in sql for sql in statements)
    assert not any(table in sql for sql in statements for table in (
        "from problems", "from test_cases", "from course_documents", "from document_chunks", "from resources"))
    with factory() as db:
        edition = db.get(CourseEdition, row["id"])
        edition.payload = {"secret_unsaved": "NEVER_FLUSHED"}
        report = publication_diff.read(db, edition, row["revision"])
        assert report["summary"]["total"] == 0
        assert db.is_modified(edition)
    with factory() as db:
        assert "secret_unsaved" not in db.get(CourseEdition, row["id"]).payload
