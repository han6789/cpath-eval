import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, post, put, downloadBlob, ApiError } from "../api";
import BatchLessonWorkspace from "../pages/teacher/BatchLessonWorkspace";
import type {
  BodyBundle,
  BodyDetail,
  BodyWorkspace,
} from "../pages/teacher/bodyTypes";

// test_mock only: no real model, Judge0, database or paid network call.
vi.mock("../api", async () => ({
  ...(await vi.importActual<typeof import("../api")>("../api")),
  api: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  downloadBlob: vi.fn(),
}));
let row: BodyWorkspace;
let item: BodyDetail;
let bundle: BodyBundle;
let created: boolean;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

beforeEach(() => {
  vi.resetAllMocks();
  created = true;
  const text = (value: string) => ({
    text: value,
    origin: "ai_supplement" as const,
    citation_ids: [],
    note: "",
  });
  bundle = {
    content: {
      title: "整数类型",
      knowledge_ids: ["k1"],
      relation_refs: [],
      resource_links: [],
      citations: [],
      blocks: [
        { id: "b1", type: "objective", body: text("解释整数表示") },
        { id: "b2", type: "explanation", body: text("test_mock 原有讲解") },
        {
          id: "b3",
          type: "code",
          language: "c",
          code: text("int main(void){return 0;}"),
          explanation: text("test_mock 代码说明"),
        },
        {
          id: "b4",
          type: "pitfall",
          mistake: text("test_mock 错误"),
          correction: text("test_mock 更正"),
          counterexample: null,
        },
        {
          id: "b5",
          type: "check",
          activity_id: "act",
          mode: "open_response",
          prompt: text("test_mock 学生问题"),
          teacher_notes: "test_mock SECRET_TEACHER_NOTES",
        },
      ],
    },
    coverage: { k1: ["b2"] },
    example_tests: [{ block_id: "b3", stdin: "", expected_output: "" }],
    code_checks: [{ mode: "judge0", status: "Accepted", passed: true }],
    warnings: [],
  };
  item = {
    section_id: "s1",
    title: "整数类型",
    revision: 0,
    content: null,
    coverage: {},
    example_tests: [],
    code_checks: [],
    code_verified: false,
    teacher_edits: 0,
    last_edit: {},
    generations: [
      {
        id: "g1",
        job_id: "job",
        base_revision: 0,
        status: "succeeded",
        candidate: clone(bundle),
        input_tokens: 100,
        output_tokens: 80,
        usage_status: "reported",
        reserved_cny: 0.1,
        estimate_cny: 0.00126,
        error_code: "",
      },
    ],
  };
  row = {
    id: "body",
    plan_id: "plan",
    course_id: "course",
    status: "draft",
    revision: 3,
    model: "test_mock",
    chapters: [
      {
        id: "c1",
        title: "基础",
        rationale: "",
        sections: [
          {
            id: "s1",
            title: "整数类型",
            objectives: [],
            knowledge_ids: ["k1"],
          },
          { id: "s2", title: "循环", objectives: [], knowledge_ids: ["k2"] },
        ],
      },
    ],
    sections: ["整数类型", "循环"].map((title, i) => ({
      section_id: `s${i + 1}`,
      chapter_id: "c1",
      title,
      revision: 0,
      status: "succeeded",
      has_success: true,
      code_verified: true,
      teacher_edits: 0,
      latest_generation_id: `g${i + 1}`,
    })),
    progress: { total: 2, generated: 2, active: 0, verified: 2 },
    usage: {
      call_count: 2,
      input_tokens: 200,
      output_tokens: 160,
      estimate_cny: 0.00252,
      unknown_usage: 0,
      budget_cny: 3,
    },
    jobs: [
      {
        id: "job",
        status: "paused",
        selection: { scope: "section", skipped: [], regenerate: false },
        counts: { succeeded: 2 },
      },
    ],
    duplicate_warnings: [],
    review_note: "",
  };
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.endsWith("/course-plans"))
      return [{ id: "plan", title: "确认目录", status: "confirmed" }] as never;
    if (path.endsWith("/curriculum/courses"))
      return [{ id: "course", title: "课程", published_id: null }] as never;
    if (path.endsWith("/body")) return (created ? clone(row) : null) as never;
    if (path.includes("/preview"))
      return {
        title: "整数类型",
        blocks: bundle.content.blocks.map((b) =>
          b.type === "check"
            ? {
                id: b.id,
                type: "check",
                activity_id: b.activity_id,
                mode: b.mode,
                prompt: b.prompt,
              }
            : b.type === "code"
              ? { ...b, execution_status: "not_run" }
              : b,
        ),
        citations: [],
        knowledge_ids: ["k1"],
        relation_refs: [],
        resource_links: [],
        resource_gaps: [],
        nodes: [],
      } as never;
    if (path.endsWith("/export")) return { version: "course-body.v1" } as never;
    return clone(item) as never;
  });
  vi.mocked(post).mockImplementation(async (path, payload) => {
    if (path.endsWith("/body")) {
      created = true;
      return clone(row) as never;
    }
    if (path.endsWith("/adopt")) {
      item = {
        ...item,
        revision: item.revision + 1,
        content: clone(bundle.content),
        coverage: clone(bundle.coverage),
        example_tests: clone(bundle.example_tests),
        code_checks: clone(bundle.code_checks),
        code_verified: true,
      };
      return clone(item) as never;
    }
    if (path.includes("/verify-code")) {
      item.code_verified = true;
      return clone(item) as never;
    }
    if (path.endsWith("/review")) {
      row = {
        ...row,
        status: "reviewed",
        revision: row.revision + 1,
        review_note: "test_mock reviewed",
      };
      item = {
        ...item,
        revision: 1,
        content: clone(bundle.content),
        coverage: clone(bundle.coverage),
        example_tests: clone(bundle.example_tests),
        code_checks: clone(bundle.code_checks),
        code_verified: true,
      };
      return clone(row) as never;
    }
    if (path.endsWith("/import-edition")) {
      return {
        edition: {
          id: "edition-1",
          course_id: "course",
          number: 1,
          revision: 0,
          status: "draft",
          origin: "course_body_import",
          base_id: null,
          source_body_id: "body",
          current: false,
          published_at: null,
        },
        body: {
          id: "body",
          plan_id: "plan",
          reviewed_at: "2026-11-03T00:00:00",
          review_note: "test_mock reviewed",
        },
        counts: {
          chapters: 1,
          sections: 2,
          knowledge: 1,
          blocks: 10,
          citations: 2,
          documents: ["test_mock.pdf"],
        },
        already_imported: false,
      } as never;
    }
    if (path.endsWith("/resume")) row.jobs[0].status = "completed";
    return clone(row) as never;
  });
  vi.mocked(put).mockImplementation(async (_path, payload) => {
    const p = payload as {
      content: BodyBundle["content"];
      example_tests: BodyBundle["example_tests"];
      coverage: BodyBundle["coverage"];
    };
    item = {
      ...item,
      content: clone(p.content),
      example_tests: clone(p.example_tests),
      coverage: clone(p.coverage),
      revision: item.revision + 1,
      teacher_edits: item.teacher_edits + 1,
    };
    return clone(item) as never;
  });
});

