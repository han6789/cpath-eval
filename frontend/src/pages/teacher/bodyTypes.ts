import type { LessonWriteContent } from "../../lessonTypes";
import type { PlanChapter } from "./coursePlanTypes";

export type ExampleTest = {
  block_id: string;
  stdin: string;
  expected_output: string;
};
export type CodeCheck = {
  run_id?: string;
  block_id?: string;
  mode: string;
  status: string;
  passed: boolean;
  stdout?: string;
  stderr?: string;
  compile_output?: string;
  message?: string;
};
export type BodyBundle = {
  content: LessonWriteContent;
  coverage: Record<string, string[]>;
  example_tests: ExampleTest[];
  code_checks: CodeCheck[];
  warnings: string[];
};
export type BodyGeneration = {
  has_saved_response?: boolean;
  id: string;
  job_id: string;
  base_revision: number;
  status: string;
  candidate: BodyBundle | null;
  input_tokens: number | null;
  output_tokens: number | null;
  usage_status: string;
  reserved_cny: number;
  estimate_cny: number | null;
  error_code: string;
};
export type BodyDetail = {
  section_id: string;
  title: string;
  revision: number;
  content: LessonWriteContent | null;
  coverage: Record<string, string[]>;
  example_tests: ExampleTest[];
  code_checks: CodeCheck[];
  code_verified: boolean;
  teacher_edits: number;
  last_edit: { reason?: string };
  generations: BodyGeneration[];
};
export type BodyWorkspace = {
  id: string;
  plan_id: string;
  course_id: string;
  status: string;
  revision: number;
  model: string;
  chapters: PlanChapter[];
  sections: {
    section_id: string;
    chapter_id: string;
    title: string;
    revision: number;
    status: string;
    has_success: boolean;
    code_verified: boolean;
    has_code?: boolean | null;
    teacher_edits: number;
    latest_generation_id: string | null;
  }[];
  progress: {
    total: number;
    generated: number;
    active: number;
    verified: number;
  };
  usage: {
    call_count: number;
    input_tokens: number;
    output_tokens: number;
    estimate_cny: number;
    unknown_usage: number;
    budget_cny: number;
  };
  jobs: {
    id: string;
    status: string;
    selection: { scope: string; skipped: string[]; regenerate: boolean };
    counts: Record<string, number>;
  }[];
  duplicate_warnings: { type: string; sections: string[] }[];
  review_note: string;
};
export type BodyImportResult = {
  edition: {
    id: string;
    course_id: string;
    number: number;
    revision: number;
    status: string;
    origin: string;
    base_id: string | null;
    source_body_id: string | null;
    current: boolean;
    published_at: string | null;
  };
  body: { id: string; plan_id: string; reviewed_at: string; review_note: string };
  counts: {
    chapters: number;
    sections: number;
    knowledge: number;
    blocks: number;
    citations: number;
    documents: string[];
  };
  already_imported: boolean;
};
export const bodyStatus: Record<string, string> = {
  not_started: "尚未生成",
  queued: "等待生成",
  running: "生成中",
  succeeded: "提案已生成",
  adopted: "已采纳",
  active: "活动正文",
  paused: "已暂停",
  completed: "任务完成",
  needs_retry: "历史失败待核对",
  failed: "生成失败",
  uncertain: "调用结果未知",
  reviewed: "统一审核通过",
  draft: "教师审核中",
};
