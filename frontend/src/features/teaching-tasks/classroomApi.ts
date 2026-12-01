import { api, post, put } from "../../api";

export type RosterStudent = { id: string; username: string; display_name: string };
export type ManagedClassroom = {
  id: string; course_id: string; title: string; roster_token: string; members: RosterStudent[];
};
export type ClassroomList = {
  course_id: string; classes: ManagedClassroom[]; eligible_students: RosterStudent[];
};
export const classroomListKey = (courseId: string, actorId?: string) => ["managed-classrooms", actorId ?? null, courseId];
export const listClassrooms = (courseId: string, signal?: AbortSignal) =>
  api<ClassroomList>(`/teacher/courses/${encodeURIComponent(courseId)}/classes`, { signal });
export const createClassroom = (courseId: string, data: { id: string; title: string }) =>
  post<ManagedClassroom>(`/teacher/courses/${encodeURIComponent(courseId)}/classes`, data);
export const saveClassroomMembers = (classId: string, data: { expected_roster_token: string; student_ids: string[] }) =>
  put<ManagedClassroom>(`/teacher/classes/${encodeURIComponent(classId)}/members`, data);
export const createClassroomStudent = (classId: string, data: {
  id: string; username: string; display_name: string; initial_password: string; expected_roster_token: string;
}) => post<ManagedClassroom>(`/teacher/classes/${encodeURIComponent(classId)}/students`, data);
