// 教师题目编写唯一 API 封装：草稿 CRUD、Judge0 验证、发布（契约 §7，接口待开发）。
import { api, post, put } from "./api";
import type {
  DraftListPage,
  DraftListParams,
  ProblemDraft,
  ProblemValidation,
  PublishResult,
  DraftContent,
} from "./problemAuthoringTypes";

const MAX_Q_LENGTH = 100;

function listQuery(params: DraftListParams): string {
  const query = new URLSearchParams();
  query.set("page", String(Math.max(1, Math.floor(params.page) || 1)));
  if (params.page_size !== undefined) query.set("page_size", String(params.page_size));
  const keyword = (params.q ?? "").trim().slice(0, MAX_Q_LENGTH);
  if (keyword) query.set("q", keyword);
  if (params.difficulty !== undefined) query.set("difficulty", String(params.difficulty));
  if (params.course_id) query.set("course_id", params.course_id);
  if (params.status) query.set("status", params.status);
  for (const id of Array.from(new Set(params.knowledge_ids ?? [])))
    query.append("knowledge_ids", id);
  return query.toString();
}

export async function createProblemDraft(input: {
  course_id: string;
  request_id: string;
  base_problem_id?: string | null;
}): Promise<ProblemDraft> {
  return post<ProblemDraft>("/teacher/problem-drafts", input);
}

export async function listProblemDrafts(
  params: DraftListParams,
  options: { signal?: AbortSignal } = {},
): Promise<DraftListPage> {
  return api<DraftListPage>(`/teacher/problem-drafts?${listQuery(params)}`, {
    signal: options.signal,
  });
}

export async function getProblemDraft(draftId: string): Promise<ProblemDraft> {
  return api<ProblemDraft>(`/teacher/problem-drafts/${encodeURIComponent(draftId)}`);
}

export async function updateProblemDraft(
  draftId: string,
  revision: number,
  content: DraftContent,
): Promise<ProblemDraft> {
  return put<ProblemDraft>(`/teacher/problem-drafts/${encodeURIComponent(draftId)}`, {
    revision,
    content,
  });
}

export async function validateProblemDraft(
  draftId: string,
  revision: number,
  request_id: string,
): Promise<ProblemValidation> {
  return post<ProblemValidation>(
    `/teacher/problem-drafts/${encodeURIComponent(draftId)}/validate`,
    { revision, request_id },
  );
}

export async function getProblemValidation(
  draftId: string,
  validationId: string,
  options: { signal?: AbortSignal } = {},
): Promise<ProblemValidation> {
  return api<ProblemValidation>(
    `/teacher/problem-drafts/${encodeURIComponent(draftId)}/validations/${encodeURIComponent(validationId)}`,
    { signal: options.signal },
  );
}

export async function publishProblemDraft(
  draftId: string,
  revision: number,
  validationId: string,
): Promise<PublishResult> {
  return post<PublishResult>(
    `/teacher/problem-drafts/${encodeURIComponent(draftId)}/publish`,
    { revision, validation_id: validationId },
  );
}
