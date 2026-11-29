/** test_mock: private-draft concurrency, scope isolation and explicit canonical application. */
import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, post, put } from "../api";
import type { CourseEdition } from "../curriculumTypes";
import { readLessons, type Lesson, type LessonResourceRef, type LessonWriteContent } from "../lessonTypes";
import { localLessonKey, makeLocalDraft, readLessonBackups, readLocalLesson, workingFingerprint, writeLocalLesson,
  type LessonWorkingDraft, type WorkingScope, type WorkingSnapshot } from "../lessonWorkingDraftTypes";
import LessonContentEditor from "../pages/teacher/LessonContentEditor";
import useLessonWorkingDraft from "../pages/teacher/useLessonWorkingDraft";
import { authoringDraftKey } from "../pages/teacher/authoringDrafts";
import { AUTOSAVE_DELAY } from "../pages/teacher/useDraftAutosave";
import { workingEdition, workingEnvelope, workingScope, workingSnapshot } from "./lessonWorkingDraftFixture";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), put: vi.fn() }));
beforeEach(() => { vi.resetAllMocks(); sessionStorage.clear(); });
afterEach(() => { onlineManager.setOnline(true); vi.useRealTimers(); });
const workingPath = `/teacher/course-editions/${workingScope.edition_id}/sections/${workingScope.section_id}/lesson-working-draft`;
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
function service(snapshot: WorkingSnapshot | null = null, revision = snapshot ? 1 : 0) {
  let row = workingEdition(), remote = workingEnvelope(snapshot, revision);
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (path.endsWith("/lesson-working-draft")) {
      if (options?.method === "DELETE") {
        const payload = JSON.parse(String(options.body)) as { revision: number };
        if (payload.revision !== remote.revision) throw Object.assign(new Error("test_mock newer private draft"), { status: 409 });
        remote = workingEnvelope(null, remote.revision + 1, remote.scope);
      }
      return structuredClone(remote) as never;
    }
    if (path === `/teacher/course-editions/${row.id}`) return structuredClone(row) as never;
    if (path.startsWith("/teacher/materials?")) return [] as never;
    throw new Error(`Unexpected test_mock request: ${path}`);
  });
  vi.mocked(put).mockImplementation(async (path, body) => {
    if (path.endsWith("/lesson-working-draft")) {
      const payload = body as WorkingSnapshot & { revision: number };
      if (payload.revision !== remote.revision) throw Object.assign(new Error("test_mock private conflict"), { status: 409 });
      remote = workingEnvelope({ base_edition_revision: payload.base_edition_revision, base_content_revision: payload.base_content_revision,
        editor_state: payload.editor_state }, remote.revision + 1, remote.scope);
      return structuredClone(remote) as never;
    }
    const payload = body as { revision: number; content_revision: number; content: LessonWriteContent; add_resources?: LessonResourceRef[] };
    expect(payload.revision).toBe(row.revision);
    expect(payload.content_revision).toBe(readLessons(row.curriculum)[0].content_revision);
    row = { ...row, revision: row.revision + 1, curriculum: { ...row.curriculum, version: "course-ontology.v2",
      resources: [...row.curriculum.resources, ...(payload.add_resources ?? []).map(ref => ({ ...ref, knowledge_ids: ["test_mock_k"], visibility: "student" as const, source: { kind: "manual" as const, locator: "test_mock" } }))],
      lessons: [{ ...readLessons(row.curriculum)[0], ...payload.content, blocks: payload.content.blocks as Lesson["blocks"], content_revision: payload.content_revision + 1 }] } };
    return structuredClone(row) as never;
  });
  return { row: () => row, remote: () => remote, setRemote: (next: LessonWorkingDraft) => { remote = next; }, setRow: (next: CourseEdition) => { row = next; } };
}
function mountEditor(state: ReturnType<typeof service>, actor: string | null = workingScope.author_id, active = true) {
  const client = newClient();
  if (actor) client.setQueryData(["me"], { id: actor });
  let row = state.row(), sectionId = workingScope.section_id;
  const onWrite = vi.fn(async (_stage: string, run: () => Promise<CourseEdition>) => run());
  const onEdition = vi.fn((next: CourseEdition) => { row = next; view.rerender(tree()); });
  const tree = () => <MemoryRouter><QueryClientProvider client={client}><LessonContentEditor edition={row} curriculum={row.curriculum}
    section={row.curriculum.nodes.find(node => node.id === sectionId)!} catalog={[]} editable={row.status === "draft"} busy={false}
    studio active={active} onEdition={onEdition} onWrite={onWrite} /></QueryClientProvider></MemoryRouter>;
  const view = render(tree());
  return { client, view, onEdition, setRow: (next: CourseEdition) => { row = next; view.rerender(tree()); },
    setSection: (id: string) => { sectionId = id; view.rerender(tree()); } };
}
const button = (name: string) => screen.getByRole("button", { name });
const panel = () => screen.getByRole("region", { name: "跨设备正文工作稿" });
async function restoreCloud() {
  await waitFor(() => expect(button("恢复服务器工作稿")).toBeEnabled());
  fireEvent.click(button("恢复服务器工作稿"));
  await screen.findByLabelText("小节标题");
}
async function reviewAndConfirm() {
  fireEvent.click(button("核对并应用到正文"));
  fireEvent.click(await screen.findByRole("checkbox", { name: /我已核对当前服务器正文/ }));
  fireEvent.click(button("确认应用工作稿"));
}
function mountHook(candidate: WorkingSnapshot | null, scope: WorkingScope | null = workingScope, active = true) {
  const client = newClient(), onRestore = vi.fn(), onSaved = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(({ candidate: next, scope: nextScope, active: enabled }) => useLessonWorkingDraft({ scope: nextScope, active: enabled, candidate: next, onRestore, onSaved }),
    { wrapper, initialProps: { candidate, scope, active } });
  return { ...hook, client, onRestore, onSaved };
}

