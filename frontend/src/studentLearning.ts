// I4 学生学习中心唯一 API 封装（契约 §3/§6；URL 与响应字段不散落到组件）。
// 学习摘要与位置写入为 I4 §6 拟新增接口：后端尚未实现（联调依赖），
// 前端按冻结 DTO 调用真实路径并以失败状态呈现，不用本地数据冒充服务器状态。
import { api, put } from "./api";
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

// 客观题没有"按课程汇总本人作答"的接口；学习报告只返回本人最近 100 条作答记录。
// 因此这里的事实只能表述为"最近记录"，不能据此断言某题从未作答。
export const OBJECTIVE_RECORD_WINDOW = 100;

export type ObjectiveAttemptFact = {
  question_id: string;
  correct: boolean;
  created_at: string;
};

export async function getRecentObjectiveAttempts(
  options: { signal?: AbortSignal } = {},
): Promise<ObjectiveAttemptFact[]> {
  const report = await api<{ objective_attempts?: ObjectiveAttemptFact[] }>("/learning/report", {
    signal: options.signal,
  });
  return report.objective_attempts ?? [];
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
