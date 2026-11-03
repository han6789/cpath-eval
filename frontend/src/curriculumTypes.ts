export type CurriculumSource = {
  kind: "manual" | "existing" | "document" | "restricted";
  reference_id?: string | null;
  revision?: string;
  locator: string;
  quote?: string;
  chunk_id?: string | null;
  char_start?: number | null;
  char_end?: number | null;
};
export type CurriculumNode = {
  id: string;
  kind: "Chapter" | "Section" | "KnowledgePoint" | "Skill" | "ErrorPattern";
  name: string;
  description: string;
  parent_id: string | null;
  position: number;
  knowledge_type: "概念" | "操作" | "策略";
  is_demo: boolean;
  source: CurriculumSource;
};
export type CurriculumRelation = {
  source: string;
  target: string;
  kind: "PREREQUISITE_OF" | "SIMILAR_TO" | "INDICATES_GAP_IN";
  reason: string;
  provenance: CurriculumSource;
};
export type CurriculumResource = {
  kind: "problem" | "project" | "card" | "document";
  target_id: string;
  knowledge_ids: string[];
  skill_ids?: string[];
  visibility: "student" | "teacher";
  source: CurriculumSource;
};
export type CurriculumBase = {
  nodes: CurriculumNode[];
  relations: CurriculumRelation[];
  resources: CurriculumResource[];
  extraction?: {
    version: "course-extraction.v1";
    document_id: string;
    document_revision: string;
    event_key: string;
    model: string;
    intent: "outline" | "concepts" | "prerequisites";
    chunk_ids: string[];
    nodes: { node_id: string; name: string; kind: CurriculumNode["kind"]; source: CurriculumSource; confidence: number; matches: string[]; resolution: "pending" | "keep" | "merge" | "drop"; target_id: string | null }[];
    relations: { id: string; source: string; target: string; kind: string; reason: string; provenance: CurriculumSource; confidence: number; resolution: "pending" | "keep" | "drop" }[];
    warnings: string[];
  } | null;
};
export type CurriculumV1 = CurriculumBase & { version: "course-ontology.v1" };
export type Curriculum = CurriculumV1 | (CurriculumBase & {
  version: "course-ontology.v2";
  lessons: import("./lessonTypes").Lesson[];
});
export type CourseEdition = {
  id: string;
  course_id: string;
  number: number;
  revision: number;
  status: "draft" | "in_review" | "approved" | "rejected" | "published";
  origin: string;
  base_id?: string | null;
  source_body_id?: string | null;
  current: boolean;
  curriculum: Curriculum;
  reviews: { reviewer_id: string; reason: string; approved: boolean }[];
};
