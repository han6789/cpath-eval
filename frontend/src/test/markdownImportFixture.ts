/** test_mock: deterministic HTTP fixtures, never learning-effect or Judge0 evidence. */
import type { CourseEdition, CurriculumNode } from "../curriculumTypes";
import { readLessons, type Lesson } from "../lessonTypes";
import type { MarkdownImportPreview, MarkdownImportRequest } from "../lectureMarkdownImportTypes";

export const testMockMarkdown = "# 新章\n## 新节\n### 节内标题\n正文 <img src=x onerror=alert(1)>\n~~~c\nint x = 1;\n~~~";
const base = { description: "test_mock", position: 0, knowledge_type: "概念" as const, is_demo: false, source: { kind: "manual" as const, locator: "test_mock 教师来源" } };
export function testMockImportEdition(): CourseEdition {
  const lesson: Lesson = { version: "lesson-content.v1", authoring_mode: "teacher", section_id: "old-section", content_revision: 1,
    active_generation_id: null, title: "既有正文", knowledge_ids: ["k"], relation_refs: [], citations: [],
    blocks: [{ id: "old-block", type: "explanation", body: { text: "test_mock 既有讲解", origin: "teacher", citation_ids: [], note: "原始来源" } }],
    resource_links: [{ kind: "problem", target_id: "problem" }], resource_gaps: [], generations: [], last_edit: null };
  return { id: "v9", course_id: "c", number: 9, revision: 3, status: "draft", origin: "teacher", current: false, base_id: "v8", reviews: [],
    curriculum: { version: "course-ontology.v2", extraction: null, nodes: [
      { ...base, id: "old-chapter", kind: "Chapter", parent_id: "c", name: "既有章" },
      { ...base, id: "old-section", kind: "Section", parent_id: "old-chapter", name: "既有节" },
      { ...base, id: "k", kind: "KnowledgePoint", parent_id: "old-section", name: "test_mock 真实知识点" },
    ], relations: [], resources: [{ kind: "problem", target_id: "problem", knowledge_ids: ["k"], visibility: "student", source: base.source }], lessons: [lesson] } };
}
export function testMockImportRequest(): MarkdownImportRequest {
  return { revision: 3, markdown: testMockMarkdown, source_note: "教师提供的 Markdown 讲义", reason: "教师核对并导入 Markdown 讲义", chapter_mappings: [], section_knowledge: [{ line: 2, knowledge_ids: ["k"] }] };
}
export function testMockImportPreview(request: MarkdownImportRequest): MarkdownImportPreview {
  const lines = request.markdown.replace(/\r\n?/g, "\n").split("\n");
  const knowledge = request.section_knowledge.find(row => row.line === 2)?.knowledge_ids ?? [], target = request.chapter_mappings.find(row => row.line === 1)?.target_chapter_id ?? null;
  const text = lines.slice(2).join("\n"), issues: MarkdownImportPreview["issues"] = [];
  if (!knowledge.length) issues.push({ code: "missing_knowledge", message: "请为本节明确选择1至10个本版知识点", line: 2, end_line: 2 });
  if (!text.trim()) issues.push({ code: "empty_section", message: "小节正文为空，请补写正文后导入", line: 2, end_line: lines.length });
  const blocks: MarkdownImportPreview["chapters"][number]["sections"][number]["blocks"] = text.trim() ? [{ id: "md-block-test", type: "explanation", body: { text, origin: "teacher", citation_ids: [], note: request.source_note }, start_line: 3, end_line: lines.length }] : [];
  return { version: "markdown-import.v1", edition_id: "v9", revision: request.revision, fingerprint: "a".repeat(64), source_note: request.source_note, reason: request.reason,
    can_apply: !issues.length, issues, counts: { chapters: 1, sections: 1, blocks: blocks.length, new_nodes: target ? 1 : 2 },
    chapters: [{ line: 1, end_line: lines.length, title: lines[0].slice(2), id: target ?? "md-chapter-test", target_chapter_id: target, is_new: !target,
      sections: [{ line: 2, end_line: lines.length, title: lines[1].slice(3), id: "md-section-test", knowledge_ids: knowledge, blocks }] }] };
}
export function testMockImportApplied(before: CourseEdition, preview: MarkdownImportPreview) {
  const added: CurriculumNode[] = preview.chapters.flatMap(ch => [
    ...(ch.is_new ? [{ ...base, id: ch.id, name: ch.title, kind: "Chapter" as const, parent_id: before.course_id }] : []),
    ...ch.sections.map(s => ({ ...base, id: s.id, name: s.title, kind: "Section" as const, parent_id: ch.id })),
  ]);
  const lessons: Lesson[] = preview.chapters.flatMap(ch => ch.sections.map(s => ({ version: "lesson-content.v1", authoring_mode: "teacher", section_id: s.id, content_revision: 1,
    active_generation_id: null, title: s.title, knowledge_ids: s.knowledge_ids, relation_refs: [], citations: [],
    blocks: s.blocks.map(({ start_line: _start, end_line: _end, ...block }) => block), resource_links: [], resource_gaps: [], generations: [],
    last_edit: { actor_id: "test_mock_teacher", at: "2026-11-29T10:00:00Z", reason: preview.reason, edition_revision: before.revision + 1 } })));
  const edition: CourseEdition = { ...structuredClone(before), revision: before.revision + 1, curriculum: { ...structuredClone(before.curriculum), version: "course-ontology.v2", nodes: [...structuredClone(before.curriculum.nodes), ...added], lessons: [...structuredClone(readLessons(before.curriculum)), ...lessons] } };
  return { edition, import: { fingerprint: preview.fingerprint, counts: preview.counts, chapter_ids: [...new Set(preview.chapters.map(ch => ch.id))], section_ids: preview.chapters.flatMap(ch => ch.sections.map(s => s.id)) } };
}
