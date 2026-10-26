// 教师OJ契约 §5/§7 的草稿/验证/发布 DTO，已对接后端。
import type { CatalogPage } from "./catalogSearchTypes";

export const WEIGHT_KEYS = ["correctness", "efficiency", "quality", "style"] as const;
export type WeightKey = (typeof WEIGHT_KEYS)[number];

export type DraftTest = {
  id: string;
  stdin: string;
  expected_output: string;
  hidden: boolean;
  weight: number;
  knowledge_ids: string[];
  explanation: string;
};

export type DraftContent = {
  title: string;
  description: string;
  input_description: string;
  output_description: string;
  constraints_text: string;
  starter_code: string;
  reference_code: string;
  difficulty: number;
  time_limit: number;
  memory_limit: number;
  weights: Record<string, number>;
  knowledge_ids: string[];
  tests: DraftTest[];
};

export type DraftStatus =
  | "draft"
  | "validating"
  | "validated"
  | "validation_failed"
  | "published";

export type DraftSummary = {
  id: string;
  course_id: string;
  title: string;
  difficulty: number;
  knowledge_ids: string[];
  status: DraftStatus;
  revision: number;
  base_problem_id: string | null;
  published_problem_id: string | null;
  last_validation_id: string | null;
  updated_at: string;
};

export type ProblemDraft = DraftSummary & {
  created_by: string;
  content: DraftContent;
};

export type ValidationStatus =
  | "queued"
  | "running"
  | "passed"
  | "failed"
  | "service_error"
  | "stale";

export type ValidationCaseResult = {
  case_id: string;
  status: string;
  passed: boolean;
  time: number | null;
  memory: number | null;
  stdout?: string;
  stderr?: string;
  compile_output?: string;
  truncated?: boolean;
  not_run?: boolean;
};

export type ProblemValidation = {
  id: string;
  draft_id: string;
  status: ValidationStatus;
  input_revision: number;
  input_fingerprint: string;
  runtime_fingerprint: string;
  judge_mode: string;
  progress: { completed: number; total: number };
  results: ValidationCaseResult[];
  error_code: string | null;
  created_at: string;
  updated_at: string;
};

export type PublishResult = {
  draft: ProblemDraft;
  problem_id: string;
  course_id: string;
  student_visible: boolean;
};

export type DraftListParams = {
  page: number;
  page_size?: number;
  q?: string;
  difficulty?: number;
  course_id?: string;
  status?: DraftStatus;
  knowledge_ids?: string[];
};

export type DraftListPage = CatalogPage<DraftSummary>;

export const DRAFT_STATUS_LABELS: Record<DraftStatus, string> = {
  draft: "草稿",
  validating: "验证中",
  validated: "已验证待发布",
  validation_failed: "验证未通过",
  published: "已发布",
};

export const CASE_STATUS_LABELS: Record<string, string> = {
  Queued: "排队中",
  Processing: "运行中",
  Accepted: "通过",
  "Wrong Answer": "答案错误",
  "Compilation Error": "编译失败",
  "Time Limit Exceeded": "超时",
  "Not Run": "未运行",
  "Runtime Error (SIGSEGV)": "运行失败（SIGSEGV）",
  "Runtime Error (SIGXFSZ)": "运行失败（SIGXFSZ）",
  "Runtime Error (SIGFPE)": "运行失败（SIGFPE）",
  "Runtime Error (SIGABRT)": "运行失败（SIGABRT）",
  "Runtime Error (NZEC)": "运行失败（NZEC）",
  "Runtime Error (Other)": "运行失败",
  passed: "通过",
  wrong_answer: "答案错误",
  compile_error: "编译失败",
  runtime_error: "运行失败",
  timeout: "超时",
  not_run: "未运行",
  service_error: "服务异常",
};

export const VALIDATION_STATUS_LABELS: Record<ValidationStatus, string> = {
  queued: "验证排队中",
  running: "验证中",
  passed: "验证通过",
  failed: "验证未通过",
  service_error: "验证服务异常",
  stale: "结果已过期",
};

export const WEIGHT_LABELS: Record<WeightKey, string> = {
  correctness: "正确性",
  efficiency: "效率",
  quality: "质量",
  style: "风格",
};

export function newRequestId(): string {
  const raw =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  return raw.slice(0, 80).padEnd(8, "0");
}

export function newDraftContent(): DraftContent {
  return {
    title: "",
    description: "",
    input_description: "",
    output_description: "",
    constraints_text: "",
    starter_code: "#include <stdio.h>\nint main(void) { return 0; }",
    reference_code: "",
    difficulty: 1,
    time_limit: 2,
    memory_limit: 128000,
    weights: { correctness: 1 },
    knowledge_ids: [],
    tests: [],
  };
}

export function newDraftTestId(): string {
  const raw =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  return `t${raw.slice(0, 32)}`;
}
