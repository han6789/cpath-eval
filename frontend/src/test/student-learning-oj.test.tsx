import { expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { ApiError, api } from "../api";
import Practice from "../pages/Practice";

vi.mock("../api", async (original) => ({
  ...(await original<object>()),
  api: vi.fn(),
}));
vi.mock("@monaco-editor/react", () => ({
  default: () => <div>测试编辑器</div>,
  loader: { config: vi.fn() },
}));
vi.mock("monaco-editor/esm/vs/editor/editor.api", () => ({}));
vi.mock("monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution", () => ({}));
vi.mock("monaco-editor/esm/vs/editor/editor.worker?worker", () => ({
  default: class {},
}));
vi.mock("../pages/SubmissionResult", () => ({
  default: () => <div>测试终态评测结果</div>,
}));
vi.mock("../ojTiming", () => ({
  submitAssessment: vi.fn(),
  pollAssessment: vi.fn(),
  recordAssessmentRender: vi.fn(),
}));

import { submitAssessment } from "../ojTiming";

const problem = {
  id: "p-1",
  title: "累加到N",
  starter_code: "int main(void){return 0;}",
  difficulty: 1,
  samples: [],
  knowledge_ids: ["a"],
  time_limit: 1,
  memory_limit: 65536,
};

const SOURCE_QUERY =
  "from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=2&from_block=b3";

function sectionLesson(problemIds: string[]) {
  return {
    version: "lesson-read.v1",
    course_id: "c1",
    edition_id: "ed-1",
    course_number: 1,
    section_id: "s2",
    content_revision: 2,
    availability: "available",
    message: "已发布的小节内容。",
    lesson: {
      title: "while 循环",
      blocks: [],
      knowledge_ids: [],
      relations: [],
      citations: [],
      resources: problemIds.map((id) => ({
        kind: "problem",
        id,
        title: id,
        is_demo: false,
        available: true,
        href: `/practice/${id}`,
      })),
      resource_gaps: [],
    },
  };
}

function LocationProbe() {
  const [params] = useSearchParams();
  return <pre data-testid="query">{params.toString()}</pre>;
}

function renderPractice(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/practice/:id" element={<Practice />} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let lessonProblemIds: string[] = [];
let lessonError: Error | null = null;

function mockProblemApi() {
  vi.mocked(api).mockImplementation(async (url) => {
    const path = url as string;
    if (path.startsWith("/courses/c1/sections/s2/lesson")) {
      if (lessonError) throw lessonError;
      return sectionLesson(lessonProblemIds) as never;
    }
    if (path === "/problems/p-1") return problem as never;
    if (path === "/judge/runtime")
      return { status: "ready", language: "c", compiler: "C (test_mock)" } as never;
    throw new Error("Unexpected API: " + path);
  });
}

it("核验通过：显示返回小节入口，提交后保留来源参数", async () => {
  mockProblemApi();
  lessonProblemIds = ["p-1"];
  vi.mocked(submitAssessment).mockResolvedValue({
    id: "sub-1",
    problem_id: "p-1",
    status: "queued",
    created_at: "2026-10-27T00:00:00Z",
  } as never);
  const user = userEvent.setup();
  renderPractice(`/practice/p-1?${SOURCE_QUERY}`);
  const back = await screen.findByRole("link", { name: "返回来源小节" });
  expect(back.getAttribute("href")).toBe("/courses/c1/sections/s2?edition=ed-1#block-b3");
  await user.click(screen.getByRole("button", { name: /正式提交/ }));
  await waitFor(() =>
    expect(screen.getByTestId("query").textContent).toBe(
      `${SOURCE_QUERY}&submission=sub-1`,
    ),
  );
});

it("题目不属于来源小节：清理来源参数并保留课程目录入口", async () => {
  mockProblemApi();
  lessonProblemIds = ["p-2"];
  renderPractice(`/practice/p-1?${SOURCE_QUERY}`);
  await waitFor(() =>
    expect(screen.getByTestId("query").textContent).toBe(""),
  );
  expect(screen.queryByRole("link", { name: "返回来源小节" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "课程目录" })).toBeInTheDocument();
});

it("来源小节读取失败：不显示返回入口并提示无法核验", async () => {
  mockProblemApi();
  lessonError = new ApiError("小节内容不存在", 404);
  renderPractice(`/practice/p-1?${SOURCE_QUERY}`);
  expect(await screen.findByText(/课程来源无法核验，已按普通题目处理/)).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "返回来源小节" })).not.toBeInTheDocument();
  expect(screen.getByTestId("query").textContent).toBe(SOURCE_QUERY);
});

it("来源参数不完整时不显示返回入口，提交后不残留来源", async () => {
  mockProblemApi();
  vi.mocked(submitAssessment).mockResolvedValue({
    id: "sub-2",
    problem_id: "p-1",
    status: "queued",
    created_at: "2026-10-27T00:00:00Z",
  } as never);
  const user = userEvent.setup();
  renderPractice("/practice/p-1?from_course=c1");
  expect(screen.queryByRole("link", { name: "返回来源小节" })).not.toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: /正式提交/ }));
  await waitFor(() =>
    expect(screen.getByTestId("query").textContent).toBe("submission=sub-2"),
  );
});
