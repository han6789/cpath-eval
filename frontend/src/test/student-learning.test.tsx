import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ApiError, api, post, put } from "../api";
import { streamTutorMessage } from "../tutorStream";
import { downloadMaterial } from "../CourseSources";
import Courses from "../pages/courses/Courses";
import CourseHome from "../pages/courses/CourseHome";
import CourseChapters from "../pages/courses/CourseChapters";
import SectionPage from "../pages/courses/SectionPage";
import {
  courseSourceSectionHref,
  parseCourseSourceParams,
  sectionHref,
} from "../studentLearningTypes";

vi.mock("../api", async (original) => ({
  ...(await original<object>()),
  api: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}));
vi.mock("../CourseSources", async original => ({ ...(await original<object>()), downloadMaterial: vi.fn() }));
vi.mock("../tutorStream", () => ({ streamTutorMessage: vi.fn() }));

const nodeSource = { kind: "manual", locator: "教材第4章" } as const;
const blockSource = { kind: "manual", locator: "教材第4章" } as const;

function node(id: string, kind: string, name: string, parentId: string | null, position: number) {
  return { id, kind, name, description: "", parent_id: parentId, position, knowledge_type: "概念", is_demo: false, source: nodeSource };
}

const structure = {
  course_id: "c1",
  title: "C 语言程序设计",
  status: "published",
  edition_id: "ed-1",
  number: 1,
  message: "已发布",
  relations: [
    { source: "k0", target: "k1", kind: "PREREQUISITE_OF", reason: "先学 for", provenance: nodeSource },
  ],
  resources: [],
  nodes: [
    node("ch1", "Chapter", "第4章 循环", null, 0),
    node("s1", "Section", "4.1 for 循环", "ch1", 1),
    node("s2", "Section", "4.2 while 循环", "ch1", 2),
    node("ch2", "Chapter", "第5章 数组与指针", null, 1),
    node("s3", "Section", "5.1 数组", "ch2", 0),
    node("s4", "Section", "5.2 指针", "ch2", 1),
    node("k0", "KnowledgePoint", "for 循环", "s1", 0),
    node("k1", "KnowledgePoint", "while 循环", "s2", 0),
    node("k2", "KnowledgePoint", "数组遍历", "s3", 0),
  ],
};

const lessonRead = {
  version: "lesson-read.v1",
  course_id: "c1",
  edition_id: "ed-1",
  course_number: 1,
  section_id: "s2",
  content_revision: 2,
  availability: "available",
  message: "已发布的小节内容。",
  lesson: {
    title: "while 循环：先判断再执行",
    knowledge_ids: ["k1"],
    relations: [{ source: "k0", target: "k1", kind: "PREREQUISITE_OF", reason: "先学 for" }],
    citations: [
      {
        id: "cite-1",
        source: { kind: "document", reference_id: "doc-1", revision: "hash-1", locator: "第22段", quote: "while 语句先判断条件。", chunk_id: "ck-1", char_start: 0, char_end: 12 },
        document_id: "doc-1",
        document_name: "循环教材.docx",
        locator: "第22段",
        quote: "while 语句先判断条件。",
      },
    ],
    resources: [
      { kind: "problem", id: "p-1", title: "累加到N", is_demo: false, available: true, href: "/practice/p-1" },
      { kind: "document", id: "doc-1", title: "循环教材.docx", is_demo: false, available: true, href: null },
    ],
    resource_gaps: [{ kind: "video", reason: "本节暂无视频资源" }],
    blocks: [
      { id: "b1", type: "objective", body: { text: "理解 while 循环", origin: "textbook_quote", citation_ids: ["cite-1"], note: "" } },
      { id: "b2", type: "explanation", body: { text: "先判断后执行", origin: "textbook_based", citation_ids: ["cite-1"], note: "" } },
      {
        id: "b3",
        type: "code",
        language: "c",
        code: { text: "while (i < n) { i++; }", origin: "teacher", citation_ids: [], note: "" },
        explanation: { text: "注意条件更新", origin: "teacher", citation_ids: [], note: "" },
        execution_status: "not_run",
      },
      {
        id: "b4",
        type: "pitfall",
        mistake: { text: "忘记更新条件", origin: "teacher", citation_ids: [], note: "" },
        correction: { text: "在循环体内更新 i", origin: "teacher", citation_ids: [], note: "" },
        counterexample: null,
      },
      {
        id: "b5",
        type: "check",
        activity_id: "act-1",
        mode: "open_response",
        prompt: { text: "while 与 for 的区别是什么？", origin: "teacher", citation_ids: [], note: "" },
      },
    ],
  },
};