it("test_mock: spans the draft panel across editor columns before the body and properties", async () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/pages/teacher/lessonWorkingDraft.css", "utf8");
  document.head.append(style);
  try {
    mountEditor(service(workingSnapshot(), 1));
    await waitFor(() => expect(button("恢复服务器工作稿")).toBeEnabled());
    const editor = panel().parentElement!;
    const center = editor.querySelector(".author-editor-center"), properties = editor.querySelector(".author-lesson-properties");
    expect(editor).toHaveClass("author-lesson-editor");
    expect(getComputedStyle(panel()).gridColumn).toBe("1 / -1");
    expect(center?.parentElement).toBe(editor); expect(properties?.parentElement).toBe(editor);
    expect(panel().nextElementSibling).toBe(center); expect(center?.nextElementSibling).toBe(properties);
  } finally { style.remove(); }
});

it.each(["save", "discard"] as const)("test_mock: offline %s fails immediately and reconnect never replays it", async action => {
  const snapshot = workingSnapshot(); service(snapshot, 1);
  const hook = mountHook(snapshot);
  await waitFor(() => expect(hook.result.current.remote?.revision).toBe(1));
  if (action === "save") vi.mocked(put).mockRejectedValueOnce(new TypeError("test_mock offline private write"));
  else vi.mocked(api).mockRejectedValueOnce(new TypeError("test_mock offline private write"));
  act(() => { onlineManager.setOnline(false); hook.result.current[action].mutate(); });
  await waitFor(() => expect(hook.result.current[action].isError).toBe(true));
  expect(hook.result.current[action].isPaused).toBe(false);
  expect(hook.result.current.blocked).toBe(true); expect(hook.result.current.needsRead).toBe(true);
  const writeCount = () => action === "save" ? vi.mocked(put).mock.calls.length
    : vi.mocked(api).mock.calls.filter(([, options]) => options?.method === "DELETE").length;
  expect(writeCount()).toBe(1);
  const reads = vi.mocked(api).mock.calls.filter(([, options]) => options?.method !== "DELETE").length;
  await act(async () => { onlineManager.setOnline(true); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(writeCount()).toBe(1);
  expect(vi.mocked(api).mock.calls.filter(([, options]) => options?.method !== "DELETE")).toHaveLength(reads);
  expect(hook.result.current.blocked).toBe(true); expect(hook.result.current.needsRead).toBe(true);
  await act(async () => { await hook.result.current.refresh(); });
  expect(hook.result.current.needsRead).toBe(false); expect(hook.result.current.blocked).toBe(true);
  act(() => hook.result.current.chooseLocal());
  expect(hook.result.current.blocked).toBe(false);
  await act(async () => { await hook.result.current[action].mutateAsync(); });
  expect(writeCount()).toBe(2);
});

it("test_mock: an offline explicit draft read fails without leaving a reconnect queue", async () => {
  service(workingSnapshot(), 1); const hook = mountHook(workingSnapshot());
  await waitFor(() => expect(hook.result.current.remote?.revision).toBe(1));
  vi.mocked(api).mockRejectedValueOnce(new TypeError("test_mock offline private read"));
  act(() => onlineManager.setOnline(false));
  await act(async () => {
    const result = await hook.result.current.refresh();
    expect(result?.error?.message).toBe("test_mock offline private read");
    expect(result?.fetchStatus).toBe("idle");
  });
  const reads = vi.mocked(api).mock.calls.length;
  await act(async () => { onlineManager.setOnline(true); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(api).toHaveBeenCalledTimes(reads);
  expect(hook.client.getQueryState(["lesson-working-draft", workingScope.author_id, workingScope.course_id, workingScope.edition_id, workingScope.section_id])?.error).toBeTruthy();
  await act(async () => { expect((await hook.result.current.refresh())?.error).toBeNull(); });
  expect(api).toHaveBeenCalledTimes(reads + 1);
});

it("test_mock: an offline canonical review fails immediately and reconnect cannot restore confirmation", async () => {
  const state = service(workingSnapshot(), 2); mountEditor(state); await restoreCloud();
  vi.mocked(api).mockRejectedValueOnce(new TypeError("test_mock offline canonical review"));
  act(() => onlineManager.setOnline(false)); fireEvent.click(button("核对并应用到正文"));
  await screen.findByText("test_mock offline canonical review");
  const reads = () => vi.mocked(api).mock.calls.filter(([path]) => path === `/teacher/course-editions/${workingScope.edition_id}`).length;
  expect(reads()).toBe(1); expect(screen.queryByRole("checkbox", { name: /我已核对当前服务器正文/ })).not.toBeInTheDocument();
  await act(async () => { onlineManager.setOnline(true); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(reads()).toBe(1); expect(put).not.toHaveBeenCalled();
  expect(screen.queryByRole("checkbox", { name: /我已核对当前服务器正文/ })).not.toBeInTheDocument();
  fireEvent.click(button("核对并应用到正文"));
  await screen.findByRole("checkbox", { name: /我已核对当前服务器正文/ });
  expect(reads()).toBe(2); expect(button("确认应用工作稿")).toBeDisabled();
});

it("test_mock: saves an unfinished private snapshot without writing canonical content or resource bindings", async () => {
  const state = service(); mountEditor(state);
  fireEvent.click(button("编辑小节正文"));
  fireEvent.change(screen.getByLabelText("小节标题"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock 未完成也需跨设备保留" } });
  await waitFor(() => expect(button("保存跨设备工作稿")).toBeEnabled());
  fireEvent.click(button("保存跨设备工作稿"));
  await waitFor(() => expect(state.remote().revision).toBe(1));
  expect(put).toHaveBeenCalledExactlyOnceWith(workingPath, expect.objectContaining({ revision: 0, write_id: expect.any(String), base_edition_revision: 3, base_content_revision: 2,
    editor_state: expect.objectContaining({ content: expect.objectContaining({ title: "" }) }) }));
  expect(post).not.toHaveBeenCalled(); expect(state.row()).toEqual(workingEdition());
  await waitFor(() => expect(readLocalLesson(workingScope)?.server_revision).toBe(1));
  expect(within(panel()).getByRole("status")).toHaveTextContent("工作稿已存服务器，尚未写入课程正文");
});

it("test_mock: typing during private save preserves later input and acknowledges only the sent snapshot", async () => {
  const state = service(), original = vi.mocked(put).getMockImplementation()!;
  let complete!: () => void;
  vi.mocked(put).mockImplementationOnce((path, payload) => new Promise(resolve => { complete = () => { Promise.resolve(original(path, payload)).then(resolve); }; }));
  mountEditor(state); fireEvent.click(button("编辑小节正文"));
  fireEvent.change(screen.getByLabelText("小节标题"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock 请求快照 A" } });
  await waitFor(() => expect(button("保存跨设备工作稿")).toBeEnabled());
  fireEvent.click(button("保存跨设备工作稿"));
  await waitFor(() => expect(complete).toBeDefined());
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock 后续输入 B" } });
  await act(async () => { complete(); });
  await waitFor(() => expect(within(panel()).getByRole("status")).toHaveTextContent("当前工作稿尚未同步"));
  expect(screen.getByLabelText("讲解文本")).toHaveValue("test_mock 后续输入 B");
  expect(readLocalLesson(workingScope)?.server_revision).toBeNull();
  expect(state.remote().draft?.editor_state.content.blocks[0]).toMatchObject({ body: { text: "test_mock 请求快照 A" } });
  expect(await within(panel()).findByText(/上次快照已存服务器；当前输入尚未同步/)).toBeInTheDocument();
  expect(put).toHaveBeenCalledTimes(1);
});

it("test_mock: restored same-baseline content never autosaves and explicit review uses dual CAS plus atomic resources", async () => {
  const snapshot = workingSnapshot(); snapshot.editor_state.content.resource_links = [{ kind: "card", target_id: "test_mock_new_card" }];
  const state = service(snapshot, 5); mountEditor(state); await restoreCloud();
  expect(button("保存本节正文")).toBeDisabled();
  vi.useFakeTimers(); await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 3));
  expect(put).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
  vi.useRealTimers();
  fireEvent.click(button("核对并应用到正文"));
  const review = await screen.findByRole("region", { name: "工作稿应用核对" });
  expect(within(review).getByText("test_mock 服务器原讲解")).toBeInTheDocument();
  expect(button("确认应用工作稿")).toBeDisabled();
  fireEvent.click(within(review).getByRole("checkbox")); fireEvent.click(button("确认应用工作稿"));
  await waitFor(() => expect(state.row().revision).toBe(4));
  expect(vi.mocked(put).mock.calls[0]).toEqual([`/teacher/course-editions/${workingScope.edition_id}/sections/${workingScope.section_id}/lesson`,
    expect.objectContaining({ revision: 3, content_revision: 2, add_resources: [{ kind: "card", target_id: "test_mock_new_card" }] })]);
  await waitFor(() => expect(state.remote().draft).toBeNull());
  const deletion = vi.mocked(api).mock.calls.find(([, options]) => options?.method === "DELETE");
  expect(JSON.parse(String(deletion?.[1]?.body))).toMatchObject({ revision: 5, write_id: expect.any(String) });
});

it("test_mock: stale draft retains origin baseline and applies only after displaying the current target revisions", async () => {
  const snapshot = workingSnapshot(); snapshot.base_edition_revision = 1; snapshot.base_content_revision = 0;
  const state = service(snapshot, 5), row = state.row(); row.revision = 7; state.setRow(row);
  const remote = state.remote(); remote.current.edition_revision = 7; remote.stale_reasons = ["edition_changed", "content_changed"]; state.setRemote(remote);
  mountEditor(state); await restoreCloud();
  expect(readLocalLesson(workingScope)?.draftVersion).toEqual({ edition: 1, content: 0 });
  fireEvent.click(button("核对并应用到正文"));
  const review = await screen.findByRole("region", { name: "工作稿应用核对" });
  expect(within(review).getByText(/目标课程 r7 \/ 正文 r2/)).toBeInTheDocument();
  fireEvent.click(within(review).getByRole("checkbox")); fireEvent.click(button("确认应用工作稿"));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(vi.mocked(put).mock.calls[0][1]).toMatchObject({ revision: 7, content_revision: 2 });
});

it.each(["cloud", "local"])("test_mock: choosing %s preserves the other full draft in an accessible account backup", async choice => {
  const local = workingSnapshot("test_mock 此设备标题", "test_mock 此设备完整正文"), cloud = workingSnapshot("test_mock 云端标题", "test_mock 云端完整正文");
  const state = service(cloud, 4);
  writeLocalLesson(workingScope, makeLocalDraft(workingScope, local, null, true));
  mountEditor(state);
  await waitFor(() => expect(button(choice === "cloud" ? "恢复服务器工作稿" : "继续此设备工作稿")).toBeEnabled());
  expect(within(screen.getByRole("region", { name: "此设备工作稿" })).getByText("test_mock 此设备完整正文")).toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "服务器工作稿" })).getByText("test_mock 云端完整正文")).toBeInTheDocument();
  fireEvent.click(button(choice === "cloud" ? "恢复服务器工作稿" : "继续此设备工作稿"));
  expect(screen.getByLabelText("小节标题")).toHaveValue(choice === "cloud" ? cloud.editor_state.content.title : local.editor_state.content.title);
  const backups = readLessonBackups(workingScope);
  expect(backups).toHaveLength(1);
  expect(workingFingerprint({ base_edition_revision: backups[0].value.draftVersion.edition, base_content_revision: backups[0].value.draftVersion.content,
    editor_state: { version: "lesson-working-draft.v1", content: backups[0].value.draft, reason: backups[0].value.reason } })).toBe(workingFingerprint(choice === "cloud" ? local : cloud));
  fireEvent.click(screen.getByText("保留的本地副本 · 1"));
  expect(button("恢复此本地副本")).toBeVisible(); expect(button("删除此本地副本")).toBeVisible();
});

it("test_mock: quota failure prevents replacing either draft; malformed backups remain untouched", async () => {
  service(workingSnapshot("test_mock 云端"), 3);
  const hook = mountHook(workingSnapshot("test_mock 本地"));
  await waitFor(() => expect(hook.result.current.remote).toBeDefined());
  const original = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key.endsWith(":backups")) throw new DOMException("test_mock quota", "QuotaExceededError");
    original.call(this, key, value);
  });
  act(() => hook.result.current.chooseCloud());
  expect(hook.onRestore).not.toHaveBeenCalled(); expect(hook.result.current.backupError).toContain("已停止替换");
  vi.restoreAllMocks();
  const key = `${localLessonKey(workingScope)}:backups`, raw = '[{"invalid":"test_mock保留"}]'; sessionStorage.setItem(key, raw);
  act(() => hook.result.current.chooseLocal());
  expect(hook.onRestore).not.toHaveBeenCalled(); expect(sessionStorage.getItem(key)).toBe(raw);
});

it.each([409, 0])("test_mock: private save error %s pauses writes until GET plus explicit choice, without replay", async status => {
  const state = service(), hook = mountHook(workingSnapshot());
  await waitFor(() => expect(hook.result.current.remote).toBeDefined());
  vi.mocked(put).mockRejectedValueOnce(Object.assign(new Error("test_mock uncertain save"), status ? { status } : {}));
  await act(async () => { await hook.result.current.save.mutateAsync().catch(() => {}); });
  expect(hook.result.current.blocked).toBe(true); expect(hook.result.current.needsRead).toBe(true);
  act(() => hook.result.current.chooseLocal()); expect(hook.onRestore).not.toHaveBeenCalled();
  state.setRemote(workingEnvelope(workingSnapshot("test_mock 另一设备"), 3));
  await act(async () => { await hook.result.current.refresh(); });
  expect(hook.result.current.blocked).toBe(true); expect(hook.result.current.needsChoice).toBe(true);
  act(() => hook.result.current.chooseLocal());
  expect(hook.onRestore).toHaveBeenCalledOnce(); expect(hook.result.current.blocked).toBe(false);
  expect(readLessonBackups(workingScope)[0].value.draft.title).toBe("test_mock 另一设备");
  expect(put).toHaveBeenCalledTimes(1);
});

it("test_mock: unknown delete followed by empty GET has an explicit unlock even without local candidate", async () => {
  const state = service(workingSnapshot(), 2), hook = mountHook(null);
  await waitFor(() => expect(hook.result.current.remote).toBeDefined());
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (options?.method === "DELETE") { state.setRemote(workingEnvelope(null, 3)); throw new Error("test_mock lost DELETE response"); }
    return original(path, options);
  });
  await act(async () => { await hook.result.current.discard.mutateAsync().catch(() => {}); });
  expect(hook.result.current.blocked).toBe(true);
  act(() => hook.result.current.confirmEmpty()); expect(hook.result.current.blocked).toBe(true);
  await act(async () => { await hook.result.current.refresh(); });
  expect(hook.result.current.remote?.draft).toBeNull(); expect(hook.result.current.blocked).toBe(true);
  act(() => hook.result.current.confirmEmpty()); expect(hook.result.current.blocked).toBe(false);
  expect(vi.mocked(api).mock.calls.filter(([, options]) => options?.method === "DELETE")).toHaveLength(1);
});

