"""Teacher draft → explicit review → atomic SQL publication. No LLM calls."""

import hashlib
import json
from copy import deepcopy

from fastapi import HTTPException
from sqlalchemy import delete, func, select, update

from app.course_contract import Curriculum, EDGE_TYPES, parse_curriculum
from app.models import (
    Course,
    CourseDocument,
    CourseEdition,
    CoursePublication,
    CourseReview,
    DocumentChunk,
    GraphEdge,
    GraphNode,
    ProblemKnowledge,
    ProjectKnowledge,
    Resource,
    TestCase,
    now,
)
from . import course_scope as scope
from .source_versions import timestamp_key, timestamp_matches
from app.adapters.embedding import space
from app.config import get_settings


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def access(db, user, course_id, *, manage=False):
    course = db.get(Course, course_id)
    if not course or course_id not in scope.course_ids(db, user):
        raise HTTPException(404, "课程不存在或没有权限")
    if manage and user.role not in {"teacher", "admin"}:
        raise HTTPException(403, "需要课程教师权限")
    return course


def own(db, user, edition_id):
    row = db.get(CourseEdition, edition_id)
    if not row:
        raise HTTPException(404, "课程版本不存在")
    access(db, user, row.course_id, manage=True)
    return row


def lock(db, course_id):
    # Serialize on both SQLite and PostgreSQL without changing curriculum content.
    db.execute(update(Course).where(Course.id == course_id).values(updated_at=Course.updated_at))


def legacy_snapshot(db, course_id):
    ids = scope.legacy_ids(db, [course_id])
    nodes = []
    parents = {e.source: e.target for e in db.scalars(select(GraphEdge).where(GraphEdge.kind == "PART_OF"))}
    for position, n in enumerate(db.scalars(select(GraphNode).where(GraphNode.id.in_(ids)).order_by(GraphNode.id))):
        if n.kind not in {"Chapter", "Section", "KnowledgePoint", "Skill", "ErrorPattern"}:
            continue
        parent = parents.get(n.id)
        if n.kind == "Chapter":
            parent = course_id
        if n.kind == "KnowledgePoint" and parent not in ids:
            parent = None
        nodes.append(
            dict(
                id=n.id,
                kind=n.kind,
                name=n.name,
                description=n.description,
                parent_id=parent,
                position=position,
                knowledge_type=n.knowledge_type,
                is_demo=n.is_demo,
                source=dict(kind="existing", reference_id=n.id, locator="原有 SQL 目录"),
            )
        )
    knowledge = {n["id"] for n in nodes if n["kind"] == "KnowledgePoint"}
    resources = []
    for kind, model in scope.RESOURCE_MODELS.items():
        query = (
            select(model).where(model.knowledge_id.in_(knowledge))
            if kind == "card"
            else select(model).where(model.course_id == course_id)
        )
        for obj in db.scalars(query):
            if kind in {"problem", "project"}:
                mapping = ProblemKnowledge if kind == "problem" else ProjectKnowledge
                column = mapping.problem_id if kind == "problem" else mapping.project_id
                tags = list(db.scalars(select(mapping.knowledge_id).where(column == obj.id)))
            else:
                tags = [obj.knowledge_id] if kind == "card" else obj.knowledge_ids
            if tags and set(tags) <= knowledge:
                resources.append(
                    dict(
                        kind=kind,
                        target_id=obj.id,
                        knowledge_ids=sorted(tags),
                        skill_ids=[
                            e.target
                            for e in db.scalars(select(GraphEdge).where(GraphEdge.source == obj.id))
                            if db.get(GraphNode, e.target).kind == "Skill"
                        ],
                        visibility="student" if kind != "document" or obj.published else "teacher",
                        source=dict(kind="existing", reference_id=obj.id, locator="原有 SQL 资源"),
                    )
                )
    relations = [
        dict(
            source=e.source,
            target=e.target,
            kind=e.kind,
            reason=e.description or "原有关系待复核",
            provenance=dict(kind="existing", reference_id=e.id, locator="原有 SQL 关系"),
        )
        for e in db.scalars(select(GraphEdge).where(GraphEdge.source.in_(ids), GraphEdge.target.in_(ids)))
        if e.kind in {"PREREQUISITE_OF", "SIMILAR_TO", "INDICATES_GAP_IN"}
    ]
    return Curriculum.model_validate(dict(nodes=nodes, resources=resources, relations=relations)).model_dump()


