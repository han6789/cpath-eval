import { beforeEach, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, post, put, downloadBlob, ApiError } from "../api";
import CoursePlanningWorkspace from "../pages/teacher/CoursePlanningWorkspace";
import type { CoursePlan } from "../pages/teacher/coursePlanTypes";

// test_mock: HTTP/LLM replaced; these tests do not validate a real model's teaching quality.
vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    api: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    downloadBlob: vi.fn(),
  };
});
let row: CoursePlan;
beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  row = {
    id: "plan",
    analysis_id: "reviewed",
    course_id: "course",
    status: "draft",
    revision: 2,
    parent_plan_id: null,
    teacher_edits: 0,
    model: "test_mock",
    error_code: "",
    confirmed_at: null,
    confirmation_note: "",
    outline: {
      version: "course-outline.v1",
      title: "C语言课程",
      objectives: ["编写基本C程序"],
      unassigned: [],
      chapters: [
        {
          id: "c1",
          title: "语言基础",
          rationale: "基础概念",
          sections: [
            {
              id: "s1",
              title: "变量",
              objectives: ["声明变量"],
              knowledge_ids: ["k1"],
            },
            {
              id: "s2",
              title: "输入",
              objectives: ["完成输入"],
              knowledge_ids: ["k2"],
            },
          ],
        },
        {
          id: "c2",
          title: "函数",
          rationale: "组织程序",
          sections: [
            {
              id: "s3",
              title: "函数调用",
              objectives: ["调用函数"],
              knowledge_ids: ["k3"],
            },
          ],
        },
      ],
    },
    knowledge: ["变量", "输入", "函数"].map((name, i) => ({
      id: `k${i + 1}`,
      kind: "KnowledgePoint",
      name,
      description: name + "说明",
      parent_id: null,
      status: "approved",
      base_matches: [],
      teacher_note: "",
      merge_target_id: null,
      sources: [
        {
          reference_id: "doc",
          revision: "hash",
          chunk_id: "chunk",
          page: i + 1,
          locator: `第${i + 1}页`,
          quote: "Exact source evidence",
          filename: "Essential_C.pdf",
        },
      ],
    })),
    relations: [
      {
        id: "rel",
        source_id: "k1",
        target_id: "k2",
        kind: "SIMILAR_TO",
        reason: "普通关联不施加依赖",
        status: "approved",
        sources: [],
      },
    ],
    diagnostics: {
      errors: [],
      warnings: [],
      total_knowledge: 3,
      assigned_knowledge: 3,
      unassigned_knowledge: 0,
      coverage: 1,
      chapter_count: 2,
      section_count: 3,
    },
    usage: {
      budget_cny: 3,
      cumulative_estimate_cny: 0.04,
      call_count: 1,
      calls: [],
    },
  };
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.includes("/book-analyses"))
      return [
        {
          id: "reviewed",
          status: "reviewed",
          documents: [{ filename: "Essential_C.pdf" }],
          node_counts: { KnowledgePoint: 3 },
          relation_count: 1,
        },
      ] as never;
    if (path.includes("/chunks/"))
      return {
        filename: "Essential_C.pdf",
        locator: "第1页",
        content: "Exact source evidence. Full original text.",
      } as never;
    if (path.endsWith("/export"))
      return { version: "course-plan.v1", outline: row.outline } as never;
    if (path.endsWith("/course-plans"))
      return [
        {
          id: row.id,
          title: row.outline?.title,
          status: row.status,
          analysis_id: row.analysis_id,
        },
      ] as never;
    return structuredClone(row) as never;
  });
  vi.mocked(put).mockImplementation(async (_path, body) => {
    const data = body as { outline: CoursePlan["outline"] };
    row = {
      ...row,
      outline: structuredClone(data.outline),
      revision: row.revision + 1,
      teacher_edits: row.teacher_edits + 1,
    };
    return structuredClone(row) as never;
  });
  vi.mocked(post).mockImplementation(async (path) => {
    if (path.endsWith("/confirm"))
      row = {
        ...row,
        status: "confirmed",
        revision: row.revision + 1,
        confirmation_note: "教师确认",
      };
    else
      row = {
        ...row,
        id: "new-plan",
        parent_plan_id: "plan",
        status: "queued",
        outline: null,
      };
    return structuredClone(row) as never;
  });
});
function mount(plan = true) {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter
      initialEntries={[
        "/teacher/courses/course/curriculum" + (plan ? "?plan=plan" : ""),
      ]}
    >
      <QueryClientProvider client={cache}>
        <CoursePlanningWorkspace course="course" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

it("test_mock: reads the reviewed workspace directly without extraction", async () => {
  mount(false);
  await screen.findByRole("option", { name: /3个知识点/ });
  fireEvent.change(screen.getByLabelText("规划模型"), {
    target: { value: "test_mock" },
  });
  fireEvent.click(screen.getByRole("button", { name: "生成课程目录" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/book-analyses/reviewed/course-plans",
      expect.objectContaining({ model: "test_mock" }),
    ),
  );
  expect(post).not.toHaveBeenCalledWith(
    expect.stringMatching(/extract|materials/),
    expect.anything(),
  );
});

it("test_mock: restores unsaved outline only after explicit confirmation", async () => {
  const view = mount();
  fireEvent.change(await screen.findByLabelText("小节标题"), { target: { value: "未保存目录标题" } });
  view.unmount();
  mount();
  await screen.findByRole("button", { name: "恢复本地目录" });
  expect(screen.getByLabelText("小节标题")).not.toHaveValue("未保存目录标题");
  fireEvent.click(screen.getByRole("button", { name: "恢复本地目录" }));
  expect(screen.getByLabelText("小节标题")).toHaveValue("未保存目录标题");
  expect(put).not.toHaveBeenCalled();
});

it("test_mock: an old local outline cannot override a newer server revision", async () => {
  const view = mount();
  fireEvent.change(await screen.findByLabelText("小节标题"), { target: { value: "旧目录标题" } });
  view.unmount();
  row.revision += 1;
  mount();
  expect(await screen.findByRole("button", { name: "恢复本地目录" })).toBeDisabled();
  expect(screen.getByLabelText("小节标题")).not.toHaveValue("旧目录标题");
  expect(put).not.toHaveBeenCalled();
});

it("test_mock: edits, saves, and reloads a persisted outline", async () => {
  const view = mount();
  await screen.findByLabelText("规划课程名称");
  fireEvent.change(screen.getByLabelText("小节标题"), {
    target: { value: "教师的变量课" },
  });
  fireEvent.change(screen.getByLabelText("小节学习目标"), {
    target: { value: "声明变量\n解释作用域" },
  });
  expect(
    screen.getByRole("button", { name: "重新生成独立提案" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "保存目录" }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      "/teacher/course-plans/plan",
      expect.objectContaining({ revision: 2 }),
    ),
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "保存目录" })).toBeDisabled(),
  );
  view.unmount();
  mount();
  expect(await screen.findByLabelText("小节标题")).toHaveValue("教师的变量课");
  expect(screen.getByLabelText("小节学习目标")).toHaveValue(
    "声明变量\n解释作用域",
  );
});

