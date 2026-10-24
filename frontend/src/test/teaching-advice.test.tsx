import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import TeachingAdvice from "../pages/TeachingAdvice";
import { api, post } from "../api";

vi.mock("../api", () => ({
  api: vi.fn(),
  post: vi.fn(),
  token: () => "test_mock",
}));
const decision = {
  id: "decision",
  code_hash: "snapshot-hash",
  status: "ready",
  result: {
    mode: "llm",
    resource_gaps: [],
    course_citations: [],
    course_materials: null,
    next_candidate: { kind: "exercise", title: "基础练习", url: "/practice/p" },
    output: {
      status: "insufficient_evidence",
      difficulty: null,
      rationale: "先诊断当前思路，而非判定薄弱。",
      help: { needed: true, hint_level: 2, reason: "检查表达式" },
      next_action: { reason: "继续基础练习" },
      path_adjustment: { recommended: false, reason: "先取得证据" },
      evidence_ids: [],
    },
  },
};
beforeEach(() => {
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (url) =>
      url === "/learning/path" ? { id: "path" } : decision,
    );
  vi.mocked(post).mockReset().mockResolvedValue({ id: "decision" });
});
function mount(
  submissionId?: string,
  open = true,
  question?: string,
  autoAssessments = true,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(["me"], { id: "student" });
  const help = vi.fn();
  const view = (code = "code1", visible = open) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TeachingAdvice
          problemId="p"
          code={code}
          open={visible}
          submissionId={submissionId}
          question={question}
          autoAssessments={autoAssessments}
          onHelp={help}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const result = render(view());
  return {
    ...result,
    help,
    rerenderCode: (code: string, visible = true) =>
      result.rerender(view(code, visible)),
  };
}
it("avoids a second automatic model request during a guided activity but keeps manual advice", async () => {
  mount("formal-submission", true, undefined, false);
  expect(post).not.toHaveBeenCalled();
  await userEvent.click(
    screen.getByRole("button", { name: "获取当前教学建议" }),
  );
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
});
it("only explicit request calls model; shows advice and forwards chosen help level to existing chat", async () => {
  const ui = mount();
  expect(post).not.toHaveBeenCalled();
  ui.rerenderCode("code2");
  expect(post).not.toHaveBeenCalled();
  await userEvent.click(
    screen.getByRole("button", { name: "获取当前教学建议" }),
  );
  expect(await screen.findByText("DeepSeek 教学决策")).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith(
    "/teaching/decisions",
    expect.objectContaining({
      problem_id: "p",
      current_code: "code2",
      expected_path_id: "path",
    }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "按建议向学伴请求帮助" }),
  );
  expect(ui.help).toHaveBeenCalledWith(
    expect.stringContaining("检查表达式"),
    2,
  );
  ui.rerenderCode("new-code");
  expect(
    screen.getByText("草稿已修改，下方建议对应旧代码版本。"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "按建议向学伴请求帮助" }),
  ).toBeDisabled();
  expect(post).toHaveBeenCalledTimes(1);
});
it("completed formal event triggers once when panel opens, independent of re-render and code edits", async () => {
  const ui = mount("submission", false);
  expect(post).not.toHaveBeenCalled();
  ui.rerenderCode("code2");
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post).toHaveBeenCalledWith(
    "/teaching/decisions",
    expect.objectContaining({ submission_id: "submission" }),
  );
  expect(vi.mocked(post).mock.calls[0][1]).not.toHaveProperty("current_code");
  expect(vi.mocked(post).mock.calls[0][1]).not.toHaveProperty("question");
  ui.rerenderCode("code3");
  ui.rerenderCode("code4");
  expect(post).toHaveBeenCalledTimes(1);
});
it("planner fallback is explicitly labelled; stale responses do not display expired recommendations", async () => {
  vi.mocked(api).mockImplementation(async (url) =>
    url === "/learning/path"
      ? { id: "path" }
      : {
          ...decision,
          status: "fallback",
          result: {
            ...decision.result,
            mode: "planner",
            output: null,
            message: "模型不可用",
          },
        },
  );
  mount();
  await userEvent.click(
    screen.getByRole("button", { name: "获取当前教学建议" }),
  );
  expect(
    await screen.findByText("规划器回退 · 模型未成功"),
  ).toBeInTheDocument();
  expect(screen.queryByText("DeepSeek 教学决策")).not.toBeInTheDocument();
});
it("refresh reads stored decision without sending another model request", async () => {
  sessionStorage.setItem("teaching-student-p", "decision");
  mount();
  expect(await screen.findByText("DeepSeek 教学决策")).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});

it("includes the current student question within the decision contract's size bound", async () => {
  mount(undefined, true, "问".repeat(1100));
  await userEvent.click(
    screen.getByRole("button", { name: "获取当前教学建议" }),
  );
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teaching/decisions",
      expect.objectContaining({ question: "问".repeat(1000) }),
    ),
  );
});
it("does not render stale recommendations as current", async () => {
  sessionStorage.setItem("teaching-student-p", "old-decision");
  vi.mocked(api).mockResolvedValue({
    ...decision,
    status: "stale",
    result: null,
  });
  mount();
  expect(
    await screen.findByText("学习状态或课程资料已变化，请重新获取建议。"),
  ).toBeInTheDocument();
  expect(screen.queryByText("DeepSeek 教学决策")).not.toBeInTheDocument();
  expect(
    screen.queryByText("先诊断当前思路，而非判定薄弱。"),
  ).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});
