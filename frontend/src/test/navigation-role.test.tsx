import { expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "../App";
import { api } from "../api";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), token: () => "test_mock" }));
vi.mock("../pages/Teacher", () => ({ default: () => <h1>教师课程资料</h1> }));
vi.mock("../pages/Dashboard", () => ({ default: () => <h1>学生学习概览</h1> }));

it.each(["teacher", "student"])("test_mock: %s has a distinct workspace navigation", async role => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/auth/me") return { id: "u", role, display_name: "测试用户" } as never;
    if (path === "/health") return { feedback_mode: "llm" } as never;
    throw new Error("Unexpected " + path);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><App /></MemoryRouter></QueryClientProvider>);
  await screen.findByRole("heading", { name: role === "teacher" ? "教师课程资料" : "学生学习概览" });
  const nav = within(screen.getByRole("navigation"));
  if (role === "teacher") {
    expect(nav.getByRole("link", { name: "教学资料" })).toHaveAttribute("href", "/teacher/materials");
    for (const name of ["学习首页", "编程练习", "AI学伴", "学习路径", "学习报告"])
      expect(nav.queryByRole("link", { name })).not.toBeInTheDocument();
  } else {
    expect(nav.getByRole("link", { name: "我的课程" })).toHaveAttribute("href", "/courses");
    expect(nav.queryByRole("link", { name: "教学资料" })).not.toBeInTheDocument();
  }
});
