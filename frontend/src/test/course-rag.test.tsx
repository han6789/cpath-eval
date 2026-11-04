import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api, post, put } from "../api";
import CourseMaterials from "../pages/teacher/CourseMaterials";
import Chat from "../pages/Chat";
import CourseSources from "../CourseSources";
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
  ["test_mock.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
])("imports multipart %s, indexes it and publishes only by explicit teacher action", async (filename, contentType) => {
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
  expect(screen.getByRole("button", { name: "导入并建立索引" })).toBeEnabled();
  // JSDOM reports valueMissing for user-event's populated FileList; dispatch the actual form handler.
  fireEvent.submit(screen.getByLabelText("课程文件").closest("form")!);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/teacher/materials/doc/index"),
  );
  expect(put).not.toHaveBeenCalled();
  await user.click(
    await screen.findByRole("button", { name: /^发布$/ }),
  );
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith("/teacher/materials/doc", {
      published: true,
      knowledge_ids: ["kp"],
    }),
  );
});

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
    await screen.findByRole("button", { name: /整数输入练习/ }),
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
