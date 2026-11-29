import type { CourseEdition } from "./curriculumTypes";
import { readLessons, type AttributedText } from "./lessonTypes";

export type MarkdownImportRequest = {
  revision: number;
  markdown: string;
  source_note: string;
  reason: string;
  chapter_mappings: { line: number; target_chapter_id: string }[];
  section_knowledge: { line: number; knowledge_ids: string[] }[];
};
export type MarkdownImportBlock = {
  id: string; type: "explanation"; body: AttributedText; start_line: number; end_line: number;
};
export type MarkdownImportSection = {
  line: number; end_line: number; id: string; title: string; knowledge_ids: string[]; blocks: MarkdownImportBlock[];
};
export type MarkdownImportCounts = { chapters: number; sections: number; blocks: number; new_nodes: number };
export type MarkdownImportPreview = {
  version: "markdown-import.v1"; edition_id: string; revision: number; fingerprint: string; can_apply: boolean;
  chapters: {
    line: number; end_line: number; id: string; title: string; target_chapter_id: string | null;
    is_new: boolean; sections: MarkdownImportSection[];
  }[];
  issues: { code: string; message: string; line: number; end_line: number }[];
  counts: MarkdownImportCounts; source_note: string; reason: string;
};

const invalid = () => { throw new Error("导入响应与当前讲义或课程不匹配，请保留输入并重新核对。"); };
function ensure(value: unknown): asserts value { if (!value) invalid(); }
const object = (value: unknown): Record<string, unknown> => {
  ensure(value !== null && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
};
const array = (value: unknown): unknown[] => { ensure(Array.isArray(value)); return value; };
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(value);
const integer = (value: unknown, min: number, max: number): value is number => Number.isInteger(value) && Number(value) >= min && Number(value) <= max;
const string = (value: unknown): value is string => typeof value === "string";
const fingerprint = (value: unknown) => string(value) && /^[a-f0-9]{64}$/.test(value);
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b));
    return "{" + entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",") + "}";
  }
  return JSON.stringify(value) ?? "undefined";
}
const equal = (left: unknown, right: unknown) => canonical(left) === canonical(right);
const range = (row: Record<string, unknown>, max: number) => {
  ensure(integer(row.line, 1, max) && integer(row.end_line, row.line, max));
};

/** Runtime boundary: even a successful HTTP response must match the exact read-only request. */
export function readMarkdownImportPreview(value: unknown, edition: CourseEdition, request: MarkdownImportRequest): MarkdownImportPreview {
  const data = object(value), lines = request.markdown.replace(/\r\n?/g, "\n").split("\n");
  ensure(data.version === "markdown-import.v1" && data.edition_id === edition.id && data.revision === request.revision);
  ensure(fingerprint(data.fingerprint) && typeof data.can_apply === "boolean" && data.source_note === request.source_note && data.reason === request.reason);
  const chapters = array(data.chapters), issues = array(data.issues), counts = object(data.counts);
  ensure(chapters.length <= 100 && issues.length <= 10000);
  const nodeIds = new Set(edition.curriculum.nodes.map(n => n.id));
  const chapterIds = new Set(edition.curriculum.nodes.filter(n => n.kind === "Chapter").map(n => n.id));
  const knowledgeIds = new Set(edition.curriculum.nodes.filter(n => n.kind === "KnowledgePoint").map(n => n.id));
  const newIds = new Set<string>(), headingLines = new Set<number>(), blockIds = new Set<string>();
  let sections = 0, blocks = 0, newNodes = 0, previousChapterEnd = 0;
  for (const value of chapters) {
    const chapter = object(value); range(chapter, lines.length);
    ensure(id(chapter.id) && string(chapter.title) && typeof chapter.is_new === "boolean");
    ensure(chapter.title === headingTitle(lines[Number(chapter.line) - 1], 1));
    ensure(Number(chapter.line) > previousChapterEnd); previousChapterEnd = Number(chapter.end_line);
    ensure(!headingLines.has(Number(chapter.line))); headingLines.add(Number(chapter.line));
    const expectedTarget = request.chapter_mappings.find(m => m.line === chapter.line)?.target_chapter_id ?? null;
    ensure(chapter.target_chapter_id === expectedTarget && chapter.is_new === (expectedTarget === null));
    if (expectedTarget) ensure(chapter.id === expectedTarget && chapterIds.has(expectedTarget));
    else { ensure(!nodeIds.has(chapter.id) && !newIds.has(chapter.id)); newIds.add(chapter.id); newNodes++; }
    const children = array(chapter.sections); ensure(children.length <= 100);
    let previousSectionEnd = Number(chapter.line);
    for (const value of children) {
      const section = object(value); range(section, Number(chapter.end_line)); sections++; newNodes++;
      ensure(id(section.id) && !nodeIds.has(section.id) && !newIds.has(section.id) && string(section.title));
      ensure(section.title === headingTitle(lines[Number(section.line) - 1], 2));
      newIds.add(section.id);
      ensure(Number(section.line) > previousSectionEnd); previousSectionEnd = Number(section.end_line);
      ensure(!headingLines.has(Number(section.line))); headingLines.add(Number(section.line));
      const selected = array(section.knowledge_ids);
      ensure(selected.every(id) && selected.length <= 10 && new Set(selected).size === selected.length);
      ensure(equal(selected, request.section_knowledge.find(s => s.line === section.line)?.knowledge_ids ?? []));
      const content = array(section.blocks); ensure(content.length <= 18); blocks += content.length;
      let previousBlockEnd = Number(section.line);
      for (const value of content) {
        const block = object(value), body = object(block.body);
        ensure(id(block.id) && !blockIds.has(block.id)); blockIds.add(block.id);
        ensure(block.type === "explanation" && body.origin === "teacher" && string(body.text) && Array.from(body.text).length <= 6000);
        ensure(equal(body.citation_ids, []) && body.note === request.source_note);
        ensure(integer(block.start_line, previousBlockEnd + 1, Number(section.end_line)) && integer(block.end_line, block.start_line, Number(section.end_line)));
        ensure(block.start_line === previousBlockEnd + 1);
        ensure(body.text === lines.slice(Number(block.start_line) - 1, Number(block.end_line)).join("\n") + (Number(block.end_line) < Number(section.end_line) ? "\n" : ""));
        previousBlockEnd = Number(block.end_line);
      }
      if (content.length) ensure(previousBlockEnd === section.end_line);
      if (data.can_apply) ensure(selected.length >= 1 && selected.every(k => knowledgeIds.has(String(k))) && content.length > 0 && section.title.trim().length > 0 && Array.from(section.title).length <= 200);
    }
    if (data.can_apply) ensure(children.length > 0 && chapter.title.trim().length > 0 && Array.from(chapter.title).length <= 200);
  }
  ensure(sections <= 100 && equal(counts, { chapters: chapters.length, sections, blocks, new_nodes: newNodes }));
  for (const value of issues) {
    const issue = object(value); range(issue, lines.length);
    ensure(string(issue.code) && string(issue.message) && issue.message.length <= 3000);
  }
  ensure(data.can_apply === (issues.length === 0) && (!data.can_apply || sections > 0));
  return data as MarkdownImportPreview;
}

