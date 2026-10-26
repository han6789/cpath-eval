// 共享搜索唯一封装：URL 与响应字段不散落到组件（I4/教师OJ契约 §3）。
import { api } from "./api";
import type {
  CatalogPage,
  CourseOutline,
  KnowledgeSearchItem,
  KnowledgeSearchParams,
  ProblemSearchItem,
  ProblemSearchParams,
} from "./catalogSearchTypes";

const MAX_Q_LENGTH = 100;
const MAX_KNOWLEDGE_IDS = 30;
const MAX_IDS = 100;

function setIfDefined(params: URLSearchParams, key: string, value: string | number | undefined) {
  if (value === undefined || value === "") return;
  params.set(key, String(value));
}

function dedupe(ids: string[]): string[] {
  return Array.from(new Set(ids.filter((id) => id !== "")));
}

function baseQuery(
  page: number,
  pageSize: number | undefined,
  q: string | undefined,
  ids: string[] | undefined,
): URLSearchParams {
  const params = new URLSearchParams();
  params.set("page", String(Math.max(1, Math.floor(page) || 1)));
  if (pageSize !== undefined) params.set("page_size", String(pageSize));
  const keyword = (q ?? "").trim().slice(0, MAX_Q_LENGTH);
  if (keyword) params.set("q", keyword);
  for (const id of dedupe(ids ?? []).slice(0, MAX_IDS)) params.append("ids", id);
  return params;
}

function draftScopeParams(
  params: URLSearchParams,
  editionId: string | undefined,
  expectedRevision: number | undefined,
) {
  if (editionId === undefined && expectedRevision === undefined) return;
  if (editionId === undefined || expectedRevision === undefined)
    throw new Error("教师草稿范围必须同时提供 edition_id 与 expected_revision。");
  params.set("edition_id", editionId);
  params.set("expected_revision", String(expectedRevision));
}

export async function searchKnowledge(
  params: KnowledgeSearchParams,
  options: { signal?: AbortSignal } = {},
): Promise<CatalogPage<KnowledgeSearchItem>> {
  const query = baseQuery(params.page, params.page_size, params.q, params.ids);
  setIfDefined(query, "course_id", params.course_id);
  setIfDefined(query, "chapter_id", params.chapter_id);
  setIfDefined(query, "section_id", params.section_id);
  draftScopeParams(query, params.edition_id, params.expected_revision);
  setIfDefined(query, "expected_edition_id", params.expected_edition_id);
  return api<CatalogPage<KnowledgeSearchItem>>(`/knowledge?${query.toString()}`, {
    signal: options.signal,
  });
}

export async function searchProblems(
  params: ProblemSearchParams,
  options: { signal?: AbortSignal } = {},
): Promise<CatalogPage<ProblemSearchItem>> {
  const query = baseQuery(params.page, params.page_size, params.q, params.ids);
  setIfDefined(query, "course_id", params.course_id);
  setIfDefined(query, "difficulty", params.difficulty);
  setIfDefined(query, "section_id", params.section_id);
  for (const id of dedupe(params.knowledge_ids ?? []).slice(0, MAX_KNOWLEDGE_IDS))
    query.append("knowledge_ids", id);
  draftScopeParams(query, params.edition_id, params.expected_revision);
  setIfDefined(query, "expected_edition_id", params.expected_edition_id);
  return api<CatalogPage<ProblemSearchItem>>(`/problems?${query.toString()}`, {
    signal: options.signal,
  });
}

// 章节/小节筛选选项默认来自学生结构接口；教师草稿范围由调用方直接传入 outline 覆盖。
export async function loadCourseOutline(
  courseId: string,
  options: { signal?: AbortSignal } = {},
): Promise<CourseOutline> {
  const structure = await api<{
    edition_id?: string | null;
    nodes: { id: string; kind: string; name: string; parent_id: string | null; position: number }[];
  }>(`/courses/${encodeURIComponent(courseId)}/structure`, { signal: options.signal });
  return outlineFromNodes(structure.nodes, structure.edition_id);
}

export function outlineFromNodes(
  nodes: { id: string; kind: string; name: string; parent_id: string | null; position: number }[],
  editionId?: string | null,
): CourseOutline {
  const byPosition = (
    a: { position: number; id: string },
    b: { position: number; id: string },
  ) => a.position - b.position || a.id.localeCompare(b.id);
  const chapterOrder = new Map<string, number>();
  nodes
    .filter((n) => n.kind === "Chapter")
    .sort(byPosition)
    .forEach((chapter, index) => chapterOrder.set(chapter.id, index));
  return {
    edition_id: editionId,
    chapters: nodes
      .filter((n) => n.kind === "Chapter")
      .sort(byPosition)
      .map((n) => ({ id: n.id, name: n.name })),
    sections: nodes
      .filter((n) => n.kind === "Section")
      .sort(
        (a, b) =>
          (chapterOrder.get(a.parent_id ?? "") ?? Number.MAX_SAFE_INTEGER) -
            (chapterOrder.get(b.parent_id ?? "") ?? Number.MAX_SAFE_INTEGER) ||
          byPosition(a, b),
      )
      .map((n) => ({ id: n.id, name: n.name, chapter_id: n.parent_id })),
  };
}
