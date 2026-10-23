import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import GoalRoutePlanner from "../pages/GoalRoutePlanner";
import { api, post } from "../api";

vi.mock("../api", () => ({
  api: vi.fn(),
  post: vi.fn(),
  token: () => "test_mock",
}));
const revision = "a".repeat(64);
const ready = {
  id: "preview",
  status: "ready",
  state_revision: revision,
  goal_text: "我想学习动态规划",
  saved_path_id: null,
  result: {
    goal_match: {
      coverage: "partial",
      knowledge_ids: ["a"],
      uncovered_topics: ["动态规划实际练习"],
    },
    output: {
      title: "目标分阶段计划",
      personalization: "暂无学习证据，先探索和诊断，不判为薄弱。",
    },
    phases: [
      {
        title: "建立基础",
        objective: "探索基础",
        steps: [
          {
            key: "1.1",
            kind: "diagnostic",
            candidate_id: "exercise:p",
            topic: "基础诊断",
            reason: "先验证基础是否具备",
            executable: true,
            entry: "now",
            candidate: { title: "真实基础题", is_demo: true },
          },
        ],
      },
      {
        title: "目标概念",
        objective: "课程范围之外只作概念规划",
        steps: [
          {
            key: "2.1",
            kind: "concept",
            topic: "状态转移",
            candidate_id: null,
            entry: "concept_only",
            reason: "暂无适用的正式练习",
            executable: false,
          },
        ],
      },
    ],
    course_materials: {
      status: "insufficient",
      message: "课程检索依据不足",
      sources: [],
      resource_gaps: [],
    },
    course_citations: [],
  },
};
beforeEach(() => {
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (url) =>
      url === "/materials/courses"
        ? [{ id: "c", title: "C语言" }]
        : url === "/learning/path"
          ? null
          : ready,
    );
  vi.mocked(post).mockReset().mockResolvedValue(ready);
});
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(["me"], { id: "student" });
  const load = vi.fn();
  const ui = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <GoalRoutePlanner maxLoad={6} onLoadChange={load} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...ui, client, load };
}
it("previews a natural goal without saving a path; confirmation sends only the state revision", async () => {
  const { client } = mount();
  await userEvent.type(
    screen.getByLabelText("自然语言学习目标"),
    "我想学习动态规划",
  );
  expect(post).not.toHaveBeenCalled();
  await userEvent.click(
    screen.getByRole("button", { name: "生成 AI 路线预览" }),
  );
  expect(await screen.findByText("阶段 1 · 建立基础")).toBeInTheDocument();
  expect(screen.getByText("阶段 2 · 目标概念")).toBeInTheDocument();
  expect(screen.getByText("概念规划 · 无执行任务")).toBeInTheDocument();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith("/teaching/routes", {
    goal_text: "我想学习动态规划",
    course_id: null,
    max_load: 6,
    expected_path_id: null,
  });
  expect(client.getQueryData(["path"])).toBeUndefined();
  vi.mocked(post).mockResolvedValue({
    id: "saved-path",
    planning: { origin: "llm_goal" },
  });
  await userEvent.click(
    screen.getByRole("button", { name: "确认并保存为正式路径" }),
  );
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/teaching/routes/preview/confirm", {
      state_revision: revision,
    }),
  );
  await waitFor(() =>
    expect(client.getQueryData(["path"])).toEqual({
      id: "saved-path",
      planning: { origin: "llm_goal" },
    }),
  );
});
it("restores an existing preview without repeating a model request", async () => {
  sessionStorage.setItem("goal-route-student", "preview");
  mount();
  expect(await screen.findByText("目标分阶段计划")).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});
it("a stale or failed proposal cannot be confirmed", async () => {
  sessionStorage.setItem("goal-route-student", "preview");
  vi.mocked(api).mockImplementation(async (url) =>
    url === "/materials/courses"
      ? []
      : {
          ...ready,
          status: "stale",
          error_code: "state_changed",
          result: null,
        },
  );
  mount();
  expect(
    await screen.findByText("学习状态、资源或路径已变化，请重新生成预览。"),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "确认并保存为正式路径" }),
  ).not.toBeInTheDocument();
});
it("shows service failure and lets the student explicitly retry", async () => {
  sessionStorage.setItem("goal-route-student", "preview");
  vi.mocked(api).mockImplementation(async (url) =>
    url === "/materials/courses"
      ? []
      : {
          ...ready,
          status: "failed",
          error_code: "model_unavailable",
          result: null,
        },
  );
  mount();
  expect(
    await screen.findByText("模型服务暂不可用；没有生成或保存规则替代路线。"),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "重试路线规划" }));
  expect(post).toHaveBeenCalledWith("/teaching/routes/preview/retry");
});
