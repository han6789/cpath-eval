"""Bounded Markdown preview and one-transaction append to a teacher draft.

Headings and fenced code are parsed locally. No model, execution, resource
creation, publication, or private working-draft mutation occurs in this module.
"""

import re
import unicodedata
from collections import Counter

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select

from app.course_contract import CurriculumNode, SourceRef, parse_curriculum
from app.lesson_contract import ExplanationBlock, LessonContentWrite
from app.markdown_import_contract import ApplyMarkdownImport, PreviewMarkdownImport
from app.models import Course, GraphNode
from . import course_scope, curriculum, lesson_content

VERSION = "markdown-import.v1"
MAX_SECTIONS = 100
MAX_BLOCK_CHARACTERS = 6000
MAX_BLOCKS = 18
_HEADING = re.compile(r"^ {0,3}(#{1,6})(?:[ \t]+(.*)|[ \t]*)$")
_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")


def _issue(issues, code, message, line=1, end_line=None):
    issues.append(dict(code=code, message=message, line=line, end_line=end_line or line))


def _open_fence(line):
    match = _FENCE.match(line)
    if not match or (match[1][0] == "`" and "`" in match[2]):
        return None
    return match[1][0], len(match[1])


def _close_fence(line, fence):
    return bool(re.fullmatch(r" {0,3}" + re.escape(fence[0]) + "{" + str(fence[1]) + r",}[ \t]*", line))