def existing_source_ids(db, course_id):
    ids = scope.legacy_ids(db, [course_id])
    valid = set(ids)
    valid.update(
        e.id for e in db.scalars(select(GraphEdge).where(GraphEdge.source.in_(ids), GraphEdge.target.in_(ids)))
    )
    for model in scope.RESOURCE_MODELS.values():
        if model != Resource:
            valid.update(db.scalars(select(model.id).where(model.course_id == course_id)))
    for edition in db.scalars(
        select(CourseEdition).where(CourseEdition.course_id == course_id, CourseEdition.status == "published")
    ):
        valid.update(n["source"].get("reference_id") for n in edition.payload["nodes"])
        valid.update(e["provenance"].get("reference_id") for e in edition.payload["relations"])
    return valid


def source_valid(db, course_id, source, existing_ids):
    if source.kind == "manual":
        if source.reference_id or not source.locator.strip():
            raise HTTPException(422, "人工来源请填写说明，不得冒用文档 ID")
    elif source.kind == "document":
        doc = db.get(CourseDocument, source.reference_id)
        if not doc or doc.course_id != course_id or (
            source.revision != doc.content_hash and not timestamp_matches(source.revision, doc.updated_at)
        ):
            raise HTTPException(409, "来源文档不存在、越界或版本已变化")
        chunks = list(db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == doc.id)))
        if not source.quote or not any(source.quote in c.content and c.locator == source.locator for c in chunks):
            raise HTTPException(422, "来源引文与实际文档位置不符")
        if source.chunk_id is not None and not any(
            c.id == source.chunk_id and c.locator == source.locator and source.char_start is not None
            and source.char_end == source.char_start + len(source.quote)
            and c.content[source.char_start:source.char_end] == source.quote for c in chunks
        ):
            raise HTTPException(422, "来源分块及字符位置不符")
    else:
        if not source.reference_id or source.reference_id not in existing_ids:
            raise HTTPException(422, "既有来源引用不存在或不属于课程")


