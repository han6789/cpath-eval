// I3 小节教学内容合同（docs/ARCHITECTURE.md §2–§3）的前端镜像类型。
// 课程 payload 升级为 course-ontology.v2 后新增 lessons；v1 历史版本没有该字段。
import type { Curriculum, CurriculumV1, CurriculumSource } from "./curriculumTypes";
import { visualSpecIssues, type VisualizationSpec } from "./visualizationTypes";

export type AttributedOrigin =
  | "textbook_quote"
  | "textbook_based"
  | "ai_supplement"
  | "inference"
  | "teacher";

export type AttributedText = {
  text: string;
  origin: AttributedOrigin;
  citation_ids: string[];
  note: string;
};

export type LessonCitation = { id: string; source: CurriculumSource };

type ObjectiveBlock = { type: "objective"; body: AttributedText };
export type VisualizationBlock = { type: "visualization"; title: string; caption: AttributedText; spec: VisualizationSpec };
type ExplanationBlock = { type: "explanation"; body: AttributedText };
type CodeWriteBlock = {
  type: "code";
  language: "c";
  code: AttributedText;
  explanation: AttributedText;
};
type CodeBlock = CodeWriteBlock & { execution_status: "not_run" };
type PitfallBlock = {
  type: "pitfall";
  mistake: AttributedText;
  correction: AttributedText;
  counterexample: AttributedText | null;
};
type CheckBlock = {
  type: "check";
  activity_id: string;
  mode: "open_response";
  prompt: AttributedText;
  teacher_notes: string;
};

export type LessonBlock = { id: string } & (
  | ObjectiveBlock
  | ExplanationBlock
  | CodeBlock
  | PitfallBlock
  | CheckBlock
  | VisualizationBlock
);

// 写 DTO：教师保存正文时省略 execution_status，由服务器补为 not_run（契约 §6.2）。
export type LessonWriteBlock = { id: string } & (
  | ObjectiveBlock
  | ExplanationBlock
  | CodeWriteBlock
  | PitfallBlock
  | CheckBlock
  | VisualizationBlock
);

// 资源目录投影（GET /teacher/courses/{id}/resource-catalog）条目。
export type LessonCatalogItem = {
  kind: LessonResourceRef["kind"];
  id: string;
  title: string;
  knowledge_ids: string[];
};

export type LessonResourceRef = {
  kind: "problem" | "project" | "card" | "document";
  target_id: string;
};

export type LessonGap = {
  kind: "exercise" | "video" | "file" | "material";
  reason: string;
};

export type LessonRelationRef = { source: string; target: string; kind: string };

export type LessonGenerationInput = {
  document_id: string;
  document_revision: string;
  chunk_ids: string[];
};

export type LessonCandidate = {
  title: string;
  knowledge_ids: string[];
  relation_refs: LessonRelationRef[];
  citations: LessonCitation[];
  blocks: LessonBlock[];
  resource_links: LessonResourceRef[];
  warnings: string[];
};

export type GenerationRecord = {
  id: string;
  request_id: string;
  request_fingerprint: string;
  version: "lesson-generation.v1";
  edition_id: string;
  section_id: string;
  input_edition_revision: number;
  base_edition_id: string | null;
  previous_content_revision: number;
  created_by: string;
  created_at: string;
  model: string;
  prompt_version: string;
  inputs: LessonGenerationInput[];
  context_fingerprint: string;
  materials_fingerprint: string;
  teaching_focus: string;
  knowledge_ids: string[];
  resource_refs: LessonResourceRef[];
  candidate: LessonCandidate | null;
  disposition: "pending" | "adopted" | "discarded";
  decided_by?: string | null;
  decided_at?: string | null;
  reason?: string | null;
};

export type Lesson = {
  version: "lesson-content.v1";
  authoring_mode?: "ai_assisted" | "teacher";
  section_id: string;
  content_revision: number;
  active_generation_id: string | null;
  title: string;
  knowledge_ids: string[];
  relation_refs: LessonRelationRef[];
  citations: LessonCitation[];
  blocks: LessonBlock[];
  resource_links: LessonResourceRef[];
  resource_gaps: LessonGap[];
  generations: GenerationRecord[];
  last_edit:
    | null
    | { actor_id: string; at: string; reason: string; edition_revision: number };
};

