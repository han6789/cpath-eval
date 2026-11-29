/** test_mock: real workspace/editor/picker visibility over safe read-only resource DTOs. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CurriculumManager from "../pages/teacher/CurriculumManager";
import { api, post, put } from "../api";
import type { CourseEdition } from "../curriculumTypes";
import type { Lesson } from "../lessonTypes";
import type { LessonResourceOption } from "../lessonResourceTypes";
import { testMockCatalog } from "./catalogFixture";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock("../CourseSources", () => ({ downloadMaterial: vi.fn() }));

function fixture(): CourseEdition {
  const base = { description: "test_mock", position: 0, knowledge_type: "概念" as const, is_demo: true, source: { kind: "manual" as const, locator: "test_mock" } };
  const lesson = (id: string): Lesson => ({ version: "lesson-content.v1", section_id: id, content_revision: 3,
    active_generation_id: null, title: `${id} test_mock 正文`, knowledge_ids: ["k"], relation_refs: [], citations: [],
    blocks: [{ id: `test_mock_${id}_b`, type: "explanation", body: { text: "test_mock 原始讲解", origin: "teacher", citation_ids: [], note: "" } }],
    resource_links: [], resource_gaps: [], generations: [], last_edit: null });
  return { id: "v9", course_id: "c", number: 9, revision: 3, status: "draft", origin: "teacher", current: false, base_id: "v8", reviews: [],
    curriculum: { version: "course-ontology.v2", nodes: [
      { ...base, id: "ch", kind: "Chapter", parent_id: "c", name: "test_mock 章" },
      { ...base, id: "one", kind: "Section", parent_id: "ch", name: "第一小节 test_mock" },
      { ...base, id: "two", kind: "Section", parent_id: "ch", position: 1, name: "第二小节 test_mock" },
      { ...base, id: "k", kind: "KnowledgePoint", parent_id: "one", name: "test_mock 知识点" },
    ], relations: [], resources: [], lessons: [lesson("one"), lesson("two")] } };
}
const card: LessonResourceOption = { kind: "card", id: "test_mock_card", title: "test_mock 学习卡", knowledge_ids: ["k"], revision: "test_mock_revision",
  is_demo: true, source_type: "test_mock_fixture", description_excerpt: "test_mock 资源摘要", binding_visibility: null,
  in_lesson: false, selectable: true, blocked_reasons: [], authoring_verification: null };

function server() {
  const row = fixture();
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/teacher/curriculum/courses") return [{ id: "c", title: "test_mock 课程", published_id: "v8" }] as never;
    if (path === "/teacher/courses/c/editions") return [{ id: "v8", number: 8, status: "published" }, { id: "v9", number: 9, status: "draft" }] as never;
    if (path === "/teacher/course-editions/v9") return structuredClone(row) as never;
    if (path === "/teacher/courses/c/resource-catalog") return [] as never;
    if (path.startsWith("/teacher/courses/c/questions?")) return { items: [], total: 0 } as never;
    if (path.startsWith("/teacher/materials?")) return [] as never;
    if (path === "/teacher/course-management") return [{ id: "c", student_count: 0, number: 8, published_id: "v8" }] as never;
    if (path.includes("/resource-options")) {
      const url = new URL(path, "http://test_mock.local");
      const scope = { course_id: "c", edition_id: "v9", section_id: url.pathname.split("/")[5],
        edition_revision: Number(url.searchParams.get("expected_revision")), knowledge_ids: url.searchParams.getAll("knowledge_ids") };
      if (url.pathname.endsWith("/card/test_mock_card")) return { scope, item: { ...card,
        preview: { sections: [{ label: "test_mock 公开说明", text: "test_mock 安全资源预览" }], truncated: false, notices: [] } } } as never;
      return { scope, items: [card], total: 1, page: 1, page_size: 20 } as never;
    }
    const catalog = testMockCatalog(path, row.curriculum.nodes);
    if (catalog) return catalog as never;
    throw new Error(`Unexpected test_mock API: ${path}`);
  });
}
const sectionButton = (name: string) => within(screen.getByRole("navigation", { name: "教师课程目录" }))
  .getAllByRole("button").find(button => button.classList.contains("section") && button.textContent?.startsWith(name))!;
const resourceCalls = () => vi.mocked(api).mock.calls.map(([path]) => path).filter(path => path.includes("/resource-options"));
beforeEach(() => { vi.resetAllMocks(); sessionStorage.clear(); });
afterEach(() => { focusManager.setFocused(undefined); });

it.each(["section", "workspace"] as const)("test_mock: hidden %s retains body/resource drafts and suspends candidate plus preview refetches", async target => {
  server();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  const view = render(<MemoryRouter><QueryClientProvider client={client}><CurriculumManager studio initialCourseId="c"
    initialEditionId="v9" initialWorkspace="lessons" initialSectionId="one" /></QueryClientProvider></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "编辑小节正文" }));
  // An invalid title keeps this test's unsaved draft from scheduling an unrelated write.
  fireEvent.change(screen.getByLabelText("小节标题"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock 跨切换保留的讲解" } });
  fireEvent.click(screen.getByRole("button", { name: "添加练习或资料" }));
  const results = await screen.findByRole("list", { name: "课程资源搜索结果" });
  fireEvent.click(within(results).getByRole("button", { name: "关联学习卡片：test_mock 学习卡" }));
  fireEvent.click(within(results).getByRole("button", { name: "预览学习卡片：test_mock 学习卡" }));
  await screen.findByText("test_mock 安全资源预览");
  await waitFor(() => expect(client.isFetching({ predicate: query => String(query.queryKey[0]).startsWith("lesson-resource-") })).toBe(0));
  const before = resourceCalls();
  expect(before.some(path => path.includes("/resource-options/card/test_mock_card"))).toBe(true);

  if (target === "section") {
    fireEvent.click(sectionButton("第二小节"));
    expect(sectionButton("第二小节")).toHaveAttribute("aria-current", "page");
  } else {
    fireEvent.click(screen.getByRole("button", { name: "编辑目录" }));
    expect(screen.getByRole("button", { name: "返回正文" })).toBeInTheDocument();
  }
  expect(view.container.querySelector(".lesson-resource-picker")).toBeNull();
  await act(async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["lesson-resource-options"] }),
      client.invalidateQueries({ queryKey: ["lesson-resource-preview"] }),
    ]);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(resourceCalls()).toEqual(before);

  if (target === "section") fireEvent.click(sectionButton("第一小节"));
  else fireEvent.click(screen.getByRole("button", { name: "返回正文" }));
  await waitFor(() => expect(resourceCalls().length).toBeGreaterThan(before.length));
  await screen.findByText("test_mock 安全资源预览");
  expect(within(screen.getByRole("region", { name: "本节已选资源" })).getByText("test_mock 学习卡")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "正文内容块" }));
  expect(screen.getByLabelText("小节标题")).toHaveValue("");
  expect(screen.getByLabelText("讲解文本")).toHaveValue("test_mock 跨切换保留的讲解");
  expect(put).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  view.unmount();
  client.clear();
});
