/** test_mock: routing and leave protection only; not live AI or publication acceptance. */
import { beforeEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Teacher from "../pages/Teacher";
import { api } from "../api";
import { useAuthoringLeaveProtection } from "../pages/teacher/authoringDrafts";

vi.mock("../api", () => ({ api: vi.fn(), apiBlob: vi.fn(), downloadBlob: vi.fn() }));
vi.mock("../pages/teacher/CurriculumManager", () => ({ default: ({ initialEditionId, initialWorkspace }: { initialEditionId?: string; initialWorkspace?: string }) => {
  const [dirty, setDirty] = useState(false);
  useAuthoringLeaveProtection(dirty);
  return <section aria-label="test_mock 内容编辑"><p>版本 {initialEditionId} / {initialWorkspace}</p><button onClick={() => setDirty(true)}>test_mock 未保存编辑</button></section>;
} }));
vi.mock("../pages/teacher/CoursePlanningWorkspace", () => ({ default: () => <p>test_mock 目录生成工具</p> }));
vi.mock("../pages/teacher/CourseDraftWorkspace", () => ({ default: () => <p>test_mock 整课备课工具</p> }));
vi.mock("../pages/teacher/BatchLessonWorkspace", () => ({ default: () => <p>test_mock 正文生成工具</p> }));
vi.mock("../pages/teacher/CourseMaterials", () => ({ default: () => <p>test_mock 局部抽取</p> }));
vi.mock("../pages/teacher/MaterialsWorkspace", () => ({ default: () => <p>test_mock 资料</p> }));
vi.mock("../pages/teacher/ProblemAuthoring", () => ({ default: () => <p>test_mock 题目</p> }));
vi.mock("../pages/teacher/CourseKnowledgeGraph", () => ({ default: () => null }));
vi.mock("../pages/teacher/TeachingHome", () => ({ default: () => null }));
vi.mock("../pages/teacher/CourseManagement", () => ({ default: () => null }));

function Host() {
  const location = useLocation(), navigate = useNavigate();
  return <><output aria-label="test_mock URL">{location.pathname}{location.search}</output><button onClick={() => navigate(-1)}>后退</button><button onClick={() => navigate(1)}>前进</button><Routes><Route path="/teacher/courses/:courseId/curriculum" element={<Teacher workspace="curriculum" />} /><Route path="/teacher/curriculum" element={<Teacher workspace="curriculum" />} /></Routes></>;
}
function mount(url: string) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[url]}><Host /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(api).mockReset().mockImplementation(async path => {
    if (path.startsWith("/teacher/course-management/c/preparation")) return {
      course_id: "c", title: "test_mock 课程", active: false, published_number: 2, edition_id: "live",
      next: { label: "test_mock 继续原版本", target: { workspace: "curriculum", edition_id: "live", params: { tool: "edit", editor: "release" } } },
      steps: [
        { id: "materials", label: "资料与知识", state: "available", detail: "test_mock 已解析", target: { workspace: "materials", params: {} } },
        { id: "outline", label: "课程目录", state: "available", detail: "test_mock 目录", target: { workspace: "curriculum", edition_id: "live", params: { tool: "edit", editor: "structure" } } },
        { id: "body", label: "教学正文", state: "attention", detail: "test_mock 正文", target: { workspace: "curriculum", edition_id: "live", params: { tool: "edit", editor: "lessons" } } },
        { id: "release", label: "审核发布", state: "attention", detail: "test_mock 发布", target: { workspace: "curriculum", edition_id: "live", params: { tool: "edit", editor: "release" } } },
      ],
    } as never;
    if (path === "/teacher/curriculum/courses") return [{ id: "c", title: "test_mock 课程", published_id: "live" }] as never;
    if (path === "/teacher/courses/c/editions") return [{ id: "old", number: 1, status: "published" }, { id: "live", number: 2, status: "published" }, { id: "draft", number: 3, status: "draft" }] as never;
    throw new Error(`Unexpected test_mock API ${path}`);
  });
});