function mount(focused = true, onImported?: (editionId: string) => void) {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter
      initialEntries={[
        "/teacher/courses/course/curriculum?body_plan=plan" +
          (focused ? "&body_section=s1" : ""),
      ]}
    >
      <QueryClientProvider client={cache}>
        <BatchLessonWorkspace course="course" onImported={onImported} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

it("test_mock: creates a workspace from confirmed plan and queues selected/rest/chapter scopes", async () => {
  created = false;
  mount(false);
  fireEvent.click(
    await screen.findByRole("button", { name: "建立正文工作区" }),
  );
  await screen.findByLabelText("选择小节 整数类型");
  fireEvent.click(screen.getByLabelText("选择小节 整数类型"));
  fireEvent.click(screen.getByRole("button", { name: "生成所选小节（1）" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/course-bodies/body/jobs",
      expect.objectContaining({
        scope: "section",
        target_ids: ["s1"],
        regenerate: false,
      }),
    ),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "生成整门课程的剩余小节" }),
  );
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/course-bodies/body/jobs",
      expect.objectContaining({ scope: "course" }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "生成本章" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/course-bodies/body/jobs",
      expect.objectContaining({ scope: "chapter", target_ids: ["c1"] }),
    ),
  );
});

it("test_mock: explicit adoption, teacher editing, save and refresh restoration", async () => {
  const view = mount();
  await screen.findByLabelText("正文教师操作说明");
  fireEvent.change(screen.getByLabelText("正文教师操作说明"), {
    target: { value: "test_mock reviewed" },
  });
  fireEvent.click(screen.getByRole("button", { name: "明确采纳此节提案" }));
  await waitFor(() =>
    expect(screen.getByLabelText("2-body")).not.toBeDisabled(),
  );
  fireEvent.change(screen.getByLabelText("2-body"), {
    target: { value: "教师保存后的讲解" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存教师正文" }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      "/teacher/course-bodies/body/sections/s1",
      expect.objectContaining({ revision: 1 }),
    ),
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "保存教师正文" })).toBeDisabled(),
  );
  view.unmount();
  mount();
  expect(await screen.findByLabelText("2-body")).toHaveValue(
    "教师保存后的讲解",
  );
});