def _name(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def _parse(markdown, issues):
    lines = markdown.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    chapters, current, section, fence = [], None, None, None
    fence_line, outside, sections = 0, [], 0
    for number, line in enumerate(lines, 1):
        if fence:
            if _close_fence(line, fence):
                fence = None
            if section is None and line.strip():
                outside.append(number)
            continue
        opened = _open_fence(line)
        if opened:
            fence, fence_line = opened, number
            if section is None:
                outside.append(number)
            continue
        match = _HEADING.match(line)
        level = len(match[1]) if match else 0
        if level not in {1, 2}:
            if section is None and line.strip():
                outside.append(number)
            continue
        title = re.sub(r"[ \t]+#+[ \t]*$", "", match[2] or "").strip()
        if section:
            section["end_line"] = number - 1
        if level == 1:
            if current:
                current["end_line"] = number - 1
            current = dict(line=number, end_line=len(lines), title=title, sections=[])
            chapters.append(current)
            section = None
            if len(chapters) > MAX_SECTIONS:
                _issue(issues, "too_many_chapters", "最多导入100章；请分批导入，此次未生成可应用预览", number)
                return [], lines
        else:
            sections += 1
            if sections > MAX_SECTIONS:
                _issue(issues, "too_many_sections", "最多导入100节；请分批导入，此次未生成可应用预览", number)
                return [], lines
            if current is None:
                _issue(issues, "missing_chapter", "小节前须有 # 章标题", number)
                section = None
            else:
                section = dict(line=number, end_line=len(lines), title=title)
                current["sections"].append(section)
        if not title or len(title) > 200:
            _issue(issues, "invalid_title", "章、节标题须为1至200字符", number)
    if fence:
        _issue(issues, "unclosed_fence", "代码围栏尚未闭合；请补齐后预览", fence_line, len(lines))
    if outside:
        _issue(issues, "unassigned_text", "正文须归入 ## 小节；请为前言添加章、节标题，原文不会自动舍弃", outside[0], outside[-1])
    if not chapters:
        _issue(issues, "missing_structure", "请使用 # 章标题和 ## 小节标题组织讲义")
    for chapter in chapters:
        if not chapter["sections"]:
            _issue(issues, "empty_chapter", "章内至少需要一个 ## 小节", chapter["line"], chapter["end_line"])
    return chapters, lines


def _blocks(lines, section, seed, source_note, issues):
    start, end = section["line"] + 1, section["end_line"]
    body_lines = lines[start - 1:end]
    if not "\n".join(body_lines).strip():
        _issue(issues, "empty_section", "小节正文为空，请补写正文后导入", section["line"], end)
        return []
    units, fence, first = [], None, start
    for number in range(start, end + 1):
        line = lines[number - 1]
        if fence:
            if _close_fence(line, fence):
                fence = None
        else:
            fence = _open_fence(line)
        if (not line.strip() and fence is None) or number == end:
            text = "\n".join(lines[first - 1:number]) + ("\n" if number < end else "")
            units.append((first, number, text))
            first = number + 1
    chunks = []
    for first, last, text in units:
        if len(text) > MAX_BLOCK_CHARACTERS:
            _issue(issues, "block_too_large", "单段或代码围栏超过6000字符；请在围栏外以空行分段，或拆分过长围栏", first, last)
            return []
        if chunks and len(chunks[-1][2]) + len(text) <= MAX_BLOCK_CHARACTERS:
            chunks[-1] = (chunks[-1][0], last, chunks[-1][2] + text)
        else:
            chunks.append((first, last, text))
    if len(chunks) > MAX_BLOCKS:
        _issue(issues, "too_many_blocks", "单节拆分后超过18个正文块，请拆成更多小节", section["line"], end)
        return []
    return [dict(id=lesson_content._stable("md-block-", seed, section["line"], index),
                 type="explanation", body=dict(text=text, origin="teacher", citation_ids=[], note=source_note),
                 start_line=first, end_line=last)
            for index, (first, last, text) in enumerate(chunks)]


def _line_options(items, expected, issues, label):
    values = {}
    for item in items:
        if item.line not in expected:
            _issue(issues, "unknown_" + label + "_line", "配置行不是本次导入的对应标题，请重新选择", item.line)
        elif item.line in values:
            _issue(issues, "duplicate_" + label + "_line", "同一标题行的配置不得重复", item.line)
        else:
            values[item.line] = item
    return values


def _candidate(row, user, data, preview):
    payload = data.model_dump()
    payload.update(version="course-ontology.v2")
    payload.setdefault("lessons", [])
    positions = {}
    for node in data.nodes:
        positions[node.parent_id] = max(positions.get(node.parent_id, -1), node.position)

    def append_node(identifier, kind, title, parent, first, last):
        positions[parent] = positions.get(parent, -1) + 1
        payload["nodes"].append(CurriculumNode(
            id=identifier, kind=kind, name=title, parent_id=parent, position=positions[parent],
            source=SourceRef(kind="manual", locator=f"{preview['source_note']}（Markdown 第{first}-{last}行）"),
        ).model_dump())

    for chapter in preview["chapters"]:
        if chapter["is_new"]:
            append_node(chapter["id"], "Chapter", chapter["title"], row.course_id, chapter["line"], chapter["end_line"])
        for section in chapter["sections"]:
            append_node(section["id"], "Section", section["title"], chapter["id"], section["line"], section["end_line"])
            content = LessonContentWrite(
                title=section["title"], knowledge_ids=section["knowledge_ids"], relation_refs=[], citations=[],
                blocks=[ExplanationBlock(**{k: block[k] for k in ["id", "type", "body"]}) for block in section["blocks"]],
                resource_links=[],
            )
            lesson = lesson_content.build_teacher_lesson(
                user.id, section["id"], content, preview["reason"], row.revision + 1,
                lesson_content.compute_gaps(data, []),
            )
            payload["lessons"].append(lesson.model_dump())
    return lesson_content._build_v2(payload)


def _preview(db, user, row, request):
    data = parse_curriculum(row.payload)
    values = request.model_dump(exclude={"fingerprint"})
    seed = curriculum.fingerprint(dict(version=VERSION, edition_id=row.id, request=values, payload=row.payload))
    issues = []
    for field in ["markdown", "source_note", "reason"]:
        text = values[field]
        if any(ord(char) < 32 and char not in "\t\n\r" or 127 <= ord(char) <= 159 for char in text):
            _issue(issues, "unsafe_text", "输入含不允许的控制字符，请移除后预览")
        if any(tag in text.casefold() for tag in ["<script", "</script", "<iframe"]):
            _issue(issues, "unsafe_text", "输入含不接受的脚本或iframe，请改为安全的讲义文本")
    chapters, lines = _parse(request.markdown, issues)
    chapter_lines = {chapter["line"] for chapter in chapters}
    section_lines = {section["line"] for chapter in chapters for section in chapter["sections"]}
    mappings = _line_options(request.chapter_mappings, chapter_lines, issues, "chapter")
    choices = _line_options(request.section_knowledge, section_lines, issues, "knowledge")
    chapter_ids = {node.id for node in data.nodes if node.kind == "Chapter"}
    knowledge_ids = {node.id for node in data.nodes if node.kind == "KnowledgePoint"}
    names = {(node.parent_id, _name(node.name)) for node in data.nodes if node.kind in {"Chapter", "Section"}}
    new_ids = []
    for chapter in chapters:
        mapping = mappings.get(chapter["line"])
        target = mapping.target_chapter_id if mapping else None
        chapter.update(id=target or lesson_content._stable("md-chapter-", seed, chapter["line"]),
                       target_chapter_id=target, is_new=target is None)
        if target and target not in chapter_ids:
            _issue(issues, "invalid_chapter_target", "只能显式映射到本版真实章，不能使用其他类型或其他课程的ID", chapter["line"])
        if target is None:
            key = (row.course_id, _name(chapter["title"]))
            if key in names:
                _issue(issues, "duplicate_chapter_name", "章名与现有或导入章重复；请改源标题或显式映射到已有章", chapter["line"])
            names.add(key)
            new_ids.append(chapter["id"])
        for section in chapter["sections"]:
            section["id"] = lesson_content._stable("md-section-", seed, section["line"])
            new_ids.append(section["id"])
            key = (chapter["id"], _name(section["title"]))
            if key in names:
                _issue(issues, "duplicate_section_name", "同一章下的小节名重复；请修改源标题，导入不会覆盖现有正文", section["line"])
            names.add(key)
            choice = choices.get(section["line"])
            selected = choice.knowledge_ids if choice else []
            section["knowledge_ids"] = selected
            if not selected:
                _issue(issues, "missing_knowledge", "请为本节明确选择1至10个本版知识点；没有知识点时先回目录创建", section["line"])
            elif len(set(selected)) != len(selected) or not set(selected) <= knowledge_ids:
                _issue(issues, "invalid_knowledge", "知识点不得重复，且必须真实存在于本版课程", section["line"])
            section["blocks"] = _blocks(lines, section, seed, request.source_note, issues)
    existing = {node.id for node in data.nodes}
    collision = existing & set(new_ids)
    collision.update(identifier for identifier, count in Counter(new_ids).items() if count > 1)
    if new_ids:
        collision.update(db.scalars(select(GraphNode.id).where(GraphNode.id.in_(new_ids))))
        collision.update(db.scalars(select(Course.id).where(Course.id.in_(new_ids))))
        for model in course_scope.RESOURCE_MODELS.values():
            collision.update(db.scalars(select(model.id).where(model.id.in_(new_ids))))
    if collision:
        _issue(issues, "id_collision", "导入稳定ID已被目录或资源占用；请刷新并重新预览")
    counts = dict(chapters=len(chapters), sections=sum(len(c["sections"]) for c in chapters),
                  blocks=sum(len(s["blocks"]) for c in chapters for s in c["sections"]), new_nodes=len(new_ids))
    preview = dict(version=VERSION, edition_id=row.id, revision=row.revision, fingerprint=seed,
                   source_note=request.source_note, reason=request.reason, chapters=chapters,
                   counts=counts, issues=issues, can_apply=False)
    if not issues:
        try:
            result = _candidate(row, user, data, preview)
            lesson_content.validate_lesson_references(db, row, result)
        except (HTTPException, ValidationError):
            _issue(issues, "invalid_content", "导入后正文、引用、节点或整版容量不满足现有约束；请精简讲义或先修复草稿")
    preview["can_apply"] = not issues
    return preview


def _state(db, user, edition_id, revision, *, locking):
    row = curriculum.own(db, user, edition_id)
    if locking:
        curriculum.lock(db, row.course_id)
    db.refresh(row)
    if row.status != "draft" or row.revision != revision:
        raise HTTPException(409, "课程草稿已变化或不可编辑；请保留原文并刷新后重新预览")
    return row


def preview(db, user, edition_id, request: PreviewMarkdownImport):
    row = _state(db, user, edition_id, request.revision, locking=False)
    return _preview(db, user, row, request)


def apply(db, user, edition_id, request: ApplyMarkdownImport):
    row = _state(db, user, edition_id, request.revision, locking=True)
    result = _preview(db, user, row, request)
    if result["fingerprint"] != request.fingerprint:
        raise HTTPException(409, "原文、配置或草稿已变化；请保留输入并重新预览")
    if not result["can_apply"]:
        raise HTTPException(422, dict(message="请处理预览问题后重新导入；未写入任何内容", issues=result["issues"]))
    candidate = _candidate(row, user, parse_curriculum(row.payload), result)
    lesson_content.validate_lesson_references(db, row, candidate)
    row.payload = candidate.model_dump()
    row.revision += 1
    # Capture this transaction's receipt before commit releases the course lock.
    # A later editor's changes must never be acknowledged as this import.
    edition = curriculum.public(db, row)
    db.commit()
    return {"edition": edition, "import": dict(
        fingerprint=result["fingerprint"], counts=result["counts"],
        chapter_ids=list(dict.fromkeys(chapter["id"] for chapter in result["chapters"])),
        section_ids=[section["id"] for chapter in result["chapters"] for section in chapter["sections"]],
    )}
