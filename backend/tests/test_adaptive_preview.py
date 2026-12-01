"""Pure test_mock fixture contracts: no database, credentials or execution services."""

from copy import deepcopy

from app.course_contract import parse_curriculum
from tools.adaptive_preview import teacher_profile_payload


def test_teacher_profile_course_has_its_own_graph_and_no_foreign_resources():
    source = dict(kind="manual", locator="test_mock isolated fixture contract")
    payload = parse_curriculum(dict(version="course-ontology.v2", nodes=[
        dict(id="test_mock_chapter", kind="Chapter", name="章", parent_id="test_mock_adaptive_course", source=source),
        dict(id="test_mock_s1", kind="Section", name="节", parent_id="test_mock_chapter", source=source),
        *[dict(id=f"test_mock_k{i}", kind="KnowledgePoint", name=f"知识点{i}",
               parent_id="test_mock_s1", source=source) for i in (1, 2)],
    ], relations=[dict(source="test_mock_k1", target="test_mock_k2", kind="PREREQUISITE_OF",
                      reason="test_mock prerequisite", provenance=source)],
        resources=[dict(kind="problem", target_id="test_mock_sum", knowledge_ids=["test_mock_k1"], source=source)],
        lessons=[dict(section_id="test_mock_s1", authoring_mode="teacher", content_revision=1, title="节",
                      knowledge_ids=["test_mock_k1", "test_mock_k2"],
                      relation_refs=[dict(source="test_mock_k1", target="test_mock_k2", kind="PREREQUISITE_OF")],
                      blocks=[dict(id="test_mock_b1", type="explanation", body=dict(text="教师解释", origin="teacher"))],
                      resource_links=[dict(kind="problem", target_id="test_mock_sum")],
                      last_edit=dict(actor_id="test_mock_teacher", at="2026-12-01T00:00:00+00:00",
                                     reason="test_mock fixture", edition_revision=1))])).model_dump()
    original = deepcopy(payload)

    result = teacher_profile_payload(payload, "test_mock_other_course")
    other = parse_curriculum(result)

    assert payload == original, "building the other course must not mutate the main course"
    main_ids = {node["id"] for node in payload["nodes"]}
    other_ids = {node.id for node in other.nodes}
    assert not main_ids & other_ids
    assert all(node.id.startswith("test_mock_other_") for node in other.nodes)
    assert all(node.parent_id in other_ids | {"test_mock_other_course"} for node in other.nodes)
    assert all(edge.source in other_ids and edge.target in other_ids for edge in other.relations)
    main_blocks = {block["id"] for lesson in payload["lessons"] for block in lesson["blocks"]}
    other_blocks = {block.id for lesson in other.lessons for block in lesson.blocks}
    assert not main_blocks & other_blocks
    assert all(block_id.startswith("test_mock_other_") for block_id in other_blocks)
    assert other.resources == []
    for lesson in other.lessons:
        assert lesson.section_id in other_ids
        assert set(lesson.knowledge_ids) <= other_ids
        assert all(ref.source in other_ids and ref.target in other_ids for ref in lesson.relation_refs)
        assert lesson.resource_links == []
        assert {gap.kind for gap in lesson.resource_gaps} == {"exercise", "video", "material"}
        assert lesson.last_edit.actor_id == "test_mock_teacher2"
    assert "test_mock_sum" not in str(result)
    assert not any(key in result for key in ("attempts", "submissions", "scores"))
