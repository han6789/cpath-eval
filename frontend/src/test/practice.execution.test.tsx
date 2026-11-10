import { beforeEach, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { api, post } from "../api";
import Practice from "../pages/Practice";
import type { SelfTest, Submission } from "../types";

vi.mock("../api", async (original) => ({
  ...(await original<object>()),
  api: vi.fn(),
  post: vi.fn(),
}));
vi.mock("@monaco-editor/react", () => ({
  default: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (s: string) => void;
  }) => (
    <textarea
      aria-label="代码编辑器"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
  loader: { config: vi.fn() },
  DiffEditor: ({
    original,
    modified,
  }: {
    original: string;
    modified: string;
  }) => (
    <div aria-label="修改差异">
      {original}
      <pre>{modified}</pre>
    </div>
  ),
}));
vi.mock("monaco-editor/esm/vs/editor/editor.api", () => ({}));
vi.mock(
  "monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution",
  () => ({}),
);
vi.mock("monaco-editor/esm/vs/editor/editor.worker?worker", () => ({
  default: class {},
}));

const problem = {
  id: "p",
  title: "整数相加",
  description: "相加",
  starter_code: "int main(void){return 0;}",
  difficulty: 1,
  samples: [{ stdin: "2 3\n", expected_output: "5\n" }],
  knowledge_ids: ["a"],
  time_limit: 2,
  memory_limit: 128000,
};
const ready = {
  status: "ready",
  language: "c",
  language_id: 50,
  compiler: "C (test_mock)",
  message: "test_mock",
};
const output = {
  purpose: "self_test",
  problem_id: "p",
  status: "Accepted",
  stdout: "5\n",
  stderr: "debug\n",
  compile_output: "",
  time: 0.01,
  memory: 1024,
  judge_mode: "test_mock",
  output_truncated: false,
  runtime: ready,
  message: "仅运行自定义输入，不评分，不更新掌握度或学习路径。",
} as SelfTest;
const assessment = {
  id: "s",
  problem_id: "p",
  code: problem.starter_code,
  status: "queued",
  score: null,
  pass_ratio: null,
  tests: [],
  diagnostics: [],
  feedback: {},
  judge_mode: "judge0",
  created_at: new Date().toISOString(),
  progress: { completed: 0, total: 3 },
} as unknown as Submission;

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/problems") return [problem] as never;
    if (url === "/problems/p") return problem as never;
    if (url === "/problems/p2")
      return { ...problem, id: "p2", title: "第二道题" } as never;
    if (url === "/judge/runtime") return ready as never;
    if (url === "/submissions/s") return assessment as never;
    if (url === "/knowledge")
      return [{ id: "a", name: "加法运算" }] as never;
    throw new Error("unexpected test_mock API: " + url);
  });
});

function mount(url = "/practice/p") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(["me"], { id: "student" });
  const invalidations = vi.spyOn(client, "invalidateQueries");
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Link to="/practice/p2">切换题目</Link>
        <Routes>
          <Route path="/practice/:id?" element={<Practice />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { client, invalidations, unmount: view.unmount };
}

it("test_mock: library uses paged search and opens the existing OJ without loading a legacy problem array", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (url, options) => {
    if (url === "/courses") return [{ id: "c", title: "C" }] as never;
    if (url === "/courses/c/structure") return { edition_id: "pub", nodes: [] } as never;
    if (url.startsWith("/problems?")) return {
      items: [{ ...problem, course_id: "c", is_demo: false, description_excerpt: "相加", knowledge_tags: [],
        publication_scope: "published", authoring_verification: "legacy_unverified" }],
      total: 1, page: 1, page_size: 20,
      scope: { course_id: "c", edition_id: "pub", edition_revision: 2 },
    } as never;
    return original(url, options);
  });
  mount("/practice");
  await userEvent.click(await screen.findByRole("button", { name: "开始练习题目 整数相加" }, { timeout: 5000 }));
  expect(await screen.findByRole("button", { name: "运行自测" })).toBeVisible();
  expect(vi.mocked(api).mock.calls.some(([url]) => url === "/problems")).toBe(false);
  expect(vi.mocked(api).mock.calls.some(([url]) => url.includes("expected_edition_id=pub"))).toBe(true);
});

it("runs caller input independently, preserves editable draft while waiting and never invalidates learning state", async () => {
  let finish!: (v: SelfTest) => void;
  vi.mocked(post).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { invalidations } = mount();
  const user = userEvent.setup();
  await screen.findByRole("button", { name: "运行自测" });
  await user.click(screen.getByRole("button", { name: "填入第一个公开样例" }));
  expect(screen.getByLabelText("自定义输入（stdin）")).toHaveValue("2 3\n");
  await user.click(screen.getByRole("button", { name: "运行自测" }));
  expect(post).toHaveBeenCalledExactlyOnceWith("/runs", {
    problem_id: "p",
    code: problem.starter_code,
    stdin: "2 3\n",
    language: "c",
  });
  expect(await screen.findByText(/自测等待 \/ 执行中/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "正在自测…" })).toBeDisabled();
  expect(screen.getByLabelText("代码编辑器")).toBeEnabled();
  fireEvent.change(screen.getByLabelText("代码编辑器"), {
    target: { value: "edited draft" },
  });
  await act(async () => {
    finish(output);
  });
  expect(await screen.findByText("执行完成（未判题）")).toBeInTheDocument();
  expect(screen.getByText("debug")).toBeInTheDocument();
  expect(screen.getByText(/执行耗时 0.01s/)).toBeInTheDocument();
  expect(screen.getByText(/下方结果对应上次运行的版本/)).toBeInTheDocument();
  expect(invalidations).not.toHaveBeenCalled();
  vi.mocked(post).mockResolvedValueOnce(assessment);
  await user.click(screen.getByRole("button", { name: "正式提交" }));
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith("/submissions", {
      problem_id: "p",
      code: "edited draft",
      language: "c",
    }),
  );
  expect(
    await screen.findByRole("button", { name: "正式评测中…" }),
  ).toBeDisabled();
  expect(screen.getByLabelText("代码编辑器")).toHaveValue("edited draft");
});

