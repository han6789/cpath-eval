import { api } from "../../api";

export type TaskEvidence = { kind: string; target_id: string; event_id: string; at: string };
export type TaskKnowledge = { knowledge_id: string; name: string; status: string; evidence: TaskEvidence | null; href: string | null; reason?: string };
export type TaskProgress = {
  student_id: string; display_name: string; status: string; completed_knowledge_ids: string[];
  knowledge: TaskKnowledge[]; completed_count: number; total_count: number;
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
};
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
