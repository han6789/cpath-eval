import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import Chat from "../pages/Chat";
import { api, post } from "../api";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn() }));
vi.mock("../tutorStream", () => ({ streamTutorMessage: vi.fn(async request => (await import("../api")).post("/chat", request)) }));

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/problems") return [{ id: "p", title: "测试题" }] as never;
    if (url === "/learning/path") return { id: "fresh-path" } as never;
    return [] as never;
  });
  vi.mocked(post).mockResolvedValue({
    session_id: "s",
    content: "请先检查输入",
    mode: "rules",
    evidence: {},
    warning: "模型输出未通过合同校验，本条使用规则反馈。",
  });
});

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(["me"], { id: "student" });
  client.setQueryData(["path"], { id: "cached-old-path" });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/chat?problem=p"]}>
        <Chat />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("sends the current student's latest draft and freshly read effective path version", async () => {
  sessionStorage.setItem("draft-student-p", "current draft");
  sessionStorage.setItem("draft-other-p", "OTHER-PRIVATE-CODE");
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/problems") return [{ id: "p", title: "测试题" }] as never;
    if (url === "/learning/path") return { id: "fresh-path" } as never;
    if (url === "/chat/sessions/s")
      return [
        { role: "user", content: "如何检查？", mode: "user", evidence: {} },
        {
          role: "assistant",
          content: "当前模型服务未提供可用回答。",
          mode: "rules",
          evidence: { model_error: { code: "invalid_schema" } },
        },
      ] as never;
    return [] as never;
  });
  mount();
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("发送给学伴的消息"), "如何检查？");
  // The draft can change after the page mounts; read it at send time.
  sessionStorage.setItem("draft-student-p", "updated draft");
  await user.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/chat", {
      context_version: "tutor-context.v1",
      session_id: null,
      problem_id: "p",
      message: "如何检查？",
      hint_level: 1,
      current_code: "updated draft",
      expected_path_id: "fresh-path",
    }),
  );
  // 模型失败轮次对学生只显示友好提示；原始 warning 收进折叠的技术详情。
  expect(
    await screen.findByText(/学伴这轮回答没有通过内容核验/),
  ).toBeInTheDocument();
  expect(screen.queryByText(/请检查模型配置/)).not.toBeInTheDocument();
});

it("does not send another user's draft when the current user has none", async () => {
  sessionStorage.setItem("draft-other-p", "OTHER-PRIVATE-CODE");
  mount();
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("发送给学伴的消息"), "给我方向");
  await user.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(vi.mocked(post).mock.calls[0][1]).not.toHaveProperty("current_code");
});

it("test_mock: separates lesson-bound sessions and sends ordinary questions without problem context", async () => {
  vi.mocked(api).mockImplementation(async url => {
    if (url === "/chat/sessions") return [
      { id: "lesson", created_at: "2026-10-27", problem_id: null, lesson_context: { course_id: "c" } },
      { id: "ordinary", created_at: "2026-10-27", problem_id: null, lesson_context: null },
    ] as never;
    if (url === "/learning/path") return null as never;
    return [] as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><Chat /></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByRole("button", { name: /自由问答/ })).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: /自由问答/ })).toHaveLength(1);
  await userEvent.type(screen.getByLabelText("发送给学伴的消息"), "怎样缓解学习疲劳？");
  await userEvent.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(vi.mocked(post).mock.calls[0][1]).toMatchObject({ problem_id: null, message: "怎样缓解学习疲劳？" });
  expect(vi.mocked(post).mock.calls[0][1]).not.toHaveProperty("lesson_context");
});
