/** test_mock paged catalog responses for editor integration tests. */
export function testMockCatalog(path: string, nodes: { id: string; kind: string; name: string }[]) {
  if (!path.startsWith("/knowledge?") && !path.startsWith("/problems?")) return undefined;
  const query = new URL(path, "http://test_mock").searchParams;
  const ids = query.getAll("ids");
  const items = path.startsWith("/knowledge?")
    ? nodes.filter(n => n.kind === "KnowledgePoint").map(n => ({
      id: n.id, name: n.name, description_excerpt: "", course_id: "c",
      chapter_id: null, chapter_name: null, section_id: null, section_name: null,
      persisted: false, is_demo: false,
    }))
    : [{ id: "p", course_id: "c", title: "循环练习题", difficulty: 1, is_demo: false,
      description_excerpt: "", knowledge_ids: [], knowledge_tags: [],
      publication_scope: "teacher_only", authoring_verification: "legacy_unverified" }];
  const filtered = items.filter(n => !ids.length || ids.includes(n.id));
  return { items: filtered, total: filtered.length, page: 1, page_size: 20,
    scope: { course_id: "c", edition_id: query.get("edition_id"), edition_revision: Number(query.get("expected_revision")) } };
}
