import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ApiError, api, post, put } from "../api";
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

const nodeSource = { kind: "manual", locator: "manual" } as const;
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
    { id: "ch1", kind: "Chapter", name: "第4章 循环", description: "", parent_id: null, position: 0, knowledge_type: "概念", is_demo: false, source: nodeSource },
    { id: "s1", kind: "Section", name: "4.1 for 循环", description: "for 基础", parent_id: "ch1", position: 0, knowledge_type: "概念", is_demo: false, source: nodeSource },
    { id: "s2", kind: "Section", name: "4.2 while 循环", description: "", parent_id: "ch1", position: 1, knowledge_type: "概念", is_demo: false, source: nodeSource },
    { id: "k0", kind: "KnowledgePoint", name: "for 循环", description: "", parent_id: "s1", position: 0, knowledge_type: "操作", is_demo: false, source: nodeSource },
    { id: "k1", kind: "KnowledgePoint", name: "while 循环", description: "", parent_id: "s2", position: 0, knowledge_type: "操作", is_demo: false, source: nodeSource },
  ],
} as const;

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
      { kind: "document", id: "doc-1", title: "循环教材.docx", is_demo: false, available: true, href: "/api/v1/materials/doc-1/source" },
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
} as const;

const tutorReply = {
  session_id: "sess-1",
  content: "建议从条件判断时机入手对比两种循环。",
  mode: "llm",
  evidence: { context_version: "tutor-context.v1", context_revision: "1" },
  warning: null,
};

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(put).mockReset();
  vi.mocked(api).mockImplementation(async (path) => {
    const url = path as string;
    if (url === "/courses")
      return [{ id: "c1", title: "C 语言程序设计", description: "C 基础" }] as never;
    if (url === "/courses/c1/structure") return structuredClone(structure) as never;
    if (url.startsWith("/courses/c1/sections/s2/lesson")) {
      if (url.includes("expected_edition_id=ed-old"))
        throw new ApiError("课程发布版本已变化，请刷新", 409);
      return structuredClone(lessonRead) as never;
    }
    if (url.startsWith("/courses/c1/sections/s1/lesson"))
      throw new ApiError("小节内容不存在", 404);
    if (url.startsWith("/courses/c1/learning"))
      throw new ApiError("Not Found", 404);
    if (url === "/learning/states")
      return [
        {
          knowledge_id: "k1",
          name: "while 循环",
          chapter: "第4章",
          mastery: 0.8,
          observations: 3,
          confidence_interval: [0.6, 0.9],
          evidence_weight: 1,
          data_source: "submission",
        },
      ] as never;
    if (url === "/learning/path") return { id: "path-1" } as never;
    if (url === "/materials/doc-1/source") throw new Error("下载由按钮触发");
    throw new Error(`Unexpected API: ${url}`);
  });
  vi.mocked(post).mockResolvedValue(structuredClone(tutorReply) as never);
  vi.mocked(put).mockResolvedValue({
    version: "course-position.v1",
    course_id: "c1",
    edition_id: "ed-1",
    progress_revision: 1,
    last_write_id: "w-1",
    position: null,
    section: { section_id: "s2", content_revision: 2, read_block_ids: ["b1"], reading_state: "in_progress" },
  } as never);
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
  return render(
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
}

describe("课程列表", () => {
  it("展示授权课程卡片", async () => {
    renderAt("/courses");
    expect(await screen.findByText("C 语言程序设计")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "进入课程 →" })).toHaveAttribute(
      "href",
      "/courses/c1",
    );
  });

  it("无课程与权限错误分别显示", async () => {
    vi.mocked(api).mockImplementation(async () => [] as never);
    const { unmount } = renderAt("/courses");
    expect(
      await screen.findByText(/暂无可访问的课程/),
    ).toBeInTheDocument();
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
    expect(screen.getByText(/2 个小节/)).toBeInTheDocument();
    expect(screen.getByText(/学习进度暂不可用/)).toBeInTheDocument();
    expect(screen.queryByText(/继续上次学习位置/)).not.toBeInTheDocument();
  });

  it("章节目录展示小节，搜索过滤并显示祖先路径", async () => {
    const user = userEvent.setup();
    renderAt("/courses/c1/chapters");
    expect(await screen.findByText("4.1 for 循环")).toBeInTheDocument();
    expect(screen.getByText("4.2 while 循环")).toBeInTheDocument();
    await user.type(screen.getByLabelText("搜索小节名称或知识点"), "while");
    expect(screen.queryByText("4.1 for 循环")).not.toBeInTheDocument();
    expect(screen.getByText("4.2 while 循环")).toBeInTheDocument();
    expect(screen.getByText(/第4章 循环 \/ 4.2 while 循环/)).toBeInTheDocument();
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
});

