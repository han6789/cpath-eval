import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { api, post } from "../api";
import Path from "../pages/Path";
import type { LearningPath, PathItem } from "../types";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn() }));
let persisted: LearningPath;

function item(id: string, task_type: PathItem["task_type"]): PathItem {
  return {
    id: "item-" + id,
    target_id: id,
    title: "任务-" + id,
    task_type,
    reason: "未观测；0次证据；阅读不替代评测",
    knowledge_ids: ["a"],
    prerequisites: [],
    evidence: { observations: 0 },
    difficulty: 1,
    completed: false,
  };
}

function mount(entry = "/path") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/path" element={<Path />} />
          <Route path="/practice/:id" element={<p>进入诊断编辑器路由</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  persisted = {
    id: "path-original",
    goals: ["c"],
    max_load: 6,
    created_at: "2026-10-22T00:00:00Z",
    items: [
      item("a", "knowledge"),
      item("b", "knowledge"),
      item("c", "knowledge"),
      item("problem-001", "diagnostic"),
    ],
    planning: { status: "ready", warnings: [] },
  };
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/learning/path") return persisted as never;
    if (url === "/knowledge")
      return ["a", "b", "c"].map((id) => ({
        id,
        name: id,
        chapter: "测试",
      })) as never;
    throw new Error("Unexpected API: " + url);
  });
});

it("keeps the backend array order and allows diagnosis while every card is unread", async () => {
  mount();
  await screen.findByText("任务-problem-001");
  expect(
    Array.from(
      document.querySelectorAll(".path-task h2"),
      (n) => n.textContent,
    ),
  ).toEqual(persisted.items.map((i) => i.title));
  expect(
    screen.getAllByRole("button", { name: "已阅读，继续下一步" }),
  ).toHaveLength(3);
  await userEvent.click(screen.getByRole("link", { name: "开始任务" }));
  expect(await screen.findByText("进入诊断编辑器路由")).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});

it("focuses and scrolls to a linked task after the saved path loads", async () => {
  const original = HTMLElement.prototype.scrollIntoView;
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  try {
    mount("/path#item-item-problem-001");
    await screen.findByText("任务-problem-001");
    const target = document.getElementById("item-item-problem-001");
    expect(target).toHaveClass("path-task");
    await waitFor(() => expect(document.activeElement).toBe(target));
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
  } finally {
    if (original) HTMLElement.prototype.scrollIntoView = original;
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});

it("replaces order and reasons after the active path cache is invalidated", async () => {
  const client = mount();
  await screen.findByText("任务-problem-001");
  persisted = {
    ...persisted,
    id: "path-after-evidence",
    items: [
      {
        ...item("problem-002", "diagnostic"),
        reason: "a已有1次有效证据；现在诊断b",
      },
      item("c", "knowledge"),
    ],
  };
  await client.invalidateQueries({ queryKey: ["path"] });
  expect(
    await screen.findByText("a已有1次有效证据；现在诊断b"),
  ).toBeInTheDocument();
  expect(screen.queryByText("任务-problem-001")).not.toBeInTheDocument();
  await waitFor(() =>
    expect(
      Array.from(
        document.querySelectorAll(".path-task h2"),
        (n) => n.textContent,
      ),
    ).toEqual(["任务-problem-002", "任务-c"]),
  );
  expect(screen.getByRole("link", { name: "开始任务" })).toHaveAttribute(
    "href",
    "/practice/problem-002",
  );
});
