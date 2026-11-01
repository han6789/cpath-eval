import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import Path from "../pages/Path";
import { api, post } from "../api";
import type { LearningPath, PathItem } from "../types";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn() }));
let persisted: LearningPath;
const diagnostic: PathItem = {
  id: "item-1",
  target_id: "problem-001",
  title: "基础诊断题",
  task_type: "diagnostic",
  reason: "变量未观测，先收集基础证据；阅读不代表掌握。",
  knowledge_ids: ["a"],
  prerequisites: [],
  evidence: { score_parts: { readiness: 0.25 } },
  difficulty: 1,
  completed: false,
};

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Path />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  persisted = {
    id: "path-1",
    goals: ["b"],
    max_load: 3,
    created_at: "2026-10-22T00:00:00Z",
    items: [{ ...diagnostic }],
    planning: { status: "ready", warnings: [] },
  };
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/learning/path") return persisted as never;
    if (url === "/knowledge")
      return [
        { id: "a", name: "变量", chapter: "基础" },
        { id: "b", name: "数组", chapter: "基础" },
      ] as never;
    throw new Error("Unexpected API: " + url);
  });
});

describe("persisted learning path", () => {
  it("renders diagnostics as executable exercises rather than projects", async () => {
    mount();
    expect(
      await screen.findByText("诊断任务", { exact: true }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "开始任务" })).toHaveAttribute(
      "href",
      "/practice/problem-001",
    );
    expect(screen.getByText(diagnostic.reason)).toBeInTheDocument();
  });

  it("restores saved goals and load from the effective backend version", async () => {
    mount();
    await screen.findByText("基础诊断题");
    await waitFor(() =>
      expect(screen.getByLabelText("学习目标")).toHaveValue(["b"]),
    );
    expect(screen.getByLabelText("认知负荷上限")).toHaveValue("3");
  });

  it("remount fetches the new effective version and replaces old tasks", async () => {
    const initial = mount();
    await screen.findByText("基础诊断题");
    initial.unmount();
    persisted = {
      ...persisted,
      id: "path-2",
      max_load: 5,
      items: [
        {
          ...diagnostic,
          id: "item-2",
          target_id: "problem-002",
          title: "数组专项练习",
          task_type: "exercise",
          reason: "变量已有通过证据，转入数组专项。",
        },
      ],
    };
    mount();
    expect(await screen.findByText("数组专项练习")).toBeInTheDocument();
    expect(screen.queryByText("基础诊断题")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByLabelText("认知负荷上限")).toHaveValue("5"),
    );
    expect(screen.getByRole("link", { name: "开始任务" })).toHaveAttribute(
      "href",
      "/practice/problem-002",
    );
  });

  it("displays missing resources without a fake question link or completion action", async () => {
    persisted = {
      ...persisted,
      items: [
        {
          ...diagnostic,
          task_type: "knowledge",
          target_id: "a",
          title: "变量",
          evidence: { resource_gap: true },
        },
      ],
      planning: {
        status: "resources_insufficient",
        warnings: [
          {
            code: "RESOURCE_GAP",
            knowledge_id: "a",
            message: "缺少变量诊断题。",
            suggestion: "请教师补题，阅读不能替代评测。",
          },
        ],
      },
    };
    mount();
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("缺少变量诊断题。"),
    );
    expect(
      screen.queryByRole("button", { name: "已阅读，继续下一步" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "开始学习" })).toHaveAttribute(
      "href",
      "/graph?center=a",
    );
    expect(document.querySelector('a[href^="/practice/"]')).toBeNull();
  });

  it("submits the saved constraints and shows the returned path", async () => {
    vi.mocked(post).mockImplementation(
      async () =>
        ({
          ...persisted,
          id: "path-2",
          items: [{ ...diagnostic, title: "更新后的诊断题" }],
        }) as never,
    );
    mount();
    await screen.findByText("基础诊断题");
    await waitFor(() =>
      expect(screen.getByLabelText("认知负荷上限")).toHaveValue("3"),
    );
    await userEvent.click(screen.getByText("高级选项：不用模型时的规则规划"));
    await userEvent.click(screen.getByRole("button", { name: "重新规划路径" }));
    expect(await screen.findByText("更新后的诊断题")).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/learning/path", {
      goals: ["b"],
      max_load: 3,
    });
  });
});

it("opens a material task's actual course source and disables withdrawn reading", async () => {
  persisted.items = [
    {
      ...diagnostic,
      task_type: "knowledge",
      target_id: "a",
      title: "课程资料学习",
      evidence: {
        course_source: {
          chunk_id: "chunk-1",
          document_id: "doc-1",
          document_name: "变量讲义.pdf",
          course_id: "course-c",
          page: 2,
          chapter: "变量",
          locator: "第2页",
          excerpt: "课程原文片段",
          similarity: 0.8,
          document_revision: "revision",
        },
      },
      admission: { ready: true, missing_knowledge_ids: [], message: "可阅读" },
    },
  ];
  const view = mount();
  await userEvent.click(await screen.findByText(/变量讲义.pdf/, { selector: "summary" }));
  expect(
    screen.getByRole("button", { name: "下载原资料" }),
  ).toBeInTheDocument();
  expect(screen.getByText("课程原文片段")).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "开始学习" }),
  ).not.toBeInTheDocument();
  view.unmount();
  persisted.items[0].admission = {
    ready: false,
    missing_knowledge_ids: [],
    message: "资料已撤回",
  };
  mount();
  await screen.findByText(/资料已撤回/);
  expect(
    screen.queryByRole("button", { name: "下载原资料" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "已阅读，继续下一步" }),
  ).toBeDisabled();
});
