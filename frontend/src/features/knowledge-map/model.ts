import type { CurriculumSource } from "../../curriculumTypes";

export type MapNode = {
  id: string; kind: "Course" | "Chapter" | "Section" | "KnowledgePoint";
  name: string; description: string; parent_id: string | null; position: number;
  chapter_id: string | null; section_ids: string[]; source: CurriculumSource | null;
};
export type KnowledgeMapData = {
  version: "course-knowledge-map.v1"; course_id: string; title: string;
  edition_id: string | null; number: number | null; status: "published" | "unpublished";
  counts: { chapters: number; sections: number; knowledge_points: number };
  relations?: { source: string; target: string; kind: "PREREQUISITE_OF" | "SIMILAR_TO"; reason?: string }[];
  nodes: MapNode[]; edges: { source: string; target: string; kind: "CONTAINS" }[]; message: string;
};
export const kindLabel = { Course: "课程", Chapter: "章节", Section: "小节", KnowledgePoint: "知识点" };
export const NODE_WIDTH = 232, NODE_HEIGHT = 80, ROW_GAP = 108, COLUMN_GAP = 308;
export type PositionedNode = MapNode & { x: number; y: number; childCount: number };

export function ancestors(nodes: MapNode[], id: string): MapNode[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const result: MapNode[] = [], seen = new Set<string>();
  let node = byId.get(id);
  while (node && !seen.has(node.id)) {
    seen.add(node.id); result.unshift(node); node = byId.get(node.parent_id || "");
  }
  return result;
}

/** Stable tidy tree: subtrees occupy disjoint vertical intervals, no force simulation. */
export function layoutMap(data: KnowledgeMapData, expanded: ReadonlySet<string>, chapter = "") {
  const validChapter = data.nodes.some(n => n.id === chapter && n.kind === "Chapter") ? chapter : "";
  const candidates = data.nodes.filter(n => !validChapter || n.kind === "Course" || n.chapter_id === validChapter);
  const children = new Map<string, MapNode[]>();
  for (const node of candidates) {
    if (!node.parent_id) continue;
    const list = children.get(node.parent_id) || [];
    list.push(node); children.set(node.parent_id, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const positioned: PositionedNode[] = [];
  let row = 0;
  const walk = (node: MapNode, depth: number): number => {
    const all = children.get(node.id) || [];
    const visible = node.kind === "Course" || expanded.has(node.id) ? all : [];
    const ys = visible.map(child => walk(child, depth + 1));
    const y = ys.length ? (ys[0] + ys[ys.length - 1]) / 2 : row++ * ROW_GAP + 60;
    positioned.push({ ...node, x: 148 + depth * COLUMN_GAP, y, childCount: all.length });
    return y;
  };
  const root = candidates.find(n => n.kind === "Course");
  if (root) walk(root, 0);
  const ids = new Set(positioned.map(n => n.id));
  return { nodes: positioned, edges: data.edges.filter(e => ids.has(e.source) && ids.has(e.target)) };
}

export function findKnowledge(data: KnowledgeMapData, search: string, chapter = "") {
  const query = search.trim().toLocaleLowerCase();
  return query ? data.nodes.filter(n => n.kind === "KnowledgePoint" && (!chapter || n.chapter_id === chapter)
    && `${n.name} ${n.description}`.toLocaleLowerCase().includes(query)) : [];
}
