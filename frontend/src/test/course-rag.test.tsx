import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api, post, put } from "../api";
import CourseMaterials from "../pages/teacher/CourseMaterials";
import Chat from "../pages/Chat";
import CourseSources from "../CourseSources";
import AnswerText from "../components/AnswerText";
import type { CourseRetrieval } from "../types";

vi.mock("../api", () => ({
  api: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  token: () => "test_mock",
}));
const doc = {
  id: "doc",
  filename: "输入输出讲义.txt",
  course_id: "course",
  status: "indexed",
  published: false,
  chunk_count: 1,
  knowledge_ids: ["kp"],
  warnings: [],
  error: "",
};
const retrieval: CourseRetrieval = {
  version: "course-retrieval.v1",
  status: "available",
  message: "检索片段仅提供课程依据。",
  sources: [
    {
      chunk_id: "chunk",
      document_id: "doc",
      document_name: doc.filename,
      course_id: "course",
      page: null,
      chapter: "输入输出",
      locator: "第 1–3 行",
      excerpt: "使用 scanf 读取整数，核对变量类型。",
      similarity: 0.8,
      document_revision: "revision",
    },
  ],
  resource_gaps: [
    { knowledge_id: "kp", kind: "exercise", message: "当前知识缺少适用练习。" },
  ],
};

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(put).mockReset();
});

function mount(child: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{child}</MemoryRouter>
    </QueryClientProvider>,
  );
}

it.each([
  ["lecture.txt", "text/plain"],
  [
    "test_mock.docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
])(
  "imports multipart %s, indexes it and publishes only by explicit teacher action",
  async (filename, contentType) => {
    let uploaded = false;
    vi.mocked(api).mockImplementation(async (path, options) => {
      if (path === "/materials/courses")
        return [{ id: "course", title: "C 语言课程" }] as never;
      if (path === "/knowledge")
        return [{ id: "kp", chapter: "第一章", name: "输入输出" }] as never;
      if (path === "/teacher/materials") {
        expect(options?.body).toBeInstanceOf(FormData);
        const form = options?.body as FormData;
        expect(form.get("course_id")).toBe("course");
        expect(form.get("file")).toBeInstanceOf(File);
        expect((form.get("file") as File).name).toBe(filename);
        uploaded = true;
        return { ...doc, status: "parsed" } as never;
      }
      return (uploaded ? [doc] : []) as never;
    });
    vi.mocked(post).mockResolvedValue(doc);
    vi.mocked(put).mockResolvedValue({ ...doc, published: true });
    mount(<CourseMaterials />);
    await screen.findByRole("option", { name: "C 语言课程" });
    const user = userEvent.setup();
    await user.upload(
      screen.getByLabelText("课程文件"),
      new File(["test_mock upload bytes"], filename, { type: contentType }),
    );
    expect(
      (screen.getByLabelText("课程文件") as HTMLInputElement).files,
    ).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "导入并建立索引" }),
    ).toBeEnabled();
    // JSDOM reports valueMissing for user-event's populated FileList; dispatch the actual form handler.
    fireEvent.submit(screen.getByLabelText("课程文件").closest("form")!);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/teacher/materials/doc/index"),
    );
    expect(put).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: /^发布$/ }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/teacher/materials/doc", {
        published: true,
        knowledge_ids: ["kp"],
      }),
    );
  },
);

it("shows persisted course citations inside the existing tutor history", async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/chat/sessions")
      return [
        { id: "session", problem_id: "p", created_at: "2026-10-22T00:00:00Z" },
      ] as never;
    if (path === "/problems")
      return [{ id: "p", title: "整数输入练习" }] as never;
    if (path === "/chat/sessions/session")
      return [
        {
          role: "assistant",
          content: "核对变量类型。",
          mode: "llm",
          evidence: {
            course_materials: retrieval,
            course_citations: [
              { ...retrieval.sources[0], quote: "使用 scanf 读取整数" },
            ],
          },
        },
      ] as never;
    return [] as never;
  });
  mount(<Chat />);
  await userEvent.click(
    await screen.findByRole("button", { name: /编程问答/ }),
  );
  expect(await screen.findByText("参考了 1 处教材依据")).toBeInTheDocument();
  expect(screen.getByText(/输入输出讲义.txt · 第 1–3 行/)).toBeInTheDocument();
  expect(screen.getByText("使用 scanf 读取整数")).toBeInTheDocument();
  expect(screen.getByText("当前知识缺少适用练习。")).toBeInTheDocument();
});

it("reports unavailable retrieval without fabricated source cards", () => {
  mount(
    <CourseSources
      retrieval={{
        ...retrieval,
        status: "unavailable",
        message: "Embedding 服务 HTTP 401，未使用模拟向量。",
        sources: [],
      }}
    />,
  );
  expect(screen.getByText(/Embedding 服务 HTTP 401/)).toBeInTheDocument();
  expect(screen.queryByText(/输入输出讲义.txt/)).not.toBeInTheDocument();
});

