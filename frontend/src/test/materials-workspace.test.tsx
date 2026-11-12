import { beforeEach, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, post, put } from "../api";
import { materialStages } from "../pages/teacher/materialWorkbench";
import MaterialsWorkspace from "../pages/teacher/MaterialsWorkspace";
import CourseMaterials from "../pages/teacher/CourseMaterials";
import CourseKnowledgeGraph from "../pages/teacher/CourseKnowledgeGraph";
import type { CourseDocument } from "../types";
import type { CourseEdition } from "../curriculumTypes";

// test_mock: controlled API results exercise frontend boundaries, not real-service acceptance.
vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock("../CourseSources", () => ({
  default: () => <div>检索来源</div>,
  downloadMaterial: vi.fn(),
}));
vi.mock("../features/knowledge-map/MapCanvas", () => ({ default: () => <div>test_mock 地图画布</div> }));
const tap = vi.hoisted(() => ({
  handler: null as null | ((event: { target: { id: () => string } }) => void),
}));
vi.mock("cytoscape", () => ({
  default: () => ({
    on: (_: string, _selector: string, handler: typeof tap.handler) => {
      tap.handler = handler;
    },
    resize: vi.fn(),
    fit: vi.fn(),
    destroy: vi.fn(),
  }),
}));
const source = {
  kind: "document" as const,
  reference_id: "doc",
  locator: "第 3 行",
  revision: "hash",
  quote: "变量与赋值用于保存计算结果。",
};
const doc: CourseDocument = {
  id: "doc",
  course_id: "c",
  filename: "变量讲义.md",
  status: "indexed",
  published: false,
  chunk_count: 1,
  knowledge_ids: [],
  error: "",
  warnings: [],
  embedding_space: "old-space",
  processing: {
    upload: "complete",
    parse: "complete",
    chunk: "complete",
    embedding: "complete",
    index: "pending",
    vector_count: 1,
    error: "",
  },
};
const edition: CourseEdition = {
  id: "e",
  course_id: "c",
  number: 9,
  revision: 3,
  status: "draft",
  origin: "extraction_candidate",
  current: false,
  reviews: [],
  curriculum: {
    version: "course-ontology.v1",
    nodes: [
      {
        id: "ch",
        kind: "Chapter",
        parent_id: "c",
        name: "基础章",
        description: "",
        position: 0,
        knowledge_type: "概念",
        is_demo: false,
        source,
      },
      {
        id: "s",
        kind: "Section",
        parent_id: "ch",
        name: "变量小节",
        description: "",
        position: 0,
        knowledge_type: "概念",
        is_demo: false,
        source,
      },
      {
        id: "k",
        kind: "KnowledgePoint",
        parent_id: "s",
        name: "变量与赋值",
        description: "模型概念说明",
        position: 0,
        knowledge_type: "概念",
        is_demo: false,
        source,
      },
    ],
    relations: [],
    resources: [],
    extraction: {
      version: "course-extraction.v1",
      document_id: "doc",
      document_revision: "hash",
      event_key: "key",
      model: "test_mock",
      intent: "concepts",
      chunk_ids: ["chunk"],
      nodes: [
        {
          node_id: "k",
          kind: "KnowledgePoint",
          name: "变量与赋值",
          source,
          confidence: 0.8,
          matches: [],
          resolution: "pending",
          target_id: null,
        },
      ],
      relations: [],
      warnings: [],
    },
  },
};
let row: CourseEdition;
function Location() {
  const l = useLocation();
  return <output aria-label="当前资料路由">{l.search}</output>;
}
function mount(child: React.ReactNode, path = "/teacher/courses/c/materials") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        {child}
        <Location />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  row = structuredClone(edition);
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(put).mockReset();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/materials/courses" || path === "/teacher/curriculum/courses")
      return [{ id: "c", title: "C 课程", published_id: "e" }] as never;
    if (path === "/teacher/materials?course_id=c") return [doc] as never;
    if (path.startsWith("/courses/c/knowledge-map")) return {
      course_id: "c", title: "C 课程", status: "published", edition_id: "published", number: 8,
      counts: { chapters: 1, sections: 1, knowledge_points: 1 }, edges: [],
      nodes: [{ id: "c", kind: "Course", name: "C 课程", parent_id: null, position: 0, description: "", source: null, chapter_id: null, section_ids: [] },
        ...row.curriculum.nodes.map(n => ({ ...n, chapter_id: "ch", section_ids: n.kind === "KnowledgePoint" ? ["s"] : [] }))],
    } as never;
    if (path === "/courses/c/structure")
      return {
        status: "published",
        edition_id: "published",
        number: 8,
        nodes: row.curriculum.nodes,
        relations: [],
        resources: [],
      } as never;
    if (path === "/teacher/courses/c/editions")
      return [
        { id: "e", number: 9, status: row.status, origin: row.origin },
      ] as never;
    if (path === "/teacher/course-editions/e") return row as never;
    if (path === "/teacher/materials/doc/curriculum-chunks")
      return {
        document_revision: "hash",
        chunks: [
          {
            id: "chunk",
            locator: "第 3 行",
            chapter: "基础章",
            content: source.quote,
          },
        ],
      } as never;
    throw new Error("Unexpected " + path);
  });
});