function summaryFactory(overrides: Record<string, unknown> = {}) {
  return {
    version: "course-learning.v1",
    course_id: "c1",
    status: "published",
    edition_id: "ed-1",
    number: 1,
    progress_revision: 0,
    last_write_id: null,
    sections: [
      { section_id: "s1", content_revision: 2, availability: "available", message: "", block_ids: [], read_block_ids: [], reading_state: null, previously_read: false },
      { section_id: "s2", content_revision: 2, availability: "available", message: "", block_ids: ["b1", "b2", "b3", "b4", "b5"], read_block_ids: [] as string[], reading_state: null, previously_read: false },
      { section_id: "s3", content_revision: null, availability: "not_authored", message: "正文待补", block_ids: [], read_block_ids: [], reading_state: null, previously_read: false },
      { section_id: "s4", content_revision: null, availability: "not_authored", message: "正文待补", block_ids: [], read_block_ids: [], reading_state: null, previously_read: false },
    ],
    totals: { sections: 4, available_sections: 2, read_sections: 0 },
    position: null,
    resume: { status: "none", source_edition_id: null, section_id: null, block_id: null, offset_ratio: 0, href: null },
    knowledge: [
      { knowledge_id: "k1", mastery: 0.8, observations: 3, knowledge_status: "proficient", confidence_interval: [0.6, 0.9], data_source: "submission", has_pass_evidence: true },
    ],
    practices: [
      {
        section_id: "s2",
        problem_id: "p-1",
        latest: { id: "sub-9", status: "wrong_answer", score: 40, judge_mode: "judge0", created_at: "2026-10-27T00:00:00Z" },
        has_accepted: false,
        admission: { ready: true, message: "" },
      },
    ],
    ...overrides,
  };
}

// —— 可变 mock 状态（各测试自行调整）——
let summaryOk = false;
let summaryState: ReturnType<typeof summaryFactory>;
let lessonAvailability: "available" | "unavailable" = "available";
let structureEdition = "ed-1";

// 任务点来源：完整课程题库与本人当前题目修订的全部作答汇总。
let catalogOk = true;
let attemptsOk = true;
const objectiveQuestion = {
  id: "q-1", course_id: "c1", revision: 1, kind: "single_choice", title: "while 循环执行次数",
  prompt: "…", options: [{ id: "A", text: "0" }], blank_count: 0, blank_case_sensitive: [],
  points: 100, difficulty: 2, section_id: "s2", knowledge_points: [{ id: "k1", name: "while 循环" }],
  source_type: "teacher",
};
const catalogProblems = [
  {
    id: "p-1", course_id: "c1", title: "累加到N", difficulty: 3, is_demo: false,
    description_excerpt: "读入 n，输出 1 到 n 的和。", knowledge_ids: ["k1"],
    knowledge_tags: [{ id: "k1", name: "while 循环" }], publication_scope: "published",
    authoring_verification: "passed_at_publish", latest_status: "wrong_answer", has_accepted: false,
  },
  {
    id: "p-2", course_id: "c1", title: "统计字符出现次数", difficulty: 1, is_demo: false,
    description_excerpt: "尚未挂到任何小节的课程题。", knowledge_ids: [], knowledge_tags: [],
    publication_scope: "published", authoring_verification: "passed_at_publish",
  },
];
let objectiveAttempts = [{ question_id: "q-1", correct: true, created_at: "2026-11-03T00:00:00Z" }];

type PutBehavior = { mode: "ok" } | { mode: "conflict" } | { mode: "unknown" } | { mode: "error" } | { mode: "deferred" };
let putBehavior: PutBehavior = { mode: "ok" };
let deferredPut: { resolve: (v: unknown) => void; promise: Promise<unknown> } | null = null;

const putBodies: { path: string; body: any }[] = [];

function positionResult(body: any) {
  return {
    version: "course-position.v1",
    course_id: "c1",
    edition_id: body.edition_id,
    progress_revision: body.revision + 1,
    last_write_id: body.write_id,
    position: {
      section_id: body.section_id,
      content_revision: body.content_revision,
      block_id: body.block_id,
      offset_ratio: body.offset_ratio,
      updated_at: "2026-10-27T00:00:00Z",
    },
    section: {
      section_id: body.section_id,
      content_revision: body.content_revision,
      read_block_ids: body.read_block_ids,
      reading_state: "in_progress",
    },
  };
}

