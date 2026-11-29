"""Read-only publication preview over saved edition snapshots, never live resources.

Only allow-listed curriculum fields enter the response. In particular, resource
entities, document originals, exercise answers and generation candidates are not
loaded. The two snapshots are fetched in one statement and rechecked before the
response, without the write/locking validation used by publication itself.
"""

import hashlib
import json
from collections import defaultdict
from difflib import SequenceMatcher

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import aliased

from app.course_contract import Curriculum, CurriculumNode, CurriculumRelation, ResourceBinding, SourceRef
from app.lesson_contract import Gap, GenerationCandidate
from app.models import CourseEdition, CoursePublication

SOURCE_FIELDS = {
    "kind": "来源类型", "reference_id": "来源编号", "revision": "来源版本", "locator": "来源位置",
    "quote": "来源引文", "chunk_id": "来源分块", "char_start": "引文起点", "char_end": "引文终点",
}
NODE_FIELDS = {
    "kind": "节点类型", "name": "名称", "description": "说明", "parent_id": "上级目录",
    "position": "目录顺序", "knowledge_type": "知识类型", "is_demo": "演示标记",
}
TEXT_FIELDS = {"text": "文字", "origin": "编写依据", "citation_ids": "引文编号", "note": "依据说明"}
TEXT_LABELS = {
    "body": "正文", "code": "示例代码", "explanation": "代码解释", "mistake": "易错点",
    "correction": "纠正说明", "counterexample": "反例", "prompt": "检查题干", "caption": "演示说明",
}
BLOCK_LABELS = {
    "objective": "学习目标", "explanation": "讲解", "code": "示例代码", "pitfall": "易错点",
    "check": "理解检查", "visualization": "可视化",
}
BLOCK_TEXTS = {
    "objective": ("body",), "explanation": ("body",), "code": ("code", "explanation"),
    "pitfall": ("mistake", "correction", "counterexample"), "check": ("prompt",), "visualization": ("caption",),
}
SPEC_FIELDS = {
    "version", "template", "start", "end", "step", "condition", "values", "initial_index", "move_to", "write_value",
}
TYPE_ORDER = ("added", "removed", "renamed", "moved", "updated")


def _conflict():
    raise HTTPException(409, "课程候选或正式发布版已变化，请刷新后重新比较")


def _snapshot(db, edition_id):
    published = aliased(CourseEdition)
    names = ("id", "course_id", "number", "revision", "status", "base_id", "payload")
    statement = select(
        *(getattr(CourseEdition, name).label("candidate_" + name) for name in names),
        CoursePublication.edition_id.label("head_id"),
        *(getattr(published, name).label("published_" + name) for name in names),
    ).select_from(CourseEdition).outerjoin(
        CoursePublication, CoursePublication.course_id == CourseEdition.course_id,
    ).outerjoin(published, published.id == CoursePublication.edition_id).where(CourseEdition.id == edition_id)
    result = db.execute(statement).mappings().one_or_none()
    if result is None:
        _conflict()
    result = dict(result)
    if result["head_id"] and (
        result["published_id"] is None or result["published_course_id"] != result["candidate_course_id"]
        or result["published_status"] != "published"
    ):
        raise HTTPException(409, "正式发布指针不完整，请核对课程版本")
    return result


def _objects(value, key):
    items = value.get(key, []) if isinstance(value, dict) else []
    if not isinstance(items, list) or any(not isinstance(item, dict) for item in items):
        raise HTTPException(422, "课程快照结构不完整，无法可靠比较，请核对后重试")
    return items


def _index(items, key):
    result = {}
    for item in items:
        identity = key(item)
        parts = identity if isinstance(identity, tuple) else (identity,)
        if not all(isinstance(part, str) and part for part in parts) or identity in result:
            raise HTTPException(422, "课程快照稳定编号缺失或重复，无法可靠比较，请核对后重试")
        result[identity] = item
    return result


def _relation(item):
    return item.get("source"), item.get("target"), item.get("kind")


