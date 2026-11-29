/** test_mock: saved-version publication comparison; no live publication or external service. */
import type { ComponentProps } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import type { CourseEdition, CurriculumNode } from "../curriculumTypes";
import type { PublicationChange, PublicationDiffResult } from "../publicationDiffTypes";
import PublicationDiff from "../pages/teacher/PublicationDiff";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn() }));
const section = (id: string, name: string): CurriculumNode => ({ id, name, kind: "Section", description: "", parent_id: "chapter", position: 0, knowledge_type: "概念", is_demo: false, source: { kind: "manual", locator: "test_mock" } });
const edition: CourseEdition = {
  id: "candidate", course_id: "course", number: 2, revision: 7, status: "draft", current: false, origin: "teacher", base_id: "published",
  curriculum: { version: "course-ontology.v1", nodes: [section("s1", "变量"), section("s2", "循环")], relations: [], resources: [] }, reviews: [],
};
const oneChange: PublicationChange = {
  id: "lesson:s1", category: "lesson", target_id: "s1", label: "变量示例", change_types: ["updated"], visibility: "student",
  sections_before: [{ id: "s1", title: "变量" }], sections_after: [{ id: "s1", title: "变量" }],
  fields: [{ key: "code", label: "示例代码", before: "  int n = 1;\n\treturn n;\n", after: "  int n = 2;\n\treturn n;\n", visibility: "student" }],
};
function result(changes: PublicationChange[] = [structuredClone(oneChange)], over: Partial<PublicationDiffResult> = {}): PublicationDiffResult {
  return {
    schema_version: "publication-diff.v1", course_id: edition.course_id,
    candidate: { id: edition.id, number: edition.number, revision: edition.revision, status: edition.status },
    published: { id: "published", number: 1, revision: 3, status: "published" }, base_matches_published: true, is_current: false,
    summary: { total: changes.length, added: changes.filter(change => change.change_types.includes("added")).length, removed: changes.filter(change => change.change_types.includes("removed")).length,
      renamed: changes.filter(change => change.change_types.includes("renamed")).length, moved: changes.filter(change => change.change_types.includes("moved")).length,
      updated: changes.filter(change => change.change_types.includes("updated")).length, affected_sections: new Set(changes.flatMap(change => [...change.sections_before, ...change.sections_after].map(item => item.id))).size },
    changes, notices: ["test_mock 仅比较保存的课程内容，外部题目当前状态需另行核对。"], ...over,
  };
}
type Props = ComponentProps<typeof PublicationDiff>;
function mount(over: Partial<Props> = {}) {
  let props: Props = { edition: structuredClone(edition), dirty: false, ...over };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const draw = () => <QueryClientProvider client={client}><PublicationDiff {...props} /></QueryClientProvider>;
  const view = render(draw());
  return { ...view, client, rerenderProps: (next: Partial<Props>) => { props = { ...props, ...next }; view.rerender(draw()); } };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => vi.mocked(api).mockReset());

it("reads only the scoped server comparison and reports readiness after validation", async () => {
  const data = result(), readiness = vi.fn();
  vi.mocked(api).mockResolvedValue(data);
  const { client } = mount({ onReadinessChange: readiness });
  expect(await screen.findByRole("heading", { name: "改动概况" })).toBeVisible();
  expect(api).toHaveBeenCalledExactlyOnceWith("/teacher/course-editions/candidate/publication-diff?expected_revision=7", { signal: expect.any(AbortSignal) });
  expect(client.getQueryData(["publication-diff", "course", "candidate", 7, "draft"])).toEqual(data);
  expect(screen.getByText("第 2 版 · 修订 7")).toBeVisible();
  expect(screen.getByText("第 1 版 · 修订 3")).toBeVisible();
  await waitFor(() => expect(readiness).toHaveBeenLastCalledWith(true));
});

it("marks a single character precisely, preserves code whitespace, and treats markup as text", async () => {
  const change = structuredClone(oneChange);
  change.fields.push({ key: "description", label: "字面内容", before: "普通文字", after: '<img src=x onerror="alert(1)">', visibility: "student" },
    { key: "unchanged", label: "未变字段", before: "一致", after: "一致", visibility: "teacher" });
  vi.mocked(api).mockResolvedValue(result([change]));
  const { container } = mount();
  const code = await screen.findByRole("region", { name: "示例代码前后对照" });
  const values = code.querySelectorAll("pre");
  expect(values[0].textContent).toBe(change.fields[0].before);
  expect(values[1].textContent).toBe(change.fields[0].after);
  expect(values[0].querySelector("mark")?.textContent).toBe("1");
  expect(values[1].querySelector("mark")?.textContent).toBe("2");
  expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeVisible();
  expect(container.querySelector("img, script")).toBeNull();
  expect(screen.queryByText("未变字段")).not.toBeInTheDocument();
  expect(container.querySelector("details")).toHaveAttribute("open");
});