def validate(db, row, *, publishing=True):
    data = parse_curriculum(row.payload)
    if data.extraction:
        if any(n.resolution == "pending" for n in data.extraction.nodes) or any(e.resolution == "pending" for e in data.extraction.relations):
            raise HTTPException(422, "请先核对并处理全部 AI 候选，再送审")
    nodes = {n.id: n for n in data.nodes}
    if len(nodes) != len(data.nodes) or row.course_id in nodes:
        raise HTTPException(422, "节点稳定 ID 重复或占用课程 ID")
    old = scope.node_ids(db, [row.course_id])
    old.update(
        n["id"]
        for e in db.scalars(
            select(CourseEdition).where(CourseEdition.course_id == row.course_id, CourseEdition.status == "published")
        )
        for n in e.payload["nodes"]
    )
    other = list(
        db.scalars(
            select(CourseEdition).where(CourseEdition.course_id != row.course_id, CourseEdition.status == "published")
        )
    )
    owned_elsewhere = {n["id"] for e in other for n in e.payload["nodes"]}
    source_ids = existing_source_ids(db, row.course_id)
    reserved_ids = set(db.scalars(select(Course.id)))
    for model in scope.RESOURCE_MODELS.values():
        reserved_ids.update(db.scalars(select(model.id)))
    existing_nodes = {n.id: n for n in db.scalars(select(GraphNode).where(GraphNode.id.in_(nodes)))}
    for n in data.nodes:
        source_valid(db, row.course_id, n.source, source_ids)
        existing = existing_nodes.get(n.id)
        if n.id in reserved_ids:
            raise HTTPException(409, "节点 ID 不能占用课程或资源稳定 ID")
        if n.id in owned_elsewhere or (existing and (n.id not in old or existing.kind != n.kind)):
            raise HTTPException(409, "稳定 ID 已被其他课程或其他节点类型占用")
        if n.kind in {"Chapter", "Section", "KnowledgePoint"}:
            parent_kind = (
                "Course"
                if n.parent_id == row.course_id
                else nodes.get(n.parent_id).kind
                if n.parent_id in nodes
                else None
            )
            allowed = {"Chapter": {"Course"}, "Section": {"Chapter"}, "KnowledgePoint": {"Chapter", "Section"}}[n.kind]
            if parent_kind not in allowed:
                raise HTTPException(422, "章须属于课程，节须属于章，知识点须属于章或节")
        elif n.parent_id is not None:
            raise HTTPException(422, "技能/错误模式不使用课程目录父子关系")
    edges, adjacency = set(), {}
    for e in data.relations:
        source_valid(db, row.course_id, e.provenance, source_ids)
        a, b = nodes.get(e.source), nodes.get(e.target)
        if not a or not b or a.id == b.id or a.kind not in EDGE_TYPES[e.kind][0] or b.kind not in EDGE_TYPES[e.kind][1]:
            raise HTTPException(422, "关系端点不存在、越课或类型不匹配")
        key = (e.source, e.target, e.kind)
        if key in edges:
            raise HTTPException(422, "候选关系重复")
        edges.add(key)
        if e.kind == "PREREQUISITE_OF":
            adjacency.setdefault(e.source, []).append(e.target)
    # A bounded large candidate must not overflow Python's recursion limit.
    indegree = dict.fromkeys(nodes, 0)
    for targets in adjacency.values():
        for target in targets:
            indegree[target] += 1
    ready = [k for k, degree in indegree.items() if degree == 0]
    count = 0
    while ready:
        current = ready.pop()
        count += 1
        for target in adjacency.get(current, []):
            indegree[target] -= 1
            if indegree[target] == 0:
                ready.append(target)
    if count != len(nodes):
        raise HTTPException(422, "必要先修不能形成环")
    knowledge = {n.id for n in data.nodes if n.kind == "KnowledgePoint"}
    if not knowledge or not any(n.kind == "Chapter" for n in data.nodes):
        raise HTTPException(422, "发布课程至少需要一个章和一个有归属的知识点")
    skills = {n.id for n in data.nodes if n.kind == "Skill"}
    facts, seen = [], set()
    for binding in data.resources:
        key = (binding.kind, binding.target_id)
        if (
            key in seen
            or len(set(binding.knowledge_ids)) != len(binding.knowledge_ids)
            or not set(binding.knowledge_ids) <= knowledge
            or not set(binding.skill_ids) <= skills
            or (binding.skill_ids and binding.kind not in {"problem", "project"})
        ):
            raise HTTPException(422, "资源关联重复或知识点不属于课程")
        seen.add(key)
        source_valid(db, row.course_id, binding.source, source_ids)
        model = scope.RESOURCE_MODELS[binding.kind]
        obj = db.scalar(select(model).where(model.id == binding.target_id).with_for_update())
        if not obj or (binding.kind != "card" and obj.course_id != row.course_id):
            raise HTTPException(422, "资源不存在或不属于课程")
        if binding.kind in {"problem", "project"}:
            model = ProblemKnowledge if binding.kind == "problem" else ProjectKnowledge
            column = model.problem_id if binding.kind == "problem" else model.project_id
            tags = set(db.scalars(select(model.knowledge_id).where(column == obj.id)))
            if tags != set(binding.knowledge_ids):
                raise HTTPException(422, "课程映射必须与题目/项目的真实知识映射一致")
        elif binding.kind == "card" and set(binding.knowledge_ids) != {obj.knowledge_id}:
            raise HTTPException(422, "知识卡归属不符")
        elif (
            binding.kind == "document"
            and binding.visibility == "student"
            and (not obj.published or obj.status != "indexed")
        ):
            raise HTTPException(422, "学生资料必须先建立索引并设置可见")
        if (
            binding.kind == "document"
            and binding.visibility == "student"
            and (
                obj.embedding_space != space(get_settings())
                or not db.scalar(
                    select(DocumentChunk.id)
                    .where(
                        DocumentChunk.document_id == obj.id,
                        DocumentChunk.vector.is_not(None),
                        DocumentChunk.content != "",
                    )
                    .limit(1)
                )
            )
        ):
            raise HTTPException(422, "课程资料缺少当前模型的有效分块索引")
        cases = (
            [
                (c.id, timestamp_key(c.updated_at))
                for c in db.scalars(select(TestCase).where(TestCase.problem_id == obj.id))
            ]
            if binding.kind == "problem"
            else []
        )
        if binding.kind == "problem" and not cases:
            raise HTTPException(422, "正式练习缺少测试用例")
        facts.append(dict(kind=binding.kind, id=obj.id, revision=timestamp_key(obj.updated_at), cases=cases))
    from app.lesson_contract import CurriculumV2
    from . import lesson_content

    if isinstance(data, CurriculumV2):
        if publishing:
            facts.extend(lesson_content.validate_lesson_publication(db, row, data))
        else:
            lesson_content.validate_lesson_references(db, row, data)
    return data, fingerprint(dict(payload=row.payload, resources=facts))


