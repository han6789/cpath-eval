/** test_mock: Markdown import UI uses simulated HTTP, never Judge0 or learning-effect acceptance. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ApiError, api, post, put } from "../api";
import LectureMarkdownImport from "../pages/teacher/LectureMarkdownImport";
import CurriculumManager from "../pages/teacher/CurriculumManager";
import type { CourseEdition } from "../curriculumTypes";
import type { MarkdownImportRequest } from "../lectureMarkdownImportTypes";
import { testMockImportApplied, testMockImportEdition, testMockImportPreview, testMockMarkdown } from "./markdownImportFixture";
import { authoringDraftKey, storeAuthoringDraft } from "../pages/teacher/authoringDrafts";

vi.mock("../api", async original => ({ ...await original<typeof import("../api")>(), api: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock("../CourseSources", () => ({ downloadMaterial: vi.fn() }));
vi.mock("../components/KnowledgePicker", () => ({ default: ({ onChange, selection, disabled }: { onChange: (items: { id: string }[]) => void; selection: { id: string }[]; disabled: boolean }) => <div><button disabled={disabled} onClick={() => onChange(selection.length ? [] : [{ id: "k" }])}>test_mock 选择知识点</button><button disabled={disabled} onClick={() => onChange([{ id: "foreign" }])}>test_mock 越界知识点</button></div> }));
vi.mock("../pages/teacher/LessonContentEditor", () => ({ default: ({ section, onDirtyChange }: { section: { id: string }; onDirtyChange: (dirty: boolean) => void }) => <div data-testid={`test_mock_editor_${section.id}`}><button onClick={() => onDirtyChange(true)}>test_mock 标记正文未保存</button></div> }));

beforeEach(() => { vi.mocked(post).mockReset(); vi.mocked(api).mockReset(); vi.mocked(put).mockReset(); });
afterEach(() => { onlineManager.setOnline(true); });
function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(["me"], { id: "test_mock_teacher" });
  return ({ children }: { children: React.ReactNode }) => <MemoryRouter><QueryClientProvider client={client}>{children}</QueryClientProvider></MemoryRouter>;
}
function props(edition: CourseEdition = testMockImportEdition()) { return { edition, actor: "test_mock_teacher", applyBlocked: false, onDirtyChange: vi.fn(), onWrite: vi.fn(async (_stage: string, run: () => Promise<CourseEdition>) => run()), onImported: vi.fn(), onCreateKnowledge: vi.fn() }; }
function server(edition = testMockImportEdition()) {
  vi.mocked(post).mockImplementation(async (path, payload) => {
    const request = payload as MarkdownImportRequest;
    if (path.endsWith("/preview")) return testMockImportPreview(request) as never;
    if (path.endsWith("/apply")) return testMockImportApplied(edition, testMockImportPreview(request)) as never;
    throw new Error(`Unexpected test_mock POST ${path}`);
  });
}
async function enter() { fireEvent.click(screen.getByRole("button", { name: "打开讲义导入" })); fireEvent.change(screen.getByLabelText("Markdown 讲义原文"), { target: { value: testMockMarkdown } }); fireEvent.click(screen.getByRole("button", { name: "预览讲义结构" })); await screen.findByLabelText("讲义导入预览"); }
async function ready(acknowledge = true) {
  await enter(); fireEvent.click(screen.getByRole("button", { name: "为第 2 行小节选择知识点" })); fireEvent.click(screen.getByRole("button", { name: "test_mock 选择知识点" }));
  fireEvent.click(screen.getByRole("button", { name: "预览讲义结构" }));
  await waitFor(() => expect(screen.queryByText(/请为本节明确选择1至10个本版知识点/)).not.toBeInTheDocument());
  if (acknowledge) { expect(screen.getByRole("checkbox", { name: "我已核对标题、知识点、来源和将新增的内容" })).toBeEnabled(); fireEvent.click(screen.getByRole("checkbox", { name: "我已核对标题、知识点、来源和将新增的内容" })); }
}

it("test_mock: previews safely without writing and retains input while closed", async () => {
  server(); const p = props(); render(<LectureMarkdownImport {...p} />, { wrapper: wrapper() }); await enter();
  expect(post).toHaveBeenCalledTimes(1); expect(vi.mocked(post).mock.calls[0][0]).toMatch(/preview$/); expect(p.onWrite).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("查看本节安全预览（1 块）")); expect(screen.getByText(/正文 <img/, { selector: "p" })).toBeInTheDocument(); expect(document.querySelector(".lecture-import img")).toBeNull();
  expect(screen.getByRole("heading", { name: "节内标题" })).toBeInTheDocument(); expect(document.querySelector(".lecture-import code")).toHaveTextContent("int x = 1;");
  fireEvent.click(screen.getByRole("button", { name: "收起讲义导入" })); fireEvent.click(screen.getByRole("button", { name: "打开讲义导入" }));
  expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue(testMockMarkdown); expect(p.onDirtyChange).toHaveBeenLastCalledWith(true);
});
it("test_mock: explicit valid knowledge and acknowledgement are required before one append", async () => {
  const before = testMockImportEdition(); server(before); const p = props(before); render(<LectureMarkdownImport {...p} />, { wrapper: wrapper() }); await ready();
  const apply = screen.getByRole("button", { name: "确认追加到课程草稿" }); fireEvent.click(apply); fireEvent.click(apply);
  await waitFor(() => expect(p.onImported).toHaveBeenCalledWith("md-section-test"));
  expect(vi.mocked(post).mock.calls.filter(([path]) => path.endsWith("/apply"))).toHaveLength(1); expect(p.onWrite).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue(""); expect(before.curriculum.nodes).toHaveLength(3);
});
it.each(["source", "reason", "mapping", "knowledge", "revision", "markdown"])("test_mock: %s changes invalidate an acknowledged preview", async field => {
  server(); const p = props(), view = render(<LectureMarkdownImport {...p} />, { wrapper: wrapper() }); await ready();
  if (field === "source") fireEvent.change(screen.getByLabelText("讲义来源说明"), { target: { value: "修改来源" } });
  if (field === "reason") fireEvent.change(screen.getByLabelText("导入理由"), { target: { value: "修改理由" } });
  if (field === "mapping") fireEvent.change(screen.getByLabelText("第 1 行章的导入方式"), { target: { value: "old-chapter" } });
  if (field === "knowledge") fireEvent.click(screen.getByRole("button", { name: "test_mock 选择知识点" }));
  if (field === "revision") view.rerender(<LectureMarkdownImport {...p} edition={{ ...p.edition, revision: 4 }} />);
  if (field === "markdown") fireEvent.change(screen.getByLabelText("Markdown 讲义原文"), { target: { value: testMockMarkdown + "\n新增正文" } });
  const apply = screen.queryByRole("button", { name: "确认追加到课程草稿" }); if (apply) expect(apply).toBeDisabled();
  expect(p.onWrite).not.toHaveBeenCalled();
});
it("test_mock: mapping is explicit and foreign knowledge cannot enter the request", async () => {
  server(); render(<LectureMarkdownImport {...props()} />, { wrapper: wrapper() }); await enter();
  fireEvent.change(screen.getByLabelText("第 1 行章的导入方式"), { target: { value: "old-chapter" } });
  fireEvent.click(screen.getByRole("button", { name: "为第 2 行小节选择知识点" })); fireEvent.click(screen.getByRole("button", { name: "test_mock 越界知识点" })); fireEvent.click(screen.getByRole("button", { name: "test_mock 选择知识点" }));
  fireEvent.click(screen.getByRole("button", { name: "预览讲义结构" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2)); const request = vi.mocked(post).mock.calls[1][1] as MarkdownImportRequest;
  expect(request.chapter_mappings).toEqual([{ line: 1, target_chapter_id: "old-chapter" }]); expect(request.section_knowledge).toEqual([{ line: 2, knowledge_ids: ["k"] }]);
});
it("test_mock: absent knowledge offers creation and empty-section issues focus their source line", async () => {
  const edition = testMockImportEdition(); edition.curriculum.nodes = edition.curriculum.nodes.filter(node => node.kind !== "KnowledgePoint"); server(edition);
  const p = props(edition); render(<LectureMarkdownImport {...p} />, { wrapper: wrapper() }); fireEvent.click(screen.getByRole("button", { name: "打开讲义导入" }));
  fireEvent.change(screen.getByLabelText("Markdown 讲义原文"), { target: { value: "# 新章\n## 新节\n" } }); fireEvent.click(screen.getByRole("button", { name: "预览讲义结构" }));
  fireEvent.click(await screen.findByRole("button", { name: "先创建知识点" })); expect(p.onCreateKnowledge).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "第 2–3 行" })); expect(screen.getByLabelText("Markdown 讲义原文")).toHaveFocus();
  expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled(); expect(p.onWrite).not.toHaveBeenCalled();
});
it.each([
  { label: "third line with LF", line: 3, separator: "\n" },
  { label: "later line with LF", line: 7, separator: "\n" },
  { label: "later line pasted with CRLF", line: 7, separator: "\r\n" },
])("test_mock: locating an issue on $label selects exactly its heading", async ({ line, separator }) => {
  const heading = "## test_mock 精确标题", source = ["# test_mock 定位章", ...Array.from({ length: line - 2 }, () => ""), heading, ""].join(separator);
  vi.mocked(post).mockImplementationOnce(async (_path, payload) => {
    const preview = testMockImportPreview(payload as MarkdownImportRequest);
    preview.can_apply = false; preview.counts.blocks = 0;
    preview.issues = [{ code: "empty_section", message: "test_mock 定位空节", line, end_line: line + 1 }];
    const section = preview.chapters[0].sections[0];
    preview.chapters[0].sections = [{ ...section, line, end_line: line + 1, title: heading.slice(3), blocks: [] }];
    return preview as never;
  });
  render(<LectureMarkdownImport {...props()} />, { wrapper: wrapper() }); fireEvent.click(screen.getByRole("button", { name: "打开讲义导入" }));
  const textarea = screen.getByLabelText<HTMLTextAreaElement>("Markdown 讲义原文");
  fireEvent.change(textarea, { target: { value: source } }); fireEvent.click(screen.getByRole("button", { name: "预览讲义结构" }));
  fireEvent.click(await screen.findByRole("button", { name: `第 ${line}–${line + 1} 行` }));
  expect(textarea).toHaveFocus(); expect(textarea.value).toBe(source.replace(/\r\n/g, "\n"));
  expect(textarea.selectionStart).toBe(textarea.value.indexOf(heading));
  expect(textarea.selectionEnd).toBe(textarea.value.indexOf(heading) + heading.length);
  expect(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)).toBe(heading);
  expect(post).toHaveBeenCalledOnce();
});
it("test_mock: input length and blank source block preview before HTTP", () => {
  render(<LectureMarkdownImport {...props()} />, { wrapper: wrapper() }); fireEvent.click(screen.getByRole("button", { name: "打开讲义导入" }));
  fireEvent.change(screen.getByLabelText("Markdown 讲义原文"), { target: { value: "x".repeat(200001) } }); expect(screen.getByRole("button", { name: "预览讲义结构" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Markdown 讲义原文"), { target: { value: testMockMarkdown } }); fireEvent.change(screen.getByLabelText("讲义来源说明"), { target: { value: " " } });
  expect(screen.getByRole("button", { name: "预览讲义结构" })).toBeDisabled(); expect(post).not.toHaveBeenCalled();
});
it.each([409, 0])("test_mock: failed apply %s preserves source and never replays on reconnect", async status => {
  server(); const p = props(); render(<LectureMarkdownImport {...p} />, { wrapper: wrapper() }); await ready();
  vi.mocked(post).mockRejectedValueOnce(new ApiError("test_mock 写入冲突或离线", status, status === 0));
  act(() => onlineManager.setOnline(false)); fireEvent.click(screen.getByRole("button", { name: "确认追加到课程草稿" })); await screen.findByText("test_mock 写入冲突或离线");
  expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue(testMockMarkdown);
  await act(async () => { onlineManager.setOnline(true); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(vi.mocked(post).mock.calls.filter(([path]) => path.endsWith("/apply"))).toHaveLength(1); expect(p.onImported).not.toHaveBeenCalled();
});
it("test_mock: malformed successful apply enters unknown-outcome handling with input retained", async () => {
  server(); const p = props(); render(<LectureMarkdownImport {...p} />, { wrapper: wrapper() }); await ready(); vi.mocked(post).mockResolvedValueOnce({ edition: { id: "foreign" } } as never);
  fireEvent.click(screen.getByRole("button", { name: "确认追加到课程草稿" })); await screen.findByText(/导入响应无法核对/);
  expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue(testMockMarkdown); expect(p.onImported).not.toHaveBeenCalled();
  await expect(p.onWrite.mock.results[0].value).rejects.toMatchObject({ outcomeUnknown: true });
});
it("test_mock: a late preview cannot install into a new course scope", async () => {
  let resolve!: (value: unknown) => void; vi.mocked(post).mockImplementationOnce(() => new Promise(done => { resolve = done; }) as never);
  const p = props(), view = render(<LectureMarkdownImport {...p} />, { wrapper: wrapper() }); fireEvent.click(screen.getByRole("button", { name: "打开讲义导入" }));
  fireEvent.change(screen.getByLabelText("Markdown 讲义原文"), { target: { value: testMockMarkdown } }); fireEvent.click(screen.getByRole("button", { name: "预览讲义结构" })); await waitFor(() => expect(post).toHaveBeenCalledOnce());
  const request = vi.mocked(post).mock.calls[0][1] as MarkdownImportRequest; view.rerender(<LectureMarkdownImport {...p} edition={{ ...p.edition, id: "other", course_id: "other-course" }} />);
  await act(async () => resolve(testMockImportPreview(request))); expect(screen.queryByLabelText("讲义导入预览")).not.toBeInTheDocument();
});
it("test_mock: a malformed preview line is refused while the original input remains available", async () => {
  vi.mocked(post).mockImplementationOnce(async (_path, payload) => { const preview = testMockImportPreview(payload as MarkdownImportRequest); preview.issues[0].line = 99999; return preview as never; });
  render(<LectureMarkdownImport {...props()} />, { wrapper: wrapper() }); fireEvent.click(screen.getByRole("button", { name: "打开讲义导入" }));
  fireEvent.change(screen.getByLabelText("Markdown 讲义原文"), { target: { value: testMockMarkdown } }); fireEvent.click(screen.getByRole("button", { name: "预览讲义结构" }));
  await screen.findByText(/导入响应与当前讲义或课程不匹配/); expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue(testMockMarkdown);
  expect(screen.queryByLabelText("讲义导入预览")).not.toBeInTheDocument();
});

function workspaceServer(initial = testMockImportEdition()) {
  server(initial); vi.mocked(api).mockImplementation(async path => {
    if (path === "/teacher/curriculum/courses") return [{ id: "c", title: "test_mock 课程", published_id: "v8" }] as never;
    if (path === "/teacher/courses/c/editions") return [{ id: "v8", number: 8, status: "published" }, { id: "v9", number: 9, status: "draft" }] as never;
    if (path === "/teacher/course-editions/v9") return structuredClone(initial) as never;
    if (path.includes("resource-catalog")) return [] as never;
    if (path.includes("questions?")) return { items: [], total: 0 } as never;
    if (path.includes("materials?")) return [] as never;
    return { items: [], total: 0, scope: { course_id: "c", edition_id: "v9", expected_revision: initial.revision } } as never;
  });
}
const workspace = <CurriculumManager studio initialCourseId="c" initialEditionId="v9" initialWorkspace="lessons" initialSectionId="old-section" />;
it("test_mock: apply error context clears only after adopting the server revision and keeps explicit preview and acknowledgement", async () => {
  const before = testMockImportEdition(), adopted = { ...structuredClone(before), revision: before.revision + 1 };
  workspaceServer(before); let serverEdition = before;
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => path === "/teacher/course-editions/v9" ? structuredClone(serverEdition) as never : original(path, options));
  render(workspace, { wrapper: wrapper() }); await screen.findByTestId("test_mock_editor_old-section"); await ready();
  fireEvent.change(screen.getByLabelText("第 1 行章的导入方式"), { target: { value: "old-chapter" } });
  fireEvent.click(screen.getByRole("button", { name: "预览讲义结构" }));
  await waitFor(() => expect(screen.getByRole("checkbox", { name: "我已核对标题、知识点、来源和将新增的内容" })).toBeEnabled());
  fireEvent.click(screen.getByRole("checkbox", { name: "我已核对标题、知识点、来源和将新增的内容" }));
  const conflict = "test_mock 课程草稿已变化，请刷新";
  serverEdition = adopted; vi.mocked(post).mockRejectedValueOnce(new ApiError(conflict, 409));
  fireEvent.click(screen.getByRole("button", { name: "确认追加到课程草稿" })); await screen.findAllByText(conflict);
  const writes = () => vi.mocked(post).mock.calls.filter(([path]) => path.endsWith("/apply"));
  expect(writes()).toHaveLength(1); expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "核对服务器版本" }));
  await screen.findByRole("button", { name: "采用服务器版本（替换本地草稿）" });
  expect(screen.getAllByText(conflict).length).toBeGreaterThan(0); expect(screen.getByText("版本冲突", { exact: false })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled(); expect(writes()).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "采用服务器版本（替换本地草稿）" }));
  await waitFor(() => expect(screen.queryByText(conflict)).not.toBeInTheDocument());
  expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue(testMockMarkdown); expect(screen.getByLabelText("第 1 行章的导入方式")).toHaveValue("old-chapter");
  expect(screen.getByText(/关联本版知识点.*test_mock 真实知识点/)).toBeInTheDocument();
  expect(screen.getByText(/以下预览已失效/)).toBeInTheDocument();
  const acknowledge = screen.getByRole("checkbox", { name: "我已核对标题、知识点、来源和将新增的内容" });
  expect(acknowledge).not.toBeChecked(); expect(acknowledge).toBeDisabled(); expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled();
  server(adopted); fireEvent.click(screen.getByRole("button", { name: "预览讲义结构" }));
  await waitFor(() => expect(acknowledge).toBeEnabled());
  expect(acknowledge).not.toBeChecked(); expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled();
  const request = vi.mocked(post).mock.calls.at(-1)![1] as MarkdownImportRequest;
  expect(request).toMatchObject({ revision: adopted.revision, markdown: testMockMarkdown, chapter_mappings: [{ line: 1, target_chapter_id: "old-chapter" }], section_knowledge: [{ line: 2, knowledge_ids: ["k"] }] });
  await act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true); });
  expect(writes()).toHaveLength(1); fireEvent.click(acknowledge); fireEvent.click(screen.getByRole("button", { name: "确认追加到课程草稿" }));
  await screen.findByTestId("test_mock_editor_md-section-test"); expect(writes()).toHaveLength(2);
  expect(writes().map(([, payload]) => (payload as MarkdownImportRequest).revision)).toEqual([before.revision, adopted.revision]);
});
it("test_mock: apply error context stays visible after a same-revision read-only preview and keeps parent protection", async () => {
  server(); const p = props(), view = render(<LectureMarkdownImport {...p} />, { wrapper: wrapper() }); await ready();
  const failure = "test_mock 尚未采用新服务器版本，请刷新"; vi.mocked(post).mockRejectedValueOnce(new ApiError(failure, 409));
  fireEvent.click(screen.getByRole("button", { name: "确认追加到课程草稿" })); await screen.findByText(failure);
  view.rerender(<LectureMarkdownImport {...p} applyBlocked />); fireEvent.click(screen.getByRole("button", { name: "预览讲义结构" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(4));
  expect(screen.getByText(failure)).toBeInTheDocument(); expect(screen.getByText(/处理恢复副本或待核对写入结果/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled();
  expect(vi.mocked(post).mock.calls.filter(([path]) => path.endsWith("/apply"))).toHaveLength(1); expect(p.onImported).not.toHaveBeenCalled();
});
it("test_mock: apply error context changes never hide an in-flight import or enqueue another write", async () => {
  server(); const p = props(), view = render(<LectureMarkdownImport {...p} />, { wrapper: wrapper() }); await ready();
  let reject!: (error: Error) => void; vi.mocked(post).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }) as never);
  fireEvent.click(screen.getByRole("button", { name: "确认追加到课程草稿" })); await waitFor(() => expect(p.onWrite).toHaveBeenCalledOnce());
  view.rerender(<LectureMarkdownImport {...p} edition={{ ...p.edition, revision: p.edition.revision + 1 }} applyBlocked />);
  expect(screen.getByLabelText("Markdown 讲义原文")).toBeDisabled(); expect(screen.getByRole("button", { name: "预览讲义结构" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled();
  await act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true); });
  expect(p.onWrite).toHaveBeenCalledOnce(); expect(screen.getByLabelText("Markdown 讲义原文")).toBeDisabled();
  await act(async () => reject(new ApiError("test_mock 旧修订写入失败", 409)));
  await waitFor(() => expect(screen.getByLabelText("Markdown 讲义原文")).toBeEnabled());
  expect(screen.getByText(/处理恢复副本或待核对写入结果/)).toBeInTheDocument(); expect(screen.getByText(/以下预览已失效/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled();
  expect(vi.mocked(post).mock.calls.filter(([path]) => path.endsWith("/apply"))).toHaveLength(1); expect(p.onImported).not.toHaveBeenCalled();
});
it("test_mock: parent preserves mounted old editors and selects the first imported section", async () => {
  workspaceServer(); render(workspace, { wrapper: wrapper() }); await screen.findByTestId("test_mock_editor_old-section"); const oldEditor = screen.getByTestId("test_mock_editor_old-section"); await ready();
  fireEvent.click(screen.getByRole("button", { name: "确认追加到课程草稿" })); await screen.findByTestId("test_mock_editor_md-section-test");
  expect(screen.getByTestId("test_mock_editor_old-section")).toBe(oldEditor); expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue("");
});
it.each(["lesson", "node", "structure-restore"])("test_mock: parent %s dirty/recovery state blocks applying an otherwise valid import", async state => {
  const before = testMockImportEdition(); workspaceServer(before);
  if (state === "structure-restore") storeAuthoringDraft(authoringDraftKey("c", "v9"), { revision: before.revision, content: before.curriculum });
  render(workspace, { wrapper: wrapper() }); await screen.findByTestId("test_mock_editor_old-section"); await ready(state !== "structure-restore");
  if (state === "lesson") fireEvent.click(screen.getByRole("button", { name: "test_mock 标记正文未保存" }));
  if (state === "node") { fireEvent.click(screen.getByRole("button", { name: "编辑目录" })); fireEvent.change(screen.getByLabelText("课程节点名称"), { target: { value: "test_mock 未应用节点" } }); }
  if (state === "structure-restore") expect(screen.getByText(/发现本标签页未保存的课程结构/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled(); expect(vi.mocked(post).mock.calls.filter(([path]) => path.endsWith("/apply"))).toHaveLength(0);
});
it("test_mock: parent receives uncertain write and retains the Markdown for recovery", async () => {
  workspaceServer(); render(workspace, { wrapper: wrapper() }); await screen.findByTestId("test_mock_editor_old-section"); await ready(); vi.mocked(post).mockResolvedValueOnce({ edition: { id: "foreign" } } as never);
  fireEvent.click(screen.getByRole("button", { name: "确认追加到课程草稿" })); await screen.findAllByText(/写入结果待确认/);
  expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue(testMockMarkdown); expect(screen.getByRole("button", { name: /核对服务器/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled();
});

it("test_mock: cancelled version switching warns that import input is not persisted and preserves it", async () => {
  workspaceServer(); const confirm = vi.spyOn(window, "confirm").mockReturnValue(false); render(workspace, { wrapper: wrapper() }); await screen.findByTestId("test_mock_editor_old-section"); await enter();
  fireEvent.change(screen.getByLabelText("课程版本与历史"), { target: { value: "v8" } });
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/先复制并保留原文.*会丢失这份导入输入/));
  expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue(testMockMarkdown); expect(api).not.toHaveBeenCalledWith("/teacher/course-editions/v8");
});
it("test_mock: parent blocks import during a pending structural save without queuing apply", async () => {
  workspaceServer(); let finish!: (edition: CourseEdition) => void; vi.mocked(put).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
  render(workspace, { wrapper: wrapper() }); await screen.findByTestId("test_mock_editor_old-section"); await ready();
  fireEvent.click(screen.getByRole("button", { name: "保存草稿" })); await waitFor(() => expect(put).toHaveBeenCalledOnce());
  expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled(); expect(vi.mocked(post).mock.calls.filter(([path]) => path.endsWith("/apply"))).toHaveLength(0);
  await act(async () => finish({ ...testMockImportEdition(), revision: 4 }));
});
it("test_mock: a dirty previously mounted section blocks import while another section is active", async () => {
  const before = testMockImportEdition(), source = before.curriculum.nodes[1]; before.curriculum.nodes.push({ ...source, id: "second-existing", name: "第二个既有节", position: 1 }); workspaceServer(before);
  render(workspace, { wrapper: wrapper() }); await screen.findByTestId("test_mock_editor_old-section"); await ready();
  fireEvent.click(screen.getByRole("button", { name: "test_mock 标记正文未保存" }));
  fireEvent.click(screen.getAllByRole("button").find(button => button.classList.contains("section") && button.textContent?.startsWith("第二个既有节"))!);
  await screen.findByTestId("test_mock_editor_second-existing"); expect(screen.getByTestId("test_mock_editor_old-section")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "确认追加到课程草稿" })).toBeDisabled(); expect(vi.mocked(post).mock.calls.filter(([path]) => path.endsWith("/apply"))).toHaveLength(0);
});
it("test_mock: parent discards a late import result after a new edition scope opens", async () => {
  const before = testMockImportEdition(), other = { ...testMockImportEdition(), id: "v10", number: 10 }; workspaceServer(before);
  const original = vi.mocked(api).getMockImplementation()!; vi.mocked(api).mockImplementation(async (path, options) => path === "/teacher/course-editions/v10" ? structuredClone(other) as never : original(path, options));
  let finish!: (response: unknown) => void; const view = render(workspace, { wrapper: wrapper() }); await screen.findByTestId("test_mock_editor_old-section"); await ready();
  vi.mocked(post).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never); fireEvent.click(screen.getByRole("button", { name: "确认追加到课程草稿" })); await waitFor(() => expect(vi.mocked(post).mock.calls.filter(([path]) => path.endsWith("/apply"))).toHaveLength(1));
  const request = vi.mocked(post).mock.calls.at(-1)![1] as MarkdownImportRequest;
  view.rerender(<CurriculumManager studio initialCourseId="c" initialEditionId="v10" initialWorkspace="lessons" initialSectionId="old-section" />);
  await waitFor(() => expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue(""));
  await act(async () => finish(testMockImportApplied(before, testMockImportPreview(request))));
  expect(screen.queryByTestId("test_mock_editor_md-section-test")).not.toBeInTheDocument(); expect(screen.getByLabelText("Markdown 讲义原文")).toHaveValue("");
});