it("test_mock: late private save is ignored across A→B→A hook scope transitions", async () => {
  const state = service(), original = vi.mocked(put).getMockImplementation()!;
  let complete!: () => void;
  vi.mocked(put).mockImplementationOnce((path, payload) => new Promise(resolve => { complete = () => { Promise.resolve(original(path, payload)).then(resolve); }; }));
  const snapshot = workingSnapshot(), hook = mountHook(snapshot);
  await waitFor(() => expect(hook.result.current.remote).toBeDefined());
  act(() => hook.result.current.save.mutate()); await waitFor(() => expect(complete).toBeDefined());
  const other = { ...workingScope, author_id: "test_mock_other" };
  state.setRemote(workingEnvelope(null, 0, other)); hook.rerender({ candidate: workingSnapshot("test_mock B"), scope: other, active: true });
  await waitFor(() => expect(hook.result.current.remote?.scope.author_id).toBe(other.author_id));
  state.setRemote(workingEnvelope(null, 0)); hook.rerender({ candidate: snapshot, scope: workingScope, active: true });
  await waitFor(() => expect(hook.result.current.remote?.scope.author_id).toBe(workingScope.author_id));
  await act(async () => { complete(); });
  expect(hook.onSaved).not.toHaveBeenCalled(); expect(hook.result.current.notice).toBe("");
  expect(hook.result.current.remote?.revision).toBe(0);
});

