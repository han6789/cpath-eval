import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import RouteAdjustments from "../pages/RouteAdjustments";
import { api, post } from "../api";
vi.mock("../api", () => ({
  api: vi.fn(),
  post: vi.fn(),
  token: () => "test_mock",
}));
const state = {
  id: "event-1",
  status: "needs_confirmation",
  base_path_id: "path-1",
  saved_path_id: null,
  state_revision: "a".repeat(64),
  error_code: null,
  message: null,
  updated_at: "2026-10-23",
  result: {
    output: { rationale: "连续出现表达式错误，建议补充诊断后推进。" },
    phases: [],
    changes: [
      { kind: "insert", title: "变量诊断", reason: "验证当前错误假设" },
    ],
    course_citations: [],
  },
};
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <RouteAdjustments pathId="path-1" />
    </QueryClientProvider>,
  );
  return client;
}
beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(api).mockResolvedValue(state as never);
});
it("shows a large adjustment without applying it until explicit confirmation", async () => {
  const client = mount();
  await screen.findByText(/这次变化较大/);
  expect(screen.getByText(state.result.output.rationale)).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  vi.mocked(post).mockResolvedValue({ id: "path-2", items: [] } as never);
  await userEvent.click(screen.getByRole("button", { name: "确认路线调整" }));
  await waitFor(() =>
    expect(client.getQueryData(["path"])).toEqual({ id: "path-2", items: [] }),
  );
  expect(post).toHaveBeenCalledWith("/teaching/adjustments/event-1/confirm", {
    state_revision: state.state_revision,
  });
});
it("lets the student retain their route", async () => {
  mount();
  await userEvent.click(
    await screen.findByRole("button", { name: "保留原路线" }),
  );
  expect(post).toHaveBeenCalledWith("/teaching/adjustments/event-1/dismiss");
});
it("polling a queued event never calls the model creation endpoint", async () => {
  vi.mocked(api).mockResolvedValue({
    ...state,
    status: "queued",
    result: null,
  } as never);
  mount();
  await screen.findByText(/你可以继续学习/);
  expect(post).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledWith("/teaching/adjustments");
});
it("shows automatic application and unchanged decisions without confirmation", async () => {
  vi.mocked(api).mockResolvedValue({
    ...state,
    status: "applied",
    saved_path_id: "path-1",
  } as never);
  mount();
  await screen.findByText(/局部调整/);
  expect(
    screen.queryByRole("button", { name: "确认路线调整" }),
  ).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});
it("a failed model retains the route and retries only on a click", async () => {
  vi.mocked(api).mockResolvedValue({
    ...state,
    status: "failed",
    result: null,
    message: "当前有效路线保留。",
  } as never);
  mount();
  await screen.findByText("当前有效路线保留。");
  expect(post).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "重试后台评估" }));
  expect(post).toHaveBeenCalledWith("/teaching/adjustments/event-1/retry");
});
