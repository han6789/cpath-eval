import { testMockCatalog } from "./catalogFixture";
/** test_mock 数据与 API；两层 CAS、来源逐字校验与发布指纹由后端 lesson 服务测试覆盖（契约 §8）。 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import LessonContentEditor from "../pages/teacher/LessonContentEditor";
import LessonBlocks from "../pages/courses/LessonBlocks";
import LessonContentPreview from "../pages/teacher/LessonContentPreview";
import { api, post, put } from "../api";
import type { CourseEdition, Curriculum } from "../curriculumTypes";
import type {
  GenerationRecord,
  Lesson,
  LessonBlock,
  LessonCitation,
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
  chunk_count: 2,
  error: "",
  warnings: [],
  embedding_space: "space",
};

const chunks = {
  document_revision: "hash-1",
  chunks: [
    { id: "ch1", page: null, chapter: "4.2", locator: "第 4 段", content: chunkContent },
    { id: "ch2", page: null, chapter: "4.2", locator: "第 5 段", content: "长".repeat(8200) },
  ],
};

const citation: LessonCitation = {
  id: "cite-1",
  source: {
    kind: "document",
    reference_id: "doc",
    revision: "hash-1",
    locator: "第 4 段",
    quote: chunkContent,
    chunk_id: "ch1",
    char_start: 0,
    char_end: chunkContent.length,
  },
};

const adoptedBlocks: LessonBlock[] = [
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
    body: {
      text: chunkContent,
      origin: "textbook_quote",
      citation_ids: ["cite-1"],
      note: "",
    },
  },
  {
    id: "b-code",
    type: "code",
    language: "c",
    code: {
      text: "int i = 0;\nwhile (i < 3) {\n  i = i + 1;\n}",
      origin: "ai_supplement",
      citation_ids: [],
      note: "示例由 AI 补充。",
    },
    explanation: {
      text: "循环体把 i 加到 3 后条件不成立，循环结束。",
      origin: "ai_supplement",
      citation_ids: [],
      note: "",
    },
    execution_status: "not_run",
  },
  {
    id: "b-pit",
    type: "pitfall",
    mistake: {
      text: "忘记在循环体内更新条件变量，导致死循环。",
      origin: "ai_supplement",
      citation_ids: [],
      note: "",
    },
    correction: {
      text: "在循环体内让 i 递增，并核对循环结束条件。",
      origin: "teacher",
      citation_ids: [],
      note: "",
    },
    counterexample: null,
  },
  {
    id: "b-check",
    type: "check",
    activity_id: "act-1",
    mode: "open_response",
    prompt: {
      text: "如果条件一开始为假，while 的循环体会执行几次？",
      origin: "teacher",
      citation_ids: [],
      note: "",
    },
    teacher_notes: "提示学生区分 while 与 do-while 的差异。",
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

const pendingGeneration: GenerationRecord = {
  ...generationBase,
  id: "gen-2",
  request_id: "req-2",
  candidate: {
    title: "4.2 while 循环：先判断再执行",
    knowledge_ids: ["kp-while"],
    relation_refs: [],
    citations: [citation],
    blocks: adoptedBlocks.slice(0, 2),
    resource_links: [],
    warnings: ["原文未覆盖 do-while 对比，建议教师补充。"],
  },
  disposition: "pending",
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
  blocks: adoptedBlocks,
  resource_links: [{ kind: "problem", target_id: "p" }],
  resource_gaps: [
    { kind: "video", reason: "本节尚未关联可用视频；系统暂不支持视频资源。" },
  ],
  generations: [adoptedGeneration],
  last_edit: {
    actor_id: "t",
    at: "2026-10-25T10:06:00Z",
    reason: "采纳生成提案并核对。",
    edition_revision: 1,
  },
};

const nodes = [
  {
    id: "chapter",
    kind: "Chapter" as const,
    name: "第四章",
    description: "",
    parent_id: "c",
    position: 0,
    knowledge_type: "概念" as const,
    is_demo: false,
    source: { kind: "manual" as const, locator: "教师核对" },
  },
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
    description: "先判断再执行的循环。",
    parent_id: "sec-42",
    position: 0,
    knowledge_type: "概念" as const,
    is_demo: false,
    source: { kind: "manual" as const, locator: "教师核对" },
  },
  {
    id: "kp-do",
    kind: "KnowledgePoint" as const,
    name: "do-while 循环",
    description: "先执行再判断的循环。",
    parent_id: "sec-42",
    position: 1,
    knowledge_type: "概念" as const,
    is_demo: false,
    source: { kind: "manual" as const, locator: "教师核对" },
  },
];

const relations = [
  {
    source: "kp-while",
    target: "kp-do",
    kind: "SIMILAR_TO" as const,
    reason: "两种循环结构对比。",
    provenance: { kind: "manual" as const, locator: "教师核对" },
  },
];

const v1Curriculum: Curriculum = {
  version: "course-ontology.v1",
  nodes,
  relations,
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
};

const v2Curriculum = (lessons: Lesson[]) =>
  ({
    ...v1Curriculum,
    version: "course-ontology.v2",
    lessons,
  }) as unknown as Curriculum;

const editionRow: CourseEdition = {
  id: "ed1",
  base_id: "published-1",
  course_id: "c",
  number: 1,
  revision: 0,
  status: "draft",
  origin: "teacher",
  current: false,
  reviews: [],
  curriculum: v2Curriculum([]),
};

const catalog = [
  { kind: "problem" as const, id: "p", title: "循环练习题", knowledge_ids: ["kp-while"] },
  { kind: "card" as const, id: "card-1", title: "while 知识卡", knowledge_ids: ["kp-while"] },
];

const section = nodes.find(n => n.id === "sec-42")!;

function mockBase() {
  vi.mocked(api).mockImplementation(async (path: string) => {
    const catalogPage = testMockCatalog(path, nodes);
    if (catalogPage) return catalogPage as never;
    if (path === "/teacher/materials?course_id=c") return [doc] as never;
    if (path === "/teacher/materials/doc/curriculum-chunks") return chunks as never;
    throw new Error(`Unexpected test_mock request: ${path}`);
  });
}

function mountEditor(
  curriculum: Curriculum,
  over: {
    editable?: boolean;
    onWrite?: (stage: string, run: () => Promise<CourseEdition>) => Promise<CourseEdition>;
  } = {},
) {
  const onEdition = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <LessonContentEditor
        edition={editionRow}
        curriculum={curriculum}
        section={section}
        catalog={catalog}
        editable={over.editable ?? true}
        busy={false}
        onEdition={onEdition}
        onWrite={over.onWrite ?? ((_stage, run) => run())}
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

describe("LessonContentEditor 生成与预算", () => {
  it("test_mock: selecting another resource preserves the independently selected problem", async () => {
    mockBase();
    vi.mocked(post).mockResolvedValueOnce({ ...editionRow, revision: 1 } as never);
    mountEditor(v2Curriculum([]));
    await userEvent.click(await screen.findByLabelText("生成材料 讲义.docx"));
    await userEvent.click(await screen.findByLabelText("生成片段 讲义.docx 第 4 段 ch1"));
    await userEvent.click(await within(screen.getByLabelText("生成知识点").closest("fieldset")!).findByRole("button", { name: "选择知识点 while 循环" }));
    await userEvent.click(await within(screen.getByLabelText("生成练习引用").closest("fieldset")!).findByRole("button", { name: "选择题目 循环练习题" }));
    await userEvent.selectOptions(screen.getByLabelText("生成资源引用"), "card:card-1");
    await userEvent.click(screen.getByRole("button", { name: "生成内容提案" }));
    expect(post).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      resource_refs: [{ kind: "problem", target_id: "p" }, { kind: "card", target_id: "card-1" }],
    }));
  });
  it("enforces the material/chunk budget and posts the contract payload", async () => {
    mockBase();
    vi.mocked(post).mockResolvedValueOnce({ ...editionRow, revision: 1 } as never);
    const { onEdition } = mountEditor(v2Curriculum([]));

    expect(screen.getByText(/尚无已采纳正文/)).toBeInTheDocument();
    await userEvent.click(await screen.findByLabelText("生成材料 讲义.docx"));
    await userEvent.click(await screen.findByLabelText("生成片段 讲义.docx 第 4 段 ch1"));
    await userEvent.click(await screen.findByLabelText("生成片段 讲义.docx 第 5 段 ch2"));
    expect(screen.getByText(/已超过 8000 字符上限/)).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "生成内容提案" });
    expect(submit).toBeDisabled();
    await userEvent.click(await screen.findByLabelText("生成片段 讲义.docx 第 5 段 ch2"));
    await userEvent.click(await within(screen.getByLabelText("生成知识点").closest("fieldset")!).findByRole("button", { name: "选择知识点 while 循环" }));
    await userEvent.type(screen.getByLabelText("生成教学重点"), "讲清先判断再执行");
    expect(submit).toBeEnabled();
    await userEvent.click(submit);

    expect(await screen.findByRole("button", { name: "生成内容提案" })).toBeEnabled();
    expect(onEdition).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      "/teacher/course-editions/ed1/sections/sec-42/generate-lesson",
      {
        revision: 0,
        expected_edition_id: "published-1",
        request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        materials: [
          {
            document_id: "doc",
            document_revision: "hash-1",
            chunk_ids: ["ch1"],
          },
        ],
        knowledge_ids: ["kp-while"],
        resource_refs: [],
        teaching_focus: "讲清先判断再执行",
      },
    );
  });

  it("shows the v1 upgrade note for legacy drafts without lessons", async () => {
    mockBase();
    mountEditor(v1Curriculum);
    expect(screen.getByText(/当前草稿为 v1 结构/)).toBeInTheDocument();
    expect(screen.getByText(/生成教学内容提案/)).toBeInTheDocument();
  });
});

describe("LessonContentEditor 提案处置", () => {
  it("requires a reason, then resolves the pending proposal via the dedicated endpoint", async () => {
    mockBase();
    vi.mocked(post).mockResolvedValueOnce({ ...editionRow, revision: 1 } as never);
    const { onEdition } = mountEditor(
      v2Curriculum([
        { ...adoptedLesson, generations: [adoptedGeneration, pendingGeneration] },
      ]),
    );

    expect(await screen.findByText(/待处置生成提案/)).toBeInTheDocument();
    expect(screen.getByText(/模型提示：原文未覆盖 do-while 对比/)).toBeInTheDocument();
    expect(screen.getAllByText(/据教材编写（AI 转述）/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /采纳为正式正文/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "编辑正文（两层版本保护）" })).toBeDisabled();

    await userEvent.type(screen.getByLabelText("提案处置理由"), "核对来源无误");
    await userEvent.click(screen.getByRole("button", { name: /采纳为正式正文/ }));
    await vi.waitFor(() => expect(onEdition).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith(
      "/teacher/course-editions/ed1/sections/sec-42/lesson-generations/gen-2/resolve",
      { revision: 0, action: "adopt", reason: "核对来源无误" },
    );
  });
});

describe("LessonContentEditor 查看与预览", () => {
  it("marks origins, keeps teacher notes teacher-only and flags inference before submit", async () => {
    mockBase();
    const withInference: Lesson = {
      ...adoptedLesson,
      blocks: [
        ...adoptedBlocks,
        {
          id: "b-inf",
          type: "explanation",
          body: {
            text: "推测：do-while 更适合交互输入场景。",
            origin: "inference",
            citation_ids: [],
            note: "待核实：原文未提及 do-while。",
          },
        },
      ],
    };
    mountEditor(v2Curriculum([withInference]));

    expect(await screen.findByText(/内容版本 1/)).toBeInTheDocument();
    expect(screen.getByText(/不声称编译或评测通过/)).toBeInTheDocument();
    expect(
      screen.getByText(/提示学生区分 while 与 do-while 的差异。/),
    ).toBeInTheDocument();
    expect(screen.getByText(/正文仍包含“待核实推测”/)).toBeInTheDocument();
    expect(screen.getAllByText(/教材原文（逐字引用）/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/第 4 段/).length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole("button", { name: "预览学生视图" }));
    const preview = within(screen.getByLabelText("小节学生视图预览"));
    expect(preview.getByText(/（教师批注不进入学生视图）/)).toBeInTheDocument();
    expect(
      preview.queryByText(/提示学生区分 while 与 do-while/),
    ).not.toBeInTheDocument();
    expect(preview.getByRole("link", { name: /循环练习题/ })).toHaveAttribute(
      "href",
      "/practice/p",
    );
    expect(preview.getByText(/视频缺口：/)).toBeInTheDocument();
  });
});

describe("LessonContentEditor 编辑与保存", () => {
  it("starts with one free lecture and saves Markdown without mandatory template blocks", async () => {
    mockBase();
    vi.mocked(post).mockResolvedValueOnce({ ...editionRow, revision: 1 } as never);
    mountEditor(v2Curriculum([]));
    await userEvent.click(await screen.findByRole("button", { name: "从空白编写小节" }));
    const input = screen.getByLabelText("讲解文本");
    expect(input.closest(".lesson-text-editor")!.querySelector("details")).not.toHaveAttribute("open");
    const markdown = "## 循环\n\n- **先判断**条件\n\n" + "讲义内容。".repeat(450);
    fireEvent.change(input, { target: { value: markdown } });
    expect(screen.queryByText(/缺少必需内容/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存正文" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "保存正文" }));
    await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post).toHaveBeenCalledWith("/teacher/course-editions/ed1/sections/sec-42/teacher-lesson", expect.objectContaining({
      content_revision: 0,
      content: expect.objectContaining({ blocks: [expect.objectContaining({
        type: "explanation", body: expect.objectContaining({ text: markdown, origin: "teacher" }),
      })] }),
    }));
    expect(put).not.toHaveBeenCalled();
  });

  it("marks a rewritten quote as teacher writing and keeps its citation", async () => {
    mockBase();
    vi.mocked(put).mockResolvedValueOnce({ ...editionRow, revision: 1 } as never);
    mountEditor(v2Curriculum([adoptedLesson]));
    await userEvent.click(await screen.findByRole("button", { name: "编辑正文（两层版本保护）" }));
    fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "教师重新解释先判断的过程。" } });
    await userEvent.type(screen.getByLabelText("正文保存理由"), "改写讲解");
    await userEvent.click(screen.getByRole("button", { name: "保存正文" }));
    await vi.waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(put).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      content: expect.objectContaining({ blocks: expect.arrayContaining([expect.objectContaining({
        id: "b-exp", body: expect.objectContaining({ origin: "teacher", citation_ids: ["cite-1"] }),
      })]) }),
    }));
  });

  it("allows optional teaching blocks and posts the write DTO without execution_status", async () => {
    mockBase();
    vi.mocked(put).mockResolvedValueOnce({ ...editionRow, revision: 1 } as never);
    mountEditor(v2Curriculum([adoptedLesson]));

    await userEvent.click(
      await screen.findByRole("button", { name: "编辑正文（两层版本保护）" }),
    );
    await userEvent.click(screen.getAllByRole("button", { name: "移除此块" })[3]!);
    expect(screen.queryByText(/缺少必需内容/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存正文" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "+ 易错点" }));
    await userEvent.type(
      screen.getByLabelText("常见错误文本"),
      "把 while 条件后的结构写成逗号。",
    );
    await userEvent.type(screen.getByLabelText("更正文本"), "条件后直接跟循环体。");
    // 栏目可选，但未填保存理由时仍然不允许提交。
    expect(screen.getByRole("button", { name: "保存正文" })).toBeDisabled();

    await userEvent.type(screen.getByLabelText("代码解释文本"), "循环结束后 i 等于 3。");
    await userEvent.click(screen.getByRole("button", { name: "+ 理解检查" }));
    await userEvent.type(screen.getAllByLabelText("理解检查文本")[1]!, "请举出零次执行的场景。");
    await userEvent.type(screen.getByLabelText("正文保存理由"), "修正解释并补充检查");
    expect(screen.getByRole("button", { name: "保存正文" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "保存正文" }));

    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    const [path, body] = vi.mocked(put).mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(path).toBe("/teacher/course-editions/ed1/sections/sec-42/lesson");
    expect(body).toMatchObject({
      revision: 0,
      content_revision: 1,
      reason: "修正解释并补充检查",
    });
    const content = body.content as {
      title: string;
      knowledge_ids: string[];
      blocks: Record<string, unknown>[];
    };
    expect(content.title).toBe("4.2 while 循环：先判断再执行");
    expect(content.knowledge_ids).toEqual(["kp-while"]);
    const code = content.blocks.find(b => b.type === "code")!;
    expect(code).not.toHaveProperty("execution_status");
    expect(String((code.explanation as { text: string }).text)).toContain(
      "循环结束后 i 等于 3。",
    );
    expect(code.code).toMatchObject({
      text: "int i = 0;\nwhile (i < 3) {\n  i = i + 1;\n}",
      origin: "ai_supplement",
    });
    const checks = content.blocks.filter(b => b.type === "check");
    expect(checks).toHaveLength(2);
    expect(String(checks[1]!.activity_id)).toMatch(/^[0-9a-f-]{36}$/);
    // 已有块 ID 保留，仅新增手工块由前端生成 UUID（契约 §6.2）。
    expect(content.blocks.find(b => b.id === "b-code")).toBeTruthy();
  });
});

it("renders Markdown consistently in preview and student reading without interpreting HTML", () => {
  const block = { id: "lecture", type: "explanation" as const, body: {
    text: '## 条件判断\n\n- **先判断**再执行\n\n<img src=x onerror="alert(1)">',
    origin: "teacher" as const, citation_ids: [], note: "",
  } };
  const { container } = render(<>
    <LessonContentPreview title="循环讲义" blocks={[block]} citations={[]} knowledgeIds={[]}
      relationRefs={[]} resourceLinks={[]} resourceGaps={[]} nodes={[]} catalog={[]} variant="draft" />
    <LessonBlocks blocks={[block]} citations={[]} readBlockIds={new Set()} canMarkRead={false}
      onMarkRead={vi.fn()} onAskTutor={vi.fn()} tutorBusyId={null} />
  </>);
  expect(screen.getAllByRole("heading", { name: "条件判断" })).toHaveLength(2);
  expect(screen.getAllByText("先判断")).toHaveLength(2);
  expect(container.querySelectorAll("strong")).toHaveLength(2);
  expect(container.querySelector("img")).toBeNull();
});