it("test_mock: account or section rerender remounts editor memory and never writes previous input into the new local scope", async () => {
  const state = service(), mounted = mountEditor(state);
  fireEvent.click(button("编辑小节正文")); fireEvent.change(screen.getByLabelText("小节标题"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock A私有输入" } });
  expect(readLocalLesson(workingScope)?.draft.blocks[0]).toMatchObject({ body: { text: "test_mock A私有输入" } });
  const other = { ...workingScope, author_id: "test_mock_other" }; state.setRemote(workingEnvelope(null, 0, other));
  await act(async () => { mounted.client.setQueryData(["me"], { id: other.author_id }); });
  await waitFor(() => expect(screen.queryByLabelText("讲解文本")).not.toBeInTheDocument());
  expect(readLocalLesson(other)).toBeNull(); expect(within(panel()).queryByText("test_mock A私有输入")).not.toBeInTheDocument();
  fireEvent.click(button("编辑小节正文")); fireEvent.change(screen.getByLabelText("小节标题"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock B私有输入" } });
  mounted.setSection("test_mock_s2");
  expect(screen.queryByLabelText("讲解文本")).not.toBeInTheDocument();
  expect(readLocalLesson({ ...other, section_id: "test_mock_s2" })).toBeNull();
  expect(readLocalLesson(other)?.draft.blocks[0]).toMatchObject({ body: { text: "test_mock B私有输入" } });
});

it("test_mock: a late canonical application after switching teachers cannot issue cleanup or update the new editor", async () => {
  const state = service(workingSnapshot("test_mock A工作稿"), 2), original = vi.mocked(put).getMockImplementation()!;
  let complete!: () => void;
  vi.mocked(put).mockImplementationOnce((path, payload) => new Promise(resolve => { complete = () => { Promise.resolve(original(path, payload)).then(resolve); }; }));
  const mounted = mountEditor(state); await restoreCloud(); await reviewAndConfirm();
  await waitFor(() => expect(complete).toBeDefined());
  const other = { ...workingScope, author_id: "test_mock_other" };
  state.setRemote(workingEnvelope(workingSnapshot("test_mock B工作稿"), 2, other));
  await act(async () => { mounted.client.setQueryData(["me"], { id: other.author_id }); });
  await waitFor(() => expect(within(panel()).getByText("test_mock B工作稿")).toBeInTheDocument());
  await act(async () => { complete(); });
  expect(mounted.onEdition).not.toHaveBeenCalled();
  expect(vi.mocked(api).mock.calls.filter(([, options]) => options?.method === "DELETE")).toHaveLength(0);
  expect(state.remote().draft?.editor_state.content.title).toBe("test_mock B工作稿");
  expect(within(panel()).queryByText("test_mock A工作稿")).not.toBeInTheDocument();
});

it("test_mock: re-reading canonical review immediately revokes confirmation and failures cannot reuse the earlier target", async () => {
  const state = service(workingSnapshot(), 2); mountEditor(state); await restoreCloud();
  fireEvent.click(button("核对并应用到正文"));
  fireEvent.click(await screen.findByRole("checkbox", { name: /我已核对当前服务器正文/ }));
  expect(button("确认应用工作稿")).toBeEnabled();
  const original = vi.mocked(api).getMockImplementation()!;
  let fail!: () => void;
  vi.mocked(api).mockImplementation((path, options) => path === `/teacher/course-editions/${workingScope.edition_id}`
    ? new Promise((_resolve, reject) => { fail = () => reject(new Error("test_mock canonical read failed")); }) : original(path, options));
  fireEvent.click(button("核对并应用到正文"));
  expect(screen.queryByRole("button", { name: "确认应用工作稿" })).not.toBeInTheDocument();
  await waitFor(() => expect(fail).toBeDefined()); await act(async () => { fail(); });
  await screen.findByText("test_mock canonical read failed");
  expect(screen.queryByRole("checkbox", { name: /我已核对当前服务器正文/ })).not.toBeInTheDocument(); expect(put).not.toHaveBeenCalled();
});

it("test_mock: edition revision or status change revokes review, including a late response from the former revision", async () => {
  const state = service(workingSnapshot(), 2), mounted = mountEditor(state); await restoreCloud();
  fireEvent.click(button("核对并应用到正文")); fireEvent.click(await screen.findByRole("checkbox", { name: /我已核对当前服务器正文/ }));
  const next = { ...state.row(), revision: 4 }; mounted.setRow(next);
  expect(screen.queryByRole("region", { name: "工作稿应用核对" })).not.toBeInTheDocument();
  const original = vi.mocked(api).getMockImplementation()!;
  let complete!: () => void;
  vi.mocked(api).mockImplementation((path, options) => path === `/teacher/course-editions/${workingScope.edition_id}`
    ? new Promise(resolve => { complete = () => resolve(structuredClone(next) as never); }) : original(path, options));
  fireEvent.click(button("核对并应用到正文")); await waitFor(() => expect(complete).toBeDefined());
  mounted.setRow({ ...next, status: "published" });
  await act(async () => { complete(); });
  expect(screen.queryByRole("region", { name: "工作稿应用核对" })).not.toBeInTheDocument(); expect(put).not.toHaveBeenCalled();
});

it("test_mock: successful application followed by cleanup conflict reports success and preserves the concurrent cloud draft", async () => {
  const state = service(workingSnapshot(), 2), original = vi.mocked(put).getMockImplementation()!;
  vi.mocked(put).mockImplementation(async (path, payload) => {
    const result = await original(path, payload); state.setRemote(workingEnvelope(workingSnapshot("test_mock newer cloud"), 3)); return result;
  });
  mountEditor(state); await restoreCloud(); await reviewAndConfirm();
  await screen.findByText(/正文已应用。服务器工作稿可能已有更新或清理结果待核对/);
  expect(state.row().revision).toBe(4); expect(state.remote().draft?.editor_state.content.title).toBe("test_mock newer cloud");
  expect(screen.queryByLabelText("讲解文本")).not.toBeInTheDocument();
  expect(put).toHaveBeenCalledTimes(1); expect(post).not.toHaveBeenCalled();
});

it("test_mock: legacy unowned content is isolated and no-actor or inactive editors do not GET private drafts", async () => {
  const key = authoringDraftKey(workingScope.course_id, workingScope.edition_id, workingScope.section_id), raw = '{"draft":{"title":"test_mock 未知归属秘密"}}';
  sessionStorage.setItem(key, raw);
  const state = service(), mounted = mountEditor(state, null);
  expect(within(panel()).getByText(/旧格式、未标明账户/)).toBeInTheDocument();
  expect(within(panel()).queryByText("test_mock 未知归属秘密")).not.toBeInTheDocument();
  expect(vi.mocked(api).mock.calls.some(([path]) => path.endsWith("/lesson-working-draft"))).toBe(false);
  mounted.view.unmount(); mountEditor(state, workingScope.author_id, false);
  expect(vi.mocked(api).mock.calls.some(([path]) => path.endsWith("/lesson-working-draft"))).toBe(false);
  expect(sessionStorage.getItem(key)).toBe(raw);
});
