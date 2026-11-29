"""Course-scoped teacher resource selection; no execution or publication side effects.

Resource bodies are projected through explicit columns. Hidden case bodies, draft
solutions, document originals/vectors and project rubrics are never selected.
"""

import re
from dataclasses import dataclass
from typing import Literal

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import exists, func, literal, or_, select, union_all

from app.adapters.embedding import space
from app.config import get_settings
from app.course_contract import ResourceBinding, SourceRef, parse_curriculum
from app.models import (
    CourseDocument, CourseEdition, DocumentChunk, GraphEdge, GraphNode, Problem,
    ProblemDraft, ProblemKnowledge, Project, ProjectKnowledge, Resource, TestCase,
)
from . import curriculum
from .source_versions import timestamp_key

ResourceKind = Literal["problem", "document", "project", "card"]
KINDS = ("problem", "document", "project", "card")
STABLE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$")
PREVIEW_SECTION_LIMIT = 6000
PREVIEW_TOTAL_LIMIT = 18000


@dataclass
class Context:
    row: object
    data: object
    section_id: str
    knowledge_ids: list[str]
    trusted_knowledge: set[str]


def _trusted_knowledge(db, course_id):
    """A draft can contain unvalidated IDs; it is not a card authorization boundary."""
    own, foreign = set(), set()
    for owner, nodes in db.execute(
        select(CourseEdition.course_id, CourseEdition.payload["nodes"])
        .where(CourseEdition.status == "published")
    ):
        target = own if owner == course_id else foreign
        if isinstance(nodes, list):
            target.update(n["id"] for n in nodes if isinstance(n, dict)
                          and n.get("kind") == "KnowledgePoint" and isinstance(n.get("id"), str))
    # Follow actual containment, without legacy_ids' problem-mapping expansion.
    seen, frontier = {course_id}, {course_id}
    while frontier:
        found = set(db.scalars(
            select(GraphEdge.source).join(GraphNode, GraphNode.id == GraphEdge.source)
            .where(GraphEdge.kind == "PART_OF", GraphEdge.target.in_(frontier),
                   GraphNode.kind.in_(["Chapter", "Section", "KnowledgePoint"]))
        )) - seen
        seen.update(found)
        frontier = found
    real = set(db.scalars(select(GraphNode.id).where(
        GraphNode.id.in_(seen | own), GraphNode.kind == "KnowledgePoint",
    )))
    return real - foreign


def _selected(data, section_id, values):
    if not any(n.id == section_id and n.kind == "Section" for n in data.nodes):
        raise HTTPException(404, "小节不存在或不属于本课程版本")
    if values is None:
        lesson = next((item for item in getattr(data, "lessons", []) if item.section_id == section_id), None)
        values = list(lesson.knowledge_ids) if lesson else [
            n.id for n in data.nodes if n.kind == "KnowledgePoint" and n.parent_id == section_id
        ]
        if len(values) > 10:
            raise HTTPException(422, "本节知识点超过10个，请明确选择本次关联所用知识点")
    elif not values or len(values) > 10 or len(set(values)) != len(values):
        raise HTTPException(422, "knowledge_ids 必须是1至10个不重复的本版知识点")
    known = {n.id for n in data.nodes if n.kind == "KnowledgePoint"}
    if any(not STABLE_ID.fullmatch(value) or value not in known for value in values):
        raise HTTPException(422, "knowledge_ids 包含无效或非本版知识点")
    return list(values)


def _context(db, user, edition_id, section_id, expected_revision, knowledge_ids):
    row = curriculum.own(db, user, edition_id)
    if row.revision != expected_revision:
        raise HTTPException(409, "课程版本已变化，请刷新资源列表")
    try:
        data = parse_curriculum(row.payload)
    except (ValidationError, ValueError, TypeError):
        raise HTTPException(409, "课程版本内容不可读，请刷新后重试") from None
    selected = _selected(data, section_id, knowledge_ids)
    return Context(row, data, section_id, selected, _trusted_knowledge(db, row.course_id))


def _scope(context):
    return dict(course_id=context.row.course_id, edition_id=context.row.id,
                section_id=context.section_id, edition_revision=context.row.revision,
                knowledge_ids=context.knowledge_ids)


def _recheck(db, context):
    revision = db.scalar(select(CourseEdition.revision).where(CourseEdition.id == context.row.id))
    if revision != context.row.revision:
        raise HTTPException(409, "课程版本已变化，请刷新资源列表")


