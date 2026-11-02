import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, post, put, downloadBlob } from "../api";
import BookAnalysisWorkspace from "../pages/teacher/BookAnalysisWorkspace";
import type {
  BookAnalysis,
  BookBatch,
  BookNode,
} from "../pages/teacher/bookAnalysisTypes";
import type { CourseDocument } from "../types";

// test_mock: no real provider, database, network, or paid API calls.
vi.mock("../api", () => ({
  api: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  downloadBlob: vi.fn(),
}));
const source = {
  reference_id: "doc",
  revision: "hash",
  chunk_id: "chunk-1",
  page: 2,
  locator: "第 2 页",
  quote: "Variables define values.",
  filename: "Essential C.pdf",
};
const node: BookNode = {
  id: "node",
  kind: "KnowledgePoint",
  name: "Variables",
  description: "变量声明",
  parent_id: "chapter",
  parent_name: "Chapter",
  status: "pending",
  sources: [source],
  base_matches: [],
  merge_target_id: null,
  teacher_note: "",
};
const chapter: BookNode = {
  ...node,
  id: "chapter",
  kind: "Chapter",
  name: "Chapter",
  parent_id: null,
};
let job: BookAnalysis;
let batch: BookBatch;
const documents = [
  { id: "doc", filename: "Essential C.pdf", chunk_count: 68, published: false },
  { id: "doc2", filename: "补充讲义.pdf", chunk_count: 9, published: false },
] as CourseDocument[];

beforeEach(() => {
  vi.resetAllMocks();
  job = {
    id: "job",
    course_id: "course",
    status: "running",
    revision: 7,
    model: "test_mock",
    pause_reason: "",
    documents: [
      {
        id: "doc",
        filename: "Essential C.pdf",
        warnings: [],
        total_chunks: 68,
        text_pages: 29,
      },
    ],
    document_count: 1,
    total_chunks: 68,
    processed_chunks: 16,
    remaining_chunks: 52,
    coverage: 16 / 68,
    evidence_chunks: 10,
    evidence_coverage: 10 / 68,
    batch_counts: { succeeded: 2, running: 1, queued: 6 },
    total_batches: 9,
    node_counts: { Chapter: 1, KnowledgePoint: 12 },
    relation_count: 3,
    auto_merged_nodes: 4,
    manual_merged_nodes: 0,
    budget_cny: 3,
    pricing: {
      input_per_million_cny: 3,
      output_per_million_cny: 12,
      note: "test_mock 预算费率",
    },
    initial_estimate_cny: 0.8,
    charged_estimate_cny: 0.02,
    unknown_usage_calls: 0,
    input_tokens: 500,
    output_tokens: 120,
    call_count: 2,
    review_note: "",
  };
  batch = {
    id: "batch",
    position: 0,
    document_id: "doc",
    chunk_ids: ["chunk-1"],
    status: "succeeded",
    attempts: 1,
    error_code: "",
    result: {
      coverage: [
        { chunk_id: "chunk-1", status: "extracted", reason: "已逐块核对" },
      ],
      warnings: [],
    },
  };
  vi.mocked(api).mockImplementation(async (path) => {
    const url = new URL(path, "https://test.invalid");
    if (url.pathname.endsWith("/book-analyses")) return [job];
    if (url.pathname.endsWith("/job")) return job;
    if (url.pathname.includes("/chunks/"))
      return {
        filename: source.filename,
        locator: source.locator,
        content: "Variables define values. Original source.",
        chunk_id: "chunk-1",
      };
    if (url.pathname.endsWith("/planning-input"))
      return { version: "course-knowledge-workspace.v1", nodes: [node] };
    const kind = url.pathname.split("/").at(-1);
    const nodes = url.searchParams.has("node_kind") ? [chapter] : [node];
    return {
      items: kind === "nodes" ? nodes : kind === "batches" ? [batch] : [],
      total: 1,
      offset: 0,
      limit: 25,
    };
  });
  vi.mocked(post).mockImplementation(async () => job);
  vi.mocked(put).mockImplementation(async () => job);
});