def create(db, user, course_id, request):
    access(db, user, course_id, manage=True)
    lock(db, course_id)
    head = scope.published(db, course_id)
    if request.expected_edition_id != (head.id if head else None):
        raise HTTPException(409, "已发布课程版本已变化，请刷新")
    from app.lesson_contract import CurriculumV2

    if request.curriculum is not None:
        current = parse_curriculum(head.payload) if head else None
        if isinstance(request.curriculum, CurriculumV2):
            if not isinstance(current, CurriculumV2):
                raise HTTPException(409, "小节内容只能通过内容提案采纳生成，不能直接新建为 v2")
            if request.curriculum.lessons != current.lessons:
                raise HTTPException(409, "小节正文必须使用专用保存接口，不能随新草稿改写")
            from . import lesson_content

            lesson_content.validate_removed_dependencies(current, request.curriculum)
        elif isinstance(current, CurriculumV2):
            raise HTTPException(409, "当前发布版包含小节内容，不能降级为 v1 草稿")
        payload = request.curriculum.model_dump()
    else:
        payload = deepcopy(head.payload) if head else legacy_snapshot(db, course_id)
    number = (db.scalar(select(func.max(CourseEdition.number)).where(CourseEdition.course_id == course_id)) or 0) + 1
    row = CourseEdition(
        course_id=course_id,
        number=number,
        author_id=user.id,
        base_id=head.id if head else None,
        payload=payload,
        origin=request.origin,
        status="draft",
        revision=0,
    )
    db.add(row)
    db.flush()
    if isinstance(payload.get("version"), str) and payload["version"] == "course-ontology.v2":
        from . import lesson_content

        lesson_content.validate_lesson_references(db, row, parse_curriculum(payload))
    db.commit()
    return public(db, row)


