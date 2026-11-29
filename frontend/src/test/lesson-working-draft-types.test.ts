/** test_mock: runtime contracts and account-scoped local preservation. */
import { expect, it } from "vitest";
import { checkedWorkingDraft, clearLocalLesson, localLessonKey, makeLocalDraft, readLessonBackupStore, readLocalLesson,
  snapshotOfLocal, validLocalDraft, validWorkingContent, workingFingerprint, writeLocalLesson } from "../lessonWorkingDraftTypes";
import { workingEnvelope, workingScope, workingSnapshot } from "./lessonWorkingDraftFixture";

it("test_mock: accepts semantically unfinished content while rejecting executable or extra properties", () => {
  const snapshot = workingSnapshot();
  Object.assign(snapshot.editor_state.content, { title: "", knowledge_ids: [], blocks: [], resource_links: [] });
  expect(checkedWorkingDraft(workingEnvelope(snapshot, 1), workingScope).draft?.editor_state.content.title).toBe("");
  const content = workingSnapshot().editor_state.content;
  expect(validWorkingContent({ ...content, hidden_tests: ["test_mock_secret"] })).toBe(false);
  expect(validWorkingContent({ ...content, blocks: [{ id: "test_mock_code", type: "code", language: "c", code: content.blocks[0].type === "explanation" ? content.blocks[0].body : null,
    explanation: { text: "", origin: "teacher", citation_ids: [], note: "" }, execution_status: "not_run" }] })).toBe(false);
});

it.each(["origin", "source", "relation", "resource", "status"])("test_mock: rejects array coercion in %s enum", field => {
  const envelope = workingEnvelope(workingSnapshot(), 1), content = envelope.draft!.editor_state.content;
  const loose = content as unknown as Record<string, unknown>;
  if (field === "origin") (content.blocks[0] as unknown as { body: { origin: unknown } }).body.origin = ["teacher"];
  if (field === "source") loose.citations = [{ id: "test_mock_quote", source: { kind: ["manual"], locator: "test_mock" } }];
  if (field === "relation") loose.relation_refs = [{ source: "a", target: "b", kind: ["SIMILAR_TO"] }];
  if (field === "resource") loose.resource_links = [{ kind: ["card"], target_id: "a" }];
  if (field === "status") (envelope.current as unknown as { edition_status: unknown }).edition_status = ["draft"];
  expect(() => checkedWorkingDraft(envelope, workingScope)).toThrow();
});

it("test_mock: validates code-point bounds, citation nullability and canonical fingerprint defaults", () => {
  const snapshot = workingSnapshot("😀".repeat(2000));
  expect(validWorkingContent(snapshot.editor_state.content)).toBe(true);
  snapshot.editor_state.content.title += "😀";
  expect(validWorkingContent(snapshot.editor_state.content)).toBe(false);
  snapshot.editor_state.content.title = "";
  snapshot.editor_state.content.citations = [{ id: "test_mock_q", source: { kind: "manual", locator: "" } }];
  const expanded = structuredClone(snapshot);
  Object.assign(expanded.editor_state.content.citations[0].source, { reference_id: null, revision: "", quote: "", chunk_id: null, char_start: null, char_end: null });
  expect(workingFingerprint(snapshot)).toBe(workingFingerprint(expanded));
  (snapshot.editor_state.content.citations[0].source as unknown as { revision: unknown }).revision = null;
  expect(validWorkingContent(snapshot.editor_state.content)).toBe(false);
});

it("test_mock: normalizes object key order but preserves array order", () => {
  const snapshot = workingSnapshot();
  const reordered = { editor_state: { reason: snapshot.editor_state.reason, content: { ...snapshot.editor_state.content }, version: "lesson-working-draft.v1" as const },
    base_content_revision: 2, base_edition_revision: 3 };
  expect(workingFingerprint(snapshot)).toBe(workingFingerprint(reordered));
  reordered.editor_state.content.knowledge_ids = ["b", "a"];
  snapshot.editor_state.content.knowledge_ids = ["a", "b"];
  expect(workingFingerprint(snapshot)).not.toBe(workingFingerprint(reordered));
});

it("test_mock: rejects wrong scope and separates IDs containing colons", () => {
  expect(() => checkedWorkingDraft(workingEnvelope(workingSnapshot(), 1, { ...workingScope, author_id: "other" }), workingScope)).toThrow();
  expect(localLessonKey({ ...workingScope, author_id: "a:b", course_id: "c" })).not.toBe(localLessonKey({ ...workingScope, author_id: "a", course_id: "b:c" }));
  const local = makeLocalDraft(workingScope, workingSnapshot(), 4, true);
  expect(validLocalDraft({ ...local, scope: { ...workingScope, author_id: "other" } }, workingScope)).toBe(false);
});

it("test_mock: leaves legacy and malformed backup data untouched and clears only the acknowledged snapshot", () => {
  const legacy = "cpatheval-authoring:test_mock_c:test_mock_v:test_mock_s";
  sessionStorage.setItem(legacy, '{"draft":{"title":"test_mock legacy secret"}}');
  expect(readLocalLesson(workingScope)).toBeNull(); clearLocalLesson(workingScope);
  expect(sessionStorage.getItem(legacy)).toContain("test_mock legacy secret");
  const local = makeLocalDraft(workingScope, workingSnapshot(), 1, true);
  writeLocalLesson(workingScope, local);
  clearLocalLesson(workingScope, workingSnapshot("test_mock newer"));
  expect(readLocalLesson(workingScope)).not.toBeNull();
  clearLocalLesson(workingScope, snapshotOfLocal(local));
  expect(readLocalLesson(workingScope)).toBeNull();
  const key = `${localLessonKey(workingScope)}:backups`;
  for (const raw of ['[{"invalid":"test_mock preserved raw"}]', "", " ", "null"]) {
    sessionStorage.setItem(key, raw);
    expect(readLessonBackupStore(workingScope).error).not.toBe("");
    expect(sessionStorage.getItem(key)).toBe(raw);
  }
});

it("test_mock: writing and clean-state cleanup preserve an invalid or wrong-account local envelope verbatim", () => {
  const key = localLessonKey(workingScope), snapshot = workingSnapshot(), local = makeLocalDraft(workingScope, snapshot, null, true);
  for (const raw of ["", " ", "null", '{invalid test_mock raw', JSON.stringify({ ...local, scope: { ...workingScope, author_id: "test_mock_other" } })]) {
    sessionStorage.setItem(key, raw);
    expect(writeLocalLesson(workingScope, local)).toBe(false);
    clearLocalLesson(workingScope); clearLocalLesson(workingScope, snapshot);
    expect(sessionStorage.getItem(key)).toBe(raw);
  }
});