describe("小节学习页", () => {
  it("读取已发布正文：块类型、来源标签、引用与缺口", async () => {
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    expect(await screen.findByRole("heading", { name: "while 循环：先判断再执行" })).toBeInTheDocument();
    for (const label of ["学习目标", "文字讲解", "代码示例", "易错点", "理解检查"])
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    expect(screen.getAllByText("教材原文（逐字引用）").length).toBeGreaterThan(0);
    expect(screen.getAllByText("据教材编写（AI 转述）").length).toBeGreaterThan(0);
    const citations = screen.getAllByText(/来源引用（1）/);
    expect(citations.length).toBe(2);
    expect(screen.getAllByText(/循环教材\.docx · 第22段/).length).toBe(2);
    expect(screen.getAllByText("while 语句先判断条件。").length).toBe(2);
    expect(screen.getByText(/缺口（视频）/)).toBeInTheDocument();
    expect(screen.getByText(/代码示例仅展示，不在此页面运行/)).toBeInTheDocument();
  });

  it("练习链接携带课程来源参数", async () => {
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    const link = await screen.findByRole("link", { name: /累加到N →/ });
    const href = link.getAttribute("href")!;
    expect(href).toBe(
      "/practice/p-1?from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=2",
    );
  });

  it("理解检查经现有 /chat 请求学伴反馈，不判分", async () => {
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    const answer = await screen.findByLabelText("我的回答（形成性检查，不计分）");
    await user.type(answer, "while 先判断再执行");
    await user.click(screen.getByRole("button", { name: "请学伴反馈本条理解检查" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/chat", expect.anything()));
    const body = vi.mocked(post).mock.calls[0][1] as { message: string };
    expect(body.message).toContain("检查提问：while 与 for 的区别是什么？");
    expect(body.message).toContain("小节 s2");
    expect(await screen.findByText(/建议从条件判断时机入手对比两种循环/)).toBeInTheDocument();
    expect(screen.getByText("AI 反馈")).toBeInTheDocument();
    expect(screen.queryByText(/认证通过|已通过检查/)).not.toBeInTheDocument();
  });

  it("本块已阅写入学习位置；成功与失败分别提示", async () => {
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await user.click(await screen.findByRole("button", { name: "确认已阅读 学习目标" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    const [path, body] = vi.mocked(put).mock.calls[0];
    expect(path).toBe("/courses/c1/learning-position");
    expect(body).toMatchObject({
      version: "course-position-write.v1",
      edition_id: "ed-1",
      section_id: "s2",
      content_revision: 2,
      block_id: "b1",
      read_block_ids: ["b1"],
    });
    expect(await screen.findByText("阅读位置已同步")).toBeInTheDocument();
  });

  it("位置写入失败时显示未同步", async () => {
    vi.mocked(put).mockRejectedValue(new ApiError("Not Found", 404));
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    await user.click(await screen.findByRole("button", { name: "确认已阅读 学习目标" }));
    expect(await screen.findByText(/位置未同步/)).toBeInTheDocument();
  });

  it("发布版本变化 409 提示重新读取", async () => {
    const user = userEvent.setup();
    renderAt("/courses/c1/sections/s2?edition=ed-old");
    expect(await screen.findByText(/课程发布版本已变化/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重新读取当前版本" }));
    expect(await screen.findByRole("heading", { name: "while 循环：先判断再执行" })).toBeInTheDocument();
  });

  it("正文暂不可用显示业务状态，不显示缓存正文", async () => {
    vi.mocked(api).mockImplementation(async (path) => {
      const url = path as string;
      if (url === "/courses/c1/structure") return structuredClone(structure) as never;
      if (url.startsWith("/courses/c1/sections/s2/lesson"))
        return {
          ...structuredClone(lessonRead),
          availability: "unavailable",
          message: "本节依赖的课程资料当前不可用，请稍后再试。",
          lesson: null,
        } as never;
      if (url.startsWith("/courses/c1/learning")) throw new ApiError("Not Found", 404);
      throw new Error(`Unexpected API: ${url}`);
    });
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    expect(
      await screen.findByText("本节依赖的课程资料当前不可用，请稍后再试。"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/while 与 for 的区别/)).not.toBeInTheDocument();
  });

  it("小节不存在或越权返回 404 状态", async () => {
    renderAt("/courses/c1/sections/s1?edition=ed-1");
    expect(await screen.findByRole("alert")).toHaveTextContent("小节内容不存在");
    expect(screen.getByText(/尚未发布正文、已撤回，或当前账号无权访问/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回章节目录" })).toBeInTheDocument();
  });

  it("从评测结果返回时提示记录且不标完成", async () => {
    renderAt("/courses/c1/sections/s2?edition=ed-1&submission=sub-9");
    expect(
      await screen.findByText(/已从评测结果返回本节（评测记录 sub-9）/),
    ).toBeInTheDocument();
    expect(screen.getByText(/评测完成不代表本节内容已全部阅读/)).toBeInTheDocument();
  });

  it("局部图显示先修与文字清单", async () => {
    renderAt("/courses/c1/sections/s2?edition=ed-1");
    expect(await screen.findByRole("heading", { name: "while 循环：先判断再执行" })).toBeInTheDocument();
    expect(screen.getByLabelText("本节局部知识图谱（先修指向后续）")).toBeInTheDocument();
    expect(screen.getByText(/先修：for 循环/)).toBeInTheDocument();
    expect(screen.getAllByText(/掌握度 80% · 3 次观测/).length).toBeGreaterThan(0);
  });
});

describe("来源参数与路由工具", () => {
  it("parseCourseSourceParams 全有或全无", () => {
    const valid = parseCourseSourceParams(
      new URLSearchParams(
        "from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=2&from_block=b3",
      ),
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
        new URLSearchParams(
          "from_course=../etc&from_section=s2&from_edition=ed-1&from_content_revision=2",
        ),
      ),
    ).toBeNull();
  });

  it("sectionHref 与来源返回链接编码稳定", () => {
    expect(sectionHref("c1", "s2", "ed-1", "b3")).toBe(
      "/courses/c1/sections/s2?edition=ed-1#block-b3",
    );
    const source = parseCourseSourceParams(
      new URLSearchParams(
        "from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=2&from_block=b3",
      ),
    )!;
    expect(courseSourceSectionHref(source)).toBe(
      "/courses/c1/sections/s2?edition=ed-1#block-b3",
    );
  });
});
