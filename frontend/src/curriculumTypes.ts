export type CurriculumSource = {
  kind: "manual" | "existing" | "document" | "restricted";
  reference_id?: string | null;
  revision?: string;
  locator: string;
  quote?: string;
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
export type Curriculum = {
  version: "course-ontology.v1";
  nodes: CurriculumNode[];
  relations: CurriculumRelation[];
  resources: CurriculumResource[];
};
export type CourseEdition = {
  id: string;
  course_id: string;
  number: number;
  revision: number;
  status: "draft" | "in_review" | "approved" | "rejected" | "published";
  origin: string;
  current: boolean;
  curriculum: Curriculum;
  reviews: { reviewer_id: string; reason: string; approved: boolean }[];
};
