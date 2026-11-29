/** test_mock: response boundary tests; no external service or student evaluation. */
import { expect, it } from "vitest";
import { readMarkdownImportApply, readMarkdownImportPreview } from "../lectureMarkdownImportTypes";
import { testMockImportApplied, testMockImportEdition, testMockImportPreview, testMockImportRequest } from "./markdownImportFixture";

it("test_mock: validates the original fenced Markdown, exact input identity, and append-only application", () => {
  const before = testMockImportEdition(), request = testMockImportRequest(), preview = testMockImportPreview(request);
  expect(readMarkdownImportPreview(preview, before, request)).toEqual(preview);
  const checked = readMarkdownImportApply(testMockImportApplied(before, preview), before, preview);
  expect(checked.sectionIds).toEqual(["md-section-test"]); expect(checked.edition.revision).toBe(4);
  expect(checked.edition.curriculum.resources).toEqual(before.curriculum.resources);
});
it("test_mock: accepts problem previews and empty blocks so the teacher can fix source lines", () => {
  const request = { ...testMockImportRequest(), markdown: "# 新章\n## 新节\n", section_knowledge: [] }, preview = testMockImportPreview(request);
  expect(readMarkdownImportPreview(preview, testMockImportEdition(), request).issues.map(issue => issue.code)).toEqual(["missing_knowledge", "empty_section"]);
});
it.each(["edition", "revision", "fingerprint", "counts", "source", "body", "heading", "knowledge", "ranges", "can_apply"])("test_mock: refuses corrupted preview %s", field => {
  const request = testMockImportRequest(), preview = testMockImportPreview(request), section = preview.chapters[0].sections[0];
  if (field === "edition") preview.edition_id = "foreign";
  if (field === "revision") preview.revision++;
  if (field === "fingerprint") preview.fingerprint = "invalid";
  if (field === "counts") preview.counts.blocks++;
  if (field === "source") section.blocks[0].body.origin = "textbook_quote";
  if (field === "body") section.blocks[0].body.text = "伪造正文";
  if (field === "heading") section.title = "伪造标题";
  if (field === "knowledge") section.knowledge_ids = ["foreign"];
  if (field === "ranges") section.blocks[0].end_line++;
  if (field === "can_apply") preview.can_apply = false;
  expect(() => readMarkdownImportPreview(preview, testMockImportEdition(), request)).toThrow(/不匹配/);
});
it.each(["edition", "course", "revision", "fingerprint", "old-body", "old-resource", "old-node", "new-body", "section-id", "new-node", "relation", "extraction"])("test_mock: refuses destructive or foreign application %s", field => {
  const before = testMockImportEdition(), preview = testMockImportPreview(testMockImportRequest()), response = testMockImportApplied(before, preview);
  if (field === "edition") response.edition.id = "foreign";
  if (field === "course") response.edition.course_id = "foreign";
  if (field === "revision") response.edition.revision++;
  if (field === "fingerprint") response.import.fingerprint = "b".repeat(64);
  const curriculum = response.edition.curriculum;
  if (curriculum.version !== "course-ontology.v2") throw new Error("test_mock fixture");
  if (field === "old-body") curriculum.lessons[0].title = "覆盖";
  if (field === "old-resource") curriculum.resources = [];
  if (field === "old-node") curriculum.nodes[0].name = "覆盖";
  if (field === "new-body") curriculum.lessons[1].title = "伪造";
  if (field === "section-id") response.import.section_ids = ["foreign"];
  if (field === "new-node") curriculum.nodes[3].parent_id = "foreign";
  if (field === "relation") curriculum.relations = [{ source: "k", target: "k", kind: "SIMILAR_TO", reason: "test_mock", provenance: { kind: "manual", locator: "test_mock" } }];
  if (field === "extraction") Reflect.deleteProperty(curriculum, "extraction");
  expect(() => readMarkdownImportApply(response, before, preview)).toThrow(/不匹配/);
});
it("test_mock: explicit mapping reuses a real chapter while appending only the new section", () => {
  const before = testMockImportEdition(), request = { ...testMockImportRequest(), chapter_mappings: [{ line: 1, target_chapter_id: "old-chapter" }] }, preview = testMockImportPreview(request);
  expect(readMarkdownImportPreview(preview, before, request).counts.new_nodes).toBe(1);
  expect(readMarkdownImportApply(testMockImportApplied(before, preview), before, preview).edition.curriculum.nodes).toHaveLength(4);
});