function installMock() {
  vi.mocked(api).mockImplementation(async (path) => {
    const url = path as string;
    if (url === "/chat/sessions") return [] as never;
    if (url === "/chat/sessions/lesson-session") return [{ role: "assistant", mode: "rules", content: "请解释终止条件", evidence: {} }] as never;
    if (url === "/courses")
      return [{ id: "c1", title: "C 语言程序设计", description: "C 基础" }] as never;
    if (url === "/courses/c1/structure")
      return { ...structuredClone(structure), edition_id: structureEdition } as never;
    if (/^\/courses\/c1\/sections\/([^/]+)\/lesson/.test(url)) {
      const section = url.match(/^\/courses\/c1\/sections\/([^/]+)\/lesson/)![1];
      if (url.includes("expected_edition_id=ed-old"))
        throw new ApiError("课程发布版本已变化，请刷新", 409);
      if (!["s1", "s2", "s3", "s4"].includes(section))
        throw new ApiError("小节内容不存在", 404);
      if (lessonAvailability === "unavailable")
        return {
          ...structuredClone(lessonRead),
          availability: "unavailable",
          message: "本节依赖的课程资料当前不可用，请稍后再试。",
          lesson: null,
        } as never;
      return structuredClone(lessonRead) as never;
    }
    if (/^\/courses\/c1\/learning/.test(url)) {
      if (!summaryOk) throw new ApiError("Not Found", 404);
      return structuredClone(summaryState) as never;
    }
    if (url.startsWith("/courses/c1/questions")) {
      if (!catalogOk) throw new ApiError("题库暂不可用", 503);
      return { items: [objectiveQuestion], total: 1, page: 1, page_size: 100 } as never;
    }
    if (url.startsWith("/problems?")) {
      if (!catalogOk) throw new ApiError("题库暂不可用", 503);
      return {
        items: catalogProblems,
        total: catalogProblems.length,
        page: 1,
        page_size: 100,
        scope: { course_id: "c1", edition_id: "ed-1", edition_revision: 1 },
      } as never;
    }
    if (url.startsWith("/courses/c1/objective-progress")) {
      if (!attemptsOk) throw new ApiError("作答记录暂不可用", 503);
      return { version: "course-objective-progress.v1", course_id: "c1", edition_id: "ed-1",
        items: objectiveAttempts.map(attempt => ({ question_id: attempt.question_id, question_revision: 1,
          attempt_count: 1, ever_correct: attempt.correct, last_attempt_at: attempt.created_at })) } as never;
    }
    if (url === "/learning/states")
      return [
        { knowledge_id: "k1", name: "while 循环", chapter: "第4章", mastery: 0.8, observations: 3, confidence_interval: [0.6, 0.9], evidence_weight: 1, data_source: "submission" },
      ] as never;
    if (url === "/learning/path") return { id: "path-1" } as never;
    if (url === "/submissions/sub-9")
      return { id: "sub-9", problem_id: "p-1", status: "wrong_answer", score: 40 } as never;
    if (url === "/submissions/sub-other")
      return { id: "sub-other", problem_id: "p-other", status: "accepted", score: 100 } as never;
    throw new Error(`Unexpected API: ${url}`);
  });
  vi.mocked(post).mockRejectedValue(new Error("聊天通道本轮已暂停"));
  vi.mocked(put).mockImplementation(async (path, body) => {
    putBodies.push({ path: path as string, body });
    if (putBehavior.mode === "deferred") {
      const promise = new Promise((resolve, reject) => {
        deferredPut = {
          resolve: resolve as (v: unknown) => void,
          promise: Promise.resolve(),
        };
        void reject;
      });
      return promise as never;
    }
    if (putBehavior.mode === "conflict") throw new ApiError("进度已被其他窗口更新", 409);
    if (putBehavior.mode === "unknown")
      throw new ApiError("服务返回了无法解析的数据；写入结果待确认，请先核对服务器状态。", 500, true);
    if (putBehavior.mode === "error") throw new ApiError("网络异常，写入未完成", 0, true);
    return positionResult(body) as never;
  });
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(put).mockReset();
  summaryOk = false;
  summaryState = summaryFactory();
  lessonAvailability = "available";
  structureEdition = "ed-1";
  catalogOk = true;
  attemptsOk = true;
  objectiveAttempts = [{ question_id: "q-1", correct: true, created_at: "2026-11-03T00:00:00Z" }];
  putBehavior = { mode: "ok" };
  deferredPut = null;
  putBodies.length = 0;
  vi.mocked(downloadMaterial).mockReset();
  installMock();
});

function renderAt(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(["me"], {
    id: "u1",
    username: "student",
    display_name: "学生",
    role: "student",
  });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/courses" element={<Courses />} />
          <Route path="/courses/:courseId" element={<CourseHome />} />
          <Route path="/courses/:courseId/chapters" element={<CourseChapters />} />
          <Route path="/courses/:courseId/sections/:sectionId" element={<SectionPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

// jsdom 默认 visibilityState=prerender；窗口可见性重验按可见页面语义测试。
function setVisible() {
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  Object.defineProperty(document, "hidden", { value: false, configurable: true });
}

it("test_mock: retired project resources are explained instead of linking into a redirect", async () => {
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => path.includes("/sections/s2/lesson") ? {
    ...lessonRead,
    lesson: { ...lessonRead.lesson, resources: [...lessonRead.lesson.resources, { kind: "project", id: "retired", title: "历史演示项目", available: true, is_demo: true, href: "/projects/retired" }] },
  } as never : read(path, options));
  renderAt("/courses/c1/sections/s2");
  expect(await screen.findByText("历史演示项目 · 历史项目，当前教学版本不开放")).toBeVisible();
  expect(screen.queryByRole("link", { name: /历史演示项目/ })).not.toBeInTheDocument();
});

describe("课程列表", () => {
  it("展示授权课程卡片", async () => {
    renderAt("/courses");
    expect(await screen.findByText("C 语言程序设计")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "进入课程 →" })).toHaveAttribute("href", "/courses/c1");
  });

  it("无课程与权限错误分别显示", async () => {
    vi.mocked(api).mockImplementation(async () => [] as never);
    const { unmount } = renderAt("/courses");
    expect(await screen.findByText(/暂无可访问的课程/)).toBeInTheDocument();
    unmount();
    vi.mocked(api).mockImplementation(async () => {
      throw new ApiError("无权限访问该课程", 403);
    });
    renderAt("/courses");
    expect(await screen.findByRole("alert")).toHaveTextContent("无权限访问该课程");
  });
});