def change(db, user, row, request, action, *, commit=True):
    lock(db, row.course_id)
    db.refresh(row)
    if action == "publish" and row.status == "published":
        return public(db, row)  # Never re-activate an old publication.
    if row.revision != request.revision:
        raise HTTPException(409, "草稿版本已变化，请刷新")
    if action == "edit":
        if row.status != "draft":
            raise HTTPException(409, "仅草稿可以编辑；审核/历史版本请另建草稿")
        from app.lesson_contract import CurriculumV2

        current = parse_curriculum(row.payload)
        if isinstance(current, CurriculumV2):
            if not isinstance(request.curriculum, CurriculumV2):
                raise HTTPException(409, "含小节内容的草稿不能降级为 v1，请刷新客户端")
            if request.curriculum.lessons != current.lessons:
                raise HTTPException(409, "小节正文必须使用专用保存接口，不能在课程结构保存中改写")
            from . import lesson_content

            lesson_content.validate_removed_dependencies(current, request.curriculum)
        elif isinstance(request.curriculum, CurriculumV2):
            raise HTTPException(409, "小节内容只能通过内容提案采纳生成，不能手工升级为 v2")
        incoming = request.curriculum.model_dump()
        if row.payload.get("extraction") and incoming.get("extraction") != row.payload["extraction"]:
            raise HTTPException(409, "抽取审阅记录不能直接改写，请使用候选处理接口")
        row.payload = incoming
        if isinstance(request.curriculum, CurriculumV2):
            from . import lesson_content

            lesson_content.validate_lesson_references(db, row, request.curriculum)
    elif action == "submit":
        if row.status != "draft":
            raise HTTPException(409, "仅草稿可以送审")
        validate(db, row)
        row.status = "in_review"
    elif action == "review":
        if row.status != "in_review":
            raise HTTPException(409, "版本当前不待审核")
        if request.approved:
            _, row.reviewed_fingerprint = validate(db, row)
        db.add(
            CourseReview(
                edition_id=row.id,
                revision=row.revision,
                reviewer_id=user.id,
                approved=request.approved,
                reason=request.reason,
            )
        )
        row.status = "approved" if request.approved else "rejected"
    elif action == "publish":
        if row.status != "approved":
            raise HTTPException(409, "必须明确审核通过后发布")
        head = scope.published(db, row.course_id)
        if row.base_id != (head.id if head else None):
            raise HTTPException(409, "课程已发布其他版本，请重新编排审核")
        data, revision = validate(db, row)
        if revision != row.reviewed_fingerprint:
            raise HTTPException(409, "审核后资源发生变化，请重新建立草稿审核")
        apply_publication(db, row, data)
        row.status, row.published_at = "published", now()
        pointer = db.get(CoursePublication, row.course_id)
        if pointer:
            pointer.edition_id = row.id
        else:
            db.add(CoursePublication(course_id=row.course_id, edition_id=row.id))
    row.revision += 1
    if commit:
        db.commit()
    else:
        db.flush()
    return public(db, row)


def prepare_publication(db, user, row, request):
    """One explicit teacher review; keep submission and review in the same transaction."""
    from app.course_contract import ReviewInput, Transition

    lock(db, row.course_id)
    db.refresh(row)
    if row.revision != request.revision or row.status not in {"draft", "in_review"}:
        raise HTTPException(409, "课程状态已变化，请刷新后重新核对")
    if not request.reason.strip():
        raise HTTPException(422, "请填写审核意见")
    try:
        if row.status == "draft":
            change(db, user, row, Transition(revision=row.revision), "submit", commit=False)
        change(db, user, row, ReviewInput(revision=row.revision, approved=True, reason=request.reason),
               "review", commit=False)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return public(db, row)


def apply_publication(db, row, data):
    old_ids = scope.node_ids(db, [row.course_id])
    # Newly authored real resources already have TESTS/COVERS edges. Include
    # these validated course members when replacing the SQL graph projection.
    old_ids.update(n.id for n in data.nodes)
    old_ids.update(r.target_id for r in data.resources)
    # Retain nodes (learner FKs/history); replace only current course-owned graph relations.
    db.execute(delete(GraphEdge).where(GraphEdge.source.in_(old_ids), GraphEdge.target.in_(old_ids)))
    course = db.get(Course, row.course_id)
    if not db.get(GraphNode, course.id):
        db.add(
            GraphNode(
                id=course.id,
                kind="Course",
                name=course.title,
                description=course.description,
                source_type="teacher_reviewed",
                is_demo=False,
            )
        )
    nodes = {n.id: n for n in data.nodes}
    for n in data.nodes:
        obj = db.get(GraphNode, n.id)
        if not obj:
            obj = GraphNode(id=n.id, kind=n.kind)
            db.add(obj)
        parent = nodes.get(n.parent_id)
        chapter = parent if parent and parent.kind == "Chapter" else nodes.get(parent.parent_id) if parent else None
        obj.name, obj.description, obj.knowledge_type = n.name, n.description, n.knowledge_type
        obj.chapter = (chapter.name if chapter else n.name if n.kind == "Chapter" else "")[:80]
        obj.source_type, obj.is_demo = "general_c_demo" if n.is_demo else "teacher_reviewed", n.is_demo
    db.flush()
    for n in data.nodes:
        if n.parent_id:
            db.add(GraphEdge(source=n.id, target=n.parent_id, kind="PART_OF", description="教师审核的课程结构"))
    for e in data.relations:
        db.add(GraphEdge(source=e.source, target=e.target, kind=e.kind, description=e.reason))
    for r in data.resources:
        if r.kind == "document":
            # Only a reviewed publication can change a published course's
            # document-to-knowledge mapping. Content and visibility stay intact.
            db.get(CourseDocument, r.target_id).knowledge_ids = r.knowledge_ids
        if r.kind == "document" or r.visibility != "student":
            continue
        obj = db.get(scope.RESOURCE_MODELS[r.kind], r.target_id)
        kind, relation = {
            "problem": ("Problem", "TESTS"),
            "project": ("PracticeProject", "COVERS"),
            "card": ("LearningResource", "EXPLAINS"),
        }[r.kind]
        node = db.get(GraphNode, obj.id)
        if not node:
            node = GraphNode(
                id=obj.id,
                kind=kind,
                name=obj.title,
                description=obj.content if r.kind == "card" else obj.description,
                source_type=obj.source_type,
                is_demo=obj.is_demo,
            )
            db.add(node)
        db.flush()
        for kid in [*r.knowledge_ids, *r.skill_ids]:
            db.add(GraphEdge(source=obj.id, target=kid, kind=relation, description="已审核资源映射"))


