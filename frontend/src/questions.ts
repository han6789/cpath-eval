import { api, post, put } from "./api";
export const QUESTION_KINDS = { programming: "编程题", single_choice: "单选题", multiple_choice: "多选题", true_false: "判断题", fill_blank: "填空题" } as const;
export type QuestionKind = Exclude<keyof typeof QUESTION_KINDS, "programming">;
export type ExerciseKind = keyof typeof QUESTION_KINDS;
export type ObjectiveContent = {
  kind: QuestionKind; title: string; prompt: string; options: { id: string; text: string }[];
  correct_option_ids: string[]; correct_boolean: boolean | null;
  blanks: { accepted_answers: string[]; case_sensitive: boolean }[];
  explanation: string; knowledge_ids: string[]; section_id: string | null; points: number; difficulty: number;
};
export type PrivateQuestion = { id: string; course_id: string; kind: QuestionKind; status: "draft" | "published"; revision: number; source_type: string; content: ObjectiveContent };
/** Public DTO deliberately contains neither solutions nor explanation. */
export type PublicQuestion = {
  id: string; course_id: string; revision: number; kind: QuestionKind; title: string; prompt: string;
  options: { id: string; text: string }[]; blank_count: number; blank_case_sensitive: boolean[];
  points: number; difficulty: number; section_id: string | null; knowledge_points: { id: string; name: string }[];
  source_type: string; status?: "draft" | "published";
};
export type QuestionPage = { items: PublicQuestion[]; total: number; page: number; page_size: number };
export type ObjectiveResult = {
  id: string; question_id: string; question_revision: number; created_at: string;
  score: number; points: number; correct: boolean; explanation: string; question: PublicQuestion;
  correct_answer: { option_ids?: string[]; boolean?: boolean; blanks?: string[][] };
  blank_feedback: { index: number; correct: boolean }[];
};
export const questionRequestId = () => crypto.randomUUID();
export function listCourseQuestions(
  courseId: string,
  params: { expectedEditionId?: string | null; sectionId?: string; pageSize?: number; page?: number } = {},
  options: { signal?: AbortSignal } = {},
): Promise<QuestionPage> {
  const query = new URLSearchParams({ page: String(params.page ?? 1), page_size: String(params.pageSize ?? 100) });
  if (params.expectedEditionId) query.set("expected_edition_id", params.expectedEditionId);
  if (params.sectionId) query.set("section_id", params.sectionId);
  return api<QuestionPage>(`/courses/${encodeURIComponent(courseId)}/questions?${query}`, { signal: options.signal });
}
export async function listAllCourseQuestions(
  courseId: string,
  expectedEditionId: string,
  options: { signal?: AbortSignal } = {},
): Promise<QuestionPage> {
  const first = await listCourseQuestions(courseId, { expectedEditionId, pageSize: 100 }, options);
  const items = [...first.items], seen = new Set(items.map(item => item.id));
  if (seen.size !== items.length) throw new Error("课程题目分页重复，请重新读取。");
  let page = first.page;
  while (items.length < first.total) {
    const next = await listCourseQuestions(courseId, { expectedEditionId, pageSize: 100, page: ++page }, options);
    if (next.page !== page || next.total !== first.total || !next.items.length ||
        new Set(next.items.map(item => item.id)).size !== next.items.length || next.items.some(item => seen.has(item.id)))
      throw new Error("课程题目在读取时发生变化或分页不完整，请重新读取。");
    for (const item of next.items) { seen.add(item.id); items.push(item); }
  }
  if (items.length !== first.total) throw new Error("课程题目分页不完整，请重新读取。");
  return { ...first, items };
}
export const readPrivateQuestion = (id: string, signal?: AbortSignal) => api<PrivateQuestion>(`/teacher/questions/${encodeURIComponent(id)}`, { signal });
export const saveObjectiveQuestion = (course: string, content: ObjectiveContent, requestId: string, previous: PrivateQuestion | null) => previous ? put<PrivateQuestion>(`/teacher/questions/${previous.id}`, { revision: previous.revision, content }) : post<PrivateQuestion>(`/teacher/courses/${encodeURIComponent(course)}/questions`, { request_id: requestId, content });
export const publishObjectiveQuestion = (row: PrivateQuestion) => post<PrivateQuestion>(`/teacher/questions/${row.id}/publish`, { revision: row.revision });
export function emptyObjective(kind: QuestionKind): ObjectiveContent {
  return { kind, title: "", prompt: "", options: ["single_choice", "multiple_choice"].includes(kind) ? ["A", "B", "C", "D"].map(id => ({ id, text: "" })) : [], correct_option_ids: [], correct_boolean: kind === "true_false" ? false : null, blanks: kind === "fill_blank" ? [{ accepted_answers: [], case_sensitive: true }] : [], explanation: "", knowledge_ids: [], section_id: null, points: 100, difficulty: 1 };
}
