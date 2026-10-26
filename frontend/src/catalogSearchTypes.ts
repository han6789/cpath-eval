// 教师 OJ 契约 §3 冻结的共享搜索分页合同（已接入现有分页API）。
// 传 page 启用分页合同；不传 page 时后端保留现有数组响应，本模块始终显式传 page=1。
export type CatalogPageScope = {
  course_id: string | null;
  edition_id: string | null;
  edition_revision: number | null;
};

export type CatalogPage<T> = {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  scope: CatalogPageScope;
};

export type KnowledgeSearchItem = {
  id: string;
  name: string;
  description_excerpt: string;
  course_id: string | null;
  chapter_id: string | null;
  chapter_name: string | null;
  section_id: string | null;
  section_name: string | null;
  persisted: boolean;
  is_demo: boolean;
};

export type ProblemSearchItem = {
  id: string;
  course_id: string;
  title: string;
  difficulty: number;
  is_demo: boolean;
  description_excerpt: string;
  knowledge_ids: string[];
  knowledge_tags: { id: string; name: string }[];
  publication_scope: "published" | "teacher_only" | "legacy_compatibility";
  authoring_verification: "passed_at_publish" | "legacy_unverified";
  latest_submission_id?: string | null;
  latest_status?: string | null;
  has_accepted?: boolean;
};

export type KnowledgeSearchParams = {
  page: number;
  page_size?: number;
  q?: string;
  course_id?: string;
  chapter_id?: string;
  section_id?: string;
  ids?: string[];
  // 教师草稿范围：edition_id 与 expected_revision 必须同时提供，与 expected_edition_id 互斥。
  edition_id?: string;
  expected_revision?: number;
  expected_edition_id?: string;
};

export type ProblemSearchParams = {
  page: number;
  page_size?: number;
  q?: string;
  difficulty?: number;
  course_id?: string;
  section_id?: string;
  knowledge_ids?: string[];
  ids?: string[];
  edition_id?: string;
  expected_revision?: number;
  expected_edition_id?: string;
};

export type OutlineChapter = { id: string; name: string };
export type OutlineSection = { id: string; name: string; chapter_id: string | null };
export type CourseOutline = { chapters: OutlineChapter[]; sections: OutlineSection[]; edition_id?: string | null };
