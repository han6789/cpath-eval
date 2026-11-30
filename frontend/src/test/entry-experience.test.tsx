/** test_mock: entry navigation and recovery states; no live services or student data. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { api, post } from "../api";
import Dashboard from "../pages/Dashboard";
import Login from "../pages/Login";
import StudentLayout from "../app/StudentLayout";
import TeachingHome from "../pages/teacher/TeachingHome";
import { LearningCourseCard } from "../pages/courses/LearningCourseCard";
import type { User } from "../types";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn(), post: vi.fn() }));
const student = { id: "test_mock_student", username: "student", display_name: "测试学生", role: "student" } satisfies User;
const course = { id: "test_mock_course", title: "test_mock C语言课程", description: "变量、循环与数组" };
function mount(element: React.ReactNode, path = "/", route?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["me"], student);
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{route ? <Routes><Route path={route} element={element}><Route path="*" element={<h1>test_mock 学习页面</h1>} /></Route></Routes> : element}</MemoryRouter></QueryClientProvider>);
}
beforeEach(() => { vi.mocked(api).mockReset(); vi.mocked(post).mockReset(); });

it("test_mock: course learning and both mode choices remain available while submission history is loading", async () => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/submissions") return new Promise(() => {});
    if (path === "/courses") return [] as never;
    if (path === "/problems") return [] as never;
    if (path === "/health") return { judge_configured: true } as never;
    throw new Error(`Unexpected test_mock API ${path}`);
  });
  mount(<Dashboard user={student} />);
  expect(screen.getByRole("link", { name: "全部课程" })).toHaveAttribute("href", "/courses");
  expect(screen.getByRole("link", { name: /闯关学习/ })).toHaveAttribute("href", "/plan?mode=checkpoint");
  expect(screen.getByRole("link", { name: /迭代学习/ })).toHaveAttribute("href", "/plan?mode=spiral");
  expect(await screen.findByText(/暂无可访问的课程/)).toBeVisible();
  expect(screen.queryByText(/掌握度|击败.*同学/)).not.toBeInTheDocument();
});

it("test_mock: a course planning entry preserves its edition and is the only selected course navigation", async () => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/courses") return [course] as never;
    throw new Error(`Unexpected test_mock API ${path}`);
  });
  mount(<StudentLayout user={student} onLogout={vi.fn()} />, `/courses/${course.id}/plan?edition=test_mock_v2`, "/courses/:courseId");
  const nav = within(screen.getByRole("navigation"));
  expect(nav.getByRole("link", { name: "学习规划" })).toHaveAttribute("href", `/courses/${course.id}/plan?edition=test_mock_v2`);
  expect(nav.getByRole("link", { name: "学习规划" })).toHaveAttribute("aria-current", "page");
  expect(nav.getByRole("link", { name: "我的课程" })).not.toHaveAttribute("aria-current");
  expect(nav.getByRole("link", { name: "编程练习" })).toHaveAttribute("href", `/practice?course=${course.id}&edition=test_mock_v2`);
});

it("test_mock: a course card keeps reading progress factual and links the same published edition to planning", async () => {
  vi.mocked(api).mockResolvedValue({ status: "published", edition_id: "test_mock_v2", totals: { sections: 6, read_sections: 2 }, resume: { href: "/courses/test_mock_course/sections/s2?edition=test_mock_v2" } } as never);
  mount(<LearningCourseCard course={course} />);
  expect(await screen.findByRole("link", { name: "继续学习" })).toHaveAttribute("href", "/courses/test_mock_course/sections/s2?edition=test_mock_v2");
  expect(screen.getByRole("link", { name: "查看学习规划" })).toHaveAttribute("href", "/courses/test_mock_course/plan?edition=test_mock_v2");
  expect(screen.getByRole("progressbar", { name: `${course.title}阅读进度` })).toHaveValue(2);
  expect(screen.getByText("阅读进度 2 / 6 节")).toBeVisible();
});

it("test_mock: password visibility is keyboard operable without submitting credentials", async () => {
  mount(<Login onLogin={vi.fn()} />);
  const password = screen.getByLabelText("密码");
  await userEvent.type(password, "test_mock_password");
  const toggle = screen.getByRole("button", { name: "显示密码" });
  toggle.focus();
  await userEvent.keyboard("{Enter}");
  expect(password).toHaveAttribute("type", "text");
  expect(screen.getByRole("button", { name: "隐藏密码" })).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(screen.getByRole("button", { name: "隐藏密码" }));
  expect(password).toHaveAttribute("type", "password");
  expect(password).toHaveValue("test_mock_password");
  expect(post).not.toHaveBeenCalled();
});

it("test_mock: a new teacher gets a direct course creation action without fabricated learning totals", async () => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/teacher/course-management") return [] as never;
    if (path === "/teacher/overview") throw new Error("test_mock 学情不可用");
    throw new Error(`Unexpected test_mock API ${path}`);
  });
  mount(<TeachingHome />, "/teacher");
  expect(await screen.findByRole("link", { name: "创建第一门课程" })).toHaveAttribute("href", "/teacher/courses");
  expect(await screen.findByText("学习数据暂不可用")).toBeVisible();
  expect(screen.queryByText("0 次全部通过")).not.toBeInTheDocument();
  expect(screen.queryByText("继续课程准备")).not.toBeInTheDocument();
});
