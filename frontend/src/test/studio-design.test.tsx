/** test_mock: presentation, filtering and versioned navigation, not service acceptance. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TeachingHome from "../pages/teacher/TeachingHome";
import MaterialLibrary from "../pages/teacher/MaterialLibrary";
import { LearningOutline } from "../components/Studio";
import { api } from "../api";
import type { CourseDocument } from "../types";
import type { CourseStructure } from "../studentLearningTypes";

vi.mock("../api", () => ({ api: vi.fn() }));
beforeEach(() => { vi.mocked(api).mockReset(); });
function mount(child: React.ReactNode, path = "/teacher") {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}>{child}</MemoryRouter></QueryClientProvider>);
}
const course = { id: "c", title: "C 语言真实课程", description: "变量与循环", published_id: "v8", number: 8, section_count: 6, lesson_count: 6, document_count: 4, indexed_count: 3, problem_count: 18, student_count: 2, draft_count: 1 };
function teacherApi() {
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/teacher/course-management") return [course] as never;
    if (path === "/teacher/overview") return { students: [{ id: "s" }], submission_count: 3, accepted_count: 2 } as never;
    throw new Error(path);
  });
}

it("test_mock: teacher course tools preserve the selected draft version while publication labels stay factual", async () => {
  teacherApi();
  mount(<TeachingHome />, "/teacher?course=c&edition=v9");
  await screen.findByRole("heading", { name: course.title });
  expect(screen.getByText("已发布 · 第 8 版")).toBeInTheDocument();
  expect(screen.getByText("1 个未发布版本")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "继续备课" })).toHaveAttribute("href", "/teacher/courses/c/curriculum?edition=v9");
  for (const link of screen.getAllByRole("link", { name: "教学资料" })) expect(link).toHaveAttribute("href", "/teacher/courses/c/materials?edition=v9");
  await userEvent.type(screen.getByLabelText("搜索教学课程"), "不存在");
  expect(screen.queryByRole("heading", { name: course.title })).not.toBeInTheDocument();
  expect(screen.getByText("没有匹配的课程，请调整搜索内容。")).toBeInTheDocument();
});

it("test_mock: teacher overview failure shows unavailable totals instead of a zero or stale success", async () => {
  teacherApi();
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async path => path === "/teacher/overview" ? Promise.reject(new Error("学情读取失败")) : read(path));
  mount(<TeachingHome />);
  await screen.findByRole("alert");
  expect(screen.getByText("学习数据暂不可用")).toBeInTheDocument();
  expect(screen.queryByText("0 次全部通过")).not.toBeInTheDocument();
});

const doc: CourseDocument = { id: "one", course_id: "c", filename: "循环讲义.md", status: "indexed", published: true, chunk_count: 2, knowledge_ids: [], warnings: [], error: "", embedding_space: "space" };
it("test_mock: material search and visibility filters keep actions tied to the actual selected document", async () => {
  const privateDoc = { ...doc, id: "two", filename: "教师补充.md", published: false };
  const inspect = vi.fn(), extract = vi.fn();
  mount(<MaterialLibrary documents={[doc, privateDoc]} busy={false} onInspect={inspect} onExtract={extract} onIndex={vi.fn()} onPublish={vi.fn()} />);
  await userEvent.type(screen.getByLabelText("搜索教学资料"), "补充");
  expect(screen.queryByText(doc.filename)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "查看原文与处理详情" }));
  expect(inspect).toHaveBeenCalledWith(privateDoc);
  await userEvent.click(screen.getByRole("button", { name: "选择片段并抽取" }));
  expect(extract).toHaveBeenCalledWith(privateDoc);
  await userEvent.selectOptions(screen.getByLabelText("筛选资料状态"), "published");
  expect(screen.getByText("没有匹配的资料，请调整搜索或状态筛选。")).toBeInTheDocument();
  await userEvent.clear(screen.getByLabelText("搜索教学资料"));
  expect(screen.getByText(doc.filename)).toBeInTheDocument();
  expect(screen.queryByText(privateDoc.filename)).not.toBeInTheDocument();
});

it("test_mock: reading outline keeps course/edition context, highlights current section and only marks real reading states", async () => {
  const source = { kind: "manual" as const, locator: "test_mock" };
  const node = { description: "", position: 0, knowledge_type: "概念" as const, is_demo: false, source };
  const structure = { course_id: "c", title: "C课程", status: "published", edition_id: "v8", number: 8, nodes: [
    { ...node, id: "chapter", kind: "Chapter", parent_id: "c", name: "基础章" },
    { ...node, id: "one", kind: "Section", parent_id: "chapter", name: "变量小节" },
    { ...node, id: "two", kind: "Section", parent_id: "chapter", name: "循环小节" },
  ], relations: [], resources: [], message: "" } satisfies CourseStructure;
  mount(<LearningOutline structure={structure} courseId="c" sectionId="one" readSectionIds={["one"]} />);
  await userEvent.click(screen.getByText("课程目录"));
  const current = screen.getByRole("link", { name: "变量小节" });
  expect(current).toHaveAttribute("aria-current", "page");
  expect(current).toHaveAttribute("href", "/courses/c/sections/one?edition=v8");
  expect(screen.getByRole("link", { name: "循环小节" })).toHaveAttribute("href", "/courses/c/sections/two?edition=v8");
  expect(screen.getByRole("link", { name: "循环小节" })).not.toHaveAttribute("aria-current");
});
