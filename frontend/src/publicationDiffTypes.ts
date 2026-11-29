import type { CourseEdition } from "./curriculumTypes";

export type PublicationDiffEdition = Pick<CourseEdition, "id" | "number" | "revision" | "status">;
export type PublicationDiffSection = { id: string; title: string };
export type PublicationChangeType = "added" | "removed" | "renamed" | "moved" | "updated";
export type PublicationDiffField = {
  key: string;
  label: string;
  before: string | null;
  after: string | null;
  visibility: "student" | "teacher";
};
export type PublicationChange = {
  id: string;
  category: "structure" | "lesson" | "relation" | "resource" | "review";
  target_id: string;
  label: string;
  change_types: PublicationChangeType[];
  visibility: "student" | "teacher" | "mixed";
  sections_before: PublicationDiffSection[];
  sections_after: PublicationDiffSection[];
  fields: PublicationDiffField[];
};
export type PublicationDiffResult = {
  schema_version: "publication-diff.v1";
  course_id: string;
  candidate: PublicationDiffEdition;
  published: PublicationDiffEdition | null;
  base_matches_published: boolean;
  is_current: boolean;
  summary: { total: number; added: number; removed: number; renamed: number; moved: number; updated: number; affected_sections: number };
  changes: PublicationChange[];
  notices: string[];
};

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const textOrNull = (value: unknown) => value === null || typeof value === "string";
const sectionList = (value: unknown) => Array.isArray(value) && value.every(section => object(section) && typeof section.id === "string" && typeof section.title === "string");
const statuses = new Set(["draft", "in_review", "approved", "rejected", "published"]);
const editionShape = (value: unknown) => object(value) && typeof value.id === "string" && count(value.number) && count(value.revision) && typeof value.status === "string" && statuses.has(value.status);

/** Fail closed before a response can be presented as a successful comparison. */
export function validatePublicationDiff(value: unknown, edition: Pick<CourseEdition, "id" | "course_id" | "number" | "revision" | "status">): PublicationDiffResult {
  if (!object(value) || value.schema_version !== "publication-diff.v1" || value.course_id !== edition.course_id ||
      !object(value.candidate) || value.candidate.id !== edition.id || value.candidate.number !== edition.number ||
      value.candidate.revision !== edition.revision || value.candidate.status !== edition.status)
    throw new Error("发布差异返回的课程、版本或修订与当前选择不一致，请重新读取。");

  const valid = editionShape(value.candidate) && (value.published === null || editionShape(value.published)) &&
    typeof value.base_matches_published === "boolean" && typeof value.is_current === "boolean" && object(value.summary) &&
    ["total", "added", "removed", "renamed", "moved", "updated", "affected_sections"].every(key => count((value.summary as Record<string, unknown>)[key])) &&
    Array.isArray(value.notices) && value.notices.every(notice => typeof notice === "string") &&
    Array.isArray(value.changes) && value.changes.every(change => object(change) && typeof change.id === "string" &&
      ["structure", "lesson", "relation", "resource", "review"].includes(String(change.category)) &&
      typeof change.target_id === "string" && typeof change.label === "string" &&
      ["student", "teacher", "mixed"].includes(String(change.visibility)) &&
      Array.isArray(change.change_types) && change.change_types.length > 0 && change.change_types.every(type => ["added", "removed", "renamed", "moved", "updated"].includes(String(type))) &&
      sectionList(change.sections_before) && sectionList(change.sections_after) &&
      Array.isArray(change.fields) && change.fields.every(field => object(field) && typeof field.key === "string" && typeof field.label === "string" &&
        textOrNull(field.before) && textOrNull(field.after) && ["student", "teacher"].includes(String(field.visibility))));
  if (!valid)
    throw new Error("发布差异数据不完整，无法确认本次改动，请重新读取。");
  const data = value as PublicationDiffResult;
  const affectedSections = new Set(data.changes.flatMap(change => [...change.sections_before, ...change.sections_after].map(section => section.id))).size;
  const sameEdition = data.published?.id === data.candidate.id;
  if (data.summary.total !== data.changes.length ||
      new Set(data.changes.map(change => change.id)).size !== data.changes.length ||
      (["added", "removed", "renamed", "moved", "updated"] as const).some(type => data.summary[type] !== data.changes.filter(change => change.change_types.includes(type)).length) ||
      data.summary.affected_sections !== affectedSections ||
      (data.published !== null && data.published.status !== "published") ||
      data.is_current !== sameEdition ||
      (sameEdition && (data.candidate.status !== "published" || data.published?.number !== data.candidate.number || data.published.revision !== data.candidate.revision)))
    throw new Error("发布差异数据不完整，无法确认本次改动，请重新读取。");
  return data;
}
