// I4 学生学习中心唯一 API 封装（契约 §3/§6；URL 与响应字段不散落到组件）。
import { api, put } from "./api";
import { searchProblems } from "./catalogSearch";
import type { CatalogPage, ProblemSearchItem } from "./catalogSearchTypes";
import type {
  CourseLearningSummary,
  CourseStructure,
  LearningPositionResult,
  LearningPositionWrite,
  StudentLessonRead,
} from "./studentLearningTypes";

export async function getCourseStructure(
  courseId: string,
  options: { signal?: AbortSignal } = {},
): Promise<CourseStructure> {
  return api<CourseStructure>(`/courses/${encodeURIComponent(courseId)}/structure`, {
    signal: options.signal,
  });
}

export async function getStudentLesson(
  courseId: string,
  sectionId: string,
  expectedEditionId?: string | null,
  options: { signal?: AbortSignal } = {},
): Promise<StudentLessonRead> {
  const query = expectedEditionId
    ? `?expected_edition_id=${encodeURIComponent(expectedEditionId)}`
    : "";
  return api<StudentLessonRead>(
    `/courses/${encodeURIComponent(courseId)}/sections/${encodeURIComponent(sectionId)}/lesson${query}`,
    { signal: options.signal },
  );
}

export async function getLearningSummary(
  courseId: string,
  expectedEditionId?: string | null,
  options: { signal?: AbortSignal } = {},
): Promise<CourseLearningSummary> {
  const query = expectedEditionId
    ? `?expected_edition_id=${encodeURIComponent(expectedEditionId)}`
    : "";
  return api<CourseLearningSummary>(
    `/courses/${encodeURIComponent(courseId)}/learning${query}`,
    { signal: options.signal },
  );
}

export type ObjectiveProgressFact = {
  question_id: string;
  question_revision: number;
  attempt_count: number;
  ever_correct: boolean;
  last_attempt_at: string | null;
};
export type CourseObjectiveProgress = {
  version: "course-objective-progress.v1";
  course_id: string;
  edition_id: string | null;
  items: ObjectiveProgressFact[];
};
export function getCourseObjectiveProgress(
  courseId: string,
  expectedEditionId: string,
  options: { signal?: AbortSignal } = {},
): Promise<CourseObjectiveProgress> {
  return api<CourseObjectiveProgress>(`/courses/${encodeURIComponent(courseId)}/objective-progress?expected_edition_id=${encodeURIComponent(expectedEditionId)}`, { signal: options.signal });
}

export async function getAllCourseProblems(
  courseId: string,
  expectedEditionId: string,
  options: { signal?: AbortSignal } = {},
): Promise<CatalogPage<ProblemSearchItem>> {
  const params = { course_id: courseId, expected_edition_id: expectedEditionId, page_size: 100 };
  const first = await searchProblems({ ...params, page: 1 }, options);
  const items = [...first.items], seen = new Set(items.map(item => item.id));
  if (seen.size !== items.length) throw new Error("课程编程题分页重复，请重新读取。");
  let page = first.page;
  while (items.length < first.total) {
    const next = await searchProblems({ ...params, page: ++page }, options);
    if (next.page !== page || next.total !== first.total || !next.items.length ||
        new Set(next.items.map(item => item.id)).size !== next.items.length || next.items.some(item => seen.has(item.id)))
      throw new Error("课程编程题在读取时发生变化或分页不完整，请重新读取。");
    for (const item of next.items) { seen.add(item.id); items.push(item); }
  }
  if (items.length !== first.total) throw new Error("课程编程题分页不完整，请重新读取。");
  return { ...first, items };
}

export async function putLearningPosition(
  courseId: string,
  payload: LearningPositionWrite,
): Promise<LearningPositionResult> {
  return put<LearningPositionResult>(
    `/courses/${encodeURIComponent(courseId)}/learning-position`,
    payload,
  );
}