def public(db, row):
    head = scope.published(db, row.course_id)
    return dict(
        id=row.id,
        course_id=row.course_id,
        number=row.number,
        revision=row.revision,
        status=row.status,
        origin=row.origin,
        base_id=row.base_id,
        current=head.id == row.id if head else False,
        curriculum=deepcopy(row.payload),
        published_at=row.published_at,
        reviews=[
            dict(reviewer_id=r.reviewer_id, approved=r.approved, reason=r.reason, revision=r.revision)
            for r in db.scalars(select(CourseReview).where(CourseReview.edition_id == row.id))
        ],
        source_body_id=row.source_body_id,
    )


def student_structure(db, user, course_id):
    course = access(db, user, course_id)
    edition = scope.published(db, course_id)
    if not edition:
        return dict(
            course_id=course.id,
            title=course.title,
            status="legacy_compatibility",
            edition_id=None,
            number=None,
            nodes=[],
            relations=[],
            resources=[],
            message="尚未发布经审核的课程结构；原有演示功能保留，不标记为正式课程。",
        )
    data = deepcopy(edition.payload)
    visible_docs = scope.resource_ids(db, user, "document", [course_id]) & set(
        db.scalars(
            select(CourseDocument.id).where(CourseDocument.course_id == course_id, CourseDocument.published.is_(True))
        )
    )
    documents = set(db.scalars(select(CourseDocument.id).where(CourseDocument.course_id == course_id)))

    def safe_source(src):
        if (
            src["kind"] in {"document", "existing"}
            and src.get("reference_id")
            and src["reference_id"] in documents
            and src["reference_id"] not in visible_docs
        ):
            return dict(kind="restricted", locator="教师审核来源（不向学生公开原件）")
        return src

    for n in data["nodes"]:
        n["source"] = safe_source(n["source"])
    for e in data["relations"]:
        e["provenance"] = safe_source(e["provenance"])
    resources = []
    for r in data["resources"]:
        if r["visibility"] != "student":
            continue
        obj = db.get(scope.RESOURCE_MODELS[r["kind"]], r["target_id"])
        available = bool(obj)
        if r["kind"] == "document":
            available = available and obj.published and obj.status == "indexed"
        resources.append(
            {
                **r,
                "source": safe_source(r["source"]),
                "available": bool(available),
                "title": (obj.filename if r["kind"] == "document" else obj.title) if obj else "资源已不可用",
                **({"content": obj.content} if r["kind"] == "card" and obj else {}),
            }
        )
    return dict(
        course_id=course.id,
        title=course.title,
        status="published",
        edition_id=edition.id,
        number=edition.number,
        nodes=data["nodes"],
        relations=data["relations"],
        resources=resources,
        message="已发布的课程结构；历史学习与评测记录保持。",
    )
