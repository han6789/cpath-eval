import { api, ApiError, post } from "../../api";
import { teacherHref } from "../../app/navigation";
import type { EvidenceReference } from "../adaptive-learning/api";

export type TaskEvidence = { kind: string; target_id: string; event_id: string; at: string };
export type TaskKnowledge = { knowledge_id: string; name: string; status: string; evidence: TaskEvidence | null; href: string | null; reason?: string };
export type TaskProgress = {
  student_id: string; display_name: string; status: string; completed_knowledge_ids: string[];
  knowledge: TaskKnowledge[]; completed_count: number; total_count: number;
  follow_up_summary?: { total: number; closed: number };
};
export type TeachingTask = {
  id: string; request_id?: string; course_id: string; edition_id: string; class_id: string;
  title: string; instruction: string; kind: string; knowledge_ids: string[]; due_at: string | null;
  created_at: string; status: string; overdue: boolean; revision: number;
  recipients?: TaskProgress[]; progress?: TaskProgress; activity_note?: string;
};
export type TaskPage = { items: TeachingTask[]; total: number; limit: number; offset: number };
export type TaskWrite = {
  request_id: string; title: string; instruction: string; class_id: string; student_ids: string[];
  expected_edition_id: string; knowledge_ids: string[]; due_at: string | null; kind: "knowledge_practice";
  follow_ups?: { student_id: string; knowledge_id: string; trigger: { kind: "objective" | "programming"; id: string } }[];
};
export type TaskFollowUp = {
  id: string; knowledge_id: string; revision: number;
  state: "needs_correction" | "awaiting_independent_check" | "awaiting_teacher_feedback" | "closed" | "needs_review";
  reason: string; trigger: EvidenceReference; correction: EvidenceReference | null; resolved_by: EvidenceReference | null;
  review: null | { reviewer_id: string; reviewed_at: string; feedback: string; checked_at: string; model: string;
    trigger: EvidenceReference; correction: EvidenceReference | null; resolved_by: EvidenceReference };
  can_review: boolean;
  next_action: { kind: "correction" | "independent_check" | "wait" | "needs_content" | "teacher_feedback" | "none";
    href: string | null; reason: string; available_at: string | null };
};
export type TaskFollowUpPage = { task_id: string; student_id: string; items: TaskFollowUp[] };
export type FollowUpReviewWrite = { request_id: string; expected_revision: number; feedback: string };
export function followUpTaskHref(course: string, edition: string | null, student: string, knowledge: string,
  trigger: EvidenceReference, classId?: string | null) {
  const params = new URLSearchParams({ student, knowledge, follow_up_kind: trigger.kind, follow_up_id: trigger.id });
  if (classId) params.set("class", classId);
  return teacherHref("tasks", { courseId: course, editionId: edition || undefined }, params);
}
export async function readTaskFollowUps(course: string, task: string, student: string, teacher: boolean, signal?: AbortSignal) {
  if (!student) throw new Error("请先选择跟进学生。");
  const path = teacher
    ? `/teacher/teaching-tasks/${encodeURIComponent(task)}/follow-ups?student_id=${encodeURIComponent(student)}`
    : `/courses/${encodeURIComponent(course)}/teaching-tasks/${encodeURIComponent(task)}/follow-ups`;
  const result = await api<TaskFollowUpPage>(path, { signal });
  if (!result || result.task_id !== task || result.student_id !== student || !Array.isArray(result.items))
    throw new ApiError("定向跟进返回的任务或学生范围不一致，请重新读取。", 200);
  return result;
}
export async function reviewTaskFollowUp(task: string, followUp: string, value: FollowUpReviewWrite) {
  const result = await post<TaskFollowUp>(`/teacher/teaching-tasks/${encodeURIComponent(task)}/follow-ups/${encodeURIComponent(followUp)}/review`, value);
  if (!result || result.id !== followUp || result.state !== "closed" || result.review?.feedback !== value.feedback)
    throw new ApiError("反馈返回的跟进或内容不一致；写入结果待确认，请先重新读取跟进状态。", 200, true);
  return result;
}
export function taskListPath(courseId: string, teacher: boolean, offset = 0) {
  return `${teacher ? "/teacher" : ""}/courses/${encodeURIComponent(courseId)}/teaching-tasks?limit=20&offset=${offset}`;
}
export async function readTasks(courseId: string, teacher: boolean, offset: number, signal?: AbortSignal) {
  const result = await api<TaskPage>(taskListPath(courseId, teacher, offset), { signal });
  if (!result || !Array.isArray(result.items) || result.items.some(item => item.course_id !== courseId))
    throw new Error("教学任务返回的课程范围不一致，请重新读取。");
  return result;
}
export const taskStateLabel: Record<string, string> = {
  active: "进行中", pending: "待完成", completed: "活动已完成", cancelled: "已取消",
  in_progress: "正在执行",
  withdrawn: "已退班", version_changed: "课程换版·需教师复核", needs_review: "资源变化·需教师复核",
  locked: "等待先修", needs_content: "等待教师补充", unavailable: "暂不可执行",
};