def _record(db, context, kind, target_id, *, preview=False):
    course_id = context.row.course_id
    if kind == "document":
        columns = [CourseDocument.id, CourseDocument.filename.label("title"), CourseDocument.knowledge_ids,
                   CourseDocument.content_hash, CourseDocument.status, CourseDocument.published,
                   CourseDocument.embedding_space, CourseDocument.updated_at]
        query = select(*columns).where(CourseDocument.id == target_id, CourseDocument.course_id == course_id)
    else:
        model = {"problem": Problem, "project": Project, "card": Resource}.get(kind)
        if model is None:
            raise HTTPException(422, "不支持的资源类型")
        columns = [model.id, model.title, model.updated_at, model.is_demo, model.source_type]
        if kind != "card":
            columns.extend([model.description, model.difficulty])
        if kind == "problem" and preview:
            columns.extend([model.input_description, model.output_description, model.starter_code])
        if kind == "card":
            columns.append(model.knowledge_id)
            if preview:
                columns.append(func.substr(model.content, 1, PREVIEW_SECTION_LIMIT + 1).label("content"))
            query = select(*columns).where(model.id == target_id,
                                           model.knowledge_id.in_(context.trusted_knowledge))
        else:
            query = select(*columns).where(model.id == target_id, model.course_id == course_id)
    record = db.execute(query).mappings().first()
    if record is None:
        return None
    result = dict(record)
    if kind in {"problem", "project"}:
        mapping = ProblemKnowledge if kind == "problem" else ProjectKnowledge
        column = mapping.problem_id if kind == "problem" else mapping.project_id
        result["knowledge_ids"] = sorted(db.scalars(select(mapping.knowledge_id).where(column == target_id)))
    elif kind == "card":
        result["knowledge_ids"] = [result["knowledge_id"]]
    return result


def _binding(context, kind, target_id):
    return next((item for item in context.data.resources
                 if item.kind == kind and item.target_id == target_id), None)


def _issues(db, context, kind, record, binding):
    reasons = []
    ids = record["knowledge_ids"]
    known = {n.id for n in context.data.nodes if n.kind == "KnowledgePoint"}
    valid_ids = isinstance(ids, list) and all(isinstance(k, str) for k in ids)
    if (not valid_ids or not ids or len(ids) > 100 or len(ids) != len(set(ids)) or not set(ids) <= known
            or not set(ids) <= context.trusted_knowledge):
        reasons.append("资源的完整知识映射无效或不属于本课程版本")
    elif not set(ids) & set(context.knowledge_ids):
        reasons.append("资源与本节当前选择的知识点没有交集")
    if binding is not None:
        if binding.visibility == "teacher":
            reasons.append("本版资源仅教师可见，请先在课程资源中明确处理访问范围")
        if valid_ids and set(binding.knowledge_ids) != set(ids):
            reasons.append("本版绑定与资源的真实知识映射不一致")
    if kind == "problem" and not db.scalar(select(exists().where(TestCase.problem_id == record["id"]))):
        reasons.append("练习缺少真实测试用例")
    if kind == "document":
        if not record["published"]:
            reasons.append("资料尚未设置公开")
        if record["status"] != "indexed" or record["embedding_space"] != space(get_settings()):
            reasons.append("资料缺少当前模型的有效索引")
        if not db.scalar(select(exists().where(
            DocumentChunk.document_id == record["id"], DocumentChunk.vector.is_not(None), DocumentChunk.content != "",
        ))):
            reasons.append("资料缺少有效的非空分块索引")
    if context.row.status != "draft":
        reasons.append("当前课程版本只读，请在草稿中关联资源")
    return reasons


def _item(db, context, kind, record):
    target_id = record["id"]
    binding = _binding(context, kind, target_id)
    reasons = _issues(db, context, kind, record, binding)
    lesson = next((item for item in getattr(context.data, "lessons", [])
                   if item.section_id == context.section_id), None)
    verification = None
    if kind == "problem":
        verified = db.scalar(select(exists().where(ProblemDraft.published_problem_id == target_id)))
        verification = "passed_at_publish" if verified else "legacy_unverified"
    ids = record["knowledge_ids"]
    safe_ids = ids if isinstance(ids, list) and all(isinstance(k, str) for k in ids) else []
    return dict(kind=kind, id=target_id, title=record["title"], knowledge_ids=safe_ids,
                revision=record["content_hash"] if kind == "document" else timestamp_key(record["updated_at"]),
                is_demo=record.get("is_demo"), source_type=record.get("source_type"),
                description_excerpt=record.get("description", "")[:200],
                binding_visibility=binding.visibility if binding else None,
                in_lesson=bool(lesson and any(r.kind == kind and r.target_id == target_id
                                             for r in lesson.resource_links)),
                selectable=not reasons, blocked_reasons=reasons, authoring_verification=verification)


def _queries(context, kind, q):
    queries = []
    for current in KINDS if kind is None else [kind]:
        model = {"problem": Problem, "project": Project, "card": Resource, "document": CourseDocument}[current]
        title = model.filename if current == "document" else model.title
        query = select(literal(current).label("kind"), model.id.label("id"), title.label("title"))
        query = query.where(model.knowledge_id.in_(context.trusted_knowledge)) if current == "card" else query.where(
            model.course_id == context.row.course_id)
        if q:
            columns = [model.id, title]
            if current in {"problem", "project"}:
                columns.append(model.description)
            # Search public metadata, never hidden tests, answers, rubric or document originals.
            query = query.where(or_(*(func.lower(column).contains(q.lower(), autoescape=True) for column in columns)))
        queries.append(query)
    return queries