it("keeps a long mostly unchanged field linear and marks only the changed code point", async () => {
  const prefix = "教材原文".repeat(8000), suffix = "后续内容".repeat(8000), change = structuredClone(oneChange);
  change.fields = [{ key: "body", label: "长正文", before: `${prefix}甲${suffix}`, after: `${prefix}乙${suffix}`, visibility: "student" }];
  vi.mocked(api).mockResolvedValue(result([change]));
  mount();
  const field = await screen.findByRole("region", { name: "长正文前后对照" });
  expect([...field.querySelectorAll("mark")].map(mark => mark.textContent)).toEqual(["甲", "乙"]);
});

it("collapses multiple changes and exposes native summary keyboard focus", async () => {
  vi.mocked(api).mockResolvedValue(result([structuredClone(oneChange), { ...structuredClone(oneChange), id: "review:1", category: "review", label: "教师审核说明", visibility: "teacher", fields: [{ key: "reason", label: "审核理由", before: null, after: "test_mock 教师确认", visibility: "teacher" }] }]));
  const { container } = mount();
  await screen.findByRole("heading", { name: "改动概况" });
  const details = [...container.querySelectorAll("details")];
  expect(details).toHaveLength(2);
  expect(details.every(item => !item.open)).toBe(true);
  const user = userEvent.setup();
  await user.tab();
  expect(screen.getByRole("button", { name: "重新读取改动" })).toHaveFocus();
  await user.tab();
  expect(details[0].querySelector("summary")).toHaveFocus();
  await user.click(within(details[1]).getByText("教师审核说明"));
  expect(details[1]).toHaveAttribute("open");
  expect(screen.getByText("test_mock 教师确认")).toBeVisible();
  expect(within(details[1]).getByText("审核标记")).toBeVisible();
  expect(within(details[1]).getAllByText("仅教师")).toHaveLength(2);
});

it("warns that dirty local inputs are absent from the server comparison and pauses readiness", async () => {
  vi.mocked(api).mockResolvedValue(result());
  const readiness = vi.fn();
  const { rerenderProps } = mount({ dirty: true, onReadinessChange: readiness });
  await screen.findByRole("heading", { name: "改动概况" });
  expect(screen.getByRole("status")).toHaveTextContent("只包含服务器已保存版本，不包含本地输入");
  expect(readiness).toHaveBeenLastCalledWith(false);
  rerenderProps({ dirty: false });
  await waitFor(() => expect(readiness).toHaveBeenLastCalledWith(true));
  expect(api).toHaveBeenCalledTimes(1);
});