it("shows canonical quotations after whitespace alignment", () => {
  mount(<CourseSources retrieval={retrieval}
    citations={[{ ...retrieval.sources[0], quote: "使用 scanf\n读取整数" }]}
    verification={{ version: "citation-verification.v1", status: "verified", exact_count: 0,
      normalized_count: 1, unverified_count: 0, missing_count: 0, reasons: [] }} />);
  expect(screen.getByText(/引用已按教材原文恢复空格与换行/)).toBeInTheDocument();
  expect(screen.getByText("回答引用的课程来源")).toBeInTheDocument();
  expect(screen.getByText(/使用 scanf\s+读取整数/, { selector: "blockquote" })).toBeInTheDocument();
});

it("distinguishes partially verified quotations from retrieved evidence", () => {
  mount(<CourseSources retrieval={retrieval}
    citations={[{ ...retrieval.sources[0], quote: "使用 scanf 读取整数" }]}
    verification={{ version: "citation-verification.v1", status: "partial", exact_count: 1,
      normalized_count: 0, unverified_count: 1, missing_count: 0, reasons: ["text_mismatch"] }} />);
  expect(screen.getByText(/部分引文未核验/)).toBeInTheDocument();
  expect(screen.getByText(/下方仅列出已核验引文/)).toBeInTheDocument();
  expect(screen.getByText("回答引用的课程来源")).toBeInTheDocument();
});

it("labels unverified attribution without presenting retrieved excerpts as citations", () => {
  mount(<CourseSources retrieval={retrieval}
    verification={{ version: "citation-verification.v1", status: "unverified", exact_count: 0,
      normalized_count: 0, unverified_count: 1, missing_count: 0, reasons: ["unknown_source"] }} />);
  expect(screen.getByText(/本次引文未核验/)).toBeInTheDocument();
  expect(screen.getByText("检索到的课程片段（供核对）")).toBeInTheDocument();
  expect(screen.queryByText("回答引用的课程来源")).not.toBeInTheDocument();
});

it("renders complete teaching replies with headings lists and literal code", () => {
  mount(<AnswerText text={'### 注意事项\n\n- 检查 **NULL**\n- 释放后不再访问\n\n```c\nif (p != NULL) {\n  free(p);\n}\n```\n<img src=x onerror=alert(1)>'} />);
  expect(screen.getByRole("heading", { name: "注意事项" })).toBeInTheDocument();
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(screen.getByText(/free\(p\)/, { selector: "pre code" })).toBeInTheDocument();
  expect(document.querySelector("img")).toBeNull();
});

function enhanced(): CourseRetrieval {
  return {
    ...retrieval,
    diagnostics: {
      version: "rag2.v1",
      scheme: "hybrid_rerank_graph",
      route: "relational",
      reranker_status: "applied",
      dense_status: "available",
      candidate_count: 16,
      graph_expanded_nodes: 1,
      graph_added_chunks: 1,
      context_chars: 1800,
      elapsed_ms: 123.4,
      warnings: [],
    },
    graph_context: {
      status: "available",
      backend: "neo4j",
      seed_ids: ["array"],
      nodes: [
        {
          id: "array",
          name: "数组",
          description: "test_mock",
          source: { locator: "第22页", quote: "array", chunk_id: "chunk" },
        },
        {
          id: "pointer",
          name: "指针",
          description: "test_mock",
          source: { locator: "第26页", quote: "pointer", chunk_id: "chunk2" },
        },
      ],
      relations: [
        {
          source: "array",
          target: "pointer",
          kind: "SIMILAR_TO",
          reason: "test_mock 只说明关联",
          provenance: {
            locator: "第26页",
            quote: "array and pointer evidence",
            chunk_id: "chunk2",
          },
        },
      ],
    },
  };
}

it("test_mock: renders verified graph evidence and keeps similarity distinct from prerequisites", () => {
  const value = enhanced();
  mount(<CourseSources retrieval={value} />);
  expect(screen.getByText(/关键词与语义检索.*已重排序/)).toBeInTheDocument();
  expect(screen.getByText(/数组 → 指针 · 普通关联/)).toBeInTheDocument();
  expect(screen.getByText("array and pointer evidence")).toBeInTheDocument();
  expect(screen.queryByText(/先修关系/)).not.toBeInTheDocument();
});

it("test_mock: explicit degraded stages never show successful reranking or invented relations", () => {
  const value = enhanced();
  value.diagnostics!.reranker_status = "unavailable";
  value.diagnostics!.dense_status = "unavailable";
  value.diagnostics!.warnings = [
    "重排服务失败，保留混合排序",
    "Neo4j查询不可用",
  ];
  value.graph_context = {
    status: "unavailable",
    backend: "neo4j",
    seed_ids: [],
    nodes: [],
    relations: [],
  };
  mount(<CourseSources retrieval={value} />);
  expect(screen.getByText(/向量服务暂不可用/)).toBeInTheDocument();
  expect(screen.getByText("重排服务失败，保留混合排序")).toBeInTheDocument();
  expect(screen.queryByText(/已重排序/)).not.toBeInTheDocument();
  expect(screen.queryByText(/知识图谱已核对/)).not.toBeInTheDocument();
});