def _resource(item):
    return item.get("kind"), item.get("target_id")


def _ids(value):
    return sorted({item for item in value if isinstance(item, str)}) if isinstance(value, list) else []


def _display(value):
    if value is None:
        return None
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _scalar(value):
    return value if value is None or isinstance(value, (str, bool, int, float)) else None


def _uncomparable():
    raise HTTPException(422, "课程快照版本或字段结构损坏，无法可靠比较，请核对后重试")


def _pick(value, names):
    return {key: value[key] for key in names if key in value} if isinstance(value, dict) else value


def _clean_source(value):
    return _pick(value, SourceRef.model_fields)


def _clean_record(value, model, source_key=None):
    clean = _pick(value, model.model_fields)
    if isinstance(clean, dict) and source_key in clean:
        clean[source_key] = _clean_source(clean[source_key])
    return clean


def _clean_block(value):
    kind = value.get("type")
    if kind not in BLOCK_TEXTS:
        _uncomparable()
    names = {"id", "type"} | set(BLOCK_TEXTS[kind])
    names |= {"language", "execution_status"} if kind == "code" else set()
    names |= {"activity_id", "mode", "teacher_notes"} if kind == "check" else set()
    names |= {"title", "spec"} if kind == "visualization" else set()
    clean = _pick(value, names)
    for key in BLOCK_TEXTS[kind]:
        if key in clean:
            clean[key] = _pick(clean[key], TEXT_FIELDS)
    if "spec" in clean:
        clean["spec"] = _pick(clean["spec"], SPEC_FIELDS)
    return clean


def _validate_shape(payload):
    """Validate storage shapes, separately from release/reference validation.

    The v1 contract defaults a missing version to v1. Its field models are
    reused without v2's cross-reference checks, so incomplete drafts remain
    readable. Unknown fields never enter the projection or validation errors.
    """
    version = payload.get("version", "course-ontology.v1")
    if not isinstance(version, str) or version not in {"course-ontology.v1", "course-ontology.v2"}:
        _uncomparable()
    if (version == "course-ontology.v2" and "lessons" not in payload) or (
        version == "course-ontology.v1" and "lessons" in payload
    ):
        _uncomparable()
    try:
        Curriculum.model_validate(dict(
            nodes=[_clean_record(node, CurriculumNode, "source") for node in _objects(payload, "nodes")],
            relations=[_clean_record(relation, CurriculumRelation, "provenance")
                       for relation in _objects(payload, "relations")],
            resources=[_clean_record(resource, ResourceBinding, "source") for resource in _objects(payload, "resources")],
        ))
        for lesson in _objects(payload, "lessons"):
            if lesson.get("version", "lesson-content.v1") != "lesson-content.v1" or lesson.get(
                "authoring_mode", "ai_assisted"
            ) not in {"teacher", "ai_assisted"}:
                _uncomparable()
            content = _pick(lesson, {"title", "knowledge_ids", "relation_refs", "resource_links"})
            content["blocks"] = [_clean_block(block) for block in _objects(lesson, "blocks")]
            content["citations"] = [{**_pick(citation, {"id"}), "source": _clean_source(citation.get("source"))}
                                    for citation in _objects(lesson, "citations")]
            GenerationCandidate.model_validate(content)
            for gap in _objects(lesson, "resource_gaps"):
                Gap.model_validate(_pick(gap, Gap.model_fields))
            for generation in _objects(lesson, "generations"):
                if not isinstance(generation.get("id"), str) or not generation["id"] or generation.get(
                    "disposition", "pending"
                ) not in {"pending", "adopted", "discarded"}:
                    _uncomparable()
        extraction = payload.get("extraction")
        if extraction is not None:
            if not isinstance(extraction, dict):
                _uncomparable()
            for name in ("nodes", "relations"):
                for candidate in _objects(extraction, name):
                    key = "node_id" if name == "nodes" else "id"
                    if not isinstance(candidate.get(key), str) or not candidate[key] or candidate.get(
                        "resolution", "pending"
                    ) not in {"pending", "keep", "merge", "drop"}:
                        _uncomparable()
    except (ValidationError, TypeError):
        _uncomparable()