it("test_mock: conflict preserves edits until the teacher explicitly adopts the server", async () => {
  mount();
  await screen.findByLabelText("小节标题");
  fireEvent.change(screen.getByLabelText("小节标题"), {
    target: { value: "本地未保存" },
  });
  vi.mocked(put).mockRejectedValueOnce(new ApiError("规划修订已变化", 409));
  fireEvent.click(screen.getByRole("button", { name: "保存目录" }));
  await screen.findByText("规划修订已变化");
  row.revision = 3;
  row.outline!.chapters[0].sections[0].title = "服务器目录";
  fireEvent.click(screen.getByRole("button", { name: "核对服务器版本" }));
  await screen.findByRole("button", { name: "采用服务器版本并替换本地编辑" });
  expect(screen.getByLabelText("小节标题")).toHaveValue("本地未保存");
  fireEvent.click(
    screen.getByRole("button", { name: "采用服务器版本并替换本地编辑" }),
  );
  expect(screen.getByLabelText("小节标题")).toHaveValue("服务器目录");
  expect(screen.queryByText("规划修订已变化")).not.toBeInTheDocument();
});

it("test_mock: splits and merges chapters, reorders lessons and moves knowledge", async () => {
  mount();
  await screen.findByLabelText("小节标题");
  const nav = screen.getByRole("navigation", { name: "可编辑课程目录" });
  fireEvent.click(within(nav).getByRole("button", { name: /1.2 输入/ }));
  fireEvent.click(screen.getByRole("button", { name: "从本节起拆为新章" }));
  expect(screen.getByLabelText("章节标题")).toHaveValue("拆分章节 · 输入");
  fireEvent.click(
    within(nav).getAllByRole("button", { name: "合并下一章" })[0],
  );
  expect(screen.getByLabelText("章节标题")).toHaveValue("语言基础");
  fireEvent.click(screen.getByRole("button", { name: "上移小节" }));
  fireEvent.change(screen.getAllByLabelText("移动知识 输入")[0], {
    target: { value: "s3" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存目录" }));
  await waitFor(() => expect(put).toHaveBeenCalled());
  const body = vi.mocked(put).mock.calls[0][1] as {
    outline: CoursePlan["outline"];
  };
  expect(body.outline!.chapters[0].sections[0].id).toBe("s2");
  expect(body.outline!.chapters[1].sections[0].knowledge_ids).toContain("k2");
});

it("test_mock: sources open real chunk API and distinguish relatedness", async () => {
  mount();
  await screen.findByLabelText("小节标题");
  fireEvent.click(screen.getAllByRole("button", { name: "预览原文" })[0]);
  await screen.findByText("Exact source evidence. Full original text.");
  expect(api).toHaveBeenCalledWith("/teacher/course-plans/plan/chunks/chunk");
  expect(screen.getByText(/只使用已审核必要先修/)).toBeInTheDocument();
  expect(screen.getByText("普通关联", { exact: true })).toBeInTheDocument();
});

it("test_mock: regeneration creates a child and confirmation exports a frozen input", async () => {
  const view = mount();
  await screen.findByLabelText("小节标题");
  fireEvent.click(screen.getByRole("button", { name: "重新生成独立提案" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/book-analyses/reviewed/course-plans",
      expect.objectContaining({ parent_plan_id: "plan", parent_revision: 2 }),
    ),
  );
  view.unmount();
  row = {
    ...row,
    id: "plan",
    status: "confirmed",
    outline: {
      version: "course-outline.v1",
      title: "已确认",
      objectives: ["学习C"],
      chapters: [],
      unassigned: [],
    },
  };
  mount();
  expect(await screen.findByLabelText("规划课程名称")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "导出已确认课程规划" }));
  await waitFor(() => expect(downloadBlob).toHaveBeenCalled());
});
