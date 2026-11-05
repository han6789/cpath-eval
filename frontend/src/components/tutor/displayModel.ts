import type { CourseRetrieval, CourseSource, TutorReply } from "../../types";

// 学伴回复展示模型：把后端回复/历史消息归一成「学生看到的结构」。
// 后端 chat.py 会把状态行拼接进 content（见 docs/STAGE36B_B2_IMPLEMENTATION.md
// 的 A 线接口提案）；在 A 线解耦落地前，这里依据持久化的结构化 evidence
// （validated_output、course_answer_status、model_error）还原干净正文。

export type TutorEvidence = Partial<TutorReply["evidence"]>;

export type StudentFacingError = {
  message: string;
  technical: string;
};

export type TutorDisplay = {
  kind: "answer" | "failed";
  answerText: string;
  basis: "course" | "general" | null;
  hypotheses: string[];
  error: StudentFacingError | null;
};

const KNOWN_STATUS_LINE_RE = [
  /^诊断假设（尚需验证）：/,
  /^本条为通用知识回答，未引用课程教材。$/,
  /^课程资料依据不足，本条不提供教材出处。$/,
  /^可展开下方课程来源，核对原文后再尝试。$/,
];

// 去掉后端已知会追加进正文的状态行；retrieval.message 按值精确移除。
export function stripKnownStatusLines(
  content: string,
  retrievalMessage?: string | null,
): string {
  const lines = content.split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    if (KNOWN_STATUS_LINE_RE.some((re) => re.test(line))) continue;
    if (retrievalMessage && line === retrievalMessage) continue;
    kept.push(line);
  }
  return kept.join("\n").trim();
}

// 模型偶尔会在正文里复述 chunk_id / 知识点 ID。引用由“教材依据”统一展示，
// 正文只保留人能读懂的文字：去掉括号内的 32 位 ID、带前缀的 ID 与孤立 ID。
export function stripInternalIds(content: string): string {
  return content
    .replace(/[（(]\s*[0-9a-f]{32}\s*[）)]/gi, "")
    .replace(/(?:教材|原文|片段|来源|chunk_id|知识(?:点)?)\s*[:：=]?\s*[0-9a-f]{32}/gi, "教材")
    .replace(/\b[0-9a-f]{32}\b/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/(?<=[\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, "")
    .replace(/([，。；：、）])\s+(?=[^\s])/g, "$1")
    .trim();
}

export function mapModelError(
  code: string | null | undefined,
  warning: string | null | undefined,
): StudentFacingError {
  const technical =
    [code ? `model_error.code=${code}` : null, warning].filter(Boolean).join("；") ||
    "模型服务未返回可用回答";
  const byCode: Record<string, string> = {
    output_truncated: "学伴这轮回答未能完整返回。",
    incomplete_response: "学伴这轮回答未能完整返回。",
    provider_auth: "学伴服务暂时不可用，已记录故障。",
    provider_timeout: "学伴响应超时。",
    provider_rate_limit: "学伴现在比较忙。",
    provider_unavailable: "学伴刚才没能完成这次回答，可能是模型服务暂时不可用。",
    invalid_schema: "学伴这轮回答没有通过内容核验，为保证准确没有展示。",
    invalid_course_citation: "学伴这轮回答的教材引用没有通过原文核验，为保证准确没有展示。",
    course_citation_required: "学伴这轮回答的教材引用没有通过原文核验，为保证准确没有展示。",
    course_citation_status_mismatch:
      "学伴这轮回答的教材引用没有通过原文核验，为保证准确没有展示。",
    course_evidence_decision_required:
      "学伴这轮回答的教材引用没有通过原文核验，为保证准确没有展示。",
  };
  const message =
    (code && byCode[code]) ||
    "学伴这轮回答没有通过内容核验，为保证准确没有展示。";
  return { message: `${message}请重试，或换个问法再问一次。`, technical };
}

export function mapSendError(error: unknown): StudentFacingError {
  const raw = error instanceof Error ? error.message : String(error);
  const technical = error instanceof Error ? `${error.name}: ${error.message}` : raw;
  const message = raw || "请求没有成功送达。";
  return { message: `${message}请重试。`, technical };
}

export function toTutorDisplay(reply: {
  mode: string;
  content: string;
  evidence?: TutorEvidence | null;
  warning?: string | null;
}): TutorDisplay {
  const evidence = reply.evidence ?? {};
  const validated = evidence.validated_output ?? null;
  const retrievalMessage = evidence.course_materials?.message ?? null;
  const modelError = evidence.model_error ?? null;
  // 后端把模型失败降级为 rules 回复并持久化；model_error / warning 是失败标记。
  const failed = reply.mode !== "llm" && !!(modelError || reply.warning || evidence.warning);
  if (failed) {
    return {
      kind: "failed",
      answerText: reply.content,
      basis: null,
      hypotheses: [],
      error: mapModelError(modelError?.code, reply.warning ?? evidence.warning ?? null),
    };
  }
  if (reply.mode === "llm") {
    const clean =
      validated?.feedback?.text ??
      stripKnownStatusLines(reply.content, retrievalMessage);
    return {
      kind: "answer",
      answerText: stripInternalIds(clean),
      basis:
        validated?.course_answer_status === "used" && evidence.citation_verification?.status !== "unverified"
          ? "course"
          : validated
            ? "general"
            : null,
      hypotheses: (validated?.hypotheses ?? []).map((h) => h.statement),
      error: null,
    };
  }
  return {
    kind: "answer",
    answerText: stripInternalIds(stripKnownStatusLines(reply.content, retrievalMessage)),
    basis: null,
    hypotheses: [],
    error: null,
  };
}

export function citationsOf(evidence?: TutorEvidence | null): CourseSource[] {
  return evidence?.course_citations ?? [];
}

export function retrievalOf(evidence?: TutorEvidence | null): CourseRetrieval | undefined {
  return evidence?.course_materials;
}