export type LessonWriteContent = {
  title: string;
  knowledge_ids: string[];
  relation_refs: LessonRelationRef[];
  citations: LessonCitation[];
  blocks: LessonWriteBlock[];
  resource_links: LessonResourceRef[];
};

export type LessonCurriculum = Omit<CurriculumV1, "version"> & {
  version: "course-ontology.v2";
  lessons: Lesson[];
};

// v1 课程没有 lessons；v2 课程按 section 读取至多一份 Lesson。
export function readLessons(curriculum: Curriculum): Lesson[] {
  return curriculum.version === "course-ontology.v2" ? curriculum.lessons : [];
}

export const ORIGIN_LABELS: Record<AttributedOrigin, string> = {
  textbook_quote: "教材原文（逐字引用）",
  textbook_based: "据教材编写（AI 转述）",
  ai_supplement: "AI 补充",
  inference: "待核实推测",
  teacher: "教师编写",
};

// 样式仅提供默认/mint/amber 三种徽章色调；来源区分以文字标签为准。
export const ORIGIN_TONES: Record<AttributedOrigin, string> = {
  textbook_quote: "mint",
  textbook_based: "",
  ai_supplement: "amber",
  inference: "amber",
  teacher: "",
};

export const BLOCK_LABELS: Record<LessonBlock["type"], string> = {
  objective: "学习目标",
  explanation: "文字讲解",
  code: "代码示例",
  pitfall: "易错点",
  check: "理解检查",
  visualization: "知识可视化",
};

export const GAP_KIND_LABELS: Record<LessonGap["kind"], string> = {
  exercise: "练习",
  video: "视频",
  file: "文件",
  material: "材料",
};

export const TEXT_MAX = 2000;
export const EXPLANATION_MAX = 6000;
export const CODE_MAX = 6000;
export const NOTE_MAX = 500;
export const QUOTE_MAX = 500;

// 新手工块/理解检查活动由前端生成 StableId 兼容的 UUID，服务器校验唯一（契约 §6.2）。
export const newStableId = () => crypto.randomUUID();

// 保存正文时剥离 execution_status 等服务器只读字段，不能直接提交读 DTO。
export function toWriteContent(lesson: Lesson): LessonWriteContent {
  return {
    title: lesson.title,
    knowledge_ids: [...lesson.knowledge_ids],
    relation_refs: lesson.relation_refs.map(r => ({ ...r })),
    citations: lesson.citations.map(c => ({
      id: c.id,
      source: { ...c.source },
    })),
    blocks: lesson.blocks.map(b => {
      if (b.type === "code")
        return {
          id: b.id,
          type: "code" as const,
          language: b.language,
          code: { ...b.code },
          explanation: { ...b.explanation },
        };
      return { ...b };
    }) as LessonWriteBlock[],
    resource_links: lesson.resource_links.map(r => ({ ...r })),
  };
}

// 从真实选块构造教师新增引文；quote 必须是块内容的逐字子串，span 由前端计算、服务器复核。
export function citationFromChunk(
  documentId: string,
  documentRevision: string,
  chunk: { id: string; locator: string; content: string },
): LessonCitation {
  const quote = chunk.content.slice(0, QUOTE_MAX);
  return {
    id: newStableId(),
    source: {
      kind: "document",
      reference_id: documentId,
      revision: documentRevision,
      locator: chunk.locator,
      quote,
      chunk_id: chunk.id,
      char_start: 0,
      char_end: quote.length,
    },
  };
}