def _project(value, labels):
    return {key: (_scalar(value.get(key)), label) for key, label in labels.items()} if value is not None else {}


def _source(value, prefix="source", label="来源"):
    source = value if isinstance(value, dict) else {}
    return {prefix + "." + key: (_scalar(source.get(key)), label + "·" + title)
            for key, title in SOURCE_FIELDS.items()}


def _fields(before, after, *, teacher=False):
    result = []
    for key in sorted(before.keys() | after.keys()):
        old, old_label = before.get(key, (None, key))
        new, new_label = after.get(key, (None, old_label))
        if old != new:
            result.append(dict(key=key, label=new_label, before=_display(old), after=_display(new),
                               visibility="teacher" if teacher or key == "teacher_notes" else "student"))
    return result


class _Content:
    def __init__(self, payload):
        if not isinstance(payload, dict):
            raise HTTPException(422, "课程快照结构不完整，无法可靠比较，请核对后重试")
        _validate_shape(payload)
        self.payload = payload
        self.nodes = _index(_objects(payload, "nodes"), lambda item: item.get("id"))
        self.lessons = _index(_objects(payload, "lessons"), lambda item: item.get("section_id"))
        self.relations = _index(_objects(payload, "relations"), _relation)
        self.resources = _index(_objects(payload, "resources"), _resource)
        self.sections = {key: item for key, item in self.nodes.items() if item.get("kind") == "Section"}
        self._section_cache = {}
        for lesson in self.lessons.values():
            for name in ("blocks", "citations"):
                _index(_objects(lesson, name), lambda item: item.get("id"))
            _index(_objects(lesson, "resource_links"), _resource)
            _index(_objects(lesson, "relation_refs"), _relation)

    def node_sections(self, key):
        if key in self._section_cache:
            return set(self._section_cache[key])
        result, seen, current = set(), set(), key
        while current in self.nodes and current not in seen:
            seen.add(current)
            if current in self.sections:
                result.add(current)
                break
            current = self.nodes[current].get("parent_id")
        if key in self.nodes and self.nodes[key].get("kind") == "Chapter":
            for section_id in self.sections:
                seen, current = set(), section_id
                while current in self.nodes and current not in seen:
                    seen.add(current)
                    if current == key:
                        result.add(section_id)
                        break
                    current = self.nodes[current].get("parent_id")
        result.update(section_id for section_id, lesson in self.lessons.items()
                      if key in _ids(lesson.get("knowledge_ids")) and section_id in self.sections)
        self._section_cache[key] = result
        return set(result)

    def relation_sections(self, key):
        result = self.node_sections(key[0]) | self.node_sections(key[1])
        result.update(section_id for section_id, lesson in self.lessons.items()
                      if any(_relation(ref) == key for ref in _objects(lesson, "relation_refs")))
        return result & self.sections.keys()

    def resource_sections(self, key):
        result = set()
        binding = self.resources.get(key, {})
        for node_id in _ids(binding.get("knowledge_ids")) + _ids(binding.get("skill_ids")):
            result.update(self.node_sections(node_id))
        for section_id, lesson in self.lessons.items():
            if any(_resource(ref) == key for ref in _objects(lesson, "resource_links")) or any(
                self._source_matches(citation.get("source"), key) for citation in _objects(lesson, "citations")
            ):
                result.add(section_id)
        for node_id, node in self.nodes.items():
            if self._source_matches(node.get("source"), key):
                result.update(self.node_sections(node_id))
        for relation_key, relation in self.relations.items():
            if self._source_matches(relation.get("provenance"), key):
                result.update(self.relation_sections(relation_key))
        for resource_key, other in self.resources.items():
            if resource_key != key and self._source_matches(other.get("source"), key):
                for node_id in _ids(other.get("knowledge_ids")) + _ids(other.get("skill_ids")):
                    result.update(self.node_sections(node_id))
        return result & self.sections.keys()

    @staticmethod
    def _source_matches(source, key):
        if not isinstance(source, dict) or source.get("reference_id") != key[1]:
            return False
        return source.get("kind") == "existing" or (source.get("kind") == "document" and key[0] == "document")

    def locations(self, section_ids):
        return [dict(id=key, title=self.sections[key].get("name", key))
                for key in sorted(set(section_ids)) if key in self.sections]

    def content_items(self, name):
        occurrences = defaultdict(list)
        for section_id, lesson in self.lessons.items():
            for position, item in enumerate(_objects(lesson, name)):
                identity = item.get("id")
                if not isinstance(identity, str) or not identity:
                    raise HTTPException(422, "小节内容稳定编号缺失，无法可靠比较，请核对后重试")
                occurrences[identity].append(dict(section_id=section_id, position=position, data=item))
        return occurrences

    def reference_notices(self):
        broken = False
        for node in self.nodes.values():
            parent = node.get("parent_id")
            if parent and parent not in self.nodes and node.get("kind") != "Chapter":
                broken = True
            visited = {node.get("id")}
            while parent in self.nodes:
                if parent in visited:
                    broken = True
                    break
                visited.add(parent)
                parent = self.nodes[parent].get("parent_id")
        for key in self.relations:
            if key[0] not in self.nodes or key[1] not in self.nodes:
                broken = True
        for binding in self.resources.values():
            if any(key not in self.nodes for key in _ids(binding.get("knowledge_ids")) + _ids(binding.get("skill_ids"))):
                broken = True
        for section_id, lesson in self.lessons.items():
            if section_id not in self.sections or any(key not in self.nodes for key in _ids(lesson.get("knowledge_ids"))):
                broken = True
            citations = {item.get("id") for item in _objects(lesson, "citations")}
            if any(_resource(ref) not in self.resources for ref in _objects(lesson, "resource_links")) or any(
                _relation(ref) not in self.relations for ref in _objects(lesson, "relation_refs")
            ):
                broken = True
            for block in _objects(lesson, "blocks"):
                for key in TEXT_LABELS:
                    text = block.get(key)
                    if isinstance(text, dict) and any(cid not in citations for cid in _ids(text.get("citation_ids"))):
                        broken = True
        return ["快照中存在悬空目录、知识点或正文引用；影响位置可能不完整，请教师核对。"] if broken else []


