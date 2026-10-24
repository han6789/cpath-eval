import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import Dashboard from "../pages/Dashboard";
import type { LearningPath, PathItem, Problem, User } from "../types";

vi.mock("../api", () => ({ api: vi.fn(), statusLabel: {} }));

const student: User = {
  id: "student-1",
  username: "student",
  display_name: "小林",
  role: "student",
};
const problem: Problem = {
  id: "exercise-1",
  title: "变量练习",
  description: "练习变量",
  difficulty: 1,
  knowledge_ids: ["variables"],
  time_limit: 2,
  memory_limit: 64,
  starter_code: "",
  input_description: "",
  output_description: "",
  samples: [],
  is_demo: false,
};

function item(
  id: string,
  task_type: PathItem["task_type"],
  extra: Partial<PathItem> = {},
): PathItem {
  return {
    id: `item-${id}`,
    target_id: id,
    title: id === "exercise-1" ? "变量练习" : "认识变量",
    task_type,
    reason: "先理解变量的用途，再动手练习。",
    knowledge_ids: ["variables"],
    prerequisites: [],
    evidence: {},
    difficulty: 1,
    completed: false,
    ...extra,
  };
}

let currentPath: LearningPath | null;

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Dashboard user={student} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  currentPath = {
    id: "path-1",
    goals: ["variables"],
    max_load: 6,
    created_at: "2026-10-22T00:00:00Z",
    items: [],
    planning: { status: "ready", warnings: [] },
  };
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/learning/states") return [] as never;
    if (url === "/submissions") return [] as never;
    if (url === "/learning/path") return currentPath as never;
    if (url === "/problems") return [problem] as never;
    if (url === "/health") return { judge_configured: true } as never;
    throw new Error(`Unexpected API: ${url}`);
  });
});

it("starts at the first unfinished reading task and uses its real course source", async () => {
  currentPath!.items = [
    item("prior", "knowledge", { completed: true }),
    item("variables", "knowledge", {
      evidence: {
        course_source: {
          chunk_id: "chunk-1",
          document_id: "doc-1",
          document_name: "课程讲义",
          course_id: "course-c",
          page: 3,
          chapter: "变量与类型",
          locator: "第3页",
          excerpt: "变量是命名的存储位置。",
          similarity: 0.82,
          document_revision: "rev-1",
        },
      },
    }),
    item("exercise-1", "exercise"),
  ];
  mount();
  expect(
    await screen.findByRole("heading", { name: "接下来了解：认识变量" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "阅读课程片段" })).toHaveAttribute(
    "href",
    "/path#item-item-variables",
  );
  expect(
    screen.getByRole("progressbar", { name: "当前学习路径完成进度" }),
  ).toHaveAttribute("aria-valuenow", "1");
  expect(screen.getByText("路径中的练习")).toBeInTheDocument();
});

it("shows a verified resource gap instead of sending the learner to a problem", async () => {
  currentPath!.items = [
    item("variables", "knowledge", { evidence: { resource_gap: true } }),
    item("exercise-1", "exercise", {
      admission: {
        ready: false,
        missing_knowledge_ids: ["variables"],
        message: "须先取得必要先修知识的有效通过证据。",
      },
    }),
  ];
  currentPath!.planning = {
    status: "resources_insufficient",
    warnings: [
      {
        code: "RESOURCE_GAP",
        knowledge_id: "variables",
        message: "缺少变量诊断题。",
        suggestion: "请教师补题。",
      },
    ],
  };
  mount();
  expect(
    await screen.findByRole("heading", { name: "课程资源待补充：认识变量" }),
  ).toBeInTheDocument();
  expect(screen.getByText(/缺少变量诊断题。/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "查看资源缺口" })).toHaveAttribute(
    "href",
    "/path#item-item-variables",
  );
  expect(screen.getByText("当前路径暂无可直接开始的练习")).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "开始这道练习" }),
  ).not.toBeInTheDocument();
});

it("explains an unmet prerequisite and opens its details", async () => {
  currentPath!.items = [
    item("exercise-1", "exercise", {
      admission: {
        ready: false,
        missing_knowledge_ids: ["variables"],
        message: "须先取得必要先修知识的有效通过证据。",
      },
    }),
  ];
  mount();
  expect(
    await screen.findByRole("heading", { name: "先完成必要准备：变量练习" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "查看先修要求" })).toHaveAttribute(
    "href",
    "/path#item-item-exercise-1",
  );
  expect(
    screen.getByText("先修条件尚未满足 · 查看具体要求"),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "开始这道练习" }),
  ).not.toBeInTheDocument();
});

it("identifies a withdrawn resource without calling it a prerequisite gap", async () => {
  currentPath!.items = [
    item("exercise-1", "exercise", {
      admission: {
        ready: false,
        missing_knowledge_ids: [],
        message: "资源已撤回、缺失或没有权限，请重新规划。",
      },
    }),
  ];
  mount();
  expect(
    await screen.findByRole("heading", {
      name: "课程资源暂不可用：变量练习",
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("资源已撤回、缺失或没有权限，请重新规划。"),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "查看资源状态" })).toHaveAttribute(
    "href",
    "/path#item-item-exercise-1",
  );
  expect(
    screen.getByText("课程资源暂不可用 · 查看路径详情"),
  ).toBeInTheDocument();
  expect(
    screen.queryByText("先修条件尚未满足 · 查看具体要求"),
  ).not.toBeInTheDocument();
});

it("invites the learner to establish a path when none exists", async () => {
  currentPath = null;
  mount();
  expect(
    await screen.findByRole("heading", { name: "先确定一个学习目标" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "建立学习路径" })).toHaveAttribute(
    "href",
    "/path",
  );
});

it("recognizes a completed path without suggesting nonexistent blockers", async () => {
  currentPath!.items = [item("exercise-1", "exercise", { completed: true })];
  mount();
  expect(
    await screen.findByRole("heading", { name: "这一轮任务已完成", level: 2 }),
  ).toBeInTheDocument();
  expect(screen.getByText("当前路径任务已完成")).toBeInTheDocument();
  expect(
    screen.getByText("调整目标并规划下一阶段的学习任务。"),
  ).toBeInTheDocument();
});
