"""Read-only four-level map of the current reviewed SQL publication.

CONTAINS edges are a directory projection, never new knowledge relationships.
"""

from fastapi import HTTPException

from . import course_scope, curriculum


def read_map(db, user, course_id, expected_edition_id=None):
    course = curriculum.access(db, user, course_id)
    head = course_scope.published(db, course_id)
    if expected_edition_id is not None and (not head or head.id != expected_edition_id):
        raise HTTPException(409, "课程发布版本已变化，请打开当前发布版知识地图")
    snapshot = curriculum.student_structure(db, user, course_id)
    if not head:
        return dict(version="course-knowledge-map.v1", course_id=course.id, title=course.title,
                    edition_id=None, number=None, status="unpublished", nodes=[], edges=[], relations=[],
                    counts=dict(chapters=0, sections=0, knowledge_points=0), message=snapshot["message"])
    kinds = {"Chapter": "Course", "Section": "Chapter", "KnowledgePoint": "Section"}
    nodes = [n for n in snapshot["nodes"] if n["kind"] in kinds]
    by_id = {n["id"]: n for n in nodes}
    if len(by_id) != len(nodes) or course.id in by_id:
        raise HTTPException(409, "发布目录的节点标识不一致，请教师核对课程结构")
    for node in nodes:
        parent = by_id.get(node["parent_id"])
        parent_kind = "Course" if node["parent_id"] == course.id else parent["kind"] if parent else None
        if parent_kind != kinds[node["kind"]]:
            raise HTTPException(409, "发布目录尚未形成课程、章节、小节、知识点四级结构，请教师核对归属")
    section_links = {n["id"]: {n["parent_id"]} for n in nodes if n["kind"] == "KnowledgePoint"}
    for lesson in head.payload.get("lessons", []):
        section = by_id.get(lesson["section_id"])
        if not section or section["kind"] != "Section":
            continue
        for kid in lesson.get("knowledge_ids", []):
            if kid in section_links:
                section_links[kid].add(section["id"])
    projected = []
    for node in nodes:
        parent = by_id.get(node["parent_id"])
        chapter_id = node["id"] if node["kind"] == "Chapter" else parent["id"] if node["kind"] == "Section" else parent["parent_id"]
        sections = section_links.get(node["id"], {node["id"]} if node["kind"] == "Section" else set())
        projected.append({**node, "chapter_id": chapter_id,
                          "section_ids": sorted(sections, key=lambda id: (by_id[id]["position"], id))})
    projected.sort(key=lambda n: (n["position"], n["id"]))
    return dict(version="course-knowledge-map.v1", course_id=course.id, title=course.title,
                edition_id=head.id, number=head.number, status="published", message="连接线表示课程目录归属。",
                nodes=[dict(id=course.id, kind="Course", name=course.title, description=course.description,
                            parent_id=None, position=0, chapter_id=None, section_ids=[], source=None), *projected],
                edges=[dict(source=n["parent_id"], target=n["id"], kind="CONTAINS") for n in projected],
                relations=[r for r in snapshot.get("relations", [])
                           if r["kind"] in {"PREREQUISITE_OF", "SIMILAR_TO"}
                           and r["source"] in by_id and r["target"] in by_id],
                counts=dict(chapters=sum(n["kind"] == "Chapter" for n in nodes),
                            sections=sum(n["kind"] == "Section" for n in nodes),
                            knowledge_points=sum(n["kind"] == "KnowledgePoint" for n in nodes)))
