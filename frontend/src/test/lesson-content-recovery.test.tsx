import { testMockCatalog } from "./catalogFixture";
/** test_mock API；结果待确认回读、409 冲突与切课保护（契约 §6.4）。 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import CurriculumManager from "../pages/teacher/CurriculumManager";
import LessonContentEditor from "../pages/teacher/LessonContentEditor";
import { api, post, put } from "../api";
import type { CourseEdition, Curriculum } from "../curriculumTypes";
import type {
  GenerationRecord,
  Lesson,
  LessonBlock,
} from "../lessonTypes";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), put: vi.fn() }));

const chunkContent =
  "while 语句先判断条件再执行循环体，若条件一开始就不成立，循环体一次也不会执行。";

const doc = {
  id: "doc",
  filename: "讲义.docx",
  course_id: "c",
  status: "parsed",
  published: false,
  knowledge_ids: ["kp-while"],
  chunk_count: 1,
  error: "",
  warnings: [],
  embedding_space: "space",
};

const chunks = {
  document_revision: "hash-1",
  chunks: [
    { id: "ch1", page: null, chapter: "4.2", locator: "第 4 段", content: chunkContent },
  ],
};

const citation = {
  id: "cite-1",
  source: {
    kind: "document" as const,
    reference_id: "doc",
    revision: "hash-1",
    locator: "第 4 段",
    quote: chunkContent,
    chunk_id: "ch1",
    char_start: 0,
    char_end: chunkContent.length,
  },
};

const blocks: LessonBlock[] = [
  {
    id: "b-obj",
    type: "objective",
    body: {
      text: "能说明 while 循环先判断后执行的执行顺序。",
      origin: "textbook_based",
      citation_ids: ["cite-1"],
      note: "由原文归纳。",
    },
  },
  {
    id: "b-exp",
    type: "explanation",
    body: { text: chunkContent, origin: "textbook_quote", citation_ids: ["cite-1"], note: "" },
  },
  {
    id: "b-code",
    type: "code",
    language: "c",
    code: {
      text: "int i = 0;\nwhile (i < 3) {\n  i = i + 1;\n}",
      origin: "ai_supplement",
      citation_ids: [],
      note: "",
    },
    explanation: {
      text: "循环体把 i 加到 3 后条件不成立。",
      origin: "ai_supplement",
      citation_ids: [],
      note: "",
    },
    execution_status: "not_run",
  },
  {
    id: "b-pit",
    type: "pitfall",
    mistake: { text: "忘记更新条件变量。", origin: "ai_supplement", citation_ids: [], note: "" },
    correction: { text: "在循环体内递增 i。", origin: "teacher", citation_ids: [], note: "" },
    counterexample: null,
  },
  {
    id: "b-check",
    type: "check",
    activity_id: "act-1",
    mode: "open_response",
    prompt: { text: "条件一开始为假时执行几次？", origin: "teacher", citation_ids: [], note: "" },
    teacher_notes: "对比 do-while。",
  },
];

const generationBase = {
  request_fingerprint: "fp-1",
  version: "lesson-generation.v1" as const,
  edition_id: "ed1",
  section_id: "sec-42",
  input_edition_revision: 0,
  base_edition_id: null,
  previous_content_revision: 0,
  created_by: "t",
  created_at: "2026-10-25T10:00:00Z",
  model: "test_mock-model",
  prompt_version: "lesson-prompt.v1",
  inputs: [{ document_id: "doc", document_revision: "hash-1", chunk_ids: ["ch1"] }],
  context_fingerprint: "cf-1",
  materials_fingerprint: "mf-1",
  teaching_focus: "",
  knowledge_ids: ["kp-while"],
  resource_refs: [],
};

const adoptedGeneration: GenerationRecord = {
  ...generationBase,
  id: "gen-1",
  request_id: "req-1",
  candidate: null,
  disposition: "adopted",
  decided_by: "t",
  decided_at: "2026-10-25T10:05:00Z",
  reason: "核对来源后采纳。",
};

const adoptedLesson: Lesson = {
  version: "lesson-content.v1",
  section_id: "sec-42",
  content_revision: 1,
  active_generation_id: "gen-1",
  title: "4.2 while 循环：先判断再执行",
  knowledge_ids: ["kp-while"],
  relation_refs: [],
  citations: [citation],
  blocks,
  resource_links: [],
  resource_gaps: [],
  generations: [adoptedGeneration],
  last_edit: null,
};

const nodes = [
  {
    id: "sec-42",
    kind: "Section" as const,
    name: "4.2 while 循环：先判断再执行",
    description: "",
    parent_id: "chapter",
    position: 1,
    knowledge_type: "概念" as const,
    is_demo: false,
    source: { kind: "manual" as const, locator: "教师核对" },
  },
  {
    id: "kp-while",
    kind: "KnowledgePoint" as const,
    name: "while 循环",
    description: "",
    parent_id: "sec-42",
    position: 0,
    knowledge_type: "概念" as const,
    is_demo: false,
    source: { kind: "manual" as const, locator: "教师核对" },
  },
];

const v2Curriculum = (lessons: Lesson[]) =>
  ({
    version: "course-ontology.v2",
    nodes,
    relations: [],
    resources: [
      {
        kind: "problem",
        target_id: "p",
        knowledge_ids: ["kp-while"],
        visibility: "student",
        source: { kind: "manual", locator: "教师核对" },
      },
    ],
    extraction: null,
    lessons,
  }) as unknown as Curriculum;

const editionRow = (curriculum: Curriculum, over: Partial<CourseEdition> = {}): CourseEdition => ({
  id: "ed1",
  base_id: "published-1",
  course_id: "c",
  number: 1,
  revision: 0,
  status: "draft",
  origin: "teacher",
  current: false,
  reviews: [],
  curriculum,
  ...over,
});

const catalog = [
  { kind: "problem" as const, id: "p", title: "循环练习题", knowledge_ids: ["kp-while"] },
];

const section = nodes.find(n => n.id === "sec-42")!;

function mountEditor(
  curriculum: Curriculum,
  over: { edition?: CourseEdition } = {},
) {
  const onEdition = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <LessonContentEditor
        edition={over.edition ?? editionRow(curriculum)}
        curriculum={curriculum}
        section={section}
        catalog={catalog}
        editable
        busy={false}
        onEdition={onEdition}
        onWrite={(_stage, run) => run()}
      />
    </QueryClientProvider>,
  );
  return { onEdition };
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(put).mockReset();
});

function mockMaterialApis() {
  vi.mocked(api).mockImplementation(async (path: string) => {
    const catalogPage = testMockCatalog(path, nodes);
    if (catalogPage) return catalogPage as never;
    if (path === "/teacher/materials?course_id=c") return [doc] as never;
    if (path === "/teacher/materials/doc/curriculum-chunks") return chunks as never;
    throw new Error(`Unexpected test_mock request: ${path}`);
  });
}

const selectGenerationInput = async () => {
  await userEvent.click(await screen.findByLabelText("生成材料 讲义.docx"));
  await userEvent.click(await screen.findByLabelText("生成片段 讲义.docx 第 4 段 ch1"));
  await userEvent.click(await within(screen.getByLabelText("生成知识点").closest("fieldset")!).findByRole("button", { name: /^选择知识点/ }));
};

describe("生成结果待确认", () => {
  it("does not retry, reads back the record by request_id and adopts the server state explicitly", async () => {
    mockMaterialApis();
    let serverRow = editionRow(v2Curriculum([]));
    vi.mocked(api).mockImplementation(async (path: string) => {
    const catalogPage = testMockCatalog(path, nodes);
    if (catalogPage) return catalogPage as never;
      if (path === "/teacher/materials?course_id=c") return [doc] as never;
      if (path === "/teacher/materials/doc/curriculum-chunks") return chunks as never;
      if (path === "/teacher/course-editions/ed1") return serverRow as never;
      throw new Error(`Unexpected test_mock request: ${path}`);
    });
    vi.mocked(post).mockRejectedValueOnce(
      Object.assign(new Error("无法连接服务"), { status: 0 }),
    );
    const { onEdition } = mountEditor(v2Curriculum([]));

    await selectGenerationInput();
    await userEvent.click(screen.getByRole("button", { name: "生成内容提案" }));
    expect(await screen.findByText(/结果待确认/)).toBeVisible();
    expect(screen.queryByText(/正在生成并校验提案/)).not.toBeInTheDocument();

    // 不自动重试：POST 只发生一次；request_id 来自带出请求体。
    expect(post).toHaveBeenCalledTimes(1);
    const requestId = (vi.mocked(post).mock.calls[0]![1] as { request_id: string })
      .request_id;
    expect(screen.getByText(new RegExp(`request_id ${requestId}`))).toBeInTheDocument();

    serverRow = editionRow(v2Curriculum([]), { revision: 1 });
    const pendingRow: CourseEdition = {
      ...serverRow,
      curriculum: v2Curriculum([
        {
          ...adoptedLesson,
          content_revision: 0,
          active_generation_id: null,
          blocks: [],
          generations: [
            {
              ...generationBase,
              id: "gen-9",
              request_id: requestId,
              candidate: null,
              disposition: "pending",
            },
          ],
          last_edit: null,
        },
      ]),
    };
    serverRow = pendingRow;
    await userEvent.click(screen.getByRole("button", { name: "核对服务器内容" }));
    expect(await screen.findByText(/匹配 request_id 的生成记录 1 条/)).toBeVisible();
    expect(screen.getAllByText(/待处置/).length).toBeGreaterThan(0);

    await userEvent.click(
      screen.getByRole("button", { name: "采用服务器内容（刷新本节）" }),
    );
    expect(onEdition).toHaveBeenCalledWith(pendingRow);
  });

  it("shows 502 as a definite failure without claiming a saved proposal", async () => {
    mockMaterialApis();
    vi.mocked(post).mockRejectedValueOnce(
      Object.assign(new Error("模型输出不符合生成合同"), { status: 502 }),
    );
    mountEditor(v2Curriculum([]));

    await selectGenerationInput();
    await userEvent.click(screen.getByRole("button", { name: "生成内容提案" }));
    expect(await screen.findByText(/模型输出不符合生成合同/)).toBeVisible();
    expect(screen.queryByText(/结果待确认/)).not.toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(1);
    // 明确失败后由教师决定是否重试，按钮保持可用。
    expect(screen.getByRole("button", { name: "生成内容提案" })).toBeEnabled();
  });
});

describe("处置与保存的冲突恢复", () => {
  it("keeps local text until explicit server adoption and then leaves edit mode", async () => {
    const server = editionRow(v2Curriculum([adoptedLesson]), { revision: 2 });
    vi.mocked(api).mockImplementation(async path => {
    const catalogPage = testMockCatalog(path, nodes);
    if (catalogPage) return catalogPage as never;
      if (path === "/teacher/materials?course_id=c") return [doc] as never;
      if (path === "/teacher/course-editions/ed1") return server as never;
      throw new Error("Unexpected test_mock read: " + path);
    });
    vi.mocked(put).mockRejectedValueOnce(Object.assign(new Error("test_mock lost response"), { status: 504 }));
    const { onEdition } = mountEditor(v2Curriculum([adoptedLesson]));
    await userEvent.click(await screen.findByRole("button", { name: "编辑正文（两层版本保护）" }));
    await userEvent.type(screen.getByLabelText("代码解释文本"), " 本地修改");
    await userEvent.type(screen.getByLabelText("正文保存理由"), "核对服务器版本");
    await userEvent.click(screen.getByRole("button", { name: "保存正文" }));
    await screen.findByText(/结果待确认/);
    await userEvent.click(screen.getByRole("button", { name: "核对服务器内容" }));
    await screen.findByText(/服务器该节 content_revision/);
    expect(screen.getByLabelText("代码解释文本")).toHaveValue("循环体把 i 加到 3 后条件不成立。 本地修改");
    expect(onEdition).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "采用服务器内容（刷新本节）" }));
    expect(onEdition).toHaveBeenCalledWith(server);
    expect(screen.queryByLabelText("代码解释文本")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "编辑正文（两层版本保护）" })).toBeVisible();
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("keeps local edits on a 409 lesson save and reads the server state without replaying", async () => {
    mockMaterialApis();
    let serverRow = editionRow(v2Curriculum([adoptedLesson]));
    vi.mocked(api).mockImplementation(async (path: string) => {
    const catalogPage = testMockCatalog(path, nodes);
    if (catalogPage) return catalogPage as never;
      if (path === "/teacher/materials?course_id=c") return [doc] as never;
      if (path === "/teacher/materials/doc/curriculum-chunks") return chunks as never;
      if (path === "/teacher/course-editions/ed1") return serverRow as never;
      throw new Error(`Unexpected test_mock request: ${path}`);
    });
    vi.mocked(put).mockRejectedValueOnce(
      Object.assign(new Error("内容版本已变化，请刷新"), { status: 409 }),
    );
    const { onEdition } = mountEditor(v2Curriculum([adoptedLesson]));

    await userEvent.click(
      await screen.findByRole("button", { name: "编辑正文（两层版本保护）" }),
    );
    await userEvent.type(screen.getByLabelText("代码解释文本"), "，此处为本地未确认修改。");
    await userEvent.type(screen.getByLabelText("正文保存理由"), "本地修订");
    await userEvent.click(screen.getByRole("button", { name: "保存正文" }));

    expect(await screen.findByText(/结果待确认/)).toBeVisible();
    expect(screen.getByText(/内容版本已变化，请刷新/)).toBeInTheDocument();
    expect(put).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "核对服务器内容" }));
    expect(await screen.findByText(/服务器该节 content_revision：1/)).toBeVisible();

    // 结束核对后本地草稿保留，不会自动套用服务器内容或重放请求。
    await userEvent.click(screen.getByRole("button", { name: "结束核对" }));
    expect(screen.queryByText(/结果待确认/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("代码解释文本")).toHaveValue(
      "循环体把 i 加到 3 后条件不成立。，此处为本地未确认修改。",
    );
    expect(put).toHaveBeenCalledTimes(1);
    expect(onEdition).not.toHaveBeenCalled();

    // 服务器返回新版本时教师可显式采用；本地草稿仍在编辑态。
    serverRow = editionRow(v2Curriculum([adoptedLesson]), { revision: 2 });
    await userEvent.type(screen.getByLabelText("正文保存理由"), "再次保存");
    vi.mocked(put).mockResolvedValueOnce(serverRow as never);
    await userEvent.click(screen.getByRole("button", { name: "保存正文" }));
    await vi.waitFor(() => expect(onEdition).toHaveBeenCalledWith(serverRow));
    expect(put).toHaveBeenCalledTimes(2);
  });
});

describe("课程编排工作台集成", () => {
  it("selects a section, embeds the editor and recovers an uncertain generation through the unified channel", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
    const catalogPage = testMockCatalog(path, nodes);
    if (catalogPage) return catalogPage as never;
      if (path === "/teacher/curriculum/courses")
        return [{ id: "c", title: "C 课程", published_id: null }] as never;
      if (path === "/teacher/courses/c/editions")
        return [{ id: "ed1", number: 1, status: "draft" }] as never;
      if (path === "/teacher/courses/c/resource-catalog") return catalog as never;
      if (path === "/teacher/course-editions/ed1")
        return editionRow(v2Curriculum([adoptedLesson])) as never;
      if (path === "/teacher/materials?course_id=c") return [doc] as never;
      if (path === "/teacher/materials/doc/curriculum-chunks") return chunks as never;
      throw new Error(`Unexpected test_mock request: ${path}`);
    });
    vi.mocked(post).mockRejectedValueOnce(
      Object.assign(new Error("无法连接服务"), { status: 0 }),
    );

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <CurriculumManager initialEditionId="ed1" initialCourseId="c" />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "AI 小节教学内容" }));
    await userEvent.selectOptions(
      await screen.findByLabelText("选择小节"),
      "sec-42",
    );
    expect(await screen.findByText(/小节：/)).toBeInTheDocument();
    expect(screen.getByText(/内容版本 1/)).toBeInTheDocument();

    await userEvent.click(await screen.findByLabelText("生成材料 讲义.docx"));
    await userEvent.click(await screen.findByLabelText("生成片段 讲义.docx 第 4 段 ch1"));
    await userEvent.click(await within(screen.getByLabelText("生成知识点").closest("fieldset")!).findByRole("button", { name: /^选择知识点/ }));
    await userEvent.click(screen.getByRole("button", { name: "生成内容提案" }));

    // 工作台统一恢复通道与编辑器定向回读同时出现；页面不自动重发。
    expect(await screen.findByText(/课程、版本、本地草稿和审核意见已保留/)).toBeVisible();
    expect(screen.getAllByText(/结果待确认/).length).toBeGreaterThanOrEqual(1);
    expect(post).toHaveBeenCalledTimes(1);
    const requestId = (vi.mocked(post).mock.calls[0]![1] as { request_id: string })
      .request_id;

    const pendingRow = editionRow(
      v2Curriculum([
        {
          ...adoptedLesson,
          generations: [
            adoptedGeneration,
            {
              ...generationBase,
              id: "gen-2",
              request_id: requestId,
              candidate: {
                title: "4.2 while 循环：先判断再执行",
                knowledge_ids: ["kp-while"],
                relation_refs: [],
                citations: [citation],
                blocks: blocks.slice(0, 2),
                resource_links: [],
                warnings: [],
              },
              disposition: "pending",
            },
          ],
        },
      ]),
      { revision: 1 },
    );
    vi.mocked(api).mockImplementation(async (path: string) => {
    const catalogPage = testMockCatalog(path, nodes);
    if (catalogPage) return catalogPage as never;
      if (path === "/teacher/course-editions/ed1") return pendingRow as never;
      if (path === "/teacher/curriculum/courses")
        return [{ id: "c", title: "C 课程", published_id: null }] as never;
      if (path === "/teacher/courses/c/editions")
        return [{ id: "ed1", number: 1, status: "draft" }] as never;
      if (path === "/teacher/courses/c/resource-catalog") return catalog as never;
      if (path === "/teacher/materials?course_id=c") return [doc] as never;
      if (path === "/teacher/materials/doc/curriculum-chunks") return chunks as never;
      throw new Error(`Unexpected test_mock request: ${path}`);
    });
    await userEvent.click(screen.getByRole("button", { name: "核对服务器内容" }));
    expect(await screen.findByText(/匹配 request_id 的生成记录 1 条/)).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "采用服务器内容（刷新本节）" }),
    );

    // 采用服务器内容后，本节显示服务器上的待处置提案；整体仍走既有送审/审核/发布。
    expect(await screen.findByText(/待处置生成提案/)).toBeVisible();
    expect(screen.getByLabelText("编排课程")).toBeEnabled();
    expect(post).toHaveBeenCalledTimes(1);
  });
});
