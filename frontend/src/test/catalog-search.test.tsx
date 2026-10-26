import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import KnowledgePicker, {
  type KnowledgeSelection,
} from "../components/KnowledgePicker";
import ProblemPicker, {
  type ProblemSelection,
} from "../components/ProblemPicker";
import { api } from "../api";

vi.mock("../api", () => ({
  api: vi.fn(),
  statusLabel: {
    queued: "排队中",
    judging: "评测中",
    accepted: "全部通过",
    wrong_answer: "答案未通过",
    compile_error: "编译错误",
    runtime_error: "运行异常",
    service_error: "服务异常",
  },
}));

const knowledgeAll = Array.from({ length: 21 }, (_, i) => ({
  id: `k-${i + 1}`,
  name: i === 0 || i === 1 ? "while 循环" : `知识点 ${i + 1}`,
  description_excerpt:
    i === 0 ? "循环控制语句讲解" : i === 1 ? "数组遍历场景" : "",
  course_id: "c1",
  chapter_id: i === 0 ? "ch1" : i === 1 ? "ch2" : null,
  chapter_name: i === 0 ? "第1章 循环结构" : i === 1 ? "第2章 数组" : null,
  section_id: i === 0 ? "s1" : null,
  section_name: i === 0 ? "1.2 while 语句" : null,
  persisted: true,
  is_demo: i === 2,
}));

const problemAll = [
  {
    id: "p-1",
    course_id: "c1",
    title: "累加到N",
    difficulty: 2,
    is_demo: false,
    description_excerpt: "for 循环求和",
    knowledge_ids: ["k-1"],
    knowledge_tags: [{ id: "k-1", name: "while 循环" }],
    publication_scope: "published" as const,
    authoring_verification: "passed_at_publish" as const,
  },
  {
    id: "p-2",
    course_id: "c1",
    title: "数组逆置",
    difficulty: 3,
    is_demo: false,
    description_excerpt: "",
    knowledge_ids: ["k-2"],
    knowledge_tags: [{ id: "k-2", name: "数组" }],
    publication_scope: "published" as const,
    authoring_verification: "legacy_unverified" as const,
    latest_submission_id: "sub-9",
    latest_status: "wrong_answer",
    has_accepted: false,
  },
  {
    id: "p-3",
    course_id: "c1",
    title: "判断回文",
    difficulty: 3,
    is_demo: false,
    description_excerpt: "",
    knowledge_ids: [],
    knowledge_tags: [],
    publication_scope: "published" as const,
    authoring_verification: "passed_at_publish" as const,
    has_accepted: true,
  },
  {
    id: "p-4",
    course_id: "c1",
    title: "演示题：输出Hello",
    difficulty: 1,
    is_demo: true,
    description_excerpt: "",
    knowledge_ids: [],
    knowledge_tags: [],
    publication_scope: "legacy_compatibility" as const,
    authoring_verification: "legacy_unverified" as const,
  },
];

const structures = {
  c1: {
    nodes: [
      { id: "ch1", kind: "Chapter", name: "第1章 循环结构", parent_id: null, position: 0 },
      { id: "ch2", kind: "Chapter", name: "第2章 数组", parent_id: null, position: 1 },
      { id: "s1", kind: "Section", name: "1.2 while 语句", parent_id: "ch1", position: 0 },
    ],
  },
  c2: {
    nodes: [
      { id: "ch9", kind: "Chapter", name: "课程二章节", parent_id: null, position: 0 },
    ],
  },
};

const knowledgeCalls: URLSearchParams[] = [];
const problemCalls: URLSearchParams[] = [];
let knowledgeError: Error | null = null;
let problemError: Error | null = null;

function paged(items: unknown[], params: URLSearchParams) {
  const page = Number(params.get("page") ?? 1);
  const pageSize = Number(params.get("page_size") ?? 20);
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    total: items.length,
    page,
    page_size: pageSize,
    scope: {
      course_id: params.get("course_id"),
      edition_id: null,
      edition_revision: null,
    },
  };
}

