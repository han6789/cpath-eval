import type { LessonWriteContent } from "./lessonTypes";
import { visualSpecIssues } from "./visualizationTypes";

export type WorkingScope = { course_id: string; edition_id: string; section_id: string; author_id: string };
export type WorkingEditorState = { version: "lesson-working-draft.v1"; content: LessonWriteContent; reason: string };
export type WorkingSnapshot = { base_edition_revision: number; base_content_revision: number; editor_state: WorkingEditorState };
export type LessonWorkingDraft = {
  scope: WorkingScope;
  revision: number;
  draft: (WorkingSnapshot & { updated_at: string }) | null;
  current: { edition_revision: number; content_revision: number; edition_status: string; section_exists: boolean };
  stale_reasons: string[];
};
export type LocalLessonDraft = {
  version: "lesson-working-local.v1";
  scope: WorkingScope;
  draft: LessonWriteContent;
  draftVersion: { edition: number; content: number };
  reason: string;
  updated_at: string;
  server_revision: number | null;
  requires_review: boolean;
};
export type LessonDraftBackup = { id: string; value: LocalLessonDraft };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const string = (value: unknown, max: number): value is string => typeof value === "string" && [...value].length <= max;
const integer = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const id = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(value);
const array = (value: unknown, check: (entry: unknown) => boolean) => Array.isArray(value) && value.length <= 100 && value.every(check);
const keys = (value: Record<string, unknown>, required: string[], optional: string[] = []) => required.every(key => key in value) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const text = (value: unknown) => object(value) && keys(value, ["text", "origin", "citation_ids", "note"])
  && string(value.text, 200000) && typeof value.origin === "string" && ["textbook_quote", "textbook_based", "ai_supplement", "inference", "teacher"].includes(value.origin)
  && array(value.citation_ids, id) && string(value.note, 20000);
const source = (value: unknown) => object(value) && keys(value, ["kind", "locator"], ["reference_id", "revision", "quote", "chunk_id", "char_start", "char_end"])
  && typeof value.kind === "string" && ["manual", "document", "existing"].includes(value.kind) && string(value.locator, 2000)
  && ["reference_id", "chunk_id"].every(key => value[key] == null || id(value[key]))
  && (value.revision === undefined || string(value.revision, 2000)) && (value.quote === undefined || string(value.quote, 200000))
  && ["char_start", "char_end"].every(key => value[key] == null || (integer(value[key]) && value[key] <= 2147483647));
function block(value: unknown): boolean {
  if (!object(value) || !id(value.id)) return false;
  const base = ["id", "type"];
  switch (value.type) {
    case "objective": case "explanation": return keys(value, [...base, "body"]) && text(value.body);
    case "code": return keys(value, [...base, "language", "code", "explanation"]) && value.language === "c" && text(value.code) && text(value.explanation);
    case "pitfall": return keys(value, [...base, "mistake", "correction", "counterexample"]) && text(value.mistake) && text(value.correction) && (value.counterexample === null || text(value.counterexample));
    case "check": return keys(value, [...base, "activity_id", "mode", "prompt", "teacher_notes"]) && id(value.activity_id) && value.mode === "open_response" && text(value.prompt) && string(value.teacher_notes, 20000);
    case "visualization": return keys(value, [...base, "title", "caption", "spec"]) && string(value.title, 2000) && text(value.caption) && visualSpecIssues(value.spec).length === 0;
    default: return false;
  }
}
export function validWorkingContent(value: unknown): value is LessonWriteContent {
  return object(value) && keys(value, ["title", "knowledge_ids", "relation_refs", "citations", "blocks", "resource_links"])
    && string(value.title, 2000) && array(value.knowledge_ids, id)
    && array(value.relation_refs, ref => object(ref) && keys(ref, ["source", "target", "kind"]) && id(ref.source) && id(ref.target) && typeof ref.kind === "string" && ["PREREQUISITE_OF", "SIMILAR_TO", "INDICATES_GAP_IN"].includes(ref.kind))
    && array(value.citations, citation => object(citation) && keys(citation, ["id", "source"]) && id(citation.id) && source(citation.source))
    && array(value.blocks, block)
    && array(value.resource_links, ref => object(ref) && keys(ref, ["kind", "target_id"]) && typeof ref.kind === "string" && ["problem", "project", "card", "document"].includes(ref.kind) && id(ref.target_id));
}
export function sameWorkingScope(value: unknown, scope: WorkingScope): boolean {
  return object(value) && keys(value, ["course_id", "edition_id", "section_id", "author_id"])
    && Object.values(value).every(id) && Object.entries(scope).every(([key, expected]) => value[key] === expected);
}
export function validEditorState(value: unknown): value is WorkingEditorState {
  return object(value) && keys(value, ["version", "content", "reason"]) && value.version === "lesson-working-draft.v1" && validWorkingContent(value.content) && string(value.reason, 20000);
}
export function checkedWorkingDraft(value: unknown, scope: WorkingScope): LessonWorkingDraft {
  if (!object(value) || !keys(value, ["scope", "revision", "draft", "current", "stale_reasons"]) || !sameWorkingScope(value.scope, scope) || !integer(value.revision)
    || !object(value.current) || !keys(value.current, ["edition_revision", "content_revision", "edition_status", "section_exists"]) || !integer(value.current.edition_revision) || !integer(value.current.content_revision)
    || typeof value.current.edition_status !== "string" || !["draft", "in_review", "approved", "rejected", "published"].includes(value.current.edition_status) || typeof value.current.section_exists !== "boolean"
    || !Array.isArray(value.stale_reasons) || !value.stale_reasons.every(reason => typeof reason === "string" && ["edition_changed", "content_changed", "edition_not_draft", "section_missing"].includes(reason))
    || (value.draft !== null && (!object(value.draft) || !keys(value.draft, ["base_edition_revision", "base_content_revision", "editor_state", "updated_at"]) || !integer(value.draft.base_edition_revision) || !integer(value.draft.base_content_revision)
      || !validEditorState(value.draft.editor_state) || !string(value.draft.updated_at, 100)))) {
    throw new Error("工作稿的账户、课程、小节或数据结构与当前编辑范围不一致，未载入任何内容。");
  }
  return value as LessonWorkingDraft;
}
export const localLessonKey = (scope: WorkingScope) => `cpatheval-lesson-working:${[scope.author_id, scope.course_id, scope.edition_id, scope.section_id].map(encodeURIComponent).join(":")}`;
export const snapshotOfLocal = (local: LocalLessonDraft): WorkingSnapshot => ({ base_edition_revision: local.draftVersion.edition,
  base_content_revision: local.draftVersion.content, editor_state: { version: "lesson-working-draft.v1", content: local.draft, reason: local.reason } });