// 单条 AttributedText 的可程序校验问题；教学正确性仍由教师与审核把关（契约 §5）。
export function attributedIssues(
  field: string,
  text: AttributedText,
  citations: LessonCitation[],
  limit: number,
): string[] {
  const issues: string[] = [];
  if (!text.text.trim()) issues.push(`${field}：内容不能为空。`);
  else if (text.text.length > limit)
    issues.push(`${field}：超过 ${limit} 字符上限。`);
  if (text.note.length > NOTE_MAX) issues.push(`${field}：备注超过 500 字符。`);
  const cited = text.citation_ids.map(id =>
    citations.find(c => c.id === id),
  );
  if (text.citation_ids.length > 8) issues.push(`${field}：引用数超过 8 条。`);
  if (cited.some(c => !c)) {
    issues.push(`${field}：存在悬空引用。`);
    return issues;
  }
  if (text.origin === "textbook_quote" || text.origin === "textbook_based") {
    if (!text.citation_ids.length)
      issues.push(`${field}：教材原文与据教材转述必须至少引用一条真实来源。`);
    if (
      text.origin === "textbook_quote" &&
      text.text &&
      !cited.some(c => c!.source.quote === text.text)
    )
      issues.push(
        `${field}：逐字引用的文本必须与所引来源的原文完全相等；如为改写请改用“据教材编写（AI 转述）”或“教师编写”。`,
      );
  }
  if (text.origin === "inference" && !text.note.trim())
    issues.push(`${field}：推测必须填写待核实说明。`);
  return issues;
}

function blockIssues(
  block: LessonWriteBlock,
  citations: LessonCitation[],
): string[] {
  const label = BLOCK_LABELS[block.type];
  switch (block.type) {
    case "visualization":
      return [
        ...(!block.title.trim() || block.title.length > 120 ? ["演示标题须为 1～120 字符。"] : []),
        ...visualSpecIssues(block.spec),
        ...attributedIssues(`${label}·说明`, block.caption, citations, TEXT_MAX),
      ];
    case "objective":
      return attributedIssues(`${label}`, block.body, citations, TEXT_MAX);
    case "explanation":
      return attributedIssues(`${label}`, block.body, citations, EXPLANATION_MAX);
    case "code":
      return [
        ...attributedIssues(`${label}·代码`, block.code, citations, CODE_MAX),
        ...attributedIssues(`${label}·解释`, block.explanation, citations, TEXT_MAX),
      ];
    case "pitfall": {
      const issues = [
        ...attributedIssues(`${label}·错误`, block.mistake, citations, TEXT_MAX),
        ...attributedIssues(`${label}·更正`, block.correction, citations, TEXT_MAX),
      ];
      if (block.counterexample)
        issues.push(
          ...attributedIssues(`${label}·反例`, block.counterexample, citations, TEXT_MAX),
        );
      return issues;
    }
    case "check":
      return [
        ...attributedIssues(`${label}·提问`, block.prompt, citations, TEXT_MAX),
        ...(block.teacher_notes.length > 2000
          ? [`${label}：教师批注超过 2000 字符。`]
          : []),
      ];
  }
}

// 收集一个块的全部公开文本，用于推测检查等结构化判断。
export function blockTexts(block: LessonWriteBlock): AttributedText[] {
  switch (block.type) {
    case "visualization":
      return [block.caption];
    case "objective":
    case "explanation":
      return [block.body];
    case "code":
      return [block.code, block.explanation];
    case "pitfall":
      return block.counterexample
        ? [block.mistake, block.correction, block.counterexample]
        : [block.mistake, block.correction];
    case "check":
      return [block.prompt];
  }
}

// 推测只能存在于教师草稿；任何公开字段仍为 inference 时禁止送审/发布（契约 §3.1）。
export function hasInferenceBlocks(blocks: LessonWriteBlock[]): boolean {
  return blocks.some(b => blockTexts(b).some(t => t.origin === "inference"));
}

// 送审前由程序可校验的部分给出阻塞清单；pending 提案与推测同样会阻止送审（服务器强制）。
export function lessonBlockers(
  blocks: LessonWriteBlock[],
  citations: LessonCitation[],
): string[] {
  const issues: string[] = [];
  if (!blocks.length) issues.push("正文至少需要一段内容。");
  if (blocks.length > 18) issues.push("块数量超过 18 个上限。");
  if (citations.length > 32) issues.push("引文数量超过 32 条上限。");
  for (const block of blocks) issues.push(...blockIssues(block, citations));
  return issues;
}