function installMock() {
  vi.mocked(api).mockImplementation(async (path) => {
    const [p, qs] = (path as string).split("?");
    const params = new URLSearchParams(qs ?? "");
    if (p === "/knowledge") {
      knowledgeCalls.push(params);
      if (knowledgeError) throw knowledgeError;
      if (params.get("ids")) {
        const ids = params.getAll("ids");
        return paged(knowledgeAll.filter((i) => ids.includes(i.id)), params);
      }
      let items = knowledgeAll;
      const q = params.get("q");
      if (q)
        items = items.filter(
          (i) =>
            i.name.includes(q) || i.description_excerpt.includes(q) || i.id.includes(q),
        );
      const chapter = params.get("chapter_id");
      if (chapter) items = items.filter((i) => i.chapter_id === chapter);
      const section = params.get("section_id");
      if (section) items = items.filter((i) => i.section_id === section);
      return paged(items, params);
    }
    if (p === "/problems") {
      problemCalls.push(params);
      if (problemError) throw problemError;
      if (params.get("ids")) {
        const ids = params.getAll("ids");
        return paged(problemAll.filter((i) => ids.includes(i.id)), params);
      }
      let items = problemAll;
      const q = params.get("q");
      if (q) items = items.filter((i) => i.title.includes(q) || i.id.includes(q));
      const difficulty = params.get("difficulty");
      if (difficulty) items = items.filter((i) => i.difficulty === Number(difficulty));
      return paged(items, params);
    }
    if (p === "/courses/c1/structure") return structures.c1 as never;
    if (p === "/courses/c2/structure") return structures.c2 as never;
    throw new Error(`Unexpected request: ${path}`);
  });
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  knowledgeCalls.length = 0;
  problemCalls.length = 0;
  knowledgeError = null;
  problemError = null;
  installMock();
});

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function KnowledgeHarness({
  courses,
  initialCourseId = "",
  initialSelection = [],
}: {
  courses: { id: string; title: string }[];
  initialCourseId?: string;
  initialSelection?: KnowledgeSelection[];
}) {
  const [selection, setSelection] = useState(initialSelection);
  return (
    <QueryClientProvider client={makeClient()}>
      <KnowledgePicker
        courses={courses}
        initialCourseId={initialCourseId}
        selection={selection}
        onChange={setSelection}
      />
    </QueryClientProvider>
  );
}

function ProblemHarness({
  courses,
  initialCourseId = "",
  role = "teacher",
  showSectionFilter = false,
  initialSelection = [],
}: {
  courses: { id: string; title: string }[];
  initialCourseId?: string;
  role?: "teacher" | "student";
  showSectionFilter?: boolean;
  initialSelection?: ProblemSelection[];
}) {
  const [selection, setSelection] = useState(initialSelection);
  return (
    <QueryClientProvider client={makeClient()}>
      <ProblemPicker
        role={role}
        courses={courses}
        initialCourseId={initialCourseId}
        showSectionFilter={showSectionFilter}
        selection={selection}
        onChange={setSelection}
      />
    </QueryClientProvider>
  );
}

const oneCourse = [{ id: "c1", title: "C 语言程序设计" }];
const twoCourses = [
  { id: "c1", title: "C 语言程序设计" },
  { id: "c2", title: "课程二" },
];

it("test_mock：带名称的已选项也按课程草稿回读，内嵌知识筛选沿用同一 revision", async () => {
  render(<QueryClientProvider client={makeClient()}>
    <ProblemPicker courses={oneCourse} initialCourseId="c1"
      outline={{ chapters: [], sections: [] }} draftScope={{ edition_id: "draft-2", expected_revision: 8 }}
      selection={[{ id: "p-1", title: "旧名称" }]} onChange={() => undefined} />
  </QueryClientProvider>);
  await waitFor(() => expect(problemCalls.some(p => p.getAll("ids").includes("p-1") &&
    p.get("course_id") === "c1" && p.get("edition_id") === "draft-2" && p.get("expected_revision") === "8")).toBe(true));
  await userEvent.click(screen.getByText("按知识点筛选"));
  await waitFor(() => expect(knowledgeCalls.some(p => p.get("edition_id") === "draft-2" && p.get("expected_revision") === "8")).toBe(true));
});