const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
  : object(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
export const workingFingerprint = (snapshot: WorkingSnapshot | null) => snapshot ? JSON.stringify(stable({ base_edition_revision: snapshot.base_edition_revision,
  base_content_revision: snapshot.base_content_revision, editor_state: { ...snapshot.editor_state, content: { ...snapshot.editor_state.content,
    citations: snapshot.editor_state.content.citations.map(citation => ({ ...citation, source: {
      ...citation.source, reference_id: citation.source.reference_id ?? null, revision: citation.source.revision ?? "", quote: citation.source.quote ?? "",
      chunk_id: citation.source.chunk_id ?? null, char_start: citation.source.char_start ?? null, char_end: citation.source.char_end ?? null,
    } })),
  } } })) : "";
export function makeLocalDraft(scope: WorkingScope, snapshot: WorkingSnapshot, serverRevision: number | null, requiresReview: boolean): LocalLessonDraft {
  return { version: "lesson-working-local.v1", scope, draft: structuredClone(snapshot.editor_state.content),
    draftVersion: { edition: snapshot.base_edition_revision, content: snapshot.base_content_revision }, reason: snapshot.editor_state.reason,
    updated_at: new Date().toISOString(), server_revision: serverRevision, requires_review: requiresReview };
}
export function validLocalDraft(value: unknown, scope: WorkingScope): value is LocalLessonDraft {
  return object(value) && keys(value, ["version", "scope", "draft", "draftVersion", "reason", "updated_at", "server_revision", "requires_review"])
    && value.version === "lesson-working-local.v1" && sameWorkingScope(value.scope, scope)
    && validWorkingContent(value.draft) && object(value.draftVersion) && keys(value.draftVersion, ["edition", "content"]) && integer(value.draftVersion.edition) && integer(value.draftVersion.content)
    && string(value.reason, 20000) && string(value.updated_at, 100) && (value.server_revision === null || integer(value.server_revision)) && typeof value.requires_review === "boolean";
}
export function readLocalLesson(scope: WorkingScope): LocalLessonDraft | null {
  try { const raw = sessionStorage.getItem(localLessonKey(scope)); const value: unknown = raw ? JSON.parse(raw) : null;
    return validLocalDraft(value, scope) ? value : null;
  } catch { return null; }
}
export function readLessonBackups(scope: WorkingScope): LessonDraftBackup[] {
  return readLessonBackupStore(scope).entries;
}
export function readLessonBackupStore(scope: WorkingScope): { entries: LessonDraftBackup[]; error: string } {
  try { const value: unknown = JSON.parse(sessionStorage.getItem(`${localLessonKey(scope)}:backups`) ?? "[]");
    if (!Array.isArray(value) || value.length > 20 || !value.every(entry => object(entry) && keys(entry, ["id", "value"]) && id(entry.id) && validLocalDraft(entry.value, scope))) {
      return { entries: [], error: "保留副本的格式或账户范围无法确认，未读取或覆盖。请先复制当前输入。" };
    }
    return { entries: value as LessonDraftBackup[], error: "" };
  } catch { return { entries: [], error: "保留副本无法读取，未覆盖原数据。请先复制当前输入。" }; }
}
export function writeLocalLesson(scope: WorkingScope, value: LocalLessonDraft): boolean {
  if (!validLocalDraft(value, scope)) return false;
  try {
    const raw = sessionStorage.getItem(localLessonKey(scope));
    if (raw !== null && !validLocalDraft(JSON.parse(raw), scope)) return false;
    sessionStorage.setItem(localLessonKey(scope), JSON.stringify(value)); return true;
  } catch { return false; }
}
export function clearLocalLesson(scope: WorkingScope, snapshot?: WorkingSnapshot) {
  const local = readLocalLesson(scope);
  if (local && (!snapshot || workingFingerprint(snapshotOfLocal(local)) === workingFingerprint(snapshot))) {
    try { sessionStorage.removeItem(localLessonKey(scope)); } catch { /* Keep memory. */ }
  }
}
