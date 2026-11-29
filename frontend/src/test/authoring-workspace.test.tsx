/** test_mock: workspace interaction and protected writes, not AI/Judge0 acceptance. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import CurriculumManager from "../pages/teacher/CurriculumManager";
import PublicationCheck, { localPublicationFindings } from "../pages/teacher/PublicationCheck";
import { storeAuthoringDraft } from "../pages/teacher/authoringDrafts";
import { localLessonKey, makeLocalDraft, writeLocalLesson } from "../lessonWorkingDraftTypes";
import { workingEnvelope } from "./lessonWorkingDraftFixture";
import { api, post, put } from "../api";
import { readLessons, toWriteContent, type Lesson, type LessonBlock } from "../lessonTypes";
import type { CourseEdition } from "../curriculumTypes";
import { AUTOSAVE_DELAY } from "../pages/teacher/useDraftAutosave";
import { testMockCatalog } from "./catalogFixture";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock("../CourseSources", () => ({ downloadMaterial: vi.fn() }));
const text = (value: string) => ({ text: value, origin: "teacher" as const, citation_ids: [], note: "" });
const blocks: LessonBlock[] = [
  { id: "objective", type: "objective", body: text("原始学习目标") },
  { id: "explanation", type: "explanation", body: text("教师讲解") },
  { id: "code", type: "code", language: "c", code: text("int a = 1;"), explanation: text("变量声明"), execution_status: "not_run" },
  { id: "pitfall", type: "pitfall", mistake: text("赋值与比较混淆"), correction: text("区分 = 与 =="), counterexample: null },
  { id: "check", type: "check", activity_id: "activity", mode: "open_response", prompt: text("结果是什么？"), teacher_notes: "test_mock 教师私有批注" },
];
function lesson(id: string): Lesson { return { version: "lesson-content.v1", section_id: id, content_revision: 3, active_generation_id: null, title: `${id} 正文`, knowledge_ids: ["k"], relation_refs: [], citations: [], blocks: structuredClone(blocks), resource_links: [{ kind: "problem", target_id: "p" }], resource_gaps: [], generations: [], last_edit: null }; }
function edition(status: CourseEdition["status"] = "draft"): CourseEdition {
  const base = { description: "test_mock", position: 0, knowledge_type: "概念" as const, is_demo: false, source: { kind: "manual" as const, locator: "教师来源" } };
  return { id: "v9", course_id: "c", number: 9, revision: 3, status, origin: "teacher", current: false, base_id: "v8", reviews: [], curriculum: { version: "course-ontology.v2", nodes: [
    { ...base, id: "ch", kind: "Chapter", parent_id: "c", name: "第一章" },
    { ...base, id: "one", kind: "Section", parent_id: "ch", name: "第一小节" },
    { ...base, id: "two", kind: "Section", parent_id: "ch", position: 1, name: "第二小节" },
    { ...base, id: "k", kind: "KnowledgePoint", parent_id: "one", name: "变量知识点" },
  ], relations: [], resources: [{ kind: "problem", target_id: "p", knowledge_ids: ["k"], visibility: "student", source: base.source }], lessons: [lesson("one"), lesson("two")] } };
}
afterEach(() => { onlineManager.setOnline(true); vi.useRealTimers(); });
const sectionButton = (outline: HTMLElement, name: string) => within(outline).getAllByRole("button").find(b => b.classList.contains("section") && b.textContent?.startsWith(name))!;
const dialogDescriptors = { showModal: Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal"), close: Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close") };
beforeAll(() => {
  if (!dialogDescriptors.showModal) Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, writable: true, value() {} });
  if (!dialogDescriptors.close) Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, writable: true, value() {} });
});
afterAll(() => { for (const name of ["showModal", "close"] as const) { const descriptor = dialogDescriptors[name]; if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor); else Reflect.deleteProperty(HTMLDialogElement.prototype, name); } });
beforeEach(() => {
  vi.mocked(api).mockReset(); vi.mocked(post).mockReset(); vi.mocked(put).mockReset();
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) { this.setAttribute("open", ""); });
  vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function (this: HTMLDialogElement) { this.removeAttribute("open"); });
});
const testScope = (section = "one") => ({ author_id: "test_mock_teacher", course_id: "c", edition_id: "v9", section_id: section });
const authoringDraftKey = (_course: string, _edition: string, section: string) => localLessonKey(testScope(section));
function storeLessonDraft(section: string, value: { draft: ReturnType<typeof toWriteContent>; draftVersion: { edition: number; content: number }; reason: string }) {
  const scope = testScope(section);
  writeLocalLesson(scope, makeLocalDraft(scope, { base_edition_revision: value.draftVersion.edition, base_content_revision: value.draftVersion.content,
    editor_state: { version: "lesson-working-draft.v1", content: value.draft, reason: value.reason } }, null, true));
}
function mount(child: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(["me"], { id: "test_mock_teacher" });
  return render(<MemoryRouter><QueryClientProvider client={client}>{child}</QueryClientProvider></MemoryRouter>);
}
function server(initial: CourseEdition) {
  let current = structuredClone(initial);
  vi.mocked(api).mockImplementation(async path => {
    if (path.endsWith("/lesson-working-draft")) return workingEnvelope(null, 0, testScope(path.includes("/sections/two/") ? "two" : "one")) as never;
    if (path === "/teacher/curriculum/courses") return [{ id: "c", title: "真实课程 test_mock", published_id: "v8" }] as never;
    if (path === "/teacher/courses/c/editions") return [{ id: "v8", number: 8, status: "published" }, { id: current.id, number: 9, status: current.status }] as never;
    if (path === "/teacher/course-editions/v9") return structuredClone(current) as never;
    if (path.startsWith("/teacher/course-editions/v9/publication-diff?")) return { schema_version: "publication-diff.v1", course_id: current.course_id,
      candidate: { id: current.id, number: current.number, revision: current.revision, status: current.status },
      published: { id: "v8", number: 8, revision: 1, status: "published" }, base_matches_published: true, is_current: false,
      summary: { total: 0, added: 0, removed: 0, renamed: 0, moved: 0, updated: 0, affected_sections: 0 }, changes: [],
      notices: ["test_mock：保存快照比较，不代表资源当前内容或教学效果已验证。"] } as never;
    if (path === "/teacher/courses/c/resource-catalog") return [{ kind: "problem", id: "p", title: "关联编程题", knowledge_ids: ["k"] }] as never;
    if (path.startsWith("/teacher/courses/c/questions?")) return { items: [], total: 0 } as never;
    if (path.startsWith("/teacher/materials?")) return [] as never;
    if (path === "/teacher/course-management") return [{ id: "c", student_count: 2, number: 8, published_id: "v8" }] as never;
    const catalog = testMockCatalog(path, current.curriculum.nodes);
    if (catalog) return catalog as never;
    throw new Error(`Unexpected test_mock API: ${path}`);
  });
  vi.mocked(put).mockImplementation(async (path, body) => {
    const payload = body as { revision: number; content_revision: number; content: ReturnType<typeof toWriteContent> };
    if (path.endsWith("/lesson")) {
      if (payload.revision !== current.revision || payload.content_revision !== readLessons(current.curriculum).find(l => path.includes(`/sections/${l.section_id}/`))?.content_revision) throw Object.assign(new Error("真实版本冲突 test_mock"), { status: 409 });
      current = { ...current, revision: current.revision + 1, curriculum: { ...current.curriculum, version: "course-ontology.v2", lessons: (current.curriculum.version === "course-ontology.v2" ? current.curriculum.lessons : []).map(l => path.includes(`/sections/${l.section_id}/`) ? { ...l, ...payload.content, blocks: payload.content.blocks as LessonBlock[], content_revision: l.content_revision + 1 } : l) } };
      return structuredClone(current) as never;
    }
    throw new Error(path);
  });
  return { current: () => current, advance: () => { current.revision += 1; } };
}
const workspace = (initialWorkspace = "lessons") => <CurriculumManager studio initialCourseId="c" initialEditionId="v9" initialWorkspace={initialWorkspace} initialSectionId="one" />;

it("test_mock: offline explicit application fails through the parent write mutation and never replays on reconnect", async () => {
  const initial = edition(), draft = toWriteContent(readLessons(initial.curriculum)[0]); draft.title = "test_mock offline application";
  storeLessonDraft("one", { draft, draftVersion: { edition: 3, content: 3 }, reason: "test_mock offline apply" });
  const state = server(initial); mount(workspace());
  fireEvent.click(await screen.findByRole("button", { name: "恢复本地正文" }));
  fireEvent.click(screen.getByRole("button", { name: "核对并应用到正文" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /我已核对当前服务器正文/ }));
  vi.mocked(put).mockRejectedValueOnce(new TypeError("test_mock offline canonical application"));
  act(() => onlineManager.setOnline(false));
  fireEvent.click(screen.getByRole("button", { name: "确认应用工作稿" }));
  await screen.findAllByText("test_mock offline canonical application");
  expect(put).toHaveBeenCalledTimes(1); expect(state.current().revision).toBe(3);
  expect(screen.getByLabelText("小节标题")).toHaveValue("test_mock offline application");
  await act(async () => { onlineManager.setOnline(true); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(put).toHaveBeenCalledTimes(1); expect(state.current().revision).toBe(3);
  expect(screen.getByLabelText("小节标题")).toHaveValue("test_mock offline application");
});

it("test_mock: compose, cancel, insert after code, save and edit a visualization without executing code", async () => {
  const state = server(edition()); mount(workspace());
  await userEvent.click(await screen.findByRole("button", { name: "编辑小节正文" }));
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole("button", { name: "添加可视化示意" }));
  let dialog = screen.getByRole("dialog", { name: "添加知识可视化" });
  expect(within(dialog).getByText(/不解析或执行原代码/)).toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText("可视化模板"), { target: { value: "pointer" } });
  fireEvent.change(within(dialog).getByLabelText("随后改指向下标"), { target: { value: "3" } });
  expect(within(dialog).getByRole("button", { name: "插入正文" })).toBeDisabled();
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(readLessons(state.current().curriculum)[0].blocks).toHaveLength(5);
  expect(put).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "+ 知识可视化" }));
  dialog = screen.getByRole("dialog", { name: "添加知识可视化" });
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  fireEvent.click(screen.getByRole("button", { name: "添加可视化示意" }));
  dialog = screen.getByRole("dialog", { name: "添加知识可视化" });
  fireEvent.change(within(dialog).getByLabelText("可视化模板"), { target: { value: "pointer" } });
  fireEvent.change(within(dialog).getByLabelText("通过 *p 写入的值"), { target: { value: "42" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "插入正文" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByLabelText("代码文本")).toHaveValue("int a = 1;");
  fireEvent.click(screen.getByRole("button", { name: "保存本节正文" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  const saved = readLessons(state.current().curriculum)[0].blocks;
  expect(saved.map(b => b.type)).toEqual(["objective", "explanation", "code", "visualization", "pitfall", "check"]);
  expect(saved[3]).toMatchObject({ spec: { template: "pointer", write_value: 42 } });
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "编辑小节正文" }));
  fireEvent.click(screen.getByRole("button", { name: "编辑演示参数" }));
  dialog = screen.getByRole("dialog", { name: "编辑知识可视化" });
  fireEvent.change(within(dialog).getByLabelText("通过 *p 写入的值"), { target: { value: "-7" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "确认修改" }));
  fireEvent.click(screen.getByRole("button", { name: "保存本节正文" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  expect(readLessons(state.current().curriculum)[0].blocks[3]).toMatchObject({ id: saved[3].id, spec: { write_value: -7 } });
  fireEvent.click(screen.getByRole("button", { name: "学生视角预览" }));
  expect(within(screen.getByLabelText("小节学生视图预览")).queryByText("test_mock 教师私有批注")).not.toBeInTheDocument();
  expect(screen.getAllByText("指针与数组").length).toBeGreaterThan(0);
});

it("test_mock: entering editing sends nothing; paused input autosaves a draft and keeps editing", async () => {
  const state = server(edition()); mount(workspace());
  await userEvent.click(await screen.findByRole("button", { name: "编辑小节正文" }));
  vi.useFakeTimers();
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY + 100));
  expect(put).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("学习目标文本"), { target: { value: "test_mock 新目标" } });
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY - 100));
  expect(put).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("学习目标文本"), { target: { value: "test_mock 最终目标" } });
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY + 100));
  expect(put).toHaveBeenCalledOnce();
  expect(vi.mocked(put).mock.calls[0][1]).toMatchObject({ revision: 3, content_revision: 3, reason: "教师编辑草稿自动保存" });
  expect(screen.getByLabelText("学习目标文本")).toHaveValue("test_mock 最终目标");
  expect(sessionStorage.getItem(authoringDraftKey("c", "v9", "one"))).toBeNull();
  expect(state.current().status).toBe("draft"); expect(post).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 2));
  expect(put).toHaveBeenCalledOnce();
});

it("test_mock: input made while autosaving survives the response and saves with the new revisions", async () => {
  const state = server(edition()), original = vi.mocked(put).getMockImplementation()!;
  let finish: () => void = () => {};
  vi.mocked(put).mockImplementationOnce(async (path, payload) => {
    await new Promise<void>(resolve => { finish = resolve; });
    return original(path, payload);
  });
  mount(workspace()); await userEvent.click(await screen.findByRole("button", { name: "编辑小节正文" }));
  vi.useFakeTimers();
  fireEvent.change(screen.getByLabelText("学习目标文本"), { target: { value: "test_mock 请求中的输入" } });
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY));
  expect(put).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByLabelText("学习目标文本"), { target: { value: "test_mock 后续输入" } });
  await act(async () => { finish(); await vi.advanceTimersByTimeAsync(20); });
  expect(screen.getByLabelText("学习目标文本")).toHaveValue("test_mock 后续输入");
  expect(JSON.parse(sessionStorage.getItem(authoringDraftKey("c", "v9", "one"))!).draftVersion).toEqual({ edition: 4, content: 4 });
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY + 100));
  expect(put).toHaveBeenCalledTimes(2);
  expect(vi.mocked(put).mock.calls[1][1]).toMatchObject({ revision: 4, content_revision: 4 });
  expect(readLessons(state.current().curriculum)[0].blocks[0]).toMatchObject({ body: { text: "test_mock 后续输入" } });
});

it("test_mock: an autosave conflict pauses retries and preserves local input", async () => {
  server(edition());
  vi.mocked(put).mockRejectedValue(Object.assign(new Error("test_mock conflict"), { status: 409 }));
  mount(workspace()); await userEvent.click(await screen.findByRole("button", { name: "编辑小节正文" }));
  vi.useFakeTimers();
  fireEvent.change(screen.getByLabelText("学习目标文本"), { target: { value: "test_mock 必须保留" } });
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY + 100));
  expect(put).toHaveBeenCalledOnce();
  expect(screen.getByText(/请求未得到可确认结果；课程、版本/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("学习目标文本"), { target: { value: "test_mock 冲突后继续输入" } });
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 4));
  expect(put).toHaveBeenCalledOnce(); expect(post).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(authoringDraftKey("c", "v9", "one"))).toContain("test_mock 冲突后继续输入");
});

it("test_mock: inline rename preserves stable IDs, sources and lessons, then autosaves", async () => {
  const row = edition(); server(row);
  vi.mocked(put).mockImplementation(async (_path, payload) => ({ ...row, revision: 4, curriculum: (payload as { curriculum: CourseEdition["curriculum"] }).curriculum }) as never);
  mount(workspace());
  await userEvent.click(await screen.findByLabelText("第一小节的目录操作"));
  await userEvent.click(screen.getByRole("button", { name: "重命名" }));
  vi.useFakeTimers();
  fireEvent.change(screen.getByLabelText("目录项新名称"), { target: { value: "test_mock 改名小节" } });
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY + 100));
  expect(put).toHaveBeenCalledOnce();
  const saved = (vi.mocked(put).mock.calls[0][1] as { curriculum: CourseEdition["curriculum"] }).curriculum;
  expect(saved.nodes.find(n => n.id === "one")).toEqual({ ...row.curriculum.nodes.find(n => n.id === "one"), name: "test_mock 改名小节" });
  expect(readLessons(saved)).toEqual(readLessons(row.curriculum)); expect(post).not.toHaveBeenCalled();
});

it("test_mock: inline creation works in an empty course and deletion protects existing content", async () => {
  const row = edition(); row.curriculum = { version: "course-ontology.v2", nodes: [], relations: [], resources: [], lessons: [] }; server(row);
  mount(workspace());
  await userEvent.click(await screen.findByRole("button", { name: "添加章节" }));
  await userEvent.type(screen.getByLabelText("新目录项名称"), "test_mock 新章");
  await userEvent.click(screen.getByRole("button", { name: "确定" }));
  const outline = screen.getByRole("navigation", { name: "教师课程目录" });
  expect(within(outline).getByRole("button", { name: "test_mock 新章" })).toBeInTheDocument();
  await userEvent.click(screen.getByLabelText("test_mock 新章的目录操作"));
  await userEvent.click(screen.getByRole("button", { name: "添加小节" }));
  await userEvent.type(screen.getByLabelText("新目录项名称"), "test_mock 新节");
  await userEvent.click(screen.getByRole("button", { name: "确定" }));
  expect(sectionButton(outline, "test_mock 新节")).toBeInTheDocument();
  await userEvent.click(screen.getByLabelText("test_mock 新章的目录操作"));
  expect(screen.getByRole("button", { name: "删除空目录项" })).toBeDisabled();
});

it("test_mock: a new section opens the lecture and associates a knowledge point without losing typed text", async () => {
  const row = edition();
  if (row.curriculum.version !== "course-ontology.v2") throw new Error("fixture");
  row.curriculum.lessons = [];
  row.curriculum.nodes = row.curriculum.nodes.filter(node => node.kind === "Chapter");
  row.curriculum.resources = [];
  server(row);
  vi.mocked(put).mockImplementation(async (path, data) => {
    expect(path).toBe("/teacher/course-editions/v9");
    const { revision, curriculum } = data as { revision: number; curriculum: CourseEdition["curriculum"] };
    return { ...row, revision: revision + 1, curriculum } as never;
  });
  mount(<CurriculumManager studio initialCourseId="c" initialEditionId="v9" />);
  await userEvent.click(await screen.findByRole("button", { name: "为第一章添加第一节" }));
  await userEvent.type(screen.getByLabelText("新目录项名称"), "新的小节");
  await userEvent.click(screen.getByRole("button", { name: "确定" }));
  await userEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  const lecture = await screen.findByRole("textbox", { name: "讲解文本" });
  expect(lecture).toHaveFocus();
  fireEvent.change(lecture, { target: { value: "程序从 main 开始执行。" } });
  expect(screen.getByRole("button", { name: "保存本节正文" })).toBeDisabled();
  await userEvent.type(screen.getByLabelText("本节知识点"), "main 函数");
  await userEvent.click(screen.getByRole("button", { name: "添加并关联知识点" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "保存本节正文" })).toBeEnabled());
  expect(lecture).toHaveValue("程序从 main 开始执行。");
  expect(vi.mocked(put).mock.calls[1][1]).toMatchObject({ revision: 4, curriculum: { nodes: expect.arrayContaining([expect.objectContaining({ kind: "KnowledgePoint", name: "main 函数" })]) } });
  expect(post).not.toHaveBeenCalled();
});

it("test_mock: a publication issue opens the exact missing section", async () => {
  const row = edition();
  if (row.curriculum.version !== "course-ontology.v2") throw new Error("fixture");
  row.curriculum.lessons = row.curriculum.lessons.filter(l => l.section_id !== "two");
  server(row);
  mount(workspace("release"));
  await userEvent.click(await screen.findByRole("button", { name: /编写《第二小节》正文/ }));
  expect(screen.getByRole("heading", { name: "第二小节" })).toBeVisible();
  expect(screen.getByRole("button", { name: "从空白编写小节" })).toBeVisible();
  expect(put).not.toHaveBeenCalled();
});

it("test_mock: two dirty sections autosave sequentially using the observed edition revision", async () => {
  const state = server(edition()); mount(workspace());
  const visible = (label: string) => screen.getAllByLabelText(label).find(el => !el.closest("[hidden]"))!;
  await userEvent.click(await screen.findByRole("button", { name: "编辑小节正文" }));
  fireEvent.change(visible("学习目标文本"), { target: { value: "test_mock 第一节" } });
  const outline = screen.getByRole("navigation", { name: "教师课程目录" });
  await userEvent.click(sectionButton(outline, "第二小节"));
  await userEvent.click(screen.getByRole("button", { name: "编辑小节正文" }));
  vi.useFakeTimers();
  fireEvent.change(visible("学习目标文本"), { target: { value: "test_mock 第二节" } });
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 3));
  expect(put).toHaveBeenCalledTimes(2);
  expect(vi.mocked(put).mock.calls.map(([, payload]) => (payload as { revision: number }).revision)).toEqual([3, 4]);
  expect(readLessons(state.current().curriculum).map(l => l.blocks[0])).toEqual([
    expect.objectContaining({ body: expect.objectContaining({ text: "test_mock 第一节" }) }),
    expect.objectContaining({ body: expect.objectContaining({ text: "test_mock 第二节" }) }),
  ]);
  expect(screen.queryByText(/请求未得到可确认结果/)).not.toBeInTheDocument();
});

it("test_mock: incomplete content stays local and a stale restored baseline is never autosaved", async () => {
  const row = edition(); server(row);
  const draft = toWriteContent(lesson("one")); draft.title = "test_mock 恢复旧稿";
  storeLessonDraft("one", { draft, draftVersion: { edition: 1, content: 3 }, reason: "test_mock" });
  const view = mount(workspace());
  expect(await screen.findByRole("button", { name: "编辑小节正文" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "恢复本地正文" }));
  vi.useFakeTimers();
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 3));
  expect(put).not.toHaveBeenCalled();
  vi.useRealTimers(); view.unmount(); sessionStorage.clear(); mount(workspace());
  await userEvent.click(await screen.findByRole("button", { name: "编辑小节正文" }));
  vi.useFakeTimers();
  fireEvent.change(screen.getByLabelText("小节标题"), { target: { value: "" } });
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 3));
  expect(put).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(authoringDraftKey("c", "v9", "one"))).toContain('"title":""');
});

it("test_mock: remembered section restores only location and explicit section links take precedence", async () => {
  server(edition());
  storeAuthoringDraft("cpatheval-authoring-position:c:v9", { workspace: "lessons", section: "two", scrolls: { "lessons:two": 450 } });
  const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const view = mount(<CurriculumManager studio initialCourseId="c" initialEditionId="v9" />);
  const outline = await screen.findByRole("navigation", { name: "教师课程目录" });
  expect(sectionButton(outline, "第二小节")).toHaveAttribute("aria-current", "page");
  await waitFor(() => expect(scroll).toHaveBeenCalledWith(0, 450));
  expect(put).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
  view.unmount(); mount(workspace());
  expect(sectionButton(await screen.findByRole("navigation", { name: "教师课程目录" }), "第一小节")).toHaveAttribute("aria-current", "page");
});

it("test_mock: one explicit review prepares publication without publishing the course", async () => {
  const row = edition(); server(row);
  vi.mocked(post).mockResolvedValue({ ...row, revision: 5, status: "approved" } as never);
  mount(workspace("release"));
  const button = await screen.findByRole("button", { name: "确认审核并准备发布" });
  expect(button).toBeDisabled();
  expect(post).not.toHaveBeenCalled();
  const acknowledge = screen.getByRole("checkbox", { name: /我已核对目录、正文、教材来源/ });
  await waitFor(() => expect(acknowledge).toBeEnabled());
  await userEvent.click(acknowledge);
  await userEvent.click(button);
  await screen.findByRole("button", { name: "发布审核通过的版本" });
  expect(post).toHaveBeenCalledExactlyOnceWith("/teacher/course-editions/v9/prepare-publication", expect.objectContaining({ revision: 3, acknowledge_review: true }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("test_mock: review acknowledgment waits for the saved publication comparison", async () => {
  const row = edition(); server(row);
  const read = vi.mocked(api).getMockImplementation()!;
  let complete!: () => void;
  vi.mocked(api).mockImplementation((path, options) => path.includes("/publication-diff?")
    ? new Promise(resolve => { complete = () => { Promise.resolve(read(path, options)).then(resolve); }; })
    : read(path, options));
  mount(workspace("release"));
  const acknowledge = await screen.findByRole("checkbox", { name: /我已核对目录、正文、教材来源/ });
  const review = screen.getByRole("button", { name: "确认审核并准备发布" });
  expect(acknowledge).toBeDisabled(); expect(review).toBeDisabled();
  await userEvent.click(acknowledge);
  expect(post).not.toHaveBeenCalled(); expect(put).not.toHaveBeenCalled();
  await waitFor(() => expect(complete).toBeDefined());
  await act(async () => { complete(); });
  await waitFor(() => expect(acknowledge).toBeEnabled());
  expect(review).toBeDisabled();
  await userEvent.click(acknowledge);
  expect(review).toBeEnabled();
  expect(post).not.toHaveBeenCalled(); expect(put).not.toHaveBeenCalled();
});

it("test_mock: comparison failure or a stale publication baseline blocks approval and publishing", async () => {
  const row = edition("approved"); server(row);
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (path.includes("/publication-diff?")) throw new Error("test_mock 比较暂不可用");
    return read(path, options);
  });
  const view = mount(workspace("release"));
  const publish = await screen.findByRole("button", { name: "发布审核通过的版本" });
  await screen.findByText("test_mock 比较暂不可用");
  expect(publish).toBeDisabled();
  await userEvent.click(publish);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  view.unmount();
  vi.mocked(api).mockImplementation(async (path, options) => {
    const result = await read(path, options);
    return path.includes("/publication-diff?") ? { ...(result as object), base_matches_published: false } as never : result;
  });
  mount(workspace("release"));
  const stalePublish = await screen.findByRole("button", { name: "发布审核通过的版本" });
  await waitFor(() => expect(api).toHaveBeenCalledWith(expect.stringContaining("/publication-diff?"), expect.anything()));
  expect(stalePublish).toBeDisabled();
  expect(post).not.toHaveBeenCalled(); expect(put).not.toHaveBeenCalled();
});

it("test_mock: reordering sections saves only their order and keeps lesson contents intact", async () => {
  const row = edition(); server(row);
  vi.mocked(put).mockImplementation(async (_path, payload) => ({ ...row, revision: 4, curriculum: (payload as { curriculum: CourseEdition["curriculum"] }).curriculum }) as never);
  mount(workspace());
  await userEvent.click(await screen.findByRole("button", { name: "下移第一小节" }));
  const outline = within(screen.getByRole("navigation", { name: "教师课程目录" }));
  const sections = outline.getAllByRole("button").filter(b => b.classList.contains("section"));
  expect(sections.map(b => b.textContent)).toEqual([expect.stringContaining("第二小节"), expect.stringContaining("第一小节")]);
  await userEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(put).toHaveBeenCalledOnce());
  const saved = vi.mocked(put).mock.calls[0][1] as { curriculum: CourseEdition["curriculum"] };
  expect(saved.curriculum).toMatchObject({ lessons: readLessons(row.curriculum) });
  expect(saved.curriculum.nodes.find(n => n.id === "one")?.position).toBe(1);
  expect(saved.curriculum.nodes.find(n => n.id === "two")?.position).toBe(0);
  expect(post).not.toHaveBeenCalled();
});

it("test_mock: release preview uses saved sections without showing private teacher notes", async () => {
  server(edition()); mount(workspace("release"));
  await userEvent.click(await screen.findByText("查看学生视角预览"));
  const preview = within(screen.getByRole("region", { name: "整课学生视角预览" }));
  expect(preview.getByText("教师讲解")).toBeVisible();
  expect(preview.queryByText("test_mock 教师私有批注")).not.toBeInTheDocument();
  await userEvent.selectOptions(preview.getByRole("combobox", { name: "预览课程小节" }), "two");
  expect(preview.getByRole("heading", { name: "two 正文" })).toBeVisible();
  expect(post).not.toHaveBeenCalled(); expect(put).not.toHaveBeenCalled();
});

it("test_mock: V9 stays read-only and V8 is identified as the student version", async () => {
  server(edition("approved")); mount(workspace());
  expect(await screen.findByText(/学生当前看到：第 8 版/)).toHaveTextContent("第 9 版（审核通过）");
  expect(screen.getByRole("button", { name: "编辑小节正文" })).toBeDisabled();
  const outline = screen.getByRole("navigation", { name: "教师课程目录" });
  expect(sectionButton(outline, "第一小节")).toHaveAttribute("aria-current", "page");
  await userEvent.click(screen.getByRole("button", { name: "学生视角预览" }));
  const preview = screen.getByLabelText("小节学生视图预览");
  expect(within(preview).queryByText("test_mock 教师私有批注")).not.toBeInTheDocument();
  expect(put).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
});

it("test_mock: publish cancel sends nothing, explicit acknowledgment sends the exact revision once", async () => {
  const row = edition("approved"); server(row);
  vi.mocked(post).mockResolvedValue({ ...row, revision: 4, status: "published", current: true } as never);
  mount(workspace("release"));
  const publish = await screen.findByRole("button", { name: "发布审核通过的版本" });
  await waitFor(() => expect(publish).toBeEnabled());
  await userEvent.click(publish);
  let dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "确认发布第 9 版" })).toBeDisabled();
  expect(post).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole("button", { name: "取消，保持当前正式版" }));
  expect(post).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "发布审核通过的版本" }));
  dialog = screen.getByRole("dialog");
  await userEvent.click(within(dialog).getByRole("checkbox"));
  await userEvent.click(within(dialog).getByRole("button", { name: "确认发布第 9 版" }));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith("/teacher/course-editions/v9/publish", { revision: 3 }));
});

it("test_mock: a pending comparison refresh disables an open publish confirmation but keeps cancel available", async () => {
  server(edition("approved"));
  const read = vi.mocked(api).getMockImplementation()!;
  let refreshing = false;
  let rejectComparison!: (error: Error) => void;
  vi.mocked(api).mockImplementation((path, options) => refreshing && path.includes("/publication-diff?")
    ? new Promise((_resolve, reject) => { rejectComparison = reject; })
    : read(path, options));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={client}>{workspace("release")}</QueryClientProvider></MemoryRouter>);
  const publish = await screen.findByRole("button", { name: "发布审核通过的版本" });
  await waitFor(() => expect(publish).toBeEnabled());
  await userEvent.click(publish);
  const dialog = screen.getByRole("dialog");
  const confirm = within(dialog).getByRole("button", { name: "确认发布第 9 版" });
  const cancel = within(dialog).getByRole("button", { name: "取消，保持当前正式版" });
  await userEvent.click(within(dialog).getByRole("checkbox"));
  expect(confirm).toBeEnabled();
  refreshing = true;
  act(() => { void client.invalidateQueries({ queryKey: ["publication-diff"] }); });
  await waitFor(() => expect(rejectComparison).toBeDefined());
  await waitFor(() => expect(confirm).toBeDisabled());
  expect(cancel).toBeEnabled();
  expect(within(dialog).getByRole("status")).toHaveTextContent("版本比较尚未就绪");
  await userEvent.click(cancel);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled(); expect(put).not.toHaveBeenCalled();
  await act(async () => { rejectComparison(new Error("test_mock refresh failed")); });
  await screen.findByText("test_mock refresh failed");
  expect(publish).toBeDisabled();
});

it("test_mock: switching versions clears stale write notices and node property fields", async () => {
  const row = edition("approved"); server(row);
  const eight = structuredClone(row); eight.id = "v8"; eight.number = 8; eight.revision = 7; eight.status = "published"; eight.current = true; eight.curriculum.nodes[0].description = "V8 原始章节说明";
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => path === "/teacher/course-editions/v8" ? eight as never : read(path, options));
  vi.mocked(post).mockResolvedValue({ ...row, revision: 4, status: "published", current: true } as never);
  mount(workspace());
  await userEvent.click(await screen.findByRole("button", { name: "预览与发布" }));
  const publish = await screen.findByRole("button", { name: "发布审核通过的版本" });
  await waitFor(() => expect(publish).toBeEnabled());
  await userEvent.click(publish);
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("checkbox"));
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "确认发布第 9 版" }));
  await screen.findByText(/上次操作已保存到服务器：第 9 版/);
  await userEvent.click(within(screen.getByRole("navigation", { name: "教师课程目录" })).getByRole("button", { name: "第一章" }));
  expect(screen.getByLabelText("课程节点说明")).toHaveValue("test_mock");
  await userEvent.selectOptions(screen.getByLabelText("课程版本与历史"), "v8");
  await screen.findByText(/正在查看：第 8 版（已发布）/);
  expect(screen.queryByText(/上次操作已保存到服务器：第 9 版/)).not.toBeInTheDocument();
  expect(screen.getByLabelText("课程节点说明")).toHaveValue("");
  await userEvent.click(within(screen.getByRole("navigation", { name: "教师课程目录" })).getByRole("button", { name: "第一章" }));
  expect(screen.getByLabelText("课程节点说明")).toHaveValue("V8 原始章节说明");
  expect(screen.queryByText("存在未保存内容")).not.toBeInTheDocument();
});

it("test_mock: switching sections retains an unsaved lesson and saving uses both original revisions", async () => {
  const state = server(edition()); mount(workspace());
  await userEvent.click(await screen.findByRole("button", { name: "编辑小节正文" }));
  await userEvent.clear(screen.getByLabelText("学习目标文本")); await userEvent.type(screen.getByLabelText("学习目标文本"), "修改后的学习目标");
  expect(screen.getByRole("button", { name: "保存草稿" })).toBeDisabled();
  const outline = screen.getByRole("navigation", { name: "教师课程目录" });
  await userEvent.click(sectionButton(outline, "第二小节"));
  await userEvent.click(sectionButton(outline, "第一小节"));
  expect(screen.getByLabelText("学习目标文本")).toHaveValue("修改后的学习目标"); expect(put).not.toHaveBeenCalled();
  await userEvent.type(screen.getByLabelText("正文保存理由"), "教师核实并修订");
  await userEvent.click(screen.getByRole("button", { name: "保存正文" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(vi.mocked(put).mock.calls[0][1]).toMatchObject({ revision: 3, content_revision: 3, content: { blocks: [expect.objectContaining({ id: "objective", body: expect.objectContaining({ text: "修改后的学习目标" }) }), ...blocks.slice(1).map(b => expect.objectContaining({ id: b.id }))] } });
  expect(state.current().revision).toBe(4);
});

it("test_mock: restored drafts keep their captured baseline until explicit current-target review; a later 409 retains input", async () => {
  const row = edition(); row.revision = 4; server(row);
  const draft = toWriteContent(lesson("one")); draft.title = "未保存的旧正文";
  storeLessonDraft("one", { draft, draftVersion: { edition: 3, content: 3 }, reason: "恢复旧输入" });
  mount(workspace()); await userEvent.click(await screen.findByRole("button", { name: "恢复本地正文" }));
  expect(screen.getByRole("button", { name: "保存正文" })).toBeDisabled();
  expect(JSON.parse(sessionStorage.getItem(authoringDraftKey("c", "v9", "one"))!).draftVersion).toEqual({ edition: 3, content: 3 });
  await userEvent.click(screen.getByRole("button", { name: "核对并应用到正文" }));
  await userEvent.click(await screen.findByRole("checkbox", { name: /我已核对当前服务器正文/ }));
  vi.mocked(put).mockRejectedValueOnce(Object.assign(new Error("test_mock concurrent change after review"), { status: 409 }));
  await userEvent.click(screen.getByRole("button", { name: "确认应用工作稿" }));
  await screen.findByText(/请求未得到可确认结果；课程、版本/);
  expect(vi.mocked(put).mock.calls[0][1]).toMatchObject({ revision: 4, content_revision: 3 });
  expect(screen.getByLabelText("小节标题")).toHaveValue("未保存的旧正文");
  expect(put).toHaveBeenCalledTimes(1);
});

it("test_mock: 先保存上一节不会让已打开的下一节保存误报冲突", async () => {
  const state = server(edition()); mount(workspace());
  // 两节同时处于编辑态时会有同名字段，只取当前可见那一节的输入。
  const visible = (label: string) => screen.getAllByLabelText(label).find(el => !el.closest("[hidden]"))!;
  // 先打开第二节，让它的编辑器在旧修订号上挂载并保留在后台。
  await userEvent.click(await screen.findByRole("button", { name: "编辑小节正文" }));
  const outline = screen.getByRole("navigation", { name: "教师课程目录" });
  await userEvent.click(sectionButton(outline, "第二小节"));
  await userEvent.click(screen.getByRole("button", { name: "编辑小节正文" }));
  await userEvent.clear(visible("学习目标文本"));
  await userEvent.type(visible("学习目标文本"), "第二节的新目标");
  await userEvent.type(visible("正文保存理由"), "修订第二节");
  // 回到第一节先保存，整版 revision 由 3 推进到 4。
  await userEvent.click(sectionButton(outline, "第一小节"));
  await userEvent.clear(visible("学习目标文本"));
  await userEvent.type(visible("学习目标文本"), "第一节的新目标");
  await userEvent.type(visible("正文保存理由"), "修订第一节");
  await userEvent.click(screen.getByRole("button", { name: "保存正文" }));
  await waitFor(() => expect(state.current().revision).toBe(4));
  // 第二节仍保留本地输入，且保存应使用最新整版修订号，而不是弹冲突恢复。
  await userEvent.click(sectionButton(outline, "第二小节"));
  expect(visible("学习目标文本")).toHaveValue("第二节的新目标");
  await userEvent.click(screen.getByRole("button", { name: "保存正文" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
  expect(vi.mocked(put).mock.calls[1][0]).toContain("/sections/two/lesson");
  expect(vi.mocked(put).mock.calls[1][1]).toMatchObject({ revision: 4, content_revision: 3 });
  expect(screen.queryByText(/请求未得到可确认结果/)).not.toBeInTheDocument();
  expect(state.current().revision).toBe(5);
});

it("test_mock: 冲突恢复只替换当前小节草稿，其它小节未保存修改保留", async () => {
  const row = edition(); server(row);
  const keep = toWriteContent(lesson("one")); keep.title = "第一节未保存的正文";
  storeLessonDraft("one", { draft: keep, draftVersion: { edition: 3, content: 3 }, reason: "第一节仍在改" });
  const stale = toWriteContent(lesson("two")); stale.title = "第二节旧输入";
  storeLessonDraft("two", { draft: stale, draftVersion: { edition: 1, content: 3 }, reason: "恢复旧输入" });
  mount(workspace());
  await userEvent.click(await screen.findByRole("button", { name: "恢复本地正文" }));
  const outline = screen.getByRole("navigation", { name: "教师课程目录" });
  await userEvent.click(sectionButton(outline, "第二小节"));
  await userEvent.click(screen.getByRole("button", { name: "恢复本地正文" }));
  await userEvent.click(screen.getByRole("button", { name: "核对并应用到正文" }));
  await userEvent.click(await screen.findByRole("checkbox", { name: /我已核对当前服务器正文/ }));
  vi.mocked(put).mockRejectedValueOnce(Object.assign(new Error("test_mock concurrent change after review"), { status: 409 }));
  await userEvent.click(screen.getByRole("button", { name: "确认应用工作稿" }));
  await screen.findByText(/请求未得到可确认结果；课程、版本/);
  await userEvent.click(screen.getByRole("button", { name: "核对服务器版本" }));
  // 恢复面板给人类可读摘要，不再甩原始 JSON。
  expect(await screen.findByText(/服务器内容：1 章 · 2 节 · 2 节已有正文/)).toBeInTheDocument();
  expect(screen.getByText(/本次冲突的小节《第二小节》/)).toBeInTheDocument();
  expect(screen.getByText(/只会替换《第二小节》这一节的本地草稿/)).toBeInTheDocument();
  expect(screen.queryByText(/"course-ontology.v2"/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "采用服务器版本（替换本地草稿）" }));
  expect(sessionStorage.getItem(authoringDraftKey("c", "v9", "two"))).toBeNull();
  expect(sessionStorage.getItem(authoringDraftKey("c", "v9", "one"))).not.toBeNull();
});

it("test_mock: pending AI proposal cannot silently replace adopted teacher content", async () => {
  const row = edition();
  if (row.curriculum.version !== "course-ontology.v2") throw new Error("fixture");
  row.curriculum.lessons[0].generations = [{ id: "g", request_id: "request", request_fingerprint: "test_mock", version: "lesson-generation.v1", edition_id: "v9", section_id: "one", input_edition_revision: 3, base_edition_id: "v8", previous_content_revision: 3, created_by: "teacher", created_at: "2026-10-31", model: "test_mock", prompt_version: "test_mock", inputs: [], context_fingerprint: "test_mock", materials_fingerprint: "test_mock", teaching_focus: "", knowledge_ids: ["k"], resource_refs: [], disposition: "pending", candidate: { title: "AI候选", knowledge_ids: ["k"], relation_refs: [], citations: [], blocks: structuredClone(blocks), resource_links: [], warnings: [] } }];
  server(row); mount(workspace());
  expect(await screen.findByRole("button", { name: "编辑小节正文" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: /AI 提案与历史/ }));
  expect(screen.getByRole("button", { name: /采纳为正式正文/ })).toBeDisabled();
  expect(post).not.toHaveBeenCalled();
  expect(localPublicationFindings(row).find(f => f.title === "知识候选与正文提案")?.state).toBe("blocked");
});

it("test_mock: publication checks distinguish historic verification from current validation", async () => {
  const row = edition("approved"); server(row); mount(<PublicationCheck edition={row} dirty={false} />);
  const item = (await screen.findByRole("heading", { name: "题目真实评测验证" })).closest("li")!;
  await waitFor(() => expect(item).toHaveTextContent("0 道有发布时验证标记"));
  expect(item).toHaveTextContent("无法确认");
  expect(item).not.toHaveTextContent("已核对");
});

it("test_mock: a late editor read cannot navigate back after the editor is unmounted", async () => {
  const row = edition(); server(row);
  const read = vi.mocked(api).getMockImplementation()!;
  let complete!: (row: CourseEdition) => void;
  vi.mocked(api).mockImplementation((path, options) => path === "/teacher/course-editions/v9" ? new Promise(resolve => { complete = resolve as typeof complete; }) : read(path, options));
  const scopeChanged = vi.fn();
  const view = mount(<CurriculumManager studio initialCourseId="c" initialEditionId="v9" onScopeChange={scopeChanged} />);
  await waitFor(() => expect(complete).toBeDefined());
  view.unmount();
  await act(async () => { complete(row); });
  expect(scopeChanged).not.toHaveBeenCalled();
});

it("test_mock: coverage stays unknown while question loading is pending", async () => {
  const row = edition("approved"); server(row);
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation((path, options) => path.includes("/questions?") ? new Promise(() => {}) : read(path, options));
  mount(<PublicationCheck edition={row} dirty={false} />);
  const coverage = screen.getByRole("heading", { name: "练习覆盖" }).closest("li")!;
  await waitFor(() => expect(api).toHaveBeenCalledWith(expect.stringContaining("/questions?"), expect.anything()));
  expect(coverage).toHaveTextContent("无法确认");
  expect(coverage).not.toHaveTextContent("0 节");
});

it("test_mock: coverage paginates, ignores private bindings and counts all section mappings", async () => {
  const row = edition("approved"); server(row);
  row.curriculum.nodes.push({ ...row.curriculum.nodes[3], id: "k2", parent_id: "two" });
  row.curriculum.resources[0].visibility = "teacher";
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (path.includes("/questions?")) return {
      items: path.endsWith("page=1") ? Array.from({ length: 100 }, (_, i) => ({ id: `q${i}`, section_id: "removed-section", knowledge_points: [{ id: "k" }] })) : [{ id: "q101", knowledge_points: [{ id: "k" }, { id: "k2" }] }],
      total: 101,
    } as never;
    return read(path, options);
  });
  mount(<PublicationCheck edition={row} dirty={false} />);
  const coverage = screen.getByRole("heading", { name: "练习覆盖" }).closest("li")!;
  await waitFor(() => expect(coverage).toHaveTextContent("客观题覆盖 2 节，编程题覆盖 0 节"));
  expect(coverage).toHaveTextContent("已核对");
  expect(coverage).toHaveTextContent("2 节中 2 节");
});

it("test_mock: missing resources never count as student programming exercises", async () => {
  const row = edition("approved"); server(row);
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => path.endsWith("/resource-catalog") ? [] as never : read(path, options));
  mount(<PublicationCheck edition={row} dirty={false} />);
  const coverage = screen.getByRole("heading", { name: "练习覆盖" }).closest("li")!;
  await waitFor(() => expect(coverage).toHaveTextContent("编程题覆盖 0 节"));
  expect(coverage).toHaveTextContent("建议补充");
  expect(coverage).not.toHaveTextContent("已核对");
});

it("test_mock: failed live checks are unknown and never claim zero students or ready materials", async () => {
  const row = edition("approved"); server(row);
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (path.startsWith("/teacher/materials?") || path === "/teacher/course-management") throw new Error("test_mock 无权读取检查数据");
    return read(path, options);
  });
  mount(<PublicationCheck edition={row} dirty={false} />);
  await screen.findAllByRole("alert");
  const materials = screen.getByRole("heading", { name: "学生资料可用性" }).closest("li")!;
  const access = screen.getByRole("heading", { name: "学生访问权限" }).closest("li")!;
  expect(materials).toHaveTextContent("无法确认"); expect(materials).not.toHaveTextContent("已核对");
  expect(access).toHaveTextContent("无法确认"); expect(access).not.toHaveTextContent("0 位");
});

it("test_mock: rechecking every live source hides cached versions counts ready findings and problem facts while pending or failed", async () => {
  const row = edition("approved");
  row.curriculum.nodes.push({ ...row.curriculum.nodes[3], id: "k2", parent_id: "two" });
  server(row);
  const read = vi.mocked(api).getMockImplementation()!;
  const pending = new Map<string, (error: Error) => void>();
  let checking = false;
  let recovered = false;
  vi.mocked(api).mockImplementation((path, options) => {
    if (checking) return new Promise((_resolve, reject) => { pending.set(path, reject); });
    if (recovered && path === "/teacher/course-management") return Promise.resolve([{ id: "c", student_count: 4, number: 10, published_id: "test_mock_v10" }]) as never;
    if (path.includes("/questions?")) return Promise.resolve({ items: [{ id: "test_mock_q", knowledge_points: [{ id: "k" }, { id: "k2" }] }], total: 1 }) as never;
    return read(path, options);
  });
  mount(<PublicationCheck edition={row} dirty={false} />);
  const findings = ["练习覆盖", "学生资料可用性", "资源绑定与知识映射", "题目真实评测验证", "学生访问权限"].map(title => screen.getByRole("heading", { name: title }).closest("li")!);
  const current = screen.getByRole("status");
  await waitFor(() => expect(findings[0]).toHaveTextContent("已核对"));
  expect(findings[1]).toHaveTextContent("已核对"); expect(findings[2]).toHaveTextContent("已核对");
  expect(current).toHaveTextContent("学生当前可见：第 8 版");
  expect(findings[4]).toHaveTextContent("2 位已选课学生");
  await screen.findByText("查看关联题目的真实验证标记");
  const recheck = screen.getByRole("button", { name: "重新检查" });
  await waitFor(() => expect(recheck).toBeEnabled());
  checking = true;
  await userEvent.click(recheck);
  await waitFor(() => expect(pending.size).toBe(5));
  expect([...pending.keys()]).toEqual(expect.arrayContaining([
    "/teacher/materials?course_id=c", "/teacher/course-management", "/teacher/courses/c/resource-catalog",
    expect.stringContaining("/teacher/courses/c/questions?"), expect.stringMatching(/^\/problems\?.*ids=p/),
  ]));
  expect(recheck).toBeDisabled();
  expect(current).toHaveTextContent("正在读取，暂时无法确认");
  expect(current).not.toHaveTextContent("第 8 版");
  for (const finding of findings) {
    expect(finding).toHaveTextContent("正在读取");
    expect(finding).toHaveTextContent("无法确认");
    expect(finding).not.toHaveTextContent("已核对");
  }
  expect(findings[4]).not.toHaveTextContent("2 位");
  expect(screen.queryByText("查看关联题目的真实验证标记")).not.toBeInTheDocument();
  expect(screen.queryByText(/循环练习题/)).not.toBeInTheDocument();
  await act(async () => { for (const reject of pending.values()) reject(new Error("test_mock live refresh failed")); });
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(5));
  expect(current).toHaveTextContent("学生当前可见：无法确认");
  expect(current).not.toHaveTextContent("第 8 版");
  for (const finding of findings) {
    expect(finding).toHaveTextContent("无法确认");
    expect(finding).not.toHaveTextContent("已核对");
    expect(finding).not.toHaveTextContent("正在读取");
  }
  expect(findings[4]).not.toHaveTextContent("2 位");
  expect(screen.queryByText("查看关联题目的真实验证标记")).not.toBeInTheDocument();
  expect(recheck).toBeEnabled();
  checking = false; recovered = true;
  await userEvent.click(recheck);
  await waitFor(() => expect(current).toHaveTextContent("学生当前可见：第 10 版"));
  expect(findings[4]).toHaveTextContent("4 位已选课学生");
  await waitFor(() => expect(findings[0]).toHaveTextContent("已核对"));
  await screen.findByText("查看关联题目的真实验证标记");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled(); expect(put).not.toHaveBeenCalled();
});

it("test_mock: missing body is blocked rather than reported complete", () => {
  const row = edition("approved");
  if (row.curriculum.version !== "course-ontology.v2") throw new Error("fixture");
  row.curriculum.lessons = [];
  const finding = localPublicationFindings(row).find(f => f.title === "小节正文");
  expect(finding?.state).toBe("blocked"); expect(finding?.detail).toContain("0/2");
});

it("test_mock: concurrent server revision change requires read and explicit adoption, with no automatic replay", async () => {
  const state = server(edition()); mount(workspace());
  await userEvent.click(await screen.findByRole("button", { name: "编辑小节正文" }));
  await userEvent.type(screen.getByLabelText("学习目标文本"), "未保存补充");
  await userEvent.type(screen.getByLabelText("正文保存理由"), "并发冲突检查");
  state.advance();
  await userEvent.click(screen.getByRole("button", { name: "保存正文" }));
  await screen.findByText(/请求未得到可确认结果；课程、版本/);
  expect(screen.getByLabelText("学习目标文本")).toHaveValue("原始学习目标未保存补充");
  await userEvent.click(screen.getByRole("button", { name: "核对服务器版本" }));
  await screen.findByText(/服务器第 9 版 · 草稿 · 修订号 4/);
  expect(put).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "采用服务器版本（替换本地草稿）" }));
  await waitFor(() => expect(screen.queryByLabelText("学习目标文本")).not.toBeInTheDocument());
  expect(screen.queryByRole("button", { name: "恢复本地正文" })).not.toBeInTheDocument();
  expect(sessionStorage.getItem(authoringDraftKey("c", "v9", "one"))).toBeNull();
  expect(put).toHaveBeenCalledTimes(1);
});