it("test_mock：历史课程超过100个已选项分批回读，不把末项误标失效", async () => {
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => {
    const params = new URL(path, "http://test_mock").searchParams;
    if (path.startsWith("/knowledge?") && params.has("ids")) {
      knowledgeCalls.push(params);
      return paged(params.getAll("ids").map(id => ({ ...knowledgeAll[0], id, name: id })), params) as never;
    }
    return original(path, options);
  });
  render(<KnowledgeHarness courses={oneCourse}
    initialSelection={Array.from({length: 101}, (_, i) => ({ id: `selected-${i}` }))} />);
  const tags = screen.getByLabelText("已选知识点");
  expect(await within(tags).findByText("selected-100", {selector: "span"})).toBeVisible();
  expect(knowledgeCalls.filter(p => p.has("ids")).map(p => p.getAll("ids").length)).toEqual([100, 1]);
  expect(within(tags).queryByText("已失效/无权限")).not.toBeInTheDocument();
});

it("test_mock：已选草稿知识回读携带版本，失败保持未确认并保留人工移除", async () => {
  knowledgeError = new Error("课程草稿版本已变化，请刷新");
  const changed = vi.fn();
  render(<QueryClientProvider client={makeClient()}>
    <KnowledgePicker courses={oneCourse} initialCourseId="c1" outline={{ chapters: [], sections: [] }}
      draftScope={{ edition_id: "draft-2", expected_revision: 8 }}
      selection={[{ id: "k-1", name: "曾经可见" }]} onChange={changed} />
  </QueryClientProvider>);
  await waitFor(() => expect(knowledgeCalls.some(p => p.getAll("ids").includes("k-1") && p.get("edition_id") === "draft-2")).toBe(true));
  expect(screen.queryByText("已失效/无权限")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "移除知识点 k-1" }));
  expect(changed).toHaveBeenCalledWith([]);
});