function open(initialId = "job") {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={cache}>
      <BookAnalysisWorkspace
        course="course"
        documents={documents}
        initialId={initialId}
        onSelect={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

it("test_mock: sends full document selection rather than manually selected chunks", async () => {
  open();
  fireEvent.click(screen.getByText("选择资料并建立全文任务"));
  const checkboxes = screen.getAllByRole("checkbox");
  fireEvent.click(checkboxes[0]);
  fireEvent.click(checkboxes[1]);
  fireEvent.change(screen.getByPlaceholderText("如 deepseek-flash"), {
    target: { value: "test_mock" },
  });
  fireEvent.click(screen.getByRole("button", { name: "开始全文分析" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/courses/course/book-analyses",
      expect.objectContaining({
        document_ids: ["doc", "doc2"],
        model: "test_mock",
        budget_cny: 3,
      }),
    ),
  );
  expect(vi.mocked(post).mock.calls[0][1]).not.toHaveProperty("chunk_ids");
});

it("test_mock: shows distinct coverage and real counts and pauses with captured revision", async () => {
  open();
  expect(await screen.findByText(/16 \/ 68/)).toBeInTheDocument();
  expect(screen.getByText(/有原文证据引用的分块 10 \/ 68/)).toBeInTheDocument();
  expect(screen.getByText(/自动归并 4 项/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "暂停分析" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/teacher/book-analyses/job/pause", {
      revision: 7,
    }),
  );
});

it("test_mock: requires explicit acknowledgement for unknown-call retries", async () => {
  job.status = "needs_retry";
  batch.status = "uncertain";
  batch.error_code = "worker_interrupted_outcome_unknown";
  open();
  const retry = await screen.findByRole("button", { name: "重试此批" });
  expect(retry).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/重试结果未知的调用时/));
  fireEvent.click(retry);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/teacher/book-analyses/job/batches/batch/retry",
      { revision: 7, acknowledge_uncertain: true },
    ),
  );
});

it("test_mock: previews verbatim sources and preserves node fields during teacher editing", async () => {
  job.status = "awaiting_review";
  open();
  fireEvent.click(await screen.findByRole("button", { name: "章节与知识" }));
  expect(await screen.findByText("Variables")).toBeInTheDocument();
  fireEvent.click(screen.getByText("1 条原文证据"));
  fireEvent.click(screen.getByRole("button", { name: "预览原文" }));
  expect(
    await screen.findByText("Variables define values. Original source."),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "审核与修改" }));
  fireEvent.change(screen.getByLabelText("知识说明"), {
    target: { value: "教师修订的说明" },
  });
  fireEvent.change(screen.getByPlaceholderText("写下修改或处置理由"), {
    target: { value: "test_mock 原文核对" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存候选审核" }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      "/teacher/book-analyses/job/nodes/node",
      expect.objectContaining({
        revision: 7,
        name: "Variables",
        description: "教师修订的说明",
        parent_id: "chapter",
      }),
    ),
  );
});

it("test_mock: planning stays gated until explicit teacher review and never publishes", async () => {
  job.status = "awaiting_review";
  open();
  const approve = await screen.findByRole("button", {
    name: "审核通过知识体系",
  });
  expect(approve).toBeDisabled();
  fireEvent.change(
    screen.getByPlaceholderText("说明教材覆盖、重复项处置与先修审核结果"),
    { target: { value: "test_mock 全文审核通过" } },
  );
  fireEvent.click(screen.getByLabelText(/我已核对全部候选与原文/));
  fireEvent.click(approve);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/teacher/book-analyses/job/review", {
      revision: 7,
      approve_pending: true,
      reason: "test_mock 全文审核通过",
    }),
  );
  expect(
    vi.mocked(post).mock.calls.some(([path]) => path.includes("publish")),
  ).toBe(false);
});

it("test_mock: reviewed workspace exports source-grounded planning input", async () => {
  job.status = "reviewed";
  job.review_note = "test_mock 已审核";
  open();
  fireEvent.click(
    await screen.findByRole("button", { name: "导出已审核课程知识体系" }),
  );
  await waitFor(() =>
    expect(downloadBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      "course-knowledge-job.json",
    ),
  );
  expect(post).not.toHaveBeenCalled();
});

it("test_mock: conflicts preserve teacher input and never automatically replay writes", async () => {
  job.status = "awaiting_review";
  vi.mocked(put).mockRejectedValue(new Error("工作区修订已变化"));
  open();
  fireEvent.click(await screen.findByRole("button", { name: "章节与知识" }));
  fireEvent.click(await screen.findByRole("button", { name: "审核与修改" }));
  fireEvent.change(screen.getByLabelText("知识说明"), {
    target: { value: "不能丢失的教师输入" },
  });
  fireEvent.change(screen.getByPlaceholderText("写下修改或处置理由"), {
    target: { value: "test_mock" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存候选审核" }));
  expect(await screen.findByText("工作区修订已变化")).toBeInTheDocument();
  expect(screen.getByLabelText("知识说明")).toHaveValue("不能丢失的教师输入");
  expect(put).toHaveBeenCalledTimes(1);
});