class _Diff:
    def __init__(self, before, after):
        self.before, self.after, self.changes = before, after, []

    def add(self, category, identity, target_id, label, types, fields, before_sections, after_sections, visibility=None):
        if not fields and not types:
            return
        roles = {field["visibility"] for field in fields}
        self.changes.append(dict(
            id=category + "-" + hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode()).hexdigest()[:24],
            category=category, target_id=target_id, label=label,
            change_types=[kind for kind in TYPE_ORDER if kind in types],
            visibility=visibility or ("mixed" if len(roles) > 1 else next(iter(roles), "student")),
            sections_before=self.before.locations(before_sections), sections_after=self.after.locations(after_sections),
            fields=fields,
        ))

    @staticmethod
    def types(before, after, fields, *, rename=(), move=()):
        if before is None:
            return {"added"}
        if after is None:
            return {"removed"}
        changed = {field["key"] for field in fields}
        result = set()
        if changed & set(rename):
            result.add("renamed")
        if changed & set(move):
            result.add("moved")
        if changed - set(rename) - set(move):
            result.add("updated")
        return result

    def structures(self):
        moved = set()
        common = self.before.nodes.keys() & self.after.nodes.keys()
        parents = {self.after.nodes[key].get("parent_id") for key in common}
        for parent in parents:
            siblings = {key for key in common if
                        self.before.nodes[key].get("parent_id") == self.after.nodes[key].get("parent_id") == parent}
            def order(content, key):
                return content.nodes[key].get("position", 0), key
            old_order = sorted(siblings, key=lambda key: order(self.before, key))
            new_order = sorted(siblings, key=lambda key: order(self.after, key))
            stationary = {key for match in SequenceMatcher(a=old_order, b=new_order, autojunk=False).get_matching_blocks()
                          for key in old_order[match.a:match.a + match.size]}
            moved.update(siblings - stationary)
        for key in sorted(self.before.nodes.keys() | self.after.nodes.keys()):
            old, new = self.before.nodes.get(key), self.after.nodes.get(key)
            def project(node):
                return {**_project(node, NODE_FIELDS), **_source(node.get("source"))} if node else {}
            fields = _fields(project(old), project(new))
            if old and new and key not in moved:
                fields = [field for field in fields if field["key"] != "position"]
            self.add("structure", ["node", key], key, (new or old).get("name", key),
                     self.types(old, new, fields, rename=["name"], move=["parent_id", "position"]), fields,
                     self.before.node_sections(key), self.after.node_sections(key))

    def lessons(self):
        for key in sorted(self.before.lessons.keys() | self.after.lessons.keys()):
            old, new = self.before.lessons.get(key), self.after.lessons.get(key)
            def project(lesson):
                if lesson is None:
                    return {}
                return {"title": (lesson.get("title"), "小节正文标题"),
                        "knowledge_ids": (_ids(lesson.get("knowledge_ids")), "正文知识点"),
                        "resource_gaps": (sorted(({name: _scalar(gap.get(name)) for name in ("kind", "reason")}
                                                  for gap in _objects(lesson, "resource_gaps")), key=_display), "资源缺口")}
            fields = _fields(project(old), project(new))
            self.add("lesson", ["lesson", key], key, (new or old).get("title", "小节正文"),
                     self.types(old, new, fields, rename=["title"]), fields,
                     {key} if old else set(), {key} if new else set())
            self.lesson_refs(key, old, new)
            old_pending = _ids([g.get("id") for g in _objects(old, "generations") if g.get("disposition", "pending") == "pending"])
            new_pending = _ids([g.get("id") for g in _objects(new, "generations") if g.get("disposition", "pending") == "pending"])
            fields = _fields({"pending_proposals": (old_pending, "待处置生成提案编号")},
                             {"pending_proposals": (new_pending, "待处置生成提案编号")}, teacher=True)
            self.add("review", ["pending", key], key, "待处置小节提案", {"updated"} if fields else set(), fields,
                     {key} if old else set(), {key} if new else set())

    def lesson_refs(self, section_id, old, new):
        for name, category, identity in (("resource_links", "resource", _resource), ("relation_refs", "relation", _relation)):
            before = _index(_objects(old, name), identity)
            after = _index(_objects(new, name), identity)
            for key in sorted(before.keys() ^ after.keys()):
                previous, current = before.get(key), after.get(key)
                labels = {"kind": "引用类型", "target_id": "资源编号"} if category == "resource" else {
                    "source": "关系起点", "target": "关系终点", "kind": "关系类型"}
                fields = _fields(_project(previous, labels), _project(current, labels))
                self.add(category, [name, section_id, key], ":".join(key),
                         "小节资源引用" if category == "resource" else "小节知识关系引用",
                         {"added"} if current else {"removed"}, fields,
                         {section_id} if previous else set(), {section_id} if current else set())

    def relations(self):
        for key in sorted(self.before.relations.keys() | self.after.relations.keys()):
            old, new = self.before.relations.get(key), self.after.relations.get(key)
            def project(relation):
                return {**_project(relation, {"source": "关系起点", "target": "关系终点", "kind": "关系类型", "reason": "关系说明"}),
                        **_source(relation.get("provenance"), "provenance", "关系来源")} if relation else {}
            fields = _fields(project(old), project(new))
            self.add("relation", ["relation", key], ":".join(key), "知识关系：" + " → ".join(key[:2]),
                     self.types(old, new, fields), fields,
                     self.before.relation_sections(key), self.after.relation_sections(key))

    def resources(self):
        for key in sorted(self.before.resources.keys() | self.after.resources.keys()):
            old, new = self.before.resources.get(key), self.after.resources.get(key)
            roles = {(item or {}).get("visibility", "student") for item in (old, new) if item is not None}
            def project(binding):
                return {**_project(binding, {"kind": "资源类型", "target_id": "资源编号", "visibility": "学生可见性"}),
                        "knowledge_ids": (_ids(binding.get("knowledge_ids")), "关联知识点"),
                        "skill_ids": (_ids(binding.get("skill_ids")), "关联技能"),
                        **_source(binding.get("source"))} if binding else {}
            fields = _fields(project(old), project(new), teacher=roles == {"teacher"})
            self.add("resource", ["binding", key], key[1], "资源绑定：" + key[0] + "/" + key[1],
                     self.types(old, new, fields), fields,
                     self.before.resource_sections(key), self.after.resource_sections(key),
                     visibility="mixed" if len(roles) > 1 else None)

    def content(self, name):
        old_items, new_items = self.before.content_items(name), self.after.content_items(name)
        before, after = {}, {}
        for key in sorted(old_items.keys() | new_items.keys()):
            # IDs are local to a lesson in the contract. A globally unique ID
            # can track a move; reused local IDs remain scoped to their lessons.
            repeated = len(old_items.get(key, [])) > 1 or len(new_items.get(key, [])) > 1
            for source, target in ((old_items, before), (new_items, after)):
                for item in source.get(key, []):
                    identity = (item["section_id"], key) if repeated else (key,)
                    if identity in target:
                        raise HTTPException(422, "小节内容稳定编号重复，无法可靠比较，请核对后重试")
                    target[identity] = item
        moved = set()
        for section_id in self.before.lessons.keys() & self.after.lessons.keys():
            common = {key for key in before.keys() & after.keys()
                      if before[key]["section_id"] == after[key]["section_id"] == section_id}
            old_order = sorted(common, key=lambda key: before[key]["position"])
            new_order = sorted(common, key=lambda key: after[key]["position"])
            stationary = {key for match in SequenceMatcher(a=old_order, b=new_order, autojunk=False).get_matching_blocks()
                          for key in old_order[match.a:match.a + match.size]}
            if name == "blocks":
                moved.update(common - stationary)
        for identity in sorted(before.keys() | after.keys()):
            old, new = before.get(identity), after.get(identity)
            old_data, new_data = (old or {}).get("data"), (new or {}).get("data")
            project = _block if name == "blocks" else lambda item: _source(item.get("source")) if item else {}
            fields = _fields(project(old_data), project(new_data))
            is_move = bool(old and new and (old["section_id"] != new["section_id"] or identity in moved))
            types = self.types(old, new, fields)
            if is_move:
                types.add("moved")
                fields += _fields(
                    {"section_id": (old["section_id"], "所属小节"), "position": (old["position"], "内容顺序")},
                    {"section_id": (new["section_id"], "所属小节"), "position": (new["position"], "内容顺序")},
                )
            data = new_data or old_data
            self.add("lesson" if name == "blocks" else "resource", [name, identity], data["id"],
                     BLOCK_LABELS.get(data.get("type"), "正文内容块") if name == "blocks" else "小节教材引文",
                     types, fields, {old["section_id"]} if old else set(), {new["section_id"]} if new else set())

    def reviews(self):
        def pending(content):
            extraction = content.payload.get("extraction") or {}
            return {"pending_nodes": (_ids([item.get("node_id") for item in _objects(extraction, "nodes")
                                             if item.get("resolution", "pending") == "pending"]), "待核对目录候选编号"),
                    "pending_relations": (_ids([item.get("id") for item in _objects(extraction, "relations")
                                                 if item.get("resolution", "pending") == "pending"]), "待核对关系候选编号")}
        fields = _fields(pending(self.before), pending(self.after), teacher=True)
        self.add("review", ["extraction-review"], "extraction-review", "待核对提取候选", {"updated"} if fields else set(),
                 fields, set(), set())