it("test_mock: removes optional code and its tests, preserves knowledge coverage, and adds a free lecture", async () => {
  item = {
    ...item, revision: 1, content: clone(bundle.content), coverage: bundle.coverage,
    example_tests: bundle.example_tests, code_checks: bundle.code_checks,
  };
  mount();
  await screen.findByLabelText("2-body");
  // The grounded explanation cannot be removed while knowledge points refer to it.
  expect(screen.getAllByRole("button", { name: "移除这段" })[1]).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "移除这段及其示例用例" }));
  expect(screen.queryByLabelText("3-code")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "添加自由讲义段落" }));
  const added = screen.getAllByPlaceholderText("直接编写讲义，支持 Markdown 标题、列表和强调。").at(-1)!;
  fireEvent.change(added, { target: { value: "## 教师总结\n\n自由讲义内容。" } });
  fireEvent.change(screen.getByLabelText("正文教师操作说明"), { target: { value: "改为概念讲义" } });
  fireEvent.click(screen.getByRole("button", { name: "保存教师正文" }));
  await waitFor(() => expect(put).toHaveBeenCalledOnce());
  const payload = vi.mocked(put).mock.calls[0][1] as BodyBundle;
  expect(payload.example_tests).toEqual([]);
  expect(payload.content.blocks.some(b => b.type === "code")).toBe(false);
  expect(payload.content.blocks.some(b => b.type === "explanation" && b.body.origin === "teacher")).toBe(true);
  expect(payload.coverage).toEqual(bundle.coverage);
  expect(post).not.toHaveBeenCalled();
});

