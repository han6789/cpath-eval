/** test_mock API; extraction limits and event_key reuse are exercised by backend test_course_extraction.py. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, post } from "../api";
import CourseExtraction from "../pages/teacher/CourseExtraction";
import type { CourseEdition } from "../curriculumTypes";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn() }));

const doc = {
  id: "doc",
  filename: "讲义.txt",
  course_id: "c",
  status: "parsed",
  published: false,
  knowledge_ids: [],
  chunk_count: 3,
  error: "",
  warnings: [],
  embedding_space: "space",
};
const chunks = {
  document_revision: "hash-1",
  chunks: [
    { id: "ch1", chapter: "变量", locator: "第 1 行", content: "变量声明用于定义变量。" },
    { id: "ch2", chapter: "变量", locator: "第 2 行", content: "输入使用 scanf。" },
    { id: "ch3", chapter: "输出", locator: "第 3 行", content: "长".repeat(8200) },
  ],
};

function editionRow(status: CourseEdition["status"], number: number, id = `ed-${number}`): CourseEdition {
  return {
    id,
    course_id: "c",
    number,
    revision: 0,
    status,
    origin: "extraction_candidate",
    base_id: null,
    current: false,
    reviews: [],
    curriculum: { version: "course-ontology.v1", nodes: [], relations: [], resources: [], extraction: null },
  };
}

function mount(onOpen = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <CourseExtraction course="c" documents={[doc]} onOpen={onOpen} />
    </QueryClientProvider>,
  );
}

function mockBase() {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === "/teacher/curriculum/courses")
      return [{ id: "c", title: "C 课程", published_id: null }] as never;
    if (path === "/teacher/materials/doc/curriculum-chunks") return chunks as never;
    throw new Error(`Unexpected test_mock request: ${path}`);
  });
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
});

it("enforces the 8000-char budget and sends document revision, baseline and intent", async () => {
  mockBase();
  mount();
  await userEvent.selectOptions(screen.getByLabelText("抽取资料"), "doc");
  await screen.findByText(/第 1 行/);
  await userEvent.click(screen.getByLabelText("选择片段 第 1 行 ch1"));
  await userEvent.click(screen.getByLabelText("选择片段 第 2 行 ch2"));
  expect(screen.getByText(/已选 2 块 \/ 22 字符/)).toBeInTheDocument();
  const submit = screen.getByRole("button", { name: "生成课程候选草稿" });
  await userEvent.click(screen.getByLabelText("选择片段 第 3 行 ch3"));
  expect(submit).toBeDisabled();
  expect(screen.getByText(/已超过 8000 字符上限/)).toBeInTheDocument();
  await userEvent.click(screen.getByLabelText("选择片段 第 3 行 ch3"));
  expect(submit).toBeEnabled();
  expect(screen.getByText(/大纲模式仍要求输出带原文依据的知识点/)).toBeInTheDocument();
  vi.mocked(post).mockResolvedValueOnce(editionRow("draft", 1));
  await userEvent.click(submit);
  expect(await screen.findByText(/候选已保存为第 1 版草稿/)).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith("/teacher/materials/doc/extract-curriculum", {
    document_revision: "hash-1",
    expected_edition_id: null,
    chunk_ids: ["ch1", "ch2"],
    intent: "concepts",
  });
});

it("shows the reused edition's real status instead of claiming a fresh draft", async () => {
  mockBase();
  mount();
  await userEvent.selectOptions(screen.getByLabelText("抽取资料"), "doc");
  await userEvent.click(await screen.findByLabelText("选择片段 第 1 行 ch1"));
  vi.mocked(post).mockResolvedValueOnce(editionRow("rejected", 3));
  await userEvent.click(screen.getByRole("button", { name: "生成课程候选草稿" }));
  expect(await screen.findByText(/当前状态：已驳回/)).toBeInTheDocument();
  expect(screen.getByText(/抽取不会重开或覆盖该版本/)).toBeInTheDocument();
  expect(screen.queryByText(/候选已保存为第 3 版草稿/)).not.toBeInTheDocument();

  vi.mocked(post).mockResolvedValueOnce(editionRow("approved", 3));
  await userEvent.click(screen.getByRole("button", { name: "生成课程候选草稿" }));
  expect(await screen.findByText(/当前状态：审核通过/)).toBeInTheDocument();
  expect(screen.getByText(/重复抽取会复用该版本，不产生新草稿/)).toBeInTheDocument();
});

it.each([null, "another-baseline"])("looks up uncertain results only under the original baseline (%s)", async baseline => {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === "/teacher/curriculum/courses")
      return [{ id: "c", title: "C 课程", published_id: null }] as never;
    if (path === "/teacher/materials/doc/curriculum-chunks") return chunks as never;
    if (path === "/teacher/courses/c/editions")
      return [{ id: "ed-9", number: 9, status: "draft", revision: 0, origin: "extraction_candidate" }] as never;
    if (path === "/teacher/course-editions/ed-9")
      return {
        ...editionRow("draft", 9, "ed-9"),
        base_id: baseline,
        curriculum: {
          version: "course-ontology.v1" as const,
          nodes: [],
          relations: [],
          resources: [],
          extraction: {
            version: "course-extraction.v1" as const,
            document_id: "doc",
            document_revision: "hash-1",
            event_key: "a".repeat(64),
            model: "test_mock-model",
            intent: "concepts" as const,
            chunk_ids: ["ch1"],
            nodes: [],
            relations: [],
            warnings: [],
          },
        },
      } as never;
    throw new Error(`Unexpected test_mock request: ${path}`);
  });
  const onOpen = vi.fn();
  mount(onOpen);
  await userEvent.selectOptions(screen.getByLabelText("抽取资料"), "doc");
  await userEvent.click(await screen.findByLabelText("选择片段 第 1 行 ch1"));
  vi.mocked(post).mockRejectedValueOnce(
    Object.assign(new Error("无法连接服务，请检查后端是否已启动。"), { status: 0 }),
  );
  await userEvent.click(screen.getByRole("button", { name: "生成课程候选草稿" }));
  expect(await screen.findByText(/结果待确认/)).toBeVisible();
  expect(screen.getByText(/资料、内容版本、选块与抽取重点均已保留/)).toBeInTheDocument();
  // 重试始终是教师主动决定：按钮保持可用，页面不自动重发。
  expect(screen.getByRole("button", { name: "生成课程候选草稿" })).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: "核对课程已有版本" }));
  if (baseline !== null) {
    expect(await screen.findByText(/未找到与本次选块完全一致的已有版本/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "打开该版本" })).not.toBeInTheDocument();
    expect(onOpen).not.toHaveBeenCalled();
    return;
  }
  expect(
    await screen.findByText(/发现 1 个与本次选块一致的已有版本：第 9 版 · 草稿/),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "打开该版本" }));
  expect(onOpen).toHaveBeenCalledWith("ed-9", "c");
});

it("does not treat an unmatched lookup as proof the request never succeeded", async () => {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === "/teacher/curriculum/courses")
      return [{ id: "c", title: "C 课程", published_id: null }] as never;
    if (path === "/teacher/materials/doc/curriculum-chunks") return chunks as never;
    if (path === "/teacher/courses/c/editions")
      return [{ id: "ed-4", number: 4, status: "draft", revision: 0, origin: "extraction_candidate" }] as never;
    if (path === "/teacher/course-editions/ed-4")
      return {
        ...editionRow("draft", 4, "ed-4"),
        curriculum: {
          version: "course-ontology.v1" as const,
          nodes: [],
          relations: [],
          resources: [],
          extraction: {
            version: "course-extraction.v1" as const,
            document_id: "doc",
            document_revision: "hash-1",
            event_key: "b".repeat(64),
            model: "test_mock-model",
            intent: "concepts" as const,
            chunk_ids: ["ch2"],
            nodes: [],
            relations: [],
            warnings: [],
          },
        },
      } as never;
    throw new Error(`Unexpected test_mock request: ${path}`);
  });
  mount();
  await userEvent.selectOptions(screen.getByLabelText("抽取资料"), "doc");
  await userEvent.click(await screen.findByLabelText("选择片段 第 1 行 ch1"));
  vi.mocked(post).mockRejectedValueOnce(
    Object.assign(new Error("网关超时"), { status: 504 }),
  );
  await userEvent.click(screen.getByRole("button", { name: "生成课程候选草稿" }));
  expect(await screen.findByText(/结果待确认/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "核对课程已有版本" }));
  expect(
    await screen.findByText(/未找到与本次选块完全一致的已有版本；这不代表请求未成功/),
  ).toBeInTheDocument();
});
