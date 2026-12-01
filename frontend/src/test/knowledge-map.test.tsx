/** test_mock API/Canvas. Real Cytoscape interactions are verified in the desktop browser. */
import { beforeEach, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CourseKnowledgeMap from "../features/knowledge-map/CourseKnowledgeMap";
import { api } from "../api";
import type { KnowledgeMapData, MapNode } from "../features/knowledge-map/model";
vi.mock("../api", () => ({ api: vi.fn() }));
vi.mock("../CourseSources", () => ({ downloadMaterial: vi.fn() }));
vi.mock("../features/knowledge-map/MapCanvas", () => ({ default: ({ model }: { model: { nodes: MapNode[] } }) => <div aria-label="test_mock画布">{model.nodes.length}个显示节点</div> }));
const base = { description: "简介", position: 0, source: null, section_ids: [] };
const nodes: MapNode[] = [
  { ...base, id: "c", kind: "Course", name: "测试课程", parent_id: null, chapter_id: null },
  { ...base, id: "ch", kind: "Chapter", name: "真实章节", parent_id: "c", chapter_id: "ch" },
  { ...base, id: "s", kind: "Section", name: "真实小节", parent_id: "ch", chapter_id: "ch", section_ids: ["s"] },
  ...Array.from({ length: 100 }, (_, k): MapNode => ({ ...base, id: `k${k}`, kind: "KnowledgePoint", name: `知识${k}`, parent_id: "s", chapter_id: "ch", section_ids: ["s"] })),
];
const data: KnowledgeMapData = { version: "course-knowledge-map.v1", course_id: "c", title: "测试课程", edition_id: "e", status: "published", number: 2, nodes, edges: nodes.filter(n => n.parent_id).map(n => ({ source: n.parent_id!, target: n.id, kind: "CONTAINS" })), counts: { chapters: 1, sections: 1, knowledge_points: 100 }, message: "test_mock" };
function Location() { return <output aria-label="地图位置">{useLocation().search}</output>; }
function mount(path = "/graph?course=c&edition=e") {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}><CourseKnowledgeMap /><Location /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/courses") return [{ id: "c", title: "测试课程" }, { id: "other", title: "其他课程" }] as never;
    if (path.startsWith("/courses/c/knowledge-map")) return data as never;
    throw Object.assign(new Error("无权访问"), { status: 404 });
  });
});
it("searches beyond the former 60 point limit and expands the correct ancestry", async () => {
  mount();
  expect(await screen.findByText("2个显示节点")).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText("搜索课程知识点"), "知识99");
  await userEvent.click(within(screen.getByLabelText("知识点搜索结果")).getByRole("button"));
  expect(await screen.findByRole("heading", { name: "知识99" })).toBeInTheDocument();
  expect(screen.getByText("103个显示节点")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "真实小节 →" })).toHaveAttribute("href", "/courses/c/sections/s?edition=e");
  await userEvent.click(screen.getByRole("button", { name: "收起到章节" }));
  expect(screen.getByText("2个显示节点")).toBeInTheDocument();
});
it("restores chapter expansion, search and selection from the version-scoped URL", async () => {
  mount("/graph?course=c&edition=e&map_open=ch&map_open=s&map_node=k99&map_q=知识99&map_chapter=ch");
  expect(await screen.findByRole("heading", { name: "知识99" })).toBeInTheDocument();
  expect(screen.getByLabelText("地图章节筛选")).toHaveValue("ch");
  expect(screen.getByLabelText("搜索课程知识点")).toHaveValue("知识99");
  expect(screen.getByText("103个显示节点")).toBeInTheDocument();
});
it("clears previous course content on a failed course switch", async () => {
  mount(); await screen.findByText("2个显示节点");
  await userEvent.selectOptions(screen.getByLabelText("知识地图课程"), "other");
  expect(await screen.findByRole("alert")).toHaveTextContent("无权访问");
  expect(screen.queryByLabelText("test_mock画布")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("课程结构数量")).not.toBeInTheDocument();
});

it("test_mock: old-course canvas is not used as a placeholder while another course loads", async () => {
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(path => path.startsWith("/courses/other/knowledge-map") ? new Promise(() => {}) : read(path));
  mount();
  await screen.findByText("2个显示节点");
  await userEvent.selectOptions(screen.getByLabelText("知识地图课程"), "other");
  expect(screen.queryByLabelText("test_mock画布")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("课程结构数量")).not.toBeInTheDocument();
});
it("does not silently relabel a changed publication and offers explicit recovery", async () => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/courses") return [{ id: "c", title: "测试课程" }] as never;
    if (path.includes("expected_edition_id=old")) throw Object.assign(new Error("发布版已变化"), { status: 409 });
    return data as never;
  });
  mount("/graph?course=c&edition=old&map_node=private-old");
  expect(await screen.findByRole("alert")).toHaveTextContent("发布版已变化");
  expect(screen.queryByLabelText("test_mock画布")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "打开当前发布版" }));
  await waitFor(() => expect(screen.getByLabelText("地图位置")).toHaveTextContent("edition=e"));
  expect(screen.getByLabelText("地图位置")).not.toHaveTextContent("private-old");
});


it("test_mock: global entry opens a published course ahead of an empty legacy course", async () => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/courses") return [{ id: "empty", title: "旧目录", published_id: null }, { id: "c", title: "已发布课程", published_id: "e" }] as never;
    if (path.startsWith("/courses/c/knowledge-map")) return data as never;
    throw new Error("Must not open the empty course: " + path);
  });
  mount("/graph");
  expect(await screen.findByText("2个显示节点")).toBeVisible();
  expect(screen.getByLabelText("知识地图课程")).toHaveValue("c");
});

it("test_mock: does not pin a stale cached publication while the current map is loading", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const stale = { ...data, edition_id: "old" };
  client.setQueryData(["course-knowledge-map", "session", "c", ""], stale);
  let resolve!: (value: KnowledgeMapData) => void;
  const latest = { ...data, edition_id: "current" };
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/courses") return [{ id: "c", title: "测试课程" }] as never;
    if (path === "/courses/c/knowledge-map") return new Promise<KnowledgeMapData>(done => { resolve = done; }) as never;
    throw new Error("Unexpected request: " + path);
  });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/graph?course=c"]}><CourseKnowledgeMap /><Location /></MemoryRouter></QueryClientProvider>);
  await screen.findByText("2个显示节点");
  await waitFor(() => expect(resolve).toBeTypeOf("function"));
  expect(screen.getByLabelText("地图位置")).not.toHaveTextContent("edition=old");
  await act(async () => { resolve(latest); });
  await waitFor(() => expect(screen.getByLabelText("地图位置")).toHaveTextContent("edition=current"));
  expect(vi.mocked(api).mock.calls.filter(([path]) => path.includes("expected_edition_id=old"))).toHaveLength(0);
});

it("test_mock: knowledge details distinguish prerequisite and related relationships", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async path => path.startsWith("/courses/c/knowledge-map") ? {
    ...data, relations: [{ source: "k0", target: "k1", kind: "PREREQUISITE_OF", reason: "先理解基础" }, { source: "k1", target: "k2", kind: "SIMILAR_TO", reason: "相关概念" }],
  } as never : original(path));
  mount("/graph?course=c&edition=e&map_node=k1");
  expect(await screen.findByRole("button", { name: /先修：知识0/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /相关：知识2/ })).toBeVisible();
});