it("test_mock: stored vectors and document publication do not imply a current index", () => {
  const stages = materialStages(doc);
  expect(stages.find((s) => s.label === "向量生成")?.state).toBe("complete");
  expect(stages.find((s) => s.label === "检索索引")?.state).toBe("pending");
  expect(stages.find((s) => s.label === "资料发布")?.state).toBe("private");
});

it("test_mock: library keeps uploading in a separate panel and shows actual processing states", async () => {
  mount(<MaterialsWorkspace course="c" onCourseChange={vi.fn()} />);
  await screen.findByText(doc.filename);
  expect(screen.queryByLabelText("课程文件")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("资料检索问题")).not.toBeInTheDocument();
  const stages = screen.getByLabelText(`${doc.filename}处理状态`);
  expect(within(stages).getByText("待处理")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^发布$/ })).toBeDisabled();
  expect(screen.getByRole("link", { name: "上传教学资料" })).toHaveAttribute(
    "href",
    "/teacher/courses/c/materials?panel=upload",
  );
});

it("test_mock: source details open in a dialog, show true chunks and close without writing", async () => {
  mount(<MaterialsWorkspace course="c" onCourseChange={vi.fn()} />);
  await userEvent.click(
    await screen.findByRole("button", { name: "查看原文与处理详情" }),
  );
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByText(source.quote!)).toBeVisible();
  expect(within(dialog).getByText("1 个文本块 · 1 个向量")).toBeInTheDocument();
  await userEvent.click(
    within(dialog).getByRole("button", { name: "关闭详情" }),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
});

it("test_mock: choose-extraction action carries the exact document and edition", async () => {
  mount(
    <MaterialsWorkspace course="c" onCourseChange={vi.fn()} />,
    "/teacher/courses/c/materials?edition=e",
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "选择片段并抽取" }),
  );
  expect(await screen.findByLabelText("抽取资料")).toHaveValue("doc");
  expect(screen.getByLabelText("当前资料路由")).toHaveTextContent(
    "document=doc",
  );
  expect(screen.getByLabelText("当前资料路由")).toHaveTextContent("edition=e");
  expect(post).not.toHaveBeenCalled();
});

it("test_mock: unresolved candidates block continuation; saved decisions still do not publish", async () => {
  vi.mocked(post).mockImplementation(async () => {
    row = structuredClone(row);
    row.revision++;
    row.curriculum.extraction!.nodes[0].resolution = "keep";
    return row as never;
  });
  mount(
    <MaterialsWorkspace course="c" onCourseChange={vi.fn()} />,
    "/teacher/courses/c/materials?panel=review&edition=e",
  );
  expect(
    await screen.findByRole("button", { name: "进入课程编排" }),
  ).toBeDisabled();
  await userEvent.selectOptions(
    screen.getByLabelText("处理节点 变量与赋值"),
    "keep",
  );
  expect(screen.getByText("本地选择：保留")).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "保存候选处理，继续课程编排" }),
  );
  const next = await screen.findByRole("link", { name: "进入课程编排 →" });
  expect(next).toHaveAttribute(
    "href",
    "/teacher/courses/c/curriculum?edition=e",
  );
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(
    "/teacher/course-editions/e/resolve-candidates",
    {
      revision: 3,
      nodes: [{ node_id: "k", action: "keep", target_id: null }],
      relations: [],
    },
  );
  expect(screen.getByText(/候选处置不等于正式发布/)).toBeInTheDocument();
});

it("test_mock: foreign edition results never display their candidates", async () => {
  row.course_id = "foreign";
  mount(
    <MaterialsWorkspace course="c" onCourseChange={vi.fn()} />,
    "/teacher/courses/c/materials?panel=review&edition=e",
  );
  await screen.findByText("所选版本不属于当前课程，请重新选择。");
  expect(
    screen.queryByLabelText("处理节点 变量与赋值"),
  ).not.toBeInTheDocument();
});