it("test_mock: opens an existing draft without dropping section/release context", async () => {
  mount("/teacher/curriculum?course=c&editor=release&section=s");
  await waitFor(() => expect(screen.getByLabelText("test_mock URL")).toHaveTextContent("edition=draft"));
  expect(screen.getByLabelText("test_mock URL")).toHaveTextContent("editor=release");
  expect(screen.getByLabelText("test_mock URL")).toHaveTextContent("section=s");
  expect(await screen.findByLabelText("test_mock 内容编辑")).toHaveTextContent("版本 draft / release");
});

it("test_mock: a course entry resumes existing progress rather than opening a second authoring tool", async () => {
  mount("/teacher/courses/c/curriculum");
  expect(await screen.findByLabelText("test_mock 内容编辑")).toBeVisible();
  expect(screen.queryByText("test_mock 整课备课工具")).not.toBeInTheDocument();
  expect(screen.getByLabelText("test_mock URL")).toHaveTextContent("edition=live");
});

it("test_mock: mounts only the selected tool and back/forward restores it", async () => {
  mount("/teacher/curriculum?course=c&edition=live");
  await userEvent.click(screen.getByText("更多备课工具"));
  const tools = within(screen.getByRole("navigation", { name: "课程编辑工具" }));
  expect(screen.queryByText("test_mock 目录生成工具")).not.toBeInTheDocument();
  await userEvent.click(tools.getByRole("link", { name: "生成课程目录" }));
  expect(await screen.findByText("test_mock 目录生成工具")).toBeVisible();
  expect(screen.queryByLabelText("test_mock 内容编辑")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "后退" }));
  expect(await screen.findByLabelText("test_mock 内容编辑")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "前进" }));
  expect(await screen.findByText("test_mock 目录生成工具")).toBeVisible();
});

it("test_mock: a legacy body task link stays open without edition-selection redirect", async () => {
  mount("/teacher/curriculum?course=c&body_plan=plan-id&body_section=s");
  expect(await screen.findByText("test_mock 正文生成工具")).toBeVisible();
  expect(screen.queryByLabelText("test_mock 内容编辑")).not.toBeInTheDocument();
  await userEvent.click(screen.getByText("更多备课工具"));
  await userEvent.click(screen.getByRole("link", { name: "直接编写课程" }));
  await waitFor(() => expect(screen.getByLabelText("test_mock URL")).toHaveTextContent("tool=edit"));
  expect(screen.getByLabelText("test_mock 内容编辑")).toBeVisible();
});

it("test_mock: cancels leaving unsaved edits even with the same course and edition", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  mount("/teacher/curriculum?course=c&edition=live");
  await userEvent.click(await screen.findByRole("button", { name: "test_mock 未保存编辑" }));
  await userEvent.click(screen.getByText("更多备课工具"));
  await userEvent.click(screen.getByRole("link", { name: "生成课程目录" }));
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("test_mock 内容编辑")).toBeVisible();
  expect(screen.queryByText("test_mock 目录生成工具")).not.toBeInTheDocument();
});

it("test_mock: the same preparation navigation connects content, questions and release", async () => {
  mount("/teacher/curriculum?course=c&edition=live");
  const flow = within(await screen.findByRole("navigation", { name: "备课流程" }));
  expect(screen.getByRole("link", { name: "配置题目" })).toHaveAttribute("href", "/teacher/courses/c/problems");
  expect(flow.getByRole("link", { name: /2 编排与完善/ }).getAttribute("href")).toContain("editor=lessons");
  expect(flow.getByRole("link", { name: /3 预览发布/ }).getAttribute("href")).toContain("editor=release");
});

it("test_mock: resume resolves the server target before opening a tool and never creates work", async () => {
  mount("/teacher/courses/c/curriculum?resume=1");
  expect(screen.queryByLabelText("test_mock 内容编辑")).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByLabelText("test_mock URL")).toHaveTextContent("editor=release"));
  expect(screen.getByLabelText("test_mock URL")).toHaveTextContent("edition=live");
  expect(screen.getByLabelText("test_mock URL")).not.toHaveTextContent("resume=");
  expect(screen.getByLabelText("test_mock 内容编辑")).toBeVisible();
  expect(vi.mocked(api).mock.calls.every(([, options]) => !options || !options.method || options.method === "GET")).toBe(true);
});