describe("KnowledgePicker", () => {
  it("未选择课程时不发请求并提示先选课程", () => {
    render(<KnowledgeHarness courses={twoCourses} />);
    expect(
      screen.getByText("请先选择课程，再搜索知识点。"),
    ).toBeInTheDocument();
    expect(knowledgeCalls).toHaveLength(0);
  });

  it("同名知识点用章节/小节与描述区分", async () => {
    render(<KnowledgeHarness courses={oneCourse} />);
    expect(await screen.findByText("第1章 循环结构 / 1.2 while 语句")).toBeInTheDocument();
    expect(screen.getAllByText("第2章 数组").length).toBeGreaterThan(0);
    expect(screen.getByText("循环控制语句讲解")).toBeInTheDocument();
    expect(screen.getByText("数组遍历场景")).toBeInTheDocument();
  });

  it("关键词防抖后按 q 搜索，改变关键词回第 1 页", async () => {
    const user = userEvent.setup();
    render(<KnowledgeHarness courses={oneCourse} />);
    expect(await screen.findByText("知识点 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("知识点 21")).toBeInTheDocument();
    await user.type(screen.getByLabelText("搜索知识点（名称、ID、描述）"), "while");
    await waitFor(
      () =>
        expect(
          knowledgeCalls.some((p) => p.get("q") === "while" && p.get("page") === "1"),
        ).toBe(true),
      { timeout: 3000 },
    );
  });

  it("课程筛选传递 course_id，切换课程回第 1 页", async () => {
    const user = userEvent.setup();
    render(<KnowledgeHarness courses={twoCourses} initialCourseId="c1" />);
    expect(await screen.findByText("知识点 3")).toBeInTheDocument();
    expect(knowledgeCalls.every((p) => p.get("course_id") === "c1")).toBe(true);
    await user.click(screen.getByRole("button", { name: "下一页" }));
    await screen.findByText("知识点 21");
    await user.selectOptions(screen.getByLabelText("选择课程"), "c2");
    await waitFor(() =>
      expect(
        knowledgeCalls.some((p) => p.get("course_id") === "c2" && p.get("page") === "1"),
      ).toBe(true),
    );
  });

  it("章节与小节筛选按参数传递", async () => {
    const user = userEvent.setup();
    render(<KnowledgeHarness courses={oneCourse} />);
    await screen.findByText("知识点 3");
    const chapterSelect = screen.getByLabelText("按章节筛选");
    await waitFor(() => expect(chapterSelect).toBeEnabled());
    await user.selectOptions(chapterSelect, "ch1");
    await waitFor(() =>
      expect(knowledgeCalls.some((p) => p.get("chapter_id") === "ch1")).toBe(true),
    );
    const sectionSelect = screen.getByLabelText("按小节筛选");
    await waitFor(() => expect(sectionSelect).toBeEnabled());
    await user.selectOptions(sectionSelect, "s1");
    await waitFor(() =>
      expect(
        knowledgeCalls.some((p) => p.get("chapter_id") === "ch1" && p.get("section_id") === "s1"),
      ).toBe(true),
    );
  });

  it("多选、已选标签与逐项移除", async () => {
    const user = userEvent.setup();
    render(<KnowledgeHarness courses={oneCourse} />);
    const selects = await screen.findAllByRole("button", {
      name: "选择知识点 while 循环",
    });
    await user.click(selects[0]);
    await user.click(selects[1]);
    const tags = await screen.findByLabelText("已选知识点");
    expect(within(tags).getAllByRole("listitem")).toHaveLength(2);
    expect(within(tags).getAllByText("while 循环")).toHaveLength(2);
    expect(within(tags).getByText("第1章 循环结构 / 1.2 while 语句")).toBeInTheDocument();
    const removeButtons = within(tags).getAllByRole("button", {
      name: "移除知识点 while 循环",
    });
    await user.click(removeButtons[1]);
    expect(within(tags).getAllByRole("listitem")).toHaveLength(1);
  });

  it("已选 ID 回读：有效补全名称，失效显示已失效/无权限", async () => {
    render(
      <KnowledgeHarness
        courses={oneCourse}
        initialSelection={[{ id: "k-1" }, { id: "k-gone" }]}
      />,
    );
    await waitFor(() =>
      expect(
        knowledgeCalls.some((p) => p.getAll("ids").join(",") === "k-1,k-gone"),
      ).toBe(true),
    );
    const tags = await screen.findByLabelText("已选知识点");
    expect(await within(tags).findByText("while 循环")).toBeInTheDocument();
    expect(within(tags).getByText("已失效/无权限")).toBeInTheDocument();
    expect(within(tags).getByText("k-gone")).toBeInTheDocument();
  });

  it("空结果有明确状态", async () => {
    const user = userEvent.setup();
    render(<KnowledgeHarness courses={oneCourse} />);
    await screen.findByText("知识点 3");
    await user.type(screen.getByLabelText("搜索知识点（名称、ID、描述）"), "不存在");
    expect(
      await screen.findByText("没有匹配的知识点，请调整关键词或筛选条件。"),
    ).toBeInTheDocument();
  });

  it("加载中有状态提示", async () => {
    let resolveList: (value: unknown) => void = () => {};
    vi.mocked(api).mockImplementation(async (path) => {
      if ((path as string).startsWith("/knowledge?"))
        return new Promise((resolve) => {
          resolveList = resolve;
        }) as never;
      if (path === "/courses/c1/structure") return structures.c1 as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<KnowledgeHarness courses={oneCourse} />);
    expect(await screen.findByText("正在搜索知识点…")).toBeInTheDocument();
    resolveList(paged(knowledgeAll, new URLSearchParams("page=1")));
    expect(await screen.findByText("知识点 3")).toBeInTheDocument();
  });

  it("请求失败显示错误并可重试", async () => {
    const user = userEvent.setup();
    knowledgeError = new Error("搜索服务暂不可用");
    render(<KnowledgeHarness courses={oneCourse} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("搜索服务暂不可用");
    knowledgeError = null;
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("知识点 3")).toBeInTheDocument();
  });
});

describe("ProblemPicker", () => {
  it("展示标题、难度、知识标签与教师可见的发布/验证状态", async () => {
    render(<ProblemHarness courses={oneCourse} initialCourseId="c1" />);
    expect(await screen.findByText("累加到N")).toBeInTheDocument();
    expect(screen.getByText("难度 2/5")).toBeInTheDocument();
    expect(screen.getAllByText("已发布 · 发布前已验证").length).toBe(2);
    expect(screen.getAllByText("历史题未验证", { exact: false }).length).toBe(2);
    expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
  });

  it("难度筛选按 difficulty 传递", async () => {
    const user = userEvent.setup();
    render(<ProblemHarness courses={oneCourse} initialCourseId="c1" />);
    await screen.findByText("累加到N");
    await user.selectOptions(screen.getByLabelText("按难度筛选"), "2");
    await waitFor(() =>
      expect(problemCalls.some((p) => p.get("difficulty") === "2")).toBe(true),
    );
    expect(screen.getByText("累加到N")).toBeInTheDocument();
    expect(screen.queryByText("数组逆置")).not.toBeInTheDocument();
  });

  it("关键词搜索与空结果状态", async () => {
    const user = userEvent.setup();
    render(<ProblemHarness courses={oneCourse} initialCourseId="c1" />);
    await screen.findByText("累加到N");
    await user.type(screen.getByLabelText("搜索题目（标题、ID、题面、知识点）"), "回文");
    expect(await screen.findByText("判断回文")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("搜索题目（标题、ID、题面、知识点）"));
    await user.type(screen.getByLabelText("搜索题目（标题、ID、题面、知识点）"), "不存在");
    expect(
      await screen.findByText("没有匹配的题目，请调整关键词或筛选条件。"),
    ).toBeInTheDocument();
  });

  it("请求失败显示错误并可重试", async () => {
    const user = userEvent.setup();
    problemError = new Error("题库搜索失败");
    render(<ProblemHarness courses={oneCourse} initialCourseId="c1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("题库搜索失败");
    problemError = null;
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("累加到N")).toBeInTheDocument();
  });

  it("学生视角显示系统真实完成状态", async () => {
    render(<ProblemHarness courses={oneCourse} initialCourseId="c1" role="student" />);
    expect(await screen.findByText("已通过（历史正式评测）")).toBeInTheDocument();
    expect(screen.getByText("最近评测：答案未通过")).toBeInTheDocument();
    expect(screen.getAllByText("暂无评测记录").length).toBe(2);
    expect(screen.queryByText(/发布前已验证/)).not.toBeInTheDocument();
  });

  it("选择与取消关联题目，已选 ID 回读标题", async () => {
    const user = userEvent.setup();
    render(
      <ProblemHarness courses={oneCourse} initialCourseId="c1" initialSelection={[{ id: "p-1" }]} />,
    );
    const tags = await screen.findByLabelText("已选题目");
    expect(await within(tags).findByText("累加到N")).toBeInTheDocument();
    await user.click(
      within(tags).getByRole("button", { name: "移除题目 累加到N" }),
    );
    expect(within(tags).queryByRole("listitem")).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "选择题目 累加到N" }));
    expect(
      await screen.findByRole("button", { name: "取消关联题目 累加到N" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "取消关联题目 累加到N" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "取消关联题目 累加到N" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("小节筛选仅在启用时可用并按 section_id 传递", async () => {
    const user = userEvent.setup();
    render(
      <ProblemHarness courses={oneCourse} initialCourseId="c1" showSectionFilter />,
    );
    await screen.findByText("累加到N");
    const sectionSelect = screen.getByLabelText("按小节筛选");
    await waitFor(() => expect(sectionSelect).toBeEnabled());
    await user.selectOptions(sectionSelect, "s1");
    await waitFor(() =>
      expect(problemCalls.some((p) => p.get("section_id") === "s1")).toBe(true),
    );
  });

  it("小节筛选未启用时不可用", async () => {
    render(<ProblemHarness courses={oneCourse} initialCourseId="c1" />);
    await screen.findByText("累加到N");
    expect(screen.getByLabelText("按小节筛选")).toBeDisabled();
    expect(problemCalls.every((p) => !p.get("section_id"))).toBe(true);
  });

  it("通过内嵌知识点选择器按 knowledge_ids 筛选", async () => {
    const user = userEvent.setup();
    render(<ProblemHarness courses={oneCourse} initialCourseId="c1" />);
    await screen.findByText("累加到N");
    await user.click(screen.getByText("按知识点筛选"));
    const pickerInput = await screen.findByLabelText("按知识点筛选题目");
    await user.type(pickerInput, "while");
    await waitFor(() =>
      expect(knowledgeCalls.some((p) => p.get("q") === "while")).toBe(true),
    );
    const selectButtons = await screen.findAllByRole("button", {
      name: "选择知识点 while 循环",
    });
    await user.click(selectButtons[0]);
    await waitFor(() =>
      expect(
        problemCalls.some((p) => p.getAll("knowledge_ids").join(",") === "k-1"),
      ).toBe(true),
    );
    const tags = screen.getByLabelText("已选知识点");
    expect(within(tags).getAllByRole("listitem")).toHaveLength(1);
  });
});