it("test_mock: extraction conflict preserves source selection and offers history without retrying", async () => {
  vi.mocked(post).mockRejectedValue(Object.assign(new Error("课程上下文已变化"), { status: 409 }));
  mount(
    <MaterialsWorkspace course="c" onCourseChange={vi.fn()} />,
    "/teacher/courses/c/materials?panel=extract&document=doc&edition=e",
  );
  await userEvent.click(await screen.findByRole("checkbox"));
  const generate = screen.getByRole("button", { name: "生成课程候选草稿" });
  await waitFor(() => expect(generate).toBeEnabled());
  await userEvent.click(generate);
  await screen.findByText(/本次未保存新候选/);
  expect(screen.getByRole("checkbox")).toBeChecked();
  expect(post).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "查看已有知识审核记录" }));
  await screen.findByLabelText("选择知识审核版本");
  expect(screen.getByLabelText("当前资料路由")).toHaveTextContent("panel=review");
  expect(post).toHaveBeenCalledTimes(1);
});

it("test_mock: publication history is read-only and keeps the existing review provenance", async () => {
  row.status = "published";
  row.curriculum.extraction!.nodes[0].resolution = "merge";
  mount(
    <MaterialsWorkspace course="c" onCourseChange={vi.fn()} />,
    "/teacher/courses/c/materials?panel=review&edition=e",
  );
  await screen.findByText(/所在版本已发布；此处处置仅作审阅依据/);
  expect(
    screen.queryByRole("button", { name: /保存候选处理/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText(/候选说明（模型生成，需教师核实）：模型概念说明/),
  ).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});

it("test_mock: index failure keeps the uploaded record and does not claim publication", async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/teacher/materials")
      return { ...doc, status: "parsed" } as never;
    if (path === "/materials/courses")
      return [{ id: "c", title: "C 课程" }] as never;
    if (path === "/teacher/materials?course_id=c") return [] as never;
    if (path === "/courses/c/structure")
      return { status: "published", nodes: [] } as never;
    throw new Error(path);
  });
  vi.mocked(post).mockRejectedValue(new Error("Embedding 连接失败"));
  mount(<CourseMaterials mode="materials" view="upload" initialCourseId="c" />);
  await userEvent.upload(
    screen.getByLabelText("课程文件"),
    new File(["真实上传合同测试"], "lesson.md", { type: "text/markdown" }),
  );
  fireEvent.submit(screen.getByLabelText("课程文件").closest("form")!);
  await screen.findByText(/文件上传和解析结果已经保存，索引操作尚未确认完成/);
  expect(
    screen.queryByRole("button", { name: "发布" }),
  ).not.toBeInTheDocument();
  expect(put).not.toHaveBeenCalled();
});

it("test_mock: preparation upload parses without indexing and continues in the same workspace", async () => {
  const analyze = vi.fn();
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => path === "/teacher/materials" ? { ...doc, status: "parsed", error: "" } as never : read(path, options));
  mount(<CourseMaterials mode="materials" view="upload" initialCourseId="c" preparationMode onAnalyze={analyze} />);
  await userEvent.upload(screen.getByLabelText("课程文件"), new File(["test_mock material"], "lesson.md", { type: "text/markdown" }));
  expect(screen.getByRole("button", { name: "上传并解析" })).toBeEnabled();
  fireEvent.submit(screen.getByLabelText("课程文件").closest("form")!);
  await userEvent.click(await screen.findByRole("button", { name: "下一步：分析与知识审核" }));
  expect(analyze).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled(); expect(put).not.toHaveBeenCalled();
});

it("test_mock: a deduplicated upload with an obsolete index never reports current indexing success", async () => {
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (path === "/teacher/materials") return doc as never;
    return read(path, options);
  });
  mount(<CourseMaterials mode="materials" view="upload" initialCourseId="c" />);
  await userEvent.upload(screen.getByLabelText("课程文件"), new File(["existing"], "lesson.md", { type: "text/markdown" }));
  await userEvent.click(screen.getByRole("button", { name: "仅导入解析，用于候选构图" }));
  await screen.findByText(/当前检索索引尚未确认完成/);
  expect(screen.queryByText(/检索索引已建立或复用/)).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
});

it("test_mock: graph selection exposes full chapter ancestry and a versioned section-editor entry", async () => {
  mount(<CourseKnowledgeGraph initialCourseId="c" />);
  await userEvent.type(await screen.findByLabelText("搜索课程知识点"), "变量");
  await userEvent.click(await screen.findByRole("button", { name: /变量与赋值.*基础章/ }));
  expect(screen.getByText("C 课程 / 基础章 / 变量小节 / 变量与赋值")).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "变量小节 →" }),
  ).toHaveAttribute(
    "href",
    "/teacher/courses/c/curriculum?editor=lessons&section=s&edition=published",
  );
  expect(screen.getByRole("link", { name: "查看资料原文 →" })).toHaveAttribute(
    "href",
    "/teacher/courses/c/materials?panel=library&document=doc&edition=published",
  );
  expect(post).not.toHaveBeenCalled();
});