it("supports retry from a read failure using the keyboard", async () => {
  vi.mocked(api).mockRejectedValueOnce(new Error("test_mock 网络不可用")).mockResolvedValueOnce(result());
  const readiness = vi.fn();
  mount({ onReadinessChange: readiness });
  expect(await screen.findByRole("alert")).toHaveTextContent("test_mock 网络不可用");
  expect(screen.queryByRole("heading", { name: "改动概况" })).not.toBeInTheDocument();
  expect(readiness).toHaveBeenLastCalledWith(false);
  const user = userEvent.setup();
  await user.tab();
  expect(screen.getByRole("button", { name: "重新读取改动" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("heading", { name: "改动概况" })).toBeVisible();
  await waitFor(() => expect(readiness).toHaveBeenLastCalledWith(true));
  expect(api).toHaveBeenCalledTimes(2);
});

it("hides a cached no-change result throughout refresh and after refresh failure", async () => {
  const refresh = deferred<PublicationDiffResult>(), readiness = vi.fn();
  vi.mocked(api).mockResolvedValueOnce(result([])).mockReturnValueOnce(refresh.promise);
  mount({ onReadinessChange: readiness });
  expect(await screen.findByText(/服务器保存版本与当前正式版无改动/)).toBeVisible();
  await waitFor(() => expect(readiness).toHaveBeenLastCalledWith(true));
  await userEvent.click(screen.getByRole("button", { name: "重新读取改动" }));
  expect(screen.getByRole("button", { name: "正在读取…" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("正在读取本次改动");
  expect(screen.queryByText(/服务器保存版本与当前正式版无改动/)).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "改动概况" })).not.toBeInTheDocument();
  expect(readiness).toHaveBeenLastCalledWith(false);
  await act(async () => refresh.reject(new Error("test_mock 刷新失败")));
  expect(await screen.findByRole("alert")).toHaveTextContent("test_mock 刷新失败");
  expect(screen.queryByText(/服务器保存版本与当前正式版无改动/)).not.toBeInTheDocument();
  expect(readiness).toHaveBeenLastCalledWith(false);
});

it.each([
  ["schema", (data: PublicationDiffResult) => ({ ...data, schema_version: "publication-diff.v0" })],
  ["course", (data: PublicationDiffResult) => ({ ...data, course_id: "other-course" })],
  ["edition", (data: PublicationDiffResult) => ({ ...data, candidate: { ...data.candidate, id: "other-edition" } })],
  ["number", (data: PublicationDiffResult) => ({ ...data, candidate: { ...data.candidate, number: 99 } })],
  ["revision", (data: PublicationDiffResult) => ({ ...data, candidate: { ...data.candidate, revision: 6 } })],
  ["status", (data: PublicationDiffResult) => ({ ...data, candidate: { ...data.candidate, status: "approved" } })],
] as const)("rejects a mismatched %s instead of presenting a successful comparison", async (_, change) => {
  vi.mocked(api).mockResolvedValue(change(result([])));
  const readiness = vi.fn();
  mount({ onReadinessChange: readiness });
  expect(await screen.findByRole("alert")).toHaveTextContent("发布差异返回的课程、版本或修订与当前选择不一致");
  expect(screen.queryByText(/服务器保存版本与当前正式版无改动/)).not.toBeInTheDocument();
  expect(readiness).toHaveBeenLastCalledWith(false);
});

it.each([
  ["missing notices", (data: PublicationDiffResult) => ({ ...data, notices: undefined })],
  ["wrong total", (data: PublicationDiffResult) => ({ ...data, summary: { ...data.summary, total: 8 } })],
  ["wrong type count", (data: PublicationDiffResult) => ({ ...data, summary: { ...data.summary, added: 2 } })],
  ["wrong affected count", (data: PublicationDiffResult) => ({ ...data, summary: { ...data.summary, affected_sections: 9 } })],
  ["unpublished pointer", (data: PublicationDiffResult) => ({ ...data, published: { ...data.published!, status: "draft" } })],
  ["incorrect current flag", (data: PublicationDiffResult) => ({ ...data, is_current: true })],
  ["invalid field", (data: PublicationDiffResult) => ({ ...data, changes: [{ ...data.changes[0], fields: [{ key: "body", label: "正文", before: 1, after: "新", visibility: "student" }] }] })],
] as const)("refuses incomplete comparison data: %s", async (_, change) => {
  vi.mocked(api).mockResolvedValue(change(result()));
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent("发布差异数据不完整");
  expect(screen.queryByRole("heading", { name: "改动概况" })).not.toBeInTheDocument();
});

it("does not leak a late previous-version response after switching revisions", async () => {
  const first = deferred<PublicationDiffResult>(), next = deferred<PublicationDiffResult>(), readiness = vi.fn();
  vi.mocked(api).mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise);
  const { rerenderProps } = mount({ onReadinessChange: readiness });
  const updated = { ...structuredClone(edition), revision: 8 };
  rerenderProps({ edition: updated });
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  await act(async () => first.resolve(result([{ ...structuredClone(oneChange), label: "test_mock 旧修订内容" }])));
  expect(screen.queryByText("test_mock 旧修订内容")).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "改动概况" })).not.toBeInTheDocument();
  expect(readiness).toHaveBeenLastCalledWith(false);
  await act(async () => next.resolve(result([{ ...structuredClone(oneChange), label: "test_mock 新修订内容" }], { candidate: { id: updated.id, number: updated.number, revision: updated.revision, status: updated.status } })));
  expect(await screen.findByText("test_mock 新修订内容")).toBeVisible();
  expect(screen.queryByText("test_mock 旧修订内容")).not.toBeInTheDocument();
  await waitFor(() => expect(readiness).toHaveBeenLastCalledWith(true));
});

it("shows both affected positions and only opens sections still present in the candidate", async () => {
  const change = { ...structuredClone(oneChange), change_types: ["moved"] as const, sections_before: [{ id: "deleted", title: "已删旧小节" }], sections_after: [{ id: "s2", title: "循环" }] };
  vi.mocked(api).mockResolvedValue(result([{ ...change, change_types: [...change.change_types] }]));
  const onFix = vi.fn();
  mount({ onFix });
  expect(await screen.findByText("已删旧小节")).toBeVisible();
  expect(screen.getByText("循环", { selector: "li" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "查看《已删旧小节》正文 →" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "查看《循环》正文 →" }));
  expect(onFix).toHaveBeenCalledExactlyOnceWith("lessons", "s2");
});

