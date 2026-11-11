import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, post } from "../api";
import KnowledgeIndexPanel from "../pages/teacher/KnowledgeIndexPanel";
import { MemoryRouter } from "react-router-dom";

// test_mock API; this verifies stale status feedback, not real indexing.
vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

it.each(["student", "staff"])("refreshes the changed %s scope after course changes and building", async (scope) => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let state = "ready";
  vi.mocked(api).mockImplementation(async () => ({
    enabled: true,
    student: { state: scope === "student" ? state : "ready", chunks: 1, message: "学生可见资料" },
    staff: { state: scope === "staff" ? state : "ready", chunks: 2, message: "教师资料" },
  }) as never);
  vi.mocked(post).mockImplementation(async () => { state = "ready"; return {} as never; });
  render(<MemoryRouter><QueryClientProvider client={cache}><KnowledgeIndexPanel course="c" /></QueryClientProvider></MemoryRouter>);
  await screen.findByRole("button", { name: "检查 / 更新索引" });
  state = "missing";
  await cache.invalidateQueries({ queryKey: ["knowledge-index", "c"] });
  expect(await screen.findByText(/课程检索索引需要更新/)).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "建立课程检索索引" }));
  await waitFor(() => expect(post).toHaveBeenCalledWith("/teacher/courses/c/knowledge-index", {}));
  expect(await screen.findByText("当前学生和教师检索索引均已就绪。")).toBeInTheDocument();
  expect(screen.queryByText(/课程检索索引需要更新/)).not.toBeInTheDocument();
  cache.clear();
});
