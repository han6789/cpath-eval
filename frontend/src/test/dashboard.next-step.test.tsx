import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import Dashboard from "../pages/Dashboard";
vi.mock("../api", () => ({ api: vi.fn(), statusLabel: { accepted: "全部通过" } }));
vi.mock("../pages/courses/LearningCourseCard", () => ({ default: () => <a href="/courses/c/sections/s">继续学习</a> }));
beforeEach(() => vi.mocked(api).mockReset());
it("test_mock: keeps course resume and OJ history usable when the retired planner fails", async () => {
  vi.mocked(api).mockImplementation(async url => {
    if (url === "/learning/path" || url === "/knowledge") throw new Error("retired");
    if (url === "/submissions") return [{ id: "sub", problem_id: "p", course_id: "c1", status: "accepted", created_at: "2026-11-05T00:00:00Z" }] as never;
    if (url === "/problems") return [{ id: "p", title: "两数之和" }] as never;
    return {} as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><Dashboard user={{ id: "student", username: "student", display_name: "学生", role: "student" }} /></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText("两数之和")).toBeVisible();
  expect(screen.getByRole("link", { name: /两数之和/ })).toHaveAttribute("href", "/practice/p?submission=sub&course=c1");
  expect(screen.getByRole("link", { name: "继续学习" })).toHaveAttribute("href", "/courses/c/sections/s");
  expect(vi.mocked(api).mock.calls.some(([url]) => url === "/learning/path")).toBe(false);
  expect(screen.queryByText(/掌握度|学习计划|自动生成/)).not.toBeInTheDocument();
});