it("never offers a deleted section as a content repair destination", async () => {
  vi.mocked(api).mockResolvedValue(result([{ ...structuredClone(oneChange), id: "section:deleted", category: "structure", change_types: ["removed"],
    sections_before: [{ id: "deleted", title: "已删除小节" }], sections_after: [], fields: [{ key: "name", label: "小节名称", before: "已删除小节", after: null, visibility: "student" }] }]));
  mount({ onFix: vi.fn() });
  await screen.findByRole("heading", { name: "改动概况" });
  expect(screen.queryByRole("navigation", { name: "打开当前版本小节" })).not.toBeInTheDocument();
  expect(screen.getByText("课程结构")).toBeVisible();
});

it("uses the candidate section name for navigation while preserving both historical names", async () => {
  vi.mocked(api).mockResolvedValue(result([{ ...structuredClone(oneChange), sections_before: [{ id: "s1", title: "旧变量名称" }], sections_after: [{ id: "s1", title: "变量" }] }]));
  mount({ onFix: vi.fn() });
  expect(await screen.findByText("旧变量名称")).toBeVisible();
  expect(screen.getByRole("button", { name: "查看《变量》正文 →" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "查看《旧变量名称》正文 →" })).not.toBeInTheDocument();
});

it("labels the first publication as a saved-content overview", async () => {
  vi.mocked(api).mockResolvedValue(result([{ ...structuredClone(oneChange), change_types: ["added"] }], { published: null }));
  mount();
  expect(await screen.findByRole("heading", { name: "首次发布概况" })).toBeVisible();
  expect(screen.getByText("尚无正式发布版")).toBeVisible();
  expect(screen.getByText(/课程尚无正式发布版。以下是首次发布将包含的服务器保存内容/)).toBeVisible();
});

it.each([true, false])("clearly identifies a current=%s published version as not awaiting publication", async current => {
  const publishedEdition = { ...structuredClone(edition), status: "published" as const, current };
  const candidate = { id: publishedEdition.id, number: publishedEdition.number, revision: publishedEdition.revision, status: publishedEdition.status };
  vi.mocked(api).mockResolvedValue(result([], { candidate, is_current: current, base_matches_published: false, published: current ? candidate : { id: "newer", number: 3, revision: 1, status: "published" } }));
  mount({ edition: publishedEdition });
  expect(await screen.findByText(current ? "这是学生当前可见的正式版本，不是待发布草稿。" : "这是历史已发布版本，不是待发布草稿；以下仅作历史对照。")).toBeVisible();
  expect(screen.queryByText(/服务器保存版本与当前正式版无改动/)).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText(current ? "当前版本就是正式发布版，未发现内容差异。" : "该历史版本与当前正式版没有可见内容差异。")).toBeVisible();
});

it("rejects a current pointer whose flag incorrectly says it is historical", async () => {
  const row = { ...structuredClone(edition), status: "published" as const }, data = result([]);
  const candidate = { id: row.id, number: row.number, revision: row.revision, status: row.status };
  vi.mocked(api).mockResolvedValue({ ...data, candidate, published: candidate, is_current: false });
  mount({ edition: row });
  expect(await screen.findByRole("alert")).toHaveTextContent("发布差异数据不完整");
  expect(screen.queryByText(/历史已发布版本/)).not.toBeInTheDocument();
});

it("keeps stale-base warnings and scope notices visible even with no listed changes", async () => {
  vi.mocked(api).mockResolvedValue(result([], { base_matches_published: false, notices: ["test_mock 对照范围未知项必须人工核对。"] }));
  const readiness = vi.fn();
  mount({ onReadinessChange: readiness });
  expect(await screen.findByRole("alert")).toHaveTextContent("草稿基线与最新正式版不一致");
  expect(screen.getByText("test_mock 对照范围未知项必须人工核对。")).toBeVisible();
  expect(screen.queryByText(/服务器保存版本与当前正式版无改动/)).not.toBeInTheDocument();
  expect(readiness).toHaveBeenLastCalledWith(false);
});

it("does not loop readiness notifications when a parent supplies a new callback identity", async () => {
  vi.mocked(api).mockResolvedValue(result());
  const observed = vi.fn();
  const view = mount({ onReadinessChange: ready => observed(ready) });
  await waitFor(() => expect(observed).toHaveBeenLastCalledWith(true));
  const calls = observed.mock.calls.length;
  view.rerenderProps({ onReadinessChange: ready => observed(ready) });
  expect(observed).toHaveBeenCalledTimes(calls);
  view.rerenderProps({ dirty: true });
  await waitFor(() => expect(observed).toHaveBeenLastCalledWith(false));
  view.unmount();
  expect(observed).toHaveBeenLastCalledWith(false);
});