it("test_mock: regeneration is an independent proposal and dirty edits block it", async () => {
  item = {
    ...item,
    revision: 1,
    content: clone(bundle.content),
    coverage: bundle.coverage,
    example_tests: bundle.example_tests,
    code_checks: bundle.code_checks,
  };
  mount();
  await screen.findByLabelText("2-body");
  fireEvent.change(screen.getByLabelText("2-body"), {
    target: { value: "未保存的教师修改" },
  });
  expect(
    screen.getByRole("button", { name: "重新生成独立提案" }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText("正文教师操作说明"), {
    target: { value: "test_mock save before regeneration" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存教师正文" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "保存教师正文" })).toBeDisabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "重新生成独立提案" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/course-bodies/body/jobs",
      expect.objectContaining({
        scope: "section",
        target_ids: ["s1"],
        regenerate: true,
      }),
    ),
  );
  expect(screen.getByLabelText("2-body")).toHaveValue("未保存的教师修改");
  expect(post).not.toHaveBeenCalledWith(
    expect.stringContaining("/adopt"),
    expect.anything(),
  );
});

it("test_mock: conflict retains local edits and explicit adoption clears error", async () => {
  item = {
    ...item,
    revision: 1,
    content: clone(bundle.content),
    coverage: bundle.coverage,
    example_tests: bundle.example_tests,
    code_checks: bundle.code_checks,
  };
  mount();
  await screen.findByLabelText("2-body");
  fireEvent.change(screen.getByLabelText("正文教师操作说明"), {
    target: { value: "test_mock save" },
  });
  fireEvent.change(screen.getByLabelText("2-body"), {
    target: { value: "本地讲解" },
  });
  vi.mocked(put).mockRejectedValueOnce(new ApiError("正文修订冲突", 409));
  fireEvent.click(screen.getByRole("button", { name: "保存教师正文" }));
  await screen.findByText("正文修订冲突");
  item.revision = 2;
  item.content!.blocks[1] = {
    id: "b2",
    type: "explanation",
    body: { text: "服务器讲解", origin: "teacher", citation_ids: [], note: "" },
  };
  fireEvent.click(screen.getByRole("button", { name: "核对小节服务器版本" }));
  await screen.findByRole("button", {
    name: "明确采用服务器正文并替换本地编辑",
  });
  expect(screen.getByLabelText("2-body")).toHaveValue("本地讲解");
  fireEvent.click(
    screen.getByRole("button", { name: "明确采用服务器正文并替换本地编辑" }),
  );
  expect(screen.getByLabelText("2-body")).toHaveValue("服务器讲解");
  expect(screen.queryByText("正文修订冲突")).not.toBeInTheDocument();
});

it("test_mock: preview uses server projection and code-only validation does not regenerate", async () => {
  mount();
  await screen.findByRole("button", { name: "学生视角预览" });
  fireEvent.click(screen.getByRole("button", { name: "学生视角预览" }));
  await screen.findByText("test_mock 学生问题");
  expect(api).toHaveBeenCalledWith(
    "/teacher/course-bodies/body/sections/s1/preview?generation_id=g1",
  );
  // Teacher notes remain in the teacher editor, never the student's rendered projection.
  const preview = screen
    .getByRole("heading", { name: "学生视角预览 · 未发布" })
    .closest("section")!;
  expect(preview.textContent).not.toContain("SECRET_TEACHER_NOTES");
  expect(preview.textContent).toContain("服务器已保存正文或提案的安全预览");
  expect(preview.textContent).not.toContain("本地未保存草稿预览");
  fireEvent.click(screen.getByRole("button", { name: "仅重验代码（Judge0）" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/course-bodies/body/sections/s1/verify-code?generation_id=g1",
      expect.anything(),
    ),
  );
  expect(post).not.toHaveBeenCalledWith(
    expect.stringContaining("/jobs"),
    expect.anything(),
  );
});

it("test_mock: resumes jobs and reviews empty sections explicitly without replacing saved bodies", async () => {
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "继续任务" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/course-bodies/body/jobs/job/resume",
      expect.objectContaining({ revision: 3 }),
    ),
  );
  fireEvent.change(screen.getByLabelText("正文统一审核说明"), {
    target: { value: "test_mock all checked" },
  });
  fireEvent.click(
    screen.getByLabelText(
      "明确采纳空白小节的最新成功提案（保留已有活动正文和教师修改）",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "统一审核全部正文" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/course-bodies/body/review",
      expect.objectContaining({ adopt_unedited: true }),
    ),
  );
  await screen.findByRole("button", { name: "导出已审核整课正文" });
  await waitFor(() =>
    expect(screen.getByLabelText("2-body")).toHaveValue("test_mock 原有讲解"),
  );
  expect(screen.getByLabelText("2-body")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "导出已审核整课正文" }));
  await waitFor(() => expect(downloadBlob).toHaveBeenCalled());
});

it("test_mock: reviewed body imports a draft edition and opens release workspace", async () => {
  const onImported = vi.fn();
  mount(true, onImported);
  await screen.findByLabelText("正文统一审核说明");
  fireEvent.change(screen.getByLabelText("正文统一审核说明"), {
    target: { value: "test_mock all checked" },
  });
  fireEvent.click(
    screen.getByLabelText(
      "明确采纳空白小节的最新成功提案（保留已有活动正文和教师修改）",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "统一审核全部正文" }));
  const importButton = await screen.findByRole("button", {
    name: "导入为正式课程版本",
  });
  fireEvent.click(importButton);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/course-bodies/body/import-edition",
      expect.objectContaining({
        expected_edition_id: null,
        reason: "test_mock all checked",
      }),
    ),
  );
  await screen.findByText("已创建第 1 版草稿。");
  expect(
    screen.getByText(/1 章 · 2 节 · 1 知识点 · 10 内容块 · 2 条引用/),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "进入课程版本审核与发布" }),
  );
  expect(onImported).toHaveBeenCalledWith("edition-1");
});