def _block(block):
    if block is None:
        return {}
    block = _clean_block(block)
    result = _project(block, {"type": "内容类型", "language": "代码语言", "mode": "检查方式",
                              "activity_id": "检查活动编号", "title": "可视化标题"})
    if block.get("type") == "check":
        result["teacher_notes"] = (_scalar(block.get("teacher_notes", "")), "教师备注")
    for key in BLOCK_TEXTS.get(block.get("type"), ()):
        label = TEXT_LABELS[key]
        text = block.get(key)
        if isinstance(text, dict):
            for name, title in TEXT_FIELDS.items():
                value = _ids(text.get(name)) if name == "citation_ids" else _scalar(text.get(name))
                result[key + "." + name] = (value, label + "·" + title)
    spec = block.get("spec")
    if block.get("type") == "visualization" and isinstance(spec, dict):
        result["spec"] = ({key: [value for value in spec[key] if isinstance(value, (int, float))]
                          if isinstance(spec[key], list) else _scalar(spec[key])
                          for key in sorted(SPEC_FIELDS & spec.keys())}, "可视化参数")
    return result


def read(db, row, expected_revision):
    """Compare an already-authorized edition to the current formal head."""
    with db.no_autoflush:
        saved = _snapshot(db, row.id)
        if saved["candidate_course_id"] != row.course_id or saved["candidate_revision"] != expected_revision:
            _conflict()
        before = _Content(saved["published_payload"] if saved["published_id"] is not None else {})
        after = _Content(saved["candidate_payload"])
        diff = _Diff(before, after)
        is_current = saved["candidate_id"] == saved["published_id"]
        if not is_current:
            diff.structures()
            diff.lessons()
            diff.content("blocks")
            diff.content("citations")
            diff.relations()
            diff.resources()
            diff.reviews()
        if _snapshot(db, row.id) != saved:
            _conflict()
    changes = diff.changes
    affected = {section["id"] for change in changes for name in ("sections_before", "sections_after")
                for section in change[name]}
    notices = [
        "仅比较服务器保存的候选快照与当前正式头；尚未保存的编辑不在本次比较内。",
        "资源仅比较绑定、正文引用及来源元数据；没有资源历史内容快照，无法推断资源正文前值或判定当前可用性、运行结果。",
        "来源引用的现时版本、权限与可见性未在本次快照比较中重新核验，损坏或过时引用需要在发布前复核。",
        "不读取题目答案、隐藏测试、资源源码或文档原件；本结果不替代送审及发布时的完整校验。",
        "内容修订号、编辑记录和已处置生成日志不计正文差异；待处置内容仅列教师审核摘要。",
    ]
    if is_current:
        notices.append("所选版本就是当前正式版，差异为零。")
    elif saved["candidate_status"] == "published":
        notices.append("所选版本是历史正式版；这是与当前正式版的历史比较，不表示待发布内容。")
    elif saved["published_id"] is None:
        notices.append("课程尚无正式发布版；以下为首次发布的新增概况，不将原有兼容目录当作正式基线。")
    base_matches = saved["candidate_base_id"] == saved["published_id"]
    if not is_current and saved["candidate_status"] != "published" and not base_matches:
        notices.append("候选基线与当前正式头不一致；本次仍以当前正式头比较，发布前需要核对基线。")
    notices.extend(dict.fromkeys(before.reference_notices() + after.reference_notices()))
    def metadata(prefix):
        return {key: saved[prefix + "_" + key] for key in ("id", "number", "revision", "status")}
    return dict(
        schema_version="publication-diff.v1", course_id=saved["candidate_course_id"], candidate=metadata("candidate"),
        published=metadata("published") if saved["published_id"] else None,
        base_matches_published=base_matches, is_current=is_current,
        summary=dict(total=len(changes), **{kind: sum(kind in item["change_types"] for item in changes)
                                          for kind in TYPE_ORDER}, affected_sections=len(affected)),
        changes=changes, notices=notices,
    )
