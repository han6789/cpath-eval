/** test_mock synthetic publications; real Essential C geometry is checked separately. */
import { expect, it } from "vitest";
import { ancestors, findKnowledge, layoutMap, NODE_HEIGHT, NODE_WIDTH } from "../features/knowledge-map/model";
import type { KnowledgeMapData, MapNode } from "../features/knowledge-map/model";

export function fixture(chapters = 3, sections = 3, points = 5): KnowledgeMapData {
  const nodes: MapNode[] = [{ id: "course", kind: "Course", name: "测试课程", description: "", parent_id: null, chapter_id: null, section_ids: [], source: null, position: 0 }];
  for (let c = 0; c < chapters; c++) {
    const chapter = `chapter-${c}`;
    nodes.push({ id: chapter, kind: "Chapter", name: `章节${c}`, description: "", parent_id: "course", chapter_id: chapter, section_ids: [], source: null, position: c });
    for (let s = 0; s < sections; s++) {
      const section = `${chapter}-section-${s}`;
      nodes.push({ id: section, kind: "Section", name: `小节${c}-${s}`, description: "", parent_id: chapter, chapter_id: chapter, section_ids: [section], source: null, position: s });
      for (let k = 0; k < points; k++) nodes.push({ id: `${section}-k-${k}`, kind: "KnowledgePoint", name: `指针${c}-${s}-${k}`, description: "测试知识简介", parent_id: section, chapter_id: chapter, section_ids: [section], source: null, position: k });
    }
  }
  return { version: "course-knowledge-map.v1", course_id: "course", title: "测试课程", status: "published", edition_id: "v1", number: 1, nodes, edges: nodes.filter(n => n.parent_id).map(n => ({ source: n.parent_id!, target: n.id, kind: "CONTAINS" })), counts: { chapters, sections: chapters * sections, knowledge_points: chapters * sections * points }, message: "test_mock" };
}

it("keeps collapsed overview compact and reveals only explicitly opened subtrees", () => {
  const data = fixture();
  expect(layoutMap(data, new Set()).nodes).toHaveLength(4);
  const open = new Set(["chapter-0", "chapter-0-section-0"]);
  const view = layoutMap(data, open);
  expect(view.nodes).toHaveLength(12);
  expect(view.nodes.filter(n => n.kind === "KnowledgePoint")).toHaveLength(5);
  expect(data.nodes).toHaveLength(58);
  expect(layoutMap(data, new Set()).nodes).toHaveLength(4);
});

it("has no overlapping node rectangles even for a fully expanded 1200-point publication", () => {
  const data = fixture(10, 12, 10), view = layoutMap(data, new Set(data.nodes.map(n => n.id)));
  expect(view.nodes).toHaveLength(data.nodes.length);
  const collisions: string[] = [];
  for (let i = 0; i < view.nodes.length; i++) for (let j = i + 1; j < view.nodes.length; j++) {
    const a = view.nodes[i], b = view.nodes[j];
    if (Math.abs(a.x - b.x) < NODE_WIDTH && Math.abs(a.y - b.y) < NODE_HEIGHT) collisions.push(`${a.id}:${b.id}`);
  }
  expect(collisions).toEqual([]);
  expect(view.edges).toHaveLength(view.nodes.length - 1);
});

it("filters strictly to a chapter and returns complete searchable knowledge", () => {
  const data = fixture(6, 4, 4);
  expect(findKnowledge(data, "指针")).toHaveLength(96);
  expect(findKnowledge(data, "指针", "chapter-2")).toHaveLength(16);
  const node = findKnowledge(data, "指针2-3-3")[0];
  expect(ancestors(data.nodes, node.id).map(n => n.kind)).toEqual(["Course", "Chapter", "Section", "KnowledgePoint"]);
  const view = layoutMap(data, new Set(data.nodes.map(n => n.id)), "chapter-2");
  expect(view.nodes.every(n => n.kind === "Course" || n.chapter_id === "chapter-2")).toBe(true);
  expect(view.nodes).toHaveLength(22);
});
