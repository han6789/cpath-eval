import type { LessonResourceRef } from "./lessonTypes";

export type LessonResourceKind = LessonResourceRef["kind"];
export type LessonResourceScope = {
  course_id: string;
  edition_id: string;
  section_id: string;
  edition_revision: number;
  knowledge_ids: string[];
};
export type LessonResourceOption = {
  kind: LessonResourceKind;
  id: string;
  title: string;
  knowledge_ids: string[];
  revision: string;
  is_demo: boolean | null;
  source_type: string | null;
  description_excerpt: string;
  binding_visibility: "teacher" | "student" | null;
  in_lesson: boolean;
  selectable: boolean;
  blocked_reasons: string[];
  authoring_verification: "passed_at_publish" | "legacy_unverified" | null;
};
export type LessonResourcePage = {
  items: LessonResourceOption[];
  total: number;
  page: number;
  page_size: number;
  scope: LessonResourceScope;
};
export type LessonResourcePreview = {
  item: LessonResourceOption & {
    preview: {
      sections: { label: string; text: string }[];
      truncated: boolean;
      notices: string[];
    };
  };
  scope: LessonResourceScope;
};

export const lessonResourceKey = (ref: LessonResourceRef) =>
  `${ref.kind}:${ref.target_id}`;
const kinds: readonly string[] = ["problem", "project", "card", "document"];
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const stringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const sameIds = (a: string[], b: string[]) =>
  a.length === b.length &&
  new Set(a).size === a.length &&
  [...a].sort().every((id, index) => id === [...b].sort()[index]);

function checkedScope(
  value: unknown,
  expected: LessonResourceScope,
): LessonResourceScope {
  if (
    !record(value) ||
    value.course_id !== expected.course_id ||
    value.edition_id !== expected.edition_id ||
    value.section_id !== expected.section_id ||
    value.edition_revision !== expected.edition_revision ||
    !stringArray(value.knowledge_ids) ||
    !sameIds(value.knowledge_ids, expected.knowledge_ids)
  ) {
    throw new Error(
      "资源返回的课程、版本、小节、修订或知识范围与当前编辑内容不一致，请重新读取。",
    );
  }
  return { ...expected, knowledge_ids: [...value.knowledge_ids] };
}

function checkedItem(value: unknown): LessonResourceOption {
  if (
    !record(value) ||
    typeof value.kind !== "string" ||
    !kinds.includes(value.kind) ||
    typeof value.id !== "string" ||
    !value.id ||
    typeof value.title !== "string" ||
    !stringArray(value.knowledge_ids) ||
    typeof value.revision !== "string" ||
    !value.revision ||
    !(value.is_demo === null || typeof value.is_demo === "boolean") ||
    !(value.source_type === null || typeof value.source_type === "string") ||
    typeof value.description_excerpt !== "string" ||
    ![null, "teacher", "student"].includes(
      value.binding_visibility as null | string,
    ) ||
    typeof value.in_lesson !== "boolean" ||
    typeof value.selectable !== "boolean" ||
    !stringArray(value.blocked_reasons) ||
    ![null, "passed_at_publish", "legacy_unverified"].includes(
      value.authoring_verification as null | string,
    )
  ) {
    throw new Error("资源数据不完整，请重新读取后核对。");
  }
  if (
    value.selectable &&
    (value.blocked_reasons.length > 0 || value.binding_visibility === "teacher")
  ) {
    throw new Error("资源可关联状态与阻塞原因不一致，请重新读取后核对。");
  }
  return value as LessonResourceOption;
}

export function validateLessonResourcePage(
  value: unknown,
  expected: LessonResourceScope,
  page: number,
  pageSize: number,
  kind: LessonResourceKind | "",
): LessonResourcePage {
  if (!record(value)) throw new Error("资源数据不完整，请重新读取后核对。");
  const scope = checkedScope(value.scope, expected);
  if (
    !Array.isArray(value.items) ||
    !Number.isInteger(value.total) ||
    (value.total as number) < 0 ||
    value.page !== page ||
    value.page_size !== pageSize ||
    value.items.length > pageSize ||
    (value.total as number) < value.items.length
  )
    throw new Error("资源分页数据不完整，请重新读取后核对。");
  const items = value.items.map(checkedItem);
  if (
    new Set(items.map((item) => `${item.kind}:${item.id}`)).size !==
      items.length ||
    (kind && items.some((item) => item.kind !== kind))
  )
    throw new Error("资源列表存在重复或类型范围不一致，请重新读取后核对。");
  return {
    items,
    scope,
    total: value.total as number,
    page,
    page_size: pageSize,
  };
}

export function validateLessonResourcePreview(
  value: unknown,
  expected: LessonResourceScope,
  ref: LessonResourceRef,
): LessonResourcePreview {
  if (!record(value)) throw new Error("资源预览数据不完整，请重新读取后核对。");
  const scope = checkedScope(value.scope, expected);
  const item = checkedItem(value.item);
  const preview = record(value.item) ? value.item.preview : null;
  if (
    item.kind !== ref.kind ||
    item.id !== ref.target_id ||
    !record(preview) ||
    !Array.isArray(preview.sections) ||
    !preview.sections.every(
      (section) =>
        record(section) &&
        typeof section.label === "string" &&
        typeof section.text === "string" &&
        section.text.length <= 6000,
    ) ||
    preview.sections.reduce(
      (total, section) => total + (section as { text: string }).text.length,
      0,
    ) > 18000 ||
    typeof preview.truncated !== "boolean" ||
    !stringArray(preview.notices)
  )
    throw new Error("资源预览数据不完整或与当前资源不一致，请重新读取后核对。");
  return {
    item: {
      ...item,
      preview: preview as LessonResourcePreview["item"]["preview"],
    },
    scope,
  };
}
