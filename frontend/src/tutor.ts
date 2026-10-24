import { api, post } from "./api";
import { TUTOR_CONTEXT_VERSION } from "./types";
import type { TutorReply, TutorRequest } from "./types";

// Chat 页与 OJ 工作台共用同一提示层级与请求装配，避免两处文案和行为漂移。
export const HINT_LEVELS = [
  { value: 1, label: "1 · 指出问题方向" },
  { value: 2, label: "2 · 知识与引导问题" },
  { value: 3, label: "3 · 详细解释与可选修改方案" },
] as const;

export async function buildTutorRequest(input: {
  sessionId: string | null;
  problemId: string | null;
  message: string;
  hintLevel: number;
  currentCode?: string | null;
  requestId?: string;
  extras?: Partial<TutorRequest>;
}): Promise<TutorRequest> {
  const path = await api<{ id: string } | null>("/learning/path");
  return {
    context_version: TUTOR_CONTEXT_VERSION,
    session_id: input.sessionId,
    problem_id: input.problemId,
    message: input.message,
    hint_level: input.hintLevel,
    expected_path_id: path?.id ?? null,
    ...(input.currentCode != null ? { current_code: input.currentCode } : {}),
    ...(input.requestId ? { request_id: input.requestId } : {}),
    ...input.extras,
  };
}

export const sendTutorMessage = (
  request: TutorRequest,
): Promise<TutorReply> => post<TutorReply>("/chat", request);
