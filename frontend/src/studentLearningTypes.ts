// I4 学生课程学习中心读类型（docs/ARCHITECTURE.md §3/§6）。
// StudentLesson 是独立的学生读投影：check 无 teacher_notes，且无 generations/last_edit。
import type { CurriculumNode, CurriculumRelation, CurriculumResource, CurriculumSource } from "./curriculumTypes";
import type { AttributedText, LessonGap, VisualizationBlock } from "./lessonTypes";

export type CourseSummary = { id: string; title: string; description: string };

export type CourseStructure = {
  course_id: string;
  title: string;
  status: "published" | "legacy_compatibility";
  edition_id: string | null;
  number: number | null;
  nodes: CurriculumNode[];
  relations: CurriculumRelation[];
  message: string;
  resources: (CurriculumResource & { title: string; available: boolean; content?: string })[];
};

export type StudentCitation = {
  id: string;
  source: CurriculumSource;
  document_id: string;
  document_name: string;
  locator: string;
  quote: string;
};

export type StudentRelation = { source: string; target: string; kind: string; reason: string };

export type StudentResource = {
  kind: "problem" | "project" | "card" | "document";
  id: string;
  title: string;
  is_demo: boolean;
  available: boolean;
  href: string | null;
};

export type StudentLessonBlock = { id: string } & (
  | VisualizationBlock
  | { type: "objective"; body: AttributedText }
  | { type: "explanation"; body: AttributedText }
  | {
      type: "code";
      language: "c";
      code: AttributedText;
      explanation: AttributedText;
      execution_status: "not_run";
    }
  | {
      type: "pitfall";
      mistake: AttributedText;
      correction: AttributedText;
      counterexample: AttributedText | null;
    }
  // 学生投影不含 teacher_notes；I3 check.activity_id 只是内容稳定标识，不是题目绑定活动。
  | {
      type: "check";
      activity_id: string;
      mode: "open_response";
      prompt: AttributedText;
    }
);

export type StudentLesson = {
  title: string;
  blocks: StudentLessonBlock[];
  knowledge_ids: string[];
  relations: StudentRelation[];
  citations: StudentCitation[];
  resources: StudentResource[];
  resource_gaps: LessonGap[];
};

export type StudentLessonRead = {
  version: "lesson-read.v1";
  course_id: string;
  edition_id: string;
  course_number: number | null;
  section_id: string;
  content_revision: number;
  availability: "available" | "unavailable";
  message: string;
  lesson: StudentLesson | null;
};

// §6.1 学习摘要（后端待实现：联调依赖，不在前端伪造数据）。
export type LearningSummarySection = {
  section_id: string;
  content_revision: number | null;
  availability: "available" | "not_authored" | "unavailable";
  message: string;
  block_ids: string[];
  read_block_ids: string[];
  reading_state: "not_started" | "in_progress" | "read" | null;
  previously_read: boolean;
};

export type LearningSummaryKnowledge = {
  knowledge_id: string;
  mastery: number | null;
  observations: number;
  knowledge_status: string;
  confidence_interval: number[];
  data_source: string;
  has_pass_evidence: boolean;
};

export type LearningSummaryPractice = {
  section_id: string;
  problem_id: string;
  latest: { id: string; status: string; score: number | null; judge_mode: string; created_at: string } | null;
  has_accepted: boolean;
  admission: { ready: boolean; message: string };
};

export type CourseLearningSummary = {
  version: "course-learning.v1";
  course_id: string;
  status: "published" | "legacy_compatibility";
  edition_id: string | null;
  number: number | null;
  progress_revision: number;
  last_write_id: string | null;
  sections: LearningSummarySection[];
  totals: { sections: number; available_sections: number; read_sections: number };
  position:
    | {
        section_id: string;
        content_revision: number;
        block_id: string;
        offset_ratio: number;
        updated_at: string;
      }
    | null;
  resume: {
    status: "none" | "current" | "unavailable" | "edition_changed" | "section_removed" | "block_changed";
    source_edition_id: string | null;
    section_id: string | null;
    block_id: string | null;
    offset_ratio: number;
    href: string | null;
  };
  knowledge: LearningSummaryKnowledge[];
  practices: LearningSummaryPractice[];
};

// §6.2 位置写入（后端待实现：联调依赖）。
export type LearningPositionWrite = {
  version: "course-position-write.v1";
  edition_id: string;
  revision: number;
  write_id: string;
  section_id: string;
  content_revision: number;
  block_id: string;
  offset_ratio: number;
  read_block_ids: string[];
};

export type LearningPositionResult = {
  version: "course-position.v1";
  course_id: string;
  edition_id: string;
  progress_revision: number;
  last_write_id: string;
  position: {
    section_id: string;
    content_revision: number;
    block_id: string;
    offset_ratio: number;
    updated_at: string;
  } | null;
  section: {
    section_id: string;
    content_revision: number;
    read_block_ids: string[];
    reading_state: "not_started" | "in_progress" | "read";
  };
};

// §5 单一来源参数：from_* 要么同时完整合法，要么视为无课程来源；不接受任意重定向。
export type CourseSourceParams = {
  from_course: string;
  from_section: string;
  from_edition: string;
  from_content_revision: string;
  from_block?: string;
};

const STABLE_ID = /^[A-Za-z0-9_:.-]{1,80}$/;

export function isStableId(value: string | null): value is string {
  return !!value && STABLE_ID.test(value);
}

export function parseCourseSourceParams(
  params: URLSearchParams,
): CourseSourceParams | null {
  const from_course = params.get("from_course");
  const from_section = params.get("from_section");
  const from_edition = params.get("from_edition");
  const from_content_revision = params.get("from_content_revision");
  const from_block = params.get("from_block");
  if (
    !isStableId(from_course) ||
    !isStableId(from_section) ||
    !isStableId(from_edition) ||
    !from_content_revision ||
    !/^\d+$/.test(from_content_revision) ||
    Number(from_content_revision) < 1
  )
    return null;
  if (from_block !== null && !isStableId(from_block)) return null;
  return {
    from_course,
    from_section,
    from_edition,
    from_content_revision,
    ...(from_block ? { from_block } : {}),
  };
}

export function buildCourseSourceQuery(source: CourseSourceParams): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(source)) params.set(key, String(value));
  return params.toString();
}

export function sectionHref(
  courseId: string,
  sectionId: string,
  editionId?: string | null,
  blockId?: string | null,
): string {
  const query = editionId ? `?edition=${encodeURIComponent(editionId)}` : "";
  const anchor = blockId ? `#block-${encodeURIComponent(blockId)}` : "";
  return `/courses/${encodeURIComponent(courseId)}/sections/${encodeURIComponent(sectionId)}${query}${anchor}`;
}

export function courseSourceSectionHref(source: CourseSourceParams): string {
  return sectionHref(
    source.from_course,
    source.from_section,
    source.from_edition,
    source.from_block ?? null,
  );
}
