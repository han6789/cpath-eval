import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import WorkbenchTutor from "../pages/WorkbenchTutor";
import type { TutorAnalysis } from "../pages/WorkbenchTutor";
import { api, post } from "../api";

vi.mock("../api", () => ({
  api: vi.fn(),
  post: vi.fn(),
  statusLabel: { accepted: "全部通过" },
}));
vi.mock("@monaco-editor/react", () => ({
  DiffEditor: ({
    original,
    modified,
  }: {
    original: string;
    modified: string;
  }) => (
    <div aria-label="修改差异">
      <pre>{original}</pre>
      <pre>{modified}</pre>
    </div>
  ),
}));
const reply = {
  session_id: "session",
  content: "先检查输入值的使用。",
  mode: "llm",
  evidence: {
    code_hash: "hash",
    learning_suggestions: [],
    validated_output: { code_edit: null },
  },
  warning: null,
};
beforeEach(() => {
  vi.mocked(api).mockReset().mockResolvedValue({ id: "current-path" });
  vi.mocked(post).mockReset().mockResolvedValue(reply);
});
function mount(
  options: {
    code?: string;
    analysis?: TutorAnalysis;
    selection?: { start: number; end: number };
  } = {},
) {
  const onApply = vi.fn(() => true),
    onClose = vi.fn(),
    onBusy = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const props = {
    problemId: "p",
    code: options.code ?? "CURRENT_CODE",
    selection: options.selection ?? null,
    open: true,
    analysis: options.analysis ?? null,
    onApply,
    onClose,
    onBusy,
  };
  const view = (code = props.code, open = true) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <WorkbenchTutor {...props} code={code} open={open} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const result = render(view());
  return {
    ...result,
    onApply,
    onClose,
    rerenderCode: (code: string, open = true) =>
      result.rerender(view(code, open)),
  };
}

it("test_mock: does not call the model or route planner on mount, typing or rerenders; sends explicit selection and latest draft", async () => {
  const user = userEvent.setup();
  const view = mount({ selection: { start: 1, end: 5 } });
  await user.type(screen.getByLabelText("OJ 学伴消息"), "这行什么意思");
  view.rerenderCode("UPDATED_CODE");
  expect(post).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "发送给学伴" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/chat",
      expect.objectContaining({
        current_code: "UPDATED_CODE",
        selection: { start: 1, end: 5 },
        focus: "draft",
        request_id: expect.any(String),
      }),
    ),
  );
  expect(await screen.findByText(reply.content)).toBeInTheDocument();
  view.rerenderCode("EDITED_AGAIN", false);
  view.rerenderCode("EDITED_AGAIN", true);
  expect(post).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/这条分析对应发送时的代码/)).toBeInTheDocument();
});

it.each(["self_test", "submission"] as const)(
  "pins %s analysis to the result version and sends no client result fields",
  async (focus) => {
    const view = mount({
      code: "NEW_DRAFT",
      analysis: {
        sequence: 1,
        focus,
        code: "ASSESSED_CODE",
        ...(focus === "self_test"
          ? { receipt: "server-receipt" }
          : { submissionId: "owned-submission" }),
      },
    });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(post).mock.calls[0][1];
    expect(payload).toMatchObject({ current_code: "ASSESSED_CODE", focus });
    expect(payload).toMatchObject(
      focus === "self_test"
        ? { self_test_receipt: "server-receipt" }
        : { analysis_submission_id: "owned-submission" },
    );
    expect(payload).not.toHaveProperty("stdout");
    view.rerenderCode("ANOTHER_DRAFT");
    expect(post).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText(/这条分析对应发送时的代码/),
    ).toBeInTheDocument();
  },
);

it("previews a validated edit and applies only on a deliberate click", async () => {
  vi.mocked(post).mockResolvedValue({
    ...reply,
    evidence: {
      ...reply.evidence,
      validated_output: {
        code_edit: {
          base_code_hash: "hash",
          proposed_code: "PROPOSED_CODE",
          explanation: "修复输入处理",
        },
      },
    },
  });
  const view = mount();
  await userEvent.click(screen.getByRole("button", { name: "检查当前代码" }));
  expect(await screen.findByLabelText("修改差异")).toHaveTextContent(
    "PROPOSED_CODE",
  );
  expect(view.onApply).not.toHaveBeenCalled();
  await userEvent.click(
    screen.getByRole("button", { name: "应用此修改为新草稿" }),
  );
  expect(view.onApply).toHaveBeenCalledWith("CURRENT_CODE", "PROPOSED_CODE");
});

it("a late edit proposal cannot overwrite a draft changed while the model was running", async () => {
  let finish!: (value: unknown) => void;
  vi.mocked(post).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = mount();
  await userEvent.click(screen.getByRole("button", { name: "检查当前代码" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  view.rerenderCode("STUDENT_NEW_DRAFT");
  finish({
    ...reply,
    evidence: {
      ...reply.evidence,
      validated_output: {
        code_edit: { proposed_code: "OLD_PROPOSAL", explanation: "旧版本建议" },
      },
    },
  });
  expect(
    await screen.findByRole("button", { name: "应用此修改为新草稿" }),
  ).toBeDisabled();
  expect(view.onApply).not.toHaveBeenCalled();
});


it("test_mock: a network retry reuses its request ID without a guided activity or path lookup", async () => {
  vi.mocked(post).mockRejectedValueOnce(new Error("网络暂时不可用"));
  mount();
  await userEvent.click(screen.getByRole("button", { name: "检查当前代码" }));
  await screen.findByRole("alert");
  const first = vi.mocked(post).mock.calls[0][1];
  vi.mocked(post).mockResolvedValueOnce(reply);
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(vi.mocked(post).mock.calls[1][1]).toEqual(first);
  expect(first).not.toHaveProperty("guided");
  expect(first).not.toHaveProperty("expected_path_id");
  expect(api).not.toHaveBeenCalled();
});
