/** test_mock: bounded working-draft fixtures; no service or student evidence. */
import type { CourseEdition } from "../curriculumTypes";
import { readLessons, toWriteContent, type Lesson, type LessonWriteContent } from "../lessonTypes";
import type { LessonWorkingDraft, WorkingScope, WorkingSnapshot } from "../lessonWorkingDraftTypes";

export const workingScope: WorkingScope = { author_id: "test_mock_teacher", course_id: "test_mock_c", edition_id: "test_mock_v", section_id: "test_mock_s" };
export function workingEdition(): CourseEdition {
  const base = { description: "test_mock", position: 0, knowledge_type: "概念" as const, is_demo: true, source: { kind: "manual" as const, locator: "test_mock" } };
  const lesson: Lesson = { version: "lesson-content.v1", section_id: workingScope.section_id, content_revision: 2, active_generation_id: null,
    title: "test_mock 当前正文", knowledge_ids: ["test_mock_k"], relation_refs: [], citations: [],
    blocks: [{ id: "test_mock_b", type: "explanation", body: { text: "test_mock 服务器原讲解", origin: "teacher", citation_ids: [], note: "" } }],
    resource_links: [], resource_gaps: [], generations: [], last_edit: null };
  return { id: workingScope.edition_id, course_id: workingScope.course_id, number: 2, revision: 3, status: "draft", origin: "teacher", current: false, base_id: null, reviews: [],
    curriculum: { version: "course-ontology.v2", nodes: [
      { ...base, id: "test_mock_ch", kind: "Chapter", parent_id: workingScope.course_id, name: "test_mock 章" },
      { ...base, id: workingScope.section_id, kind: "Section", parent_id: "test_mock_ch", name: "test_mock 节" },
      { ...base, id: "test_mock_k", kind: "KnowledgePoint", parent_id: workingScope.section_id, name: "test_mock 知识" },
      { ...base, id: "test_mock_s2", kind: "Section", parent_id: "test_mock_ch", name: "test_mock 第二节" },
    ], relations: [], resources: [], lessons: [lesson] } };
}
export function workingSnapshot(title = "test_mock 私人工作稿", text = "test_mock 尚未应用的讲解"): WorkingSnapshot {
  const content: LessonWriteContent = toWriteContent(readLessons(workingEdition().curriculum)[0]);
  content.title = title;
  content.blocks = [{ id: "test_mock_b", type: "explanation", body: { text, origin: "teacher", citation_ids: [], note: "test_mock 私人备注" } }];
  return { base_edition_revision: 3, base_content_revision: 2, editor_state: { version: "lesson-working-draft.v1", content, reason: "test_mock 保存说明" } };
}
export function workingEnvelope(snapshot: WorkingSnapshot | null = null, revision = 0, scope = workingScope): LessonWorkingDraft {
  return { scope, revision, draft: snapshot ? { ...structuredClone(snapshot), updated_at: "2026-11-29T10:00:00Z" } : null,
    current: { edition_revision: 3, content_revision: 2, edition_status: "draft", section_exists: true }, stale_reasons: [] };
}