describe("课程首页与章节目录", () => {
  it("首页展示版本与小节概览；学习摘要缺失时如实降级", async () => {
    renderAt("/courses/c1");
    expect(await screen.findByText(/第 1 版 · 已发布/)).toBeInTheDocument();
    expect(screen.getByText(/4 个小节/)).toBeInTheDocument();
    expect(screen.getByText(/学习进度暂不可用/)).toBeInTheDocument();
    expect(screen.queryByText(/继续上次学习位置/)).not.toBeInTheDocument();
  });

  it("摘要成功时展示阅读进度与续学入口，且不混淆已阅与评测", async () => {
    summaryOk = true;
    summaryState = summaryFactory({
      totals: { sections: 4, available_sections: 2, read_sections: 1 },
      position: { section_id: "s2", content_revision: 2, block_id: "b3", offset_ratio: 0.4, updated_at: "2026-10-27T00:00:00Z" },
      resume: { status: "current", source_edition_id: "ed-1", section_id: "s2", block_id: "b3", offset_ratio: 0.4, href: "/courses/c1/sections/s2?edition=ed-1#block-b3" },
    });
    renderAt("/courses/c1");
    expect(await screen.findByText(/已阅 1\/4；当前可学习 2/)).toBeInTheDocument();
    const resume = screen.getByRole("link", { name: /继续上次学习位置 →/ });
    expect(resume.getAttribute("href")).toBe("/courses/c1/sections/s2?edition=ed-1#block-b3");
  });

  it("章节目录展示小节，搜索命中小节与知识点并显示祖先路径", async () => {
    const user = userEvent.setup();
    renderAt("/courses/c1/chapters");
    expect(await screen.findByText("4.1 for 循环")).toBeInTheDocument();
    expect(screen.getByText("4.2 while 循环")).toBeInTheDocument();
    await user.type(screen.getByLabelText("搜索小节名称或知识点"), "while");
    expect(screen.queryByText("4.1 for 循环")).not.toBeInTheDocument();
    expect(screen.getByText("4.2 while 循环")).toBeInTheDocument();
    expect(screen.getByText(/第4章 循环 \/ 4.2 while 循环/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText("搜索小节名称或知识点"));
    await user.type(screen.getByLabelText("搜索小节名称或知识点"), "数组遍历");
    expect(screen.getByText("5.1 数组")).toBeInTheDocument();
    expect(screen.queryByText("4.2 while 循环")).not.toBeInTheDocument();
  });

  it("章节折叠与展开", async () => {
    const user = userEvent.setup();
    renderAt("/courses/c1/chapters");
    expect(await screen.findByText("4.1 for 循环")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /第4章 循环/ }));
    expect(screen.queryByText("4.1 for 循环")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /第4章 循环/ }));
    expect(screen.getByText("4.1 for 循环")).toBeInTheDocument();
  });

  it("摘要成功时目录显示统一进度分母与已阅状态", async () => {
    summaryOk = true;
    summaryState = summaryFactory({
      totals: { sections: 4, available_sections: 2, read_sections: 1 },
      sections: summaryFactory().sections.map((s) =>
        s.section_id === "s2" ? { ...s, read_block_ids: ["b1", "b2"], reading_state: "in_progress" } : s,
      ),
    });
    renderAt("/courses/c1/chapters");
    expect(await screen.findByText(/已阅 1\/4（当前可学习 2）/)).toBeInTheDocument();
    expect(screen.getAllByText("阅读中").length).toBe(1);
    expect(screen.getAllByText("正文待补").length).toBe(2);
  });
});