it("blocks incompatible runtime and lets the student recheck without losing their code", async () => {
  let compatible = false;
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/judge/runtime")
      return (
        compatible
          ? ready
          : {
              status: "mismatch",
              language: "c",
              message: "配置对应 Python，本题只支持 C。",
            }
      ) as never;
    if (url === "/problems") return [problem] as never;
    if (url === "/knowledge") return [] as never;
    return problem as never;
  });
  mount();
  expect(
    await screen.findByText("配置对应 Python，本题只支持 C。"),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "运行自测" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "正式提交" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("代码编辑器"), {
    target: { value: "draft to preserve" },
  });
  compatible = true;
  await userEvent.click(screen.getByRole("button", { name: "重新检查编译器" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "运行自测" })).toBeEnabled(),
  );
  expect(screen.getByLabelText("代码编辑器")).toHaveValue("draft to preserve");
  expect(post).not.toHaveBeenCalled();
});

it("shows formal progress and allows manual recovery after progress polling fails", async () => {
  const { client } = mount("/practice/p?submission=s");
  expect(await screen.findByText(/正式提交排队中/)).toBeInTheDocument();
  expect(screen.getAllByText(/已完成 0\/3/).length).toBeGreaterThan(0);
  vi.mocked(api).mockRejectedValueOnce(new Error("test_mock 网络暂不可用"));
  await act(async () => {
    await client.refetchQueries({ queryKey: ["submission", "s"] });
  });
  expect(await screen.findByText("test_mock 网络暂不可用")).toBeInTheDocument();
  vi.mocked(api).mockImplementation(async (url) =>
    url === "/submissions/s"
      ? ({
          ...assessment,
          status: "accepted",
          score: 100,
          progress: { completed: 3, total: 3 },
        } as never)
      : ([] as never),
  );
  await userEvent.click(
    screen.getAllByRole("button", { name: "重新获取评测进度" })[0],
  );
  expect(await screen.findByText("全部通过")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "正式提交" })).toBeEnabled();
});

it("does not attach a late submission response to a different problem", async () => {
  let finish!: (v: Submission) => void;
  vi.mocked(post).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  mount();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "正式提交" })).toBeEnabled(),
  );
  await userEvent.click(screen.getByRole("button", { name: "正式提交" }));
  await userEvent.click(screen.getByRole("link", { name: "切换题目" }));
  expect(
    await screen.findByRole("heading", { name: "第二道题" }),
  ).toBeInTheDocument();
  await act(async () => {
    finish(assessment);
  });
  expect(screen.queryByText(/正式提交排队中/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "正式提交" })).toBeEnabled();
});

it("does not cache a late submission after leaving the workspace", async () => {
  let finish!: (v: Submission) => void;
  vi.mocked(post).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { client, unmount } = mount();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "正式提交" })).toBeEnabled(),
  );
  await userEvent.click(screen.getByRole("button", { name: "正式提交" }));
  unmount();
  await act(async () => {
    finish(assessment);
  });
  expect(client.getQueryData(["submission", "s"])).toBeUndefined();
});

it("analyzes a self-test snapshot and applies a proposal only as a new unassessed draft", async () => {
  const originalApi = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (url) =>
    url === "/learning/path" ? (null as never) : originalApi(url),
  );
  const proposed = problem.starter_code + "\n// new code";
  vi.mocked(post).mockImplementation(async (url) => {
    if (url === "/runs")
      return { ...output, analysis_receipt: "signed-receipt" } as never;
    if (url === "/chat")
      return {
        session_id: "chat",
        content: "请先看差异",
        mode: "llm",
        evidence: {
          validated_output: {
            code_edit: {
              proposed_code: proposed,
              explanation: "test_mock 修改建议",
            },
          },
        },
      } as never;
    throw new Error("Unexpected mutation: " + url);
  });
  mount();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "运行自测" })).toBeEnabled(),
  );
  await userEvent.click(screen.getByRole("button", { name: "运行自测" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "AI 分析本次自测" }),
  );
  expect(
    (await screen.findByLabelText("修改差异")).querySelector("pre")
      ?.textContent,
  ).toBe(proposed);
  expect(screen.getByLabelText("代码编辑器")).toHaveValue(problem.starter_code);
  expect(
    vi.mocked(post).mock.calls.find(([url]) => url === "/chat")?.[1],
  ).toMatchObject({
    focus: "self_test",
    current_code: problem.starter_code,
    self_test_receipt: "signed-receipt",
  });
  await userEvent.click(
    screen.getByRole("button", { name: "应用此修改为新草稿" }),
  );
  expect(screen.getByLabelText("代码编辑器")).toHaveValue(proposed);
  expect(sessionStorage.getItem("draft-student-p")).toBe(proposed);
  expect(screen.getByText(/下方结果对应上次运行的版本/)).toBeInTheDocument();
  expect(vi.mocked(post).mock.calls.map(([url]) => url)).toEqual([
    "/runs",
    "/chat",
  ]);
});