def options(db, user, edition_id, section_id, expected_revision, *, page=1, page_size=20,
            q="", kind=None, knowledge_ids=None):
    context = _context(db, user, edition_id, section_id, expected_revision, knowledge_ids)
    queries = _queries(context, kind, q.strip())
    candidates = (union_all(*queries) if len(queries) > 1 else queries[0]).subquery()
    total = db.scalar(select(func.count()).select_from(candidates)) or 0
    rows = db.execute(select(candidates).order_by(func.lower(candidates.c.title), candidates.c.kind, candidates.c.id)
                      .offset((page - 1) * page_size).limit(page_size)).mappings().all()
    items = []
    for row in rows:
        record = _record(db, context, row["kind"], row["id"])
        if record is not None:
            items.append(_item(db, context, row["kind"], record))
    _recheck(db, context)
    return dict(items=items, total=total, page=page, page_size=page_size, scope=_scope(context))


def _preview(db, kind, record):
    sections, notices, truncated = [], [], False
    remaining = PREVIEW_TOTAL_LIMIT

    def add(label, value):
        nonlocal remaining, truncated
        text = (value or "").replace("\x00", "")
        maximum = min(PREVIEW_SECTION_LIMIT, remaining)
        if len(text) > maximum:
            truncated = True
        if text and maximum:
            sections.append(dict(label=label, text=text[:maximum]))
            remaining -= min(len(text), maximum)

    if kind == "problem":
        for label, field in [("题面", "description"), ("输入说明", "input_description"),
                             ("输出说明", "output_description"), ("初始代码", "starter_code")]:
            add(label, record[field])
        samples = db.execute(select(
            func.substr(TestCase.stdin, 1, 3001), func.substr(TestCase.expected_output, 1, 3001),
        ).where(TestCase.problem_id == record["id"], TestCase.hidden.is_(False)).order_by(TestCase.id).limit(4)).all()
        truncated = truncated or len(samples) > 3
        for index, (input_text, output_text) in enumerate(samples[:3], 1):
            truncated = truncated or len(input_text) > 3000 or len(output_text) > 3000
            input_text, output_text = input_text[:3000], output_text[:3000]
            add("公开样例", f"样例 {index}\n输入：\n{input_text}\n输出：\n{output_text}")
        notices.append("仅展示公开样例；未运行代码，发布前验证状态不代表本次重新验证。")
    elif kind == "document":
        chunks = db.execute(select(DocumentChunk.locator, func.substr(DocumentChunk.content, 1, 6001))
                            .where(DocumentChunk.document_id == record["id"])
                            .order_by(DocumentChunk.position, DocumentChunk.id).limit(4)).all()
        truncated = len(chunks) > 3
        for locator, content in chunks[:3]:
            add("资料片段", f"{locator}\n{content}")
        notices.append("预览为已解析文本片段，不下载原件；资料是否可关联以当前状态提示为准。")
    elif kind == "project":
        add("项目说明", record["description"])
        notices.append("不包含评分细则、私有答案或子题正文；未执行项目检查。")
    else:
        add("知识卡正文", record["content"])
        notices.append("教师预览不会更改该知识卡在课程中的访问范围。")
    return dict(sections=sections, truncated=truncated, notices=notices)


def preview(db, user, edition_id, section_id, kind, target_id, expected_revision, *, knowledge_ids=None):
    context = _context(db, user, edition_id, section_id, expected_revision, knowledge_ids)
    record = _record(db, context, kind, target_id, preview=True)
    if record is None:
        raise HTTPException(404, "资源不存在或不属于本课程")
    item = _item(db, context, kind, record)
    item["preview"] = _preview(db, kind, record)
    _recheck(db, context)
    return dict(item=item, scope=_scope(context))


def additions(db, row, data, section_id, request):
    """Build bindings in memory; caller owns the course lock, CAS and single commit."""
    if not request.add_resources:
        return []
    selected = _selected(data, section_id, request.content.knowledge_ids)
    context = Context(row, data, section_id, selected, _trusted_knowledge(db, row.course_id))
    result = []
    for ref in request.add_resources:
        record = _record(db, context, ref.kind, ref.target_id)
        if record is None:
            raise HTTPException(422, "待关联资源不存在或不属于本课程")
        binding = _binding(context, ref.kind, ref.target_id)
        reasons = _issues(db, context, ref.kind, record, binding)
        if reasons:
            raise HTTPException(422, "；".join(reasons))
        if binding is None:
            result.append(ResourceBinding(
                kind=ref.kind, target_id=ref.target_id, knowledge_ids=record["knowledge_ids"], visibility="student",
                source=SourceRef(kind="manual", locator="教师在小节内明确关联本课程真实资源"),
            ).model_dump())
    if len(data.resources) + len(result) > 1000:
        raise HTTPException(422, "课程资源绑定已达1000条上限，请先整理课程资源")
    return result