describe("小节学习页", () => {
  it("读取已发布正文：块类型、来源标签与引用", async () => {
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    expect(await screen.findByRole("heading", { name: "while 循环：先判断再执行" })).toBeInTheDocument();
    for (const label of ["学习目标", "文字讲解", "代码示例", "易错点", "理解检查"])
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    expect(screen.getAllByText("教材原文（逐字引用）").length).toBeGreaterThan(0);
    expect(screen.getAllByText("据教材编写（AI 转述）").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/来源引用（1）/).length).toBe(2);
    expect(screen.getAllByText(/循环教材\.docx · 第22段/).length).toBe(2);
    expect(screen.getAllByText("while 语句先判断条件。").length).toBe(2);
    expect(screen.getByText(/代码示例仅展示，不在此页面运行/)).toBeInTheDocument();
  });

  it("练习链接携带课程来源参数；摘要成功时展示真实评测事实", async () => {
    summaryOk = true;
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    const link = await screen.findByRole("link", { name: /累加到N →/ });
    expect(link.getAttribute("href")).toBe(
      "/practice/p-1?from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=2",
    );
    expect(screen.getByText("最近评测：答案未通过")).toBeInTheDocument();
    expect(screen.queryByText("已通过（历史正式评测）")).not.toBeInTheDocument();
  });

  it("准入不满足时禁用进入练习并展示原因", async () => {
    summaryOk = true;
    summaryState = summaryFactory({
      practices: [
        {
          section_id: "s2",
          problem_id: "p-1",
          latest: null,
          has_accepted: false,
          admission: { ready: false, message: "尚缺必要先修的通过证据：for 循环" },
        },
      ],
    });
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    const blocked = await screen.findByRole("button", { name: /累加到N（暂不可进入）/ });
    expect(blocked).toBeDisabled();
    expect(screen.getByText(/尚缺必要先修的通过证据：for 循环/)).toBeInTheDocument();
  });

  it("历史通过以客观事实展示，不与已阅/掌握度混同", async () => {
    summaryOk = true;
    summaryState = summaryFactory({
      practices: [
        {
          section_id: "s2",
          problem_id: "p-1",
          latest: { id: "sub-10", status: "accepted", score: 100, judge_mode: "judge0", created_at: "2026-10-27T00:00:00Z" },
          has_accepted: true,
          admission: { ready: true, message: "" },
        },
      ],
    });
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    expect(await screen.findByText("已通过（历史正式评测）")).toBeInTheDocument();
    expect(screen.getByText(/先修：for 循环/)).toBeInTheDocument();
  });

  it("test_mock: 理解检查保留回答，按正式小节合同发送，不混入代码或OJ上下文", async () => {
    vi.mocked(streamTutorMessage).mockResolvedValue({ session_id: "lesson-session", content: "请解释终止条件", mode: "rules", evidence: {} } as never);
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    const answer = await screen.findByLabelText("我的回答（形成性检查，不计分）");
    await user.type(answer, "while 先判断再执行");
    await user.click(screen.getByRole("button", { name: "请学伴反馈本条理解检查" }));
    const draft = screen.getByLabelText("发送给本节学伴的消息");
    expect(draft).toHaveValue("关于“while 与 for 的区别是什么？”，我的回答是：while 先判断再执行");
    expect(post).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(streamTutorMessage).toHaveBeenCalled());
    expect(vi.mocked(streamTutorMessage).mock.calls.at(-1)?.[0]).toEqual({
      context_version: "tutor-context.v1", session_id: null, problem_id: null, request_id: expect.any(String), hint_level: 3,
      message: "关于“while 与 for 的区别是什么？”，我的回答是：while 先判断再执行",
      lesson_context: { course_id: "c1", edition_id: "ed-1", section_id: "s2", content_revision: 2, block_id: "b5" },
    });
    expect(await screen.findByText("请解释终止条件")).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it("摘要成功时本块已阅串行写入并消费服务器 revision", async () => {
    summaryOk = true;
    const user = userEvent.setup();
    const { client } = renderAt("/courses/c1/sections/s2?edition=ed-1");
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await screen.findByRole("heading", { name: "while 循环：先判断再执行" });
    await user.click(screen.getByRole("button", { name: "确认已阅读 学习目标" }));
    await waitFor(() => expect(putBodies.length).toBe(1));
    expect(putBodies[0].body).toMatchObject({
      version: "course-position-write.v1",
      edition_id: "ed-1",
      revision: 0,
      section_id: "s2",
      content_revision: 2,
      block_id: "b1",
      read_block_ids: ["b1"],
    });
    expect(await screen.findByText("阅读位置已同步")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "确认已阅读 文字讲解" }));
    await waitFor(() => expect(putBodies.length).toBe(2));
    // 第二次写入使用服务器返回的 progress_revision=1，而不是猜测值。
    expect(putBodies[1].body.revision).toBe(1);
    expect(putBodies[1].body.read_block_ids).toEqual(["b1", "b2"]);
    expect(screen.getAllByText("已确认阅读").length).toBe(2);
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["adaptive-plan"] }));
  });

  it("摘要未成功读取时不发起猜测写入", async () => {
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await screen.findByRole("heading", { name: "while 循环：先判断再执行" });
    await screen.findByText("暂时无法读取学习进度，请稍后重试。");
    expect(screen.queryByRole("button", { name: "确认已阅读 学习目标" })).not.toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
  });

  it("写入网络失败先按结果待确认处理，核对后可显式重试", async () => {
    summaryOk = true;
    putBehavior = { mode: "error" };
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await screen.findByRole("heading", { name: "while 循环：先判断再执行" });
    await user.click(screen.getByRole("button", { name: "确认已阅读 学习目标" }));
    expect(await screen.findByText(/位置写入结果待确认/)).toBeInTheDocument();
    // 核对：服务器 revision 未变、未包含本次勾选 → 未应用。
    await user.click(screen.getByRole("button", { name: "核对服务器状态" }));
    expect(await screen.findByText(/服务器未应用本次修改，可以重试保存/)).toBeInTheDocument();
    putBehavior = { mode: "ok" };
    await user.click(screen.getByRole("button", { name: "重试保存" }));
    expect(await screen.findByText("阅读位置已同步")).toBeInTheDocument();
    expect(putBodies).toHaveLength(2);
  });

  it("另一窗口写入冲突 409：先读取并由用户选择", async () => {
    summaryOk = true;
    putBehavior = { mode: "conflict" };
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await screen.findByRole("heading", { name: "while 循环：先判断再执行" });
    await user.click(screen.getByRole("button", { name: "确认已阅读 学习目标" }));
    expect(await screen.findByText(/位置冲突，需要处理/)).toBeInTheDocument();
    // 服务器（另一标签）已有 b1、b2。
    summaryState = summaryFactory({
      progress_revision: 3,
      sections: summaryFactory().sections.map((s) =>
        s.section_id === "s2" ? { ...s, read_block_ids: ["b1", "b2"], reading_state: "in_progress" } : s,
      ),
    });
    await user.click(screen.getByRole("button", { name: /使用另一窗口的进度/ }));
    expect(await screen.findByText(/已采用服务器进度/)).toBeInTheDocument();
    expect(screen.getByText("阅读位置已同步")).toBeInTheDocument();
    expect(screen.getAllByText("已确认阅读").length).toBe(2);
    // 未自动套新 revision 重发。
    expect(putBodies).toHaveLength(1);
  });

  it("写入结果未知先 GET 核对，不盲目重发", async () => {
    summaryOk = true;
    putBehavior = { mode: "unknown" };
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await screen.findByRole("heading", { name: "while 循环：先判断再执行" });
    await user.click(screen.getByRole("button", { name: "确认已阅读 学习目标" }));
    expect(await screen.findByText(/位置写入结果待确认/)).toBeInTheDocument();
    // 服务器实际已保存。
    summaryState = summaryFactory({
      progress_revision: 1,
      last_write_id: "w-server",
      sections: summaryFactory().sections.map((s) =>
        s.section_id === "s2" ? { ...s, read_block_ids: ["b1"], reading_state: "in_progress" } : s,
      ),
    });
    await user.click(screen.getByRole("button", { name: "核对服务器状态" }));
    expect(await screen.findByText(/服务器已保存本次修改/)).toBeInTheDocument();
    expect(screen.getByText("阅读位置已同步")).toBeInTheDocument();
    expect(putBodies).toHaveLength(1);
  });

  it("从服务器恢复已阅集合与上次阅读位置", async () => {
    summaryOk = true;
    summaryState = summaryFactory({
      progress_revision: 2,
      sections: summaryFactory().sections.map((s) =>
        s.section_id === "s2" ? { ...s, read_block_ids: ["b1", "b2"], reading_state: "in_progress" } : s,
      ),
      position: { section_id: "s2", content_revision: 2, block_id: "b3", offset_ratio: 0.4, updated_at: "2026-10-27T00:00:00Z" },
    });
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    expect(await screen.findAllByText("已确认阅读")).toHaveLength(2);
    expect(await screen.findByText(/已恢复上次阅读位置/)).toBeInTheDocument();
    expect(screen.getByText("阅读位置已同步")).toBeInTheDocument();
  });

  it("切节后迟到响应被隔离，不覆盖新节状态", async () => {
    summaryOk = true;
    putBehavior = { mode: "deferred" };
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await screen.findByRole("heading", { name: "while 循环：先判断再执行" });
    await user.click(screen.getByRole("button", { name: "确认已阅读 学习目标" }));
    expect(await screen.findByText("位置保存中…")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "下一节：5.1 数组" }));
    expect(await screen.findByRole("heading", { name: "while 循环：先判断再执行" })).toBeInTheDocument();
    expect(screen.queryByText("位置保存中…")).not.toBeInTheDocument();
    deferredPut?.resolve(positionResult(putBodies[0].body));
    await waitFor(() => expect(screen.queryByText("阅读位置已同步")).not.toBeInTheDocument());
    expect(putBodies).toHaveLength(1);
  });

  it("撤回（可用性变化）清正文与交互状态", async () => {
    summaryOk = true;
    const user = userEvent.setup();
    setVisible();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await screen.findByRole("heading", { name: "while 循环：先判断再执行" });
    lessonAvailability = "unavailable";
    await act(async () => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    expect(
      await screen.findByText("本节依赖的课程资料当前不可用，请稍后再试。"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/while 与 for 的区别/)).not.toBeInTheDocument();
    expect(screen.queryByText(/已确认阅读/)).not.toBeInTheDocument();
  });

  it("structure 与 lesson 版本不一致时统一门禁拦截", async () => {
    setVisible();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await screen.findByRole("heading", { name: "while 循环：先判断再执行" });
    structureEdition = "ed-2";
    await act(async () => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText(/课程发布版本已变化/)).toBeInTheDocument();
    expect(screen.queryByText(/while 与 for 的区别/)).not.toBeInTheDocument();
  });

  it("发布版本变化 409 提示重新读取", async () => {
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-old");
    expect(await screen.findByText(/课程发布版本已变化/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重新读取当前版本" }));
    expect(await screen.findByRole("heading", { name: "while 循环：先判断再执行" })).toBeInTheDocument();
  });

  it("小节不存在或越权返回 404 状态", async () => {
    renderAt("/courses/c1/sections/s9?edition=ed-1");
    expect(await screen.findByRole("alert")).toHaveTextContent("小节内容不存在");
    expect(screen.getByText(/尚未发布正文、已撤回，或当前账号无权访问/)).toBeInTheDocument();
  });

  it("正文暂不可用显示业务状态，不显示缓存正文", async () => {
    lessonAvailability = "unavailable";
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    expect(await screen.findByText("本节依赖的课程资料当前不可用，请稍后再试。")).toBeInTheDocument();
    expect(screen.queryByText(/while 与 for 的区别/)).not.toBeInTheDocument();
  });

  it("网络错误显示重试入口，不展示失效缓存", async () => {
    setVisible();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await screen.findByRole("heading", { name: "while 循环：先判断再执行" });
    vi.mocked(api).mockImplementation(async (path) => {
      const url = path as string;
      if (url === "/courses/c1/structure") return structuredClone(structure) as never;
      throw new ApiError("无法连接服务，请检查后端是否已启动。", 0, true);
    });
    await act(async () => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByRole("button", { name: "重新读取本节正文" })).toBeInTheDocument();
    expect(screen.queryByText(/while 与 for 的区别/)).not.toBeInTheDocument();
  });

  it("从评测返回：验证本人提交属于本节关联题后展示状态", async () => {
    renderAt("/courses/c1/sections/s2?edition=ed-1&submission=sub-9");
    expect(
      await screen.findByText(/已从评测结果返回本节（评测记录 sub-9 · 状态：答案未通过）/),
    ).toBeInTheDocument();
    expect(screen.getByText(/评测完成不代表本节内容已全部阅读/)).toBeInTheDocument();
  });

  it("不属于本节关联题或他人的提交不冒充本节结果", async () => {
    renderAt("/courses/c1/sections/s2?edition=ed-1&submission=sub-other");
    expect(
      await screen.findByText(/该评测记录不存在、不属于当前账号，或不属于本节关联题/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/已从评测结果返回本节/)).not.toBeInTheDocument();
  });

  it("跨章节上下节按章序排列", async () => {
    renderAt("/courses/c1/sections/s3?edition=ed-1");
    expect(await screen.findByRole("link", { name: "上一节：4.2 while 循环" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "下一节：5.2 指针" })).toBeInTheDocument();
  });

  it("引用可直接下载原资料", async () => {
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    const buttons = await screen.findAllByRole("button", { name: "下载原资料" });
    await user.click(buttons[0]);
    expect(vi.mocked(downloadMaterial)).toHaveBeenCalledWith(
      "doc-1",
      "循环教材.docx",
    );
  });

  it("原件下载复用统一封装并展示错误", async () => {
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    const button = await screen.findByRole("button", { name: /循环教材\.docx · 下载原资料/ });
    vi.mocked(downloadMaterial).mockRejectedValue(new Error("原资料已撤回或你没有访问权限。"));
    await user.click(button);
    expect(vi.mocked(downloadMaterial)).toHaveBeenCalledWith("doc-1", "循环教材.docx");
    expect(await screen.findByRole("alert")).toHaveTextContent("原资料已撤回或你没有访问权限。");
    vi.mocked(downloadMaterial).mockResolvedValue(undefined as never);
    await user.click(button);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("超过 60 节点时执行上限并保留完整文字清单", async () => {
    const manyNodes = [
      node("c9", "Chapter", "第9章", null, 0),
      node("s9", "Section", "9.1 汇总", "c9", 0),
      node("kc", "KnowledgePoint", "中心知识", "s9", 0),
    ];
    const manyRelations: { source: string; target: string; kind: string; reason: string; provenance: typeof nodeSource }[] = [];
    for (let i = 0; i < 70; i++) {
      manyNodes.push(node(`kp-${i}`, "KnowledgePoint", `前置知识${i}`, "s9", i + 1));
      manyRelations.push({ source: `kp-${i}`, target: "kc", kind: "PREREQUISITE_OF", reason: "", provenance: nodeSource });
    }
    const bigStructure = { ...structuredClone(structure), nodes: manyNodes, relations: manyRelations };
    vi.mocked(api).mockImplementation(async (path) => {
      const url = path as string;
      if (url === "/courses/c1/structure") return bigStructure as never;
      if (/^\/courses\/c1\/sections\/s\d\/lesson/.test(url))
        return {
          ...structuredClone(lessonRead),
          lesson: {
            ...structuredClone(lessonRead.lesson),
            knowledge_ids: ["kc"],
            relations: manyRelations.map(({ source, target, kind, reason }) => ({ source, target, kind, reason })),
          },
        } as never;
      if (/^\/courses\/c1\/learning/.test(url)) throw new ApiError("Not Found", 404);
      throw new Error(`Unexpected API: ${url}`);
    });
    renderAt("/courses/c1/sections/s9?edition=ed-1");
    expect(await screen.findByText(/超过 60 节点上限/)).toBeInTheDocument();
    expect(screen.getByText(/先修：/)).toBeInTheDocument();
  });

  it("test_mock: 局部图展示客观通过记录，不推断掌握度", async () => {
    summaryOk = true;
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await screen.findByRole("heading", { name: "while 循环：先判断再执行" });
    expect(screen.getAllByText(/关联练习有通过记录/).length).toBeGreaterThan(0);
    const graph = screen.getByLabelText("本节局部知识图谱（先修指向后续）");
    expect(graph).toBeInTheDocument();
  });
});

describe("来源参数与路由工具", () => {
  it("parseCourseSourceParams 全有或全无", () => {
    const valid = parseCourseSourceParams(
      new URLSearchParams("from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=2&from_block=b3"),
    );
    expect(valid).toMatchObject({ from_course: "c1", from_block: "b3" });
    expect(parseCourseSourceParams(new URLSearchParams("from_course=c1"))).toBeNull();
    expect(
      parseCourseSourceParams(
        new URLSearchParams("from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=0"),
      ),
    ).toBeNull();
    expect(
      parseCourseSourceParams(
        new URLSearchParams("from_course=../etc&from_section=s2&from_edition=ed-1&from_content_revision=2"),
      ),
    ).toBeNull();
  });

  it("sectionHref 与来源返回链接编码稳定", () => {
    expect(sectionHref("c1", "s2", "ed-1", "b3")).toBe("/courses/c1/sections/s2?edition=ed-1#block-b3");
    const source = parseCourseSourceParams(
      new URLSearchParams("from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=2&from_block=b3"),
    )!;
    expect(courseSourceSectionHref(source)).toBe("/courses/c1/sections/s2?edition=ed-1#block-b3");
  });
});

describe("任务点视图", () => {
  function readTwoBlocks() {
    summaryOk = true;
    summaryState = summaryFactory({
      sections: summaryFactory().sections.map((s) =>
        s.section_id === "s2" ? { ...s, read_block_ids: ["b1", "b2"], reading_state: "in_progress" } : s,
      ),
    });
  }

  it("test_mock: 章节目录按小节呈现三类任务点，章节进度分母不随筛选变化", async () => {
    const user = userEvent.setup();
    readTwoBlocks();
    renderAt("/courses/c1/chapters");
    expect(await screen.findByText("客观题 1")).toBeInTheDocument();
    expect(screen.getByText("阅读 2/5")).toBeInTheDocument();
    expect(screen.getByText("编程题 1")).toBeInTheDocument();
    // 第4章两个小节都未读完；第5章正文待补，进度仍然按全部小节计。
    expect(screen.getAllByText("已读完 0/2")).toHaveLength(2);
    await user.selectOptions(screen.getByLabelText("按阅读状态筛选"), "read");
    expect(screen.getByText("没有匹配的小节，请调整搜索或章节筛选。")).toBeInTheDocument();
    expect(screen.getByText("课程任务点")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("按阅读状态筛选"), "unread");
    expect(screen.getByText("4.1 for 循环")).toBeInTheDocument();
    expect(screen.getByText("4.2 while 循环")).toBeInTheDocument();
    expect(screen.queryByText("5.1 数组")).not.toBeInTheDocument();
  });

  it("test_mock: 课程题库中未挂小节的题单独列出，不猜测归属", async () => {
    readTwoBlocks();
    renderAt("/courses/c1/chapters");
    expect(await screen.findByText("课程题库（未挂到小节）")).toBeInTheDocument();
    const loose = screen.getByRole("link", { name: "统计字符出现次数 →" });
    expect(loose).toHaveAttribute("href", "/practice/p-2?course=c1&edition=ed-1");
    expect(screen.queryByRole("link", { name: "累加到N →" })).not.toBeInTheDocument();
  });

  it("test_mock: 题库读取失败时任务点显示未知而不是零题", async () => {
    readTwoBlocks();
    catalogOk = false;
    renderAt("/courses/c1/chapters");
    expect(await screen.findByText(/课程题目读取失败，题量可能不完整/)).toBeInTheDocument();
    expect(screen.getAllByText("客观题 —")).toHaveLength(4);
    expect(screen.getAllByText("编程题 —")).toHaveLength(4);
    expect(screen.queryByText("课程题库（未挂到小节）")).not.toBeInTheDocument();
  });

  it("test_mock: 课程首页展示任务点看板与精确续学位置", async () => {
    summaryOk = true;
    summaryState = summaryFactory({
      totals: { sections: 4, available_sections: 2, read_sections: 1 },
      position: { section_id: "s2", content_revision: 2, block_id: "b3", offset_ratio: 0.4, updated_at: "2026-10-27T00:00:00Z" },
      resume: { status: "current", source_edition_id: "ed-1", section_id: "s2", block_id: "b3", offset_ratio: 0.4, href: "/courses/c1/sections/s2?edition=ed-1#block-b3" },
    });
    renderAt("/courses/c1");
    expect(await screen.findByText(/1 题有作答记录，汇总当前题目修订的全部作答/)).toBeInTheDocument();
    expect(screen.getByText("课程任务点")).toBeInTheDocument();
    expect(screen.getByText("阅读任务点")).toBeInTheDocument();
    expect(screen.getByText("客观题答对")).toBeInTheDocument();
    expect(screen.getByText("编程题通过")).toBeInTheDocument();
    expect(screen.getByText(/上次读到《4.2 while 循环》/)).toBeInTheDocument();
    expect(screen.getByText("任务点只记录读过、做过、通过过；不合成成绩，也不代表知识点掌握度。")).toBeInTheDocument();
  });

  it("test_mock: 小节页把本节练习渲染成题目卡片，客观题状态来自真实作答记录", async () => {
    readTwoBlocks();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    expect(await screen.findByLabelText("本节任务点")).toBeInTheDocument();
    expect(screen.getByText("阅读 2/5")).toBeInTheDocument();
    const objective = screen.getByRole("link", { name: "while 循环执行次数 →" });
    expect(objective).toHaveAttribute("href", "/practice?type=single_choice&course=c1&question=q-1&edition=ed-1");
    expect(screen.getByText("已答对")).toBeInTheDocument();
    expect(screen.getByText("单选题")).toBeInTheDocument();
    expect(screen.getAllByText("基础")).toHaveLength(1);
    expect(screen.getAllByText("中等")).toHaveLength(1);
    expect(screen.getByText("读入 n，输出 1 到 n 的和。")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "累加到N →" })).toHaveAttribute(
      "href",
      "/practice/p-1?from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=2",
    );
  });

  it("test_mock: 作答记录不可用时只列题目，不声称未作答", async () => {
    readTwoBlocks();
    attemptsOk = false;
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    expect(await screen.findByText("暂无记录")).toBeInTheDocument();
    expect(screen.getByText(/客观题作答记录暂不可用，这里只列出题目/)).toBeInTheDocument();
    expect(screen.queryByText("已答对")).not.toBeInTheDocument();
  });

  it("test_mock: 任务点阅读条跳转到第一个未读块，全部读完后跳转本节练习", async () => {
    readTwoBlocks();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    const bar = await screen.findByLabelText("本节任务点");
    await user.click(within(bar).getByRole("button", { name: /阅读 2\/5/ }));
    expect(scrollIntoView).toHaveBeenCalled();
    expect(document.getElementById("block-b3")).toBeTruthy();
    await user.click(within(bar).getByRole("button", { name: /客观题 1/ }));
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });
});