function headingTitle(line: string, level: 1 | 2): string {
  const match = line?.match(new RegExp(`^ {0,3}#{${level}}(?:[ \\t]+(.*)|[ \\t]*)$`));
  ensure(match); return (match[1] ?? "").replace(/[ \t]+#+[ \t]*$/, "").trim();
}

/** Import is append-only. Refuse to install a foreign, partial, or destructive write response. */
export function readMarkdownImportApply(value: unknown, before: CourseEdition, preview: MarkdownImportPreview): { edition: CourseEdition; sectionIds: string[] } {
  const result = object(value), edition = object(result.edition), meta = object(result.import);
  ensure(edition.id === before.id && edition.course_id === before.course_id && edition.revision === before.revision + 1 && edition.status === "draft");
  const { revision: _oldRevision, curriculum: _oldCurriculum, ...oldMeta } = before;
  const { revision: _newRevision, curriculum: _newCurriculum, ...newMeta } = edition;
  ensure(equal(oldMeta, newMeta));
  const sectionIds = preview.chapters.flatMap(c => c.sections.map(s => s.id));
  ensure(meta.fingerprint === preview.fingerprint && equal(meta.counts, preview.counts));
  ensure(equal(meta.chapter_ids, [...new Set(preview.chapters.map(c => c.id))]) && equal(meta.section_ids, sectionIds));
  const curriculum = object(edition.curriculum), nodes = array(curriculum.nodes), lessons = array(curriculum.lessons);
  ensure(curriculum.version === "course-ontology.v2");
  const beforeNodes = before.curriculum.nodes, beforeLessons = readLessons(before.curriculum);
  ensure(nodes.length === beforeNodes.length + preview.counts.new_nodes && equal(nodes.slice(0, beforeNodes.length), beforeNodes));
  ensure(lessons.length === beforeLessons.length + sectionIds.length && equal(lessons.slice(0, beforeLessons.length), beforeLessons));
  ensure(equal(curriculum.relations, before.curriculum.relations) && equal(curriculum.resources, before.curriculum.resources) && equal(curriculum.extraction, before.curriculum.extraction));
  const expectedNodes = preview.chapters.flatMap(c => [
    ...(c.is_new ? [{ id: c.id, kind: "Chapter", parent: before.course_id, title: c.title }] : []),
    ...c.sections.map(s => ({ id: s.id, kind: "Section", parent: c.id, title: s.title })),
  ]);
  expectedNodes.forEach((expected, index) => {
    const node = object(nodes[beforeNodes.length + index]), source = object(node.source);
    ensure(node.id === expected.id && node.kind === expected.kind && node.parent_id === expected.parent && node.name === expected.title);
    ensure(string(node.description) && integer(node.position, 0, 1000000) && ["概念", "操作", "策略"].includes(String(node.knowledge_type)) && typeof node.is_demo === "boolean");
    ensure(source.kind === "manual" && string(source.locator));
  });
  preview.chapters.flatMap(c => c.sections).forEach((section, index) => {
    const lesson = object(lessons[beforeLessons.length + index]);
    ensure(lesson.version === "lesson-content.v1" && lesson.section_id === section.id && lesson.content_revision === 1 && lesson.authoring_mode === "teacher" && lesson.active_generation_id === null && lesson.title === section.title);
    ensure(equal(lesson.knowledge_ids, section.knowledge_ids) && equal(lesson.blocks, section.blocks.map(({ start_line: _start, end_line: _end, ...block }) => block)));
    for (const key of ["relation_refs", "citations", "resource_links", "generations"]) ensure(equal(lesson[key], []));
    ensure(Array.isArray(lesson.resource_gaps));
    const edit = object(lesson.last_edit); ensure(id(edit.actor_id) && string(edit.at) && edit.reason === preview.reason && edit.edition_revision === edition.revision);
  });
  return { edition: edition as CourseEdition, sectionIds };
}
