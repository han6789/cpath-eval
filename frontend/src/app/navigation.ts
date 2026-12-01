import { matchPath } from "react-router-dom";
import { parseCourseSourceParams } from "../studentLearningTypes";

export type CourseScope = { courseId?: string; editionId?: string };
export const teacherWorkspaces = [
  "home",
  "courses",
  "materials",
  "curriculum",
  "graph",
  "problems",
  "overview",
  "tasks",
  "projects",
  "reviews",
  "legacy-graph",
] as const;
export type TeacherWorkspace = (typeof teacherWorkspaces)[number];
const courseWorkspaces = new Set([
  "materials",
  "curriculum",
  "graph",
  "problems",
]);
const segments: Record<TeacherWorkspace, string> = {
  home: "",
  courses: "courses",
  materials: "materials",
  curriculum: "curriculum",
  graph: "graph",
  problems: "problems",
  overview: "analytics",
  tasks: "tasks",
  projects: "projects",
  reviews: "reviews",
  "legacy-graph": "maintenance/graph",
};

export function readCourseScope(pathname: string, search: string): CourseScope {
  const params = new URLSearchParams(search);
  const source = pathname.startsWith("/practice/")
    ? parseCourseSourceParams(params)
    : null;
  const match =
    matchPath("/teacher/courses/:courseId/*", pathname) ||
    matchPath("/courses/:courseId/*", pathname);
  const courseId =
    match?.params.courseId ||
    source?.from_course ||
    params.get("course") ||
    undefined;
  const editionId = courseId
    ? source?.from_edition || params.get("edition") || undefined
    : undefined;
  return { courseId, editionId };
}

export function scopedHref(path: string, scope: CourseScope): string {
  const [target, hash] = path.split("#");
  const [pathname, search = ""] = target.split("?");
  const params = new URLSearchParams(search);
  if (scope.courseId && !matchPath("/courses/:courseId/*", pathname))
    params.set("course", scope.courseId);
  if (scope.editionId) params.set("edition", scope.editionId);
  return (
    pathname +
    (params.size ? `?${params}` : "") +
    (hash === undefined ? "" : `#${hash}`)
  );
}

export function teacherHref(
  workspace: string,
  scope: CourseScope = {},
  extra?: URLSearchParams,
): string {
  const value = teacherWorkspaces.includes(workspace as TeacherWorkspace)
    ? (workspace as TeacherWorkspace)
    : "home";
  const params = new URLSearchParams(extra);
  for (const key of ["workspace", "course", "edition"]) params.delete(key);
  const scoped = !!scope.courseId && courseWorkspaces.has(value);
  const path = scoped
    ? `/teacher/courses/${encodeURIComponent(scope.courseId!)}/${segments[value]}`
    : `/teacher${segments[value] ? `/${segments[value]}` : ""}`;
  if (scope.courseId && !scoped) params.set("course", scope.courseId);
  if (scope.editionId) params.set("edition", scope.editionId);
  return path + (params.size ? `?${params}` : "");
}

export function teacherWorkspace(pathname: string): TeacherWorkspace {
  const segment = pathname.split("/").filter(Boolean).at(-1);
  if (pathname.endsWith("/maintenance/graph")) return "legacy-graph";
  if (segment === "analytics") return "overview";
  return teacherWorkspaces.includes(segment as TeacherWorkspace)
    ? (segment as TeacherWorkspace)
    : "home";
}

export function continuePreparationHref(courseId: string): string {
  return teacherHref("curriculum", { courseId }, new URLSearchParams({ resume: "1" }));
}
