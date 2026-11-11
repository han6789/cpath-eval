import type { BookNode, BookRelation } from "./bookAnalysisTypes";

export type PlanSection = {
  id: string;
  title: string;
  objectives: string[];
  knowledge_ids: string[];
};
export type PlanChapter = {
  id: string;
  title: string;
  rationale: string;
  sections: PlanSection[];
};
export type CourseOutline = {
  version: "course-outline.v1";
  title: string;
  objectives: string[];
  chapters: PlanChapter[];
  unassigned: { knowledge_id: string; reason: string }[];
};
export type CoursePlan = {
  id: string;
  analysis_id: string;
  course_id: string;
  status: string;
  revision: number;
  parent_plan_id: string | null;
  model: string;
  outline: CourseOutline | null;
  teacher_edits: number;
  error_code: string;
  confirmation_note: string;
  confirmed_at: string | null;
  requirements?: string;
  whole_course?: { state: string; error: string } | null;
  knowledge: BookNode[];
  relations: BookRelation[];
  diagnostics: null | {
    errors: { code: string; message: string }[];
    warnings: { code: string; message: string }[];
    total_knowledge: number;
    assigned_knowledge: number;
    unassigned_knowledge: number;
    coverage: number;
    chapter_count: number;
    section_count: number;
  };
  usage: {
    budget_cny: number;
    cumulative_estimate_cny: number;
    call_count: number;
    calls: {
      plan_id: string;
      status: string;
      model: string;
      input_tokens: number | null;
      output_tokens: number | null;
      usage_status: string;
      estimate_cny: number | null;
      reserved_cny: number;
      error_code: string;
    }[];
  };
};
export const planStatus: Record<string, string> = {
  queued: "等待生成",
  running: "正在生成",
  draft: "待教师确认",
  failed: "生成失败",
  uncertain: "调用结果未知",
  confirmed: "目录已确认",
};
