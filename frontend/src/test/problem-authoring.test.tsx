/** test_mock API/DTO fixtures; real sandbox acceptance is recorded separately. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ProblemAuthoring from "../pages/teacher/ProblemAuthoring";
import { ApiError, api, post, put } from "../api";
import {
  newDraftContent,
  type DraftContent,
  type ProblemDraft,
  type ProblemValidation,
} from "../problemAuthoringTypes";

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return { ...actual, api: vi.fn(), post: vi.fn(), put: vi.fn() };
});

const draftContent: DraftContent = {
  title: "累加到N",
  description: "求 1..N 的和",
  input_description: "一行整数 N",
  output_description: "输出和",
  constraints_text: "1 <= N <= 1000000",
  starter_code: "#include <stdio.h>",
  reference_code: "",
  difficulty: 2,
  time_limit: 2,
  memory_limit: 128000,
  weights: { correctness: 1 },
  knowledge_ids: ["k-1"],
  tests: [
    { id: "t-pub-1", stdin: "5", expected_output: "15", hidden: false, weight: 40, knowledge_ids: [], explanation: "基础样例" },
    { id: "t-hide-1", stdin: "100", expected_output: "5050", hidden: true, weight: 30, knowledge_ids: [], explanation: "" },
    { id: "t-hide-2", stdin: "3", expected_output: "6", hidden: true, weight: 20, knowledge_ids: [], explanation: "" },
    { id: "t-hide-3", stdin: "1000000", expected_output: "500000500000", hidden: true, weight: 10, knowledge_ids: [], explanation: "" },
  ],
};

function makeDraft(overrides: Partial<ProblemDraft> = {}): ProblemDraft {
  return {
    id: "d-1",
    course_id: "c1",
    title: draftContent.title,
    difficulty: 2,
    knowledge_ids: ["k-1"],
    status: "draft",
    revision: 0,
    base_problem_id: null,
    published_problem_id: null,
    last_validation_id: null,
    updated_at: "2026-10-26T00:00:00Z",
    created_by: "teacher-1",
    content: structuredClone(draftContent),
    ...overrides,
  };
}

function makeValidation(
  status: ProblemValidation["status"],
  results: ProblemValidation["results"],
): ProblemValidation {
  return {
    id: "val-1",
    draft_id: "d-1",
    status,
    input_revision: 0,
    input_fingerprint: "fp-1",
    runtime_fingerprint: "rt-1",
    judge_mode: "judge0",
    progress: { completed: results.length, total: 4 },
    results,
    error_code: null,
    created_at: "2026-10-26T00:00:00Z",
    updated_at: "2026-10-26T00:01:00Z",
  };
}

const failedResults: ProblemValidation["results"] = [
  { case_id: "t-pub-1", status: "passed", passed: true, time: 0.01, memory: 256 },
  { case_id: "t-hide-1", status: "wrong_answer", passed: false, time: 0.01, memory: 256, stdout: "5049", truncated: false },
  { case_id: "t-hide-2", status: "compile_error", passed: false, time: null, memory: null, compile_output: "error: expected ';'", truncated: false },
  { case_id: "t-hide-3", status: "timeout", passed: false, time: null, memory: null, truncated: false },
];

const passedResults: ProblemValidation["results"] = draftContent.tests.map((t) => ({
  case_id: t.id,
  status: "passed",
  passed: true,
  time: 0.01,
  memory: 256,
}));

const knowledgeItems = [
  { id: "k-1", name: "while 循环", description_excerpt: "循环语句", course_id: "c1", chapter_id: "ch1", chapter_name: "第1章", section_id: "s1", section_name: "1.2 循环", persisted: true, is_demo: false },
  { id: "k-draft", name: "草稿知识", description_excerpt: "", course_id: "c1", chapter_id: null, chapter_name: null, section_id: null, section_name: null, persisted: false, is_demo: false },
];

const problems = [
  {
    id: "p-old",
    course_id: "c1",
    title: "旧题：求和",
    difficulty: 1,
    is_demo: false,
    description_excerpt: "",
    knowledge_ids: ["k-1"],
    knowledge_tags: [{ id: "k-1", name: "while 循环" }],
    publication_scope: "published" as const,
    authoring_verification: "legacy_unverified" as const,
  },
];

const structure = {
  nodes: [
    { id: "ch1", kind: "Chapter", name: "第1章", parent_id: null, position: 0 },
    { id: "s1", kind: "Section", name: "1.2 循环", parent_id: "ch1", position: 0 },
  ],
};

let draftState: ProblemDraft;
let validationState: ProblemValidation | null;
const putBodies: { path: string; body: unknown }[] = [];
const postBodies: { path: string; body: unknown }[] = [];

function paged(items: unknown[], params: URLSearchParams) {
  const page = Number(params.get("page") ?? 1);
  const pageSize = Number(params.get("page_size") ?? 20);
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    total: items.length,
    page,
    page_size: pageSize,
    scope: { course_id: "c1", edition_id: null, edition_revision: null },
  };
}

function summaryOf(draft: ProblemDraft) {
  const { content: _content, created_by: _createdBy, ...summary } = draft;
  return summary;
}

function installMock() {
  vi.mocked(api).mockImplementation(async (path) => {
    const [p, qs] = (path as string).split("?");
    const params = new URLSearchParams(qs ?? "");
    if (p === "/teacher/curriculum/courses")
      return [{ id: "c1", title: "C 语言程序设计", published_id: null }] as never;
    if (p === "/teacher/problem-drafts") {
      let items = [summaryOf(draftState)];
      const q = params.get("q");
      if (q) items = items.filter((i) => i.title.includes(q));
      const status = params.get("status");
      if (status) items = items.filter((i) => i.status === status);
      return paged(items, params) as never;
    }
    if (p === `/teacher/problem-drafts/${draftState.id}`)
      return structuredClone(draftState) as never;
    if (p === `/teacher/problem-drafts/${draftState.id}/validations/val-1`)
      return structuredClone(validationState) as never;
    if (p === "/knowledge") {
      const ids = params.getAll("ids");
      if (ids.length)
        return paged(knowledgeItems.filter((i) => ids.includes(i.id)), params) as never;
      return paged(knowledgeItems.filter((i) => i.persisted), params) as never;
    }
    if (p === "/problems")
      return {
        items: problems,
        total: problems.length,
        page: 1,
        page_size: 20,
        scope: { course_id: "c1", edition_id: null, edition_revision: null },
      } as never;
    if (p === "/courses/c1/structure") return structure as never;
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.mocked(post).mockImplementation(async (path, body) => {
    postBodies.push({ path, body });
    if (path === "/teacher/problem-drafts") {
      const { base_problem_id } = (body ?? {}) as { base_problem_id?: string };
      draftState = makeDraft({
        id: "d-new",
        title: "",
        content: newDraftContent(),
        knowledge_ids: [],
        base_problem_id: base_problem_id ?? null,
      });
      return structuredClone(draftState) as never;
    }
    if (path === "/teacher/problem-drafts/d-1/validate") {
      validationState = makeValidation("failed", failedResults);
      draftState = { ...draftState, status: "validation_failed", last_validation_id: "val-1" };
      return structuredClone(validationState) as never;
    }
    if (path === "/teacher/problem-drafts/d-1/publish") {
      draftState = makeDraft({
        status: "published",
        published_problem_id: "problem-new",
      });
      return {
        draft: structuredClone(draftState),
        problem_id: "problem-new",
        course_id: "c1",
        student_visible: false,
      } as never;
    }
    throw new Error(`Unexpected POST: ${path}`);
  });
  vi.mocked(put).mockImplementation(async (path, body) => {
    putBodies.push({ path, body });
    if (path === "/teacher/problem-drafts/d-1") {
      const { revision, content } = body as {
        revision: number;
        content: DraftContent;
      };
      draftState = makeDraft({ revision: revision + 1, content });
      return structuredClone(draftState) as never;
    }
    throw new Error(`Unexpected PUT: ${path}`);
  });
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(put).mockReset();
  draftState = makeDraft();
  validationState = null;
  putBodies.length = 0;
  postBodies.length = 0;
  installMock();
});

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ProblemAuthoring />
    </QueryClientProvider>,
  );
}

async function openEditor() {
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole("button", { name: "编辑 →" }));
  await screen.findByRole("heading", { name: /题目草稿/ });
  return user;
}

describe("草稿列表", () => {
  it("展示草稿列表并打开编辑器", async () => {
    const user = await openEditor();
    const title = await screen.findByLabelText("题目标题");
    expect(title).toHaveValue("累加到N");
    expect(screen.getByText("草稿", { selector: ".badge" })).toBeInTheDocument();
    expect(screen.getByText(/修订 r0/)).toBeInTheDocument();
    expect(user).toBeDefined();
  });

  it("空课程草稿显示空状态", async () => {
    vi.mocked(api).mockImplementation(async (path) => {
      const [p, qs] = (path as string).split("?");
      if (p === "/teacher/curriculum/courses")
        return [{ id: "c1", title: "C 语言程序设计", published_id: null }] as never;
      if (p === "/teacher/problem-drafts") {
        const params = new URLSearchParams(qs ?? "");
        return paged([], params) as never;
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    renderPage();
    expect(
      await screen.findByText(/当前课程还没有题目草稿/),
    ).toBeInTheDocument();
  });

  it("列表请求失败（如无权限）显示错误提示", async () => {
    vi.mocked(api).mockImplementation(async (path) => {
      if (path === "/teacher/curriculum/courses")
        return [{ id: "c1", title: "C 语言程序设计", published_id: null }] as never;
      if ((path as string).startsWith("/teacher/problem-drafts"))
        throw new ApiError("无权限访问该课程的草稿", 403);
      throw new Error(`Unexpected request: ${path}`);
    });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("无权限访问该课程的草稿");
  });

  it("新建草稿使用默认内容并进入编辑器", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "新建题目草稿" }));
    const call = postBodies.find((c) => c.path === "/teacher/problem-drafts");
    expect(call).toBeDefined();
    const body = call!.body as { course_id: string; request_id: string };
    expect(body.course_id).toBe("c1");
    expect(body.request_id.length).toBeGreaterThanOrEqual(8);
    expect(await screen.findByLabelText("公开初始代码")).toHaveValue(
      "#include <stdio.h>\nint main(void) { return 0; }",
    );
    expect(screen.getByLabelText("题目标题")).toHaveValue("");
    expect(screen.getByText("难度 1")).toBeInTheDocument();
  });

  it("创建结果未知时提示待确认并可核对", async () => {
    vi.mocked(post).mockRejectedValue(
      new ApiError("服务返回了无法解析的数据；写入结果待确认，请先核对服务器状态。", 500, true),
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "新建题目草稿" }));
    expect(
      await screen.findByText(/创建结果待确认/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /题目草稿/ })).not.toBeInTheDocument();
  });

  it("按状态筛选草稿", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("累加到N");
    await user.selectOptions(screen.getByLabelText("按状态筛选"), "validated");
    expect(
      await screen.findByText(/当前课程还没有题目草稿/),
    ).toBeInTheDocument();
  });
});

describe("草稿编辑器", () => {
  it("编辑并保存内容（CAS revision 递增）", async () => {
    const user = await openEditor();
    const title = screen.getByLabelText("题目标题");
    await user.clear(title);
    await user.type(title, "累加到N v2");
    expect(screen.getByText("有未保存修改")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(putBodies.length).toBe(1));
    const { path, body } = putBodies[0];
    expect(path).toBe("/teacher/problem-drafts/d-1");
    expect((body as { revision: number }).revision).toBe(0);
    expect((body as { content: DraftContent }).content.title).toBe("累加到N v2");
    expect(await screen.findByText(/修订 r1/)).toBeInTheDocument();
    expect(screen.queryByText("有未保存修改")).not.toBeInTheDocument();
  });

  it("保存冲突 409 提示并可重新读取", async () => {
    vi.mocked(put).mockRejectedValue(new ApiError("草稿已被其他人修改", 409));
    const user = await openEditor();
    await user.type(screen.getByLabelText("题目标题"), "!");
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("草稿已被其他人修改");
    expect(screen.getByText(/操作冲突/)).toBeInTheDocument();
    draftState = makeDraft({ revision: 1 });
    await user.click(screen.getByRole("button", { name: "重新读取服务器版本" }));
    expect(await screen.findByText(/修订 r1/)).toBeInTheDocument();
    expect(screen.queryByText(/操作冲突/)).not.toBeInTheDocument();
  });

  it("写入结果未知显示“结果待确认”，核对后可重试保存", async () => {
    vi.mocked(put).mockRejectedValueOnce(
      new ApiError("服务返回了无法解析的数据；写入结果待确认，请先核对服务器状态。", 500, true),
    );
    const user = await openEditor();
    await user.type(screen.getByLabelText("题目标题"), "!");
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    expect(await screen.findByText(/结果待确认/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "核对服务器状态" }));
    expect(await screen.findByText(/服务器未应用本次修改，可以重试保存/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(putBodies.length).toBe(1));
    expect((putBodies[0].body as { revision: number }).revision).toBe(0);
    expect(await screen.findByText(/修订 r1/)).toBeInTheDocument();
  });

  it("添加隐藏用例并编辑输入输出", async () => {
    const user = await openEditor();
    const hiddenList = screen.getByLabelText("隐藏测试");
    const before = within(hiddenList).getAllByRole("listitem").length;
    await user.click(screen.getByRole("button", { name: "添加隐藏用例" }));
    const hiddenListAfter = screen.getByLabelText("隐藏测试");
    const rows = within(hiddenListAfter).getAllByRole("listitem");
    expect(rows).toHaveLength(before + 1);
    await user.type(
      within(rows[rows.length - 1]).getByLabelText("用例输入"),
      "7",
    );
    await user.type(
      within(rows[rows.length - 1]).getByLabelText("期望输出"),
      "28",
    );
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(putBodies.length).toBe(1));
    const saved = (putBodies[0].body as { content: DraftContent }).content;
    expect(saved.tests).toHaveLength(5);
    expect(saved.tests.at(-1)).toMatchObject({ stdin: "7", expected_output: "28", hidden: true });
  });

  it("上移/下移调整用例顺序", async () => {
    const user = await openEditor();
    const hiddenList = screen.getByLabelText("隐藏测试");
    const rows = within(hiddenList).getAllByRole("listitem");
    expect(within(rows[0]).getByLabelText("用例输入")).toHaveValue("100");
    await user.click(within(rows[1]).getByRole("button", { name: "上移用例 3" }));
    const rowsAfter = within(screen.getByLabelText("隐藏测试")).getAllByRole("listitem");
    expect(within(rowsAfter[0]).getByLabelText("用例输入")).toHaveValue("3");
    expect(within(rowsAfter[1]).getByLabelText("用例输入")).toHaveValue("100");
  });

  it("公开/隐藏切换需确认后生效", async () => {
    const user = await openEditor();
    const publicList = screen.getByLabelText("公开样例");
    expect(within(publicList).getAllByRole("listitem")).toHaveLength(1);
    await user.click(within(publicList).getByRole("button", { name: "将用例 1 设为隐藏用例" }));
    expect(screen.getByText(/确认将该用例切换为隐藏用例/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(
      within(screen.getByLabelText("公开样例")).getAllByRole("listitem"),
    ).toHaveLength(1);
    await user.click(within(screen.getByLabelText("公开样例")).getByRole("button", { name: "将用例 1 设为隐藏用例" }));
    await user.click(screen.getByRole("button", { name: "确认切换" }));
    expect(screen.getByText(/暂无公开样例/)).toBeInTheDocument();
    expect(within(screen.getByLabelText("隐藏测试")).getAllByRole("listitem")).toHaveLength(4);
  });

  it("删除用例", async () => {
    const user = await openEditor();
    const hiddenList = screen.getByLabelText("隐藏测试");
    expect(within(hiddenList).getAllByRole("listitem")).toHaveLength(3);
    await user.click(within(hiddenList).getAllByRole("button", { name: /删除用例 \d/ })[0]);
    expect(within(screen.getByLabelText("隐藏测试")).getAllByRole("listitem")).toHaveLength(2);
  });

  it("用例知识标签复选框来自题目知识标签", async () => {
    await openEditor();
    const checkboxes = await screen.findAllByRole("checkbox", {
      name: "用例知识 while 循环",
    });
    expect(checkboxes).toHaveLength(4);
    expect(checkboxes[0]).not.toBeChecked();
  });

  it("验证失败逐用例展示编译失败/答案错误/超时，且不出现发布入口", async () => {
    const user = await openEditor();
    await user.click(screen.getByRole("button", { name: "发起验证" }));
    const call = postBodies.find((c) => c.path === "/teacher/problem-drafts/d-1/validate");
    expect(call).toBeDefined();
    const body = call!.body as { revision: number; request_id: string };
    expect(body.revision).toBe(0);
    expect(body.request_id.length).toBeGreaterThanOrEqual(8);
    expect((await screen.findAllByText("验证未通过")).length).toBeGreaterThan(0);
    expect(screen.getByText("答案错误")).toBeInTheDocument();
    expect(screen.getByText("编译失败")).toBeInTheDocument();
    expect(screen.getByText("超时")).toBeInTheDocument();
    expect(screen.getByText(/error: expected ';'/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "发布为正式题" })).not.toBeInTheDocument();
  });

  it("验证排队中显示进度提示", async () => {
    vi.mocked(post).mockImplementation(async (path) => {
      if (path === "/teacher/problem-drafts/d-1/validate") {
        draftState = { ...draftState, status: "validating", last_validation_id: "val-1" };
        validationState = makeValidation("queued", []);
        return structuredClone(validationState) as never;
      }
      throw new Error(`Unexpected POST: ${path}`);
    });
    const user = await openEditor();
    await user.click(screen.getByRole("button", { name: "发起验证" }));
    expect(await screen.findByText("验证排队中")).toBeInTheDocument();
    expect(await screen.findByText(/验证中… 已完成 0 \/ 4 个用例/)).toBeInTheDocument();
  });

  it("服务异常 judge_mode=test_mock 明确标注非真实评测", async () => {
    vi.mocked(post).mockImplementation(async (path) => {
      if (path === "/teacher/problem-drafts/d-1/validate") {
        const v = {
          ...makeValidation("service_error", []),
          judge_mode: "test_mock",
          error_code: "judge0_unavailable",
        };
        draftState = { ...draftState, status: "draft", last_validation_id: "val-1" };
        validationState = v;
        return structuredClone(v) as never;
      }
      throw new Error(`Unexpected POST: ${path}`);
    });
    const user = await openEditor();
    await user.click(screen.getByRole("button", { name: "发起验证" }));
    expect(await screen.findByText("验证服务异常")).toBeInTheDocument();
    expect(screen.getByText(/test_mock（测试标记，非真实评测）/)).toBeInTheDocument();
    expect(screen.getByText("错误码：judge0_unavailable")).toBeInTheDocument();
  });
});

describe("发布流程", () => {
  it("test_mock: an unknown publication cannot be resubmitted before server reconciliation", async () => {
    draftState = makeDraft({ status: "validated", last_validation_id: "val-1" });
    validationState = makeValidation("passed", passedResults);
    vi.mocked(post).mockRejectedValueOnce(new ApiError("test_mock lost publish response", 504, true));
    const user = await openEditor();
    await user.click(await screen.findByRole("button", { name: "发布为正式题" }));
    await screen.findByText(/结果待确认/);
    expect(screen.getByRole("button", { name: "发布为正式题" })).toBeDisabled();
    expect(post).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "核对服务器状态" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "发布为正式题" })).toBeEnabled());
    expect(post).toHaveBeenCalledTimes(1);
  });
  it("test_mock: interrupted queued cases are shown as unconfirmed, not as running jobs", async () => {
    draftState = makeDraft({ last_validation_id: "val-1" });
    validationState = { ...makeValidation("service_error", draftContent.tests.map(t => ({
      case_id: t.id, status: "Queued", passed: false, time: null, memory: null,
    }))), error_code: "judge_unavailable" };
    await openEditor();
    expect(await screen.findByText(/本次验证已终止/)).toBeVisible();
    expect(screen.getAllByText("结果未确认")).toHaveLength(4);
    expect(screen.queryByText("排队中")).not.toBeInTheDocument();
  });
  it("test_mock: queued validation locks edits, then polls real DTO statuses and refreshes draft before publication", async () => {
    vi.mocked(post).mockImplementation(async path => {
      if (path.endsWith("/validate")) {
        draftState = { ...draftState, status: "validating", last_validation_id: "val-1" };
        validationState = makeValidation("queued", []);
        return structuredClone(validationState) as never;
      }
      throw new Error("Unexpected test_mock POST");
    });
    const user = await openEditor();
    await user.click(screen.getByRole("button", { name: "发起验证" }));
    await screen.findByText("验证排队中");
    expect(screen.getByLabelText("题目标题")).toBeDisabled();
    expect(screen.getByRole("button", { name: "保存草稿" })).toBeDisabled();
    validationState = makeValidation("passed", passedResults.map(r => ({ ...r, status: "Accepted", not_run: false })));
    draftState = { ...draftState, status: "validated" };
    await waitFor(() => expect(screen.getByRole("button", { name: "发布为正式题" })).toBeEnabled(), { timeout: 4500 });
    expect(screen.getAllByText("通过")).toHaveLength(4);
    expect(screen.getByRole("button", { name: "保存草稿" })).toBeEnabled();
  });

  it("test_mock: unknown creation locks duplicate creation and explicitly reuses the same request ID", async () => {
    const original = vi.mocked(post).getMockImplementation()!;
    let firstRequest: unknown;
    vi.mocked(post).mockImplementationOnce(async (_path, body) => {
      firstRequest = body;
      throw new ApiError("test_mock lost response", 504, true);
    }).mockImplementation(async (path, body) => {
      expect(body).toEqual(firstRequest);
      return original(path, body);
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "新建题目草稿" }));
    expect(screen.getByRole("button", { name: "新建题目草稿" })).toBeDisabled();
    await userEvent.click(await screen.findByRole("button", { name: "核对创建请求" }));
    expect(await screen.findByLabelText("题目标题")).toHaveValue("");
    expect(post).toHaveBeenCalledTimes(2);
  });
  it("仅在后端返回 validated 时展示发布操作，发布成功显示正式题与可见性", async () => {
    draftState = makeDraft({
      status: "validated",
      last_validation_id: "val-1",
    });
    validationState = makeValidation("passed", passedResults);
    const user = await openEditor();
    expect(
      await screen.findByText(/后端已确认本草稿验证通过/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "发布为正式题" }));
    const call = postBodies.find((c) => c.path === "/teacher/problem-drafts/d-1/publish");
    expect(call).toBeDefined();
    expect(call!.body).toMatchObject({ revision: 0, validation_id: "val-1" });
    expect(
      await screen.findByText(/已发布为正式题 problem-new/),
    ).toBeInTheDocument();
    expect(screen.getByText(/尚未进入当前课程版学生绑定/)).toBeInTheDocument();
    expect(screen.getByText(/草稿已发布为正式题，内容只读/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存草稿" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /发起验证|重新验证/ })).toBeDisabled();
  });

  it("草稿状态未 validated 时不显示发布入口", async () => {
    await openEditor();
    expect(screen.queryByText(/后端已确认本草稿验证通过/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "发布为正式题" })).not.toBeInTheDocument();
  });

  it("有未保存修改时禁用发布", async () => {
    draftState = makeDraft({ status: "validated", last_validation_id: "val-1" });
    validationState = makeValidation("passed", passedResults);
    const user = await openEditor();
    await screen.findByText(/后端已确认本草稿验证通过/);
    await user.type(screen.getByLabelText("题目标题"), "!");
    expect(screen.getByRole("button", { name: "发布为正式题" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /发起验证|重新验证/ })).toBeDisabled();
  });
});

describe("测试数据可发现性", () => {
  it("步骤导航常驻，直接显示测试数据条数与公开/隐藏分布", async () => {
    await openEditor();
    const rail = screen.getByRole("navigation", { name: "草稿编写步骤" });
    expect(within(rail).getByRole("button", { name: /2 · 测试数据/ })).toHaveTextContent(
      "4 条 · 公开 1 · 隐藏 3",
    );
    expect(within(rail).getByRole("button", { name: /1 · 题面与知识/ })).toBeInTheDocument();
    expect(within(rail).getByRole("button", { name: /3 · 标准解与验证/ })).toBeInTheDocument();
    expect(within(rail).getByRole("button", { name: /4 · 发布/ })).toBeInTheDocument();
  });

  it("点击步骤导航跳转到对应分区，而不是让教师自己滚长表单", async () => {
    const user = await openEditor();
    const calls: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      calls.push(this.id);
    };
    try {
      await user.click(screen.getByRole("button", { name: /2 · 测试数据/ }));
      await user.click(screen.getByRole("button", { name: /3 · 标准解与验证/ }));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
    expect(calls).toEqual(["authoring-tests", "authoring-solution"]);
  });

  it("空用例草稿给出明确空态与实时未满足的要求", async () => {
    draftState = makeDraft({ content: { ...structuredClone(draftContent), tests: [] } });
    await openEditor();
    expect(screen.getByText("还没有测试数据")).toBeInTheDocument();
    expect(screen.getByText("用例 0 / 3–30")).toBeInTheDocument();
    expect(screen.getByText("公开样例 0 / ≥1")).toBeInTheDocument();
    expect(screen.getByText("隐藏用例 0 / ≥1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "添加公开样例" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "添加隐藏用例" })).toBeEnabled();
  });

  it("添加公开样例后要求条转为满足", async () => {
    draftState = makeDraft({ content: { ...structuredClone(draftContent), tests: [] } });
    const user = await openEditor();
    expect(screen.getByText("公开样例 0 / ≥1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "添加公开样例" }));
    expect(screen.getByText("公开样例 1 / ≥1")).toBeInTheDocument();
    expect(screen.getByText("用例 1 / 3–30")).toBeInTheDocument();
    expect(screen.queryByText("还没有测试数据")).not.toBeInTheDocument();
  });

  it("显示空白字符把行尾空格与末尾换行显形，避免格式误判", async () => {
    draftState = makeDraft({
      content: {
        ...structuredClone(draftContent),
        tests: [
          { id: "t-pub-1", stdin: "5\n", expected_output: "15 \n", hidden: false, weight: 50, knowledge_ids: [], explanation: "" },
          { id: "t-hide-1", stdin: "6", expected_output: "21", hidden: true, weight: 50, knowledge_ids: [], explanation: "" },
        ],
      },
    });
    const user = await openEditor();
    expect(screen.getByText("1 行 · 4 字符 · 末尾有换行")).toBeInTheDocument();
    expect(screen.queryByText("␣")).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("显示空白字符"));
    const publicList = screen.getByLabelText("公开样例");
    expect(within(publicList).getByText("15␣⏎")).toBeInTheDocument();
    const hiddenList = screen.getByLabelText("隐藏测试");
    expect(within(hiddenList).getByText("21", { selector: ".authoring-whitespace" })).toBeInTheDocument();
    expect(screen.getAllByText(/末尾无换行/).length).toBeGreaterThan(0);
  });

  it("发布就绪清单逐项反映后端硬性要求，缺项可一键跳到对应分区", async () => {
    draftState = makeDraft({
      content: { ...structuredClone(draftContent), reference_code: "", output_description: "" },
    });
    const user = await openEditor();
    const checklist = screen.getByLabelText("发布就绪清单");
    expect(within(checklist).getByText("标题").closest("li")).toHaveAttribute("data-ok", "yes");
    expect(within(checklist).getByText("输出说明").closest("li")).toHaveAttribute("data-ok", "no");
    expect(within(checklist).getByText("标准答案代码").closest("li")).toHaveAttribute("data-ok", "no");
    expect(screen.getByText(/还差 2 项：输出说明、标准答案代码/)).toBeInTheDocument();
    const calls: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      calls.push(this.id);
    };
    try {
      await user.click(within(checklist).getAllByRole("button", { name: "去补齐" })[0]);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
    expect(calls).toEqual(["authoring-statement"]);
  });

  it("保存与验证操作只有一份且常驻操作条，不随分区滚动消失", async () => {
    await openEditor();
    expect(screen.getAllByRole("button", { name: "保存草稿" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /发起验证|重新验证/ })).toHaveLength(1);
    const bar = screen.getByRole("button", { name: "保存草稿" }).closest(".authoring-actionbar");
    expect(bar).not.toBeNull();
    expect(bar!.querySelector(".authoring-actionbar-state")).not.toBeNull();
  });
});

describe("正式题库页签", () => {
  it("test_mock: switching the outer course resets the picker scope and selected problem", async () => {
    const original = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (path, options) => path === "/teacher/curriculum/courses"
      ? [{ id: "c1", title: "第一课" }, { id: "c2", title: "第二课" }] as never
      : path === "/courses/c2/structure" ? { nodes: [] } as never : original(path, options));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "正式题库" }));
    await user.selectOptions(screen.getByLabelText("选择课程"), "c1");
    await user.click(await screen.findByRole("button", { name: "选择题目 旧题：求和" }));
    await user.selectOptions(screen.getByLabelText("选择课程"), "c2");
    await waitFor(() => expect(vi.mocked(api).mock.calls.some(([path]) => path.startsWith("/problems?") && path.includes("course_id=c2"))).toBe(true));
    expect(screen.queryByRole("button", { name: "复制为新草稿" })).not.toBeInTheDocument();
  });
  it("搜索正式题并复制为新草稿（携带 base_problem_id）", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "正式题库" }));
    const selectButton = await screen.findByRole("button", {
      name: "选择题目 旧题：求和",
    });
    await user.click(selectButton);
    await user.click(screen.getByRole("button", { name: "复制为新草稿" }));
    const call = postBodies.find((c) => c.path === "/teacher/problem-drafts");
    expect(call).toBeDefined();
    expect(call!.body).toMatchObject({ course_id: "c1", base_problem_id: "p-old" });
    expect(await screen.findByText(/复制自正式题 p-old/)).toBeInTheDocument();
  });
});
