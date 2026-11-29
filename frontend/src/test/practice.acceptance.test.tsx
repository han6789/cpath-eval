import { expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { api } from "../api";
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
vi.mock(
  "monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution",
  () => ({}),
);
vi.mock("monaco-editor/esm/vs/editor/editor.worker?worker", () => ({
  default: class {},
}));
vi.mock("../pages/SubmissionResult", () => ({
  default: () => <div>测试终态评测结果</div>,
}));

it("terminal assessment in Practice invalidates the path and learner queries", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  for (const key of ["states", "path", "report", "submissions", "adaptive-plan", "course-learning"])
    client.setQueryData([key], { old: true });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const problem = {
    id: "problem-001",
    title: "基础诊断",
    starter_code: "int main(void){return 0;}",
    difficulty: 1,
    samples: [],
    knowledge_ids: ["a"],
    time_limit: 1,
    memory_limit: 65536,
  };
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/problems") return [problem] as never;
    if (url === "/problems/problem-001") return problem as never;
    if (url === "/judge/runtime")
      return {
        status: "ready",
        language: "c",
        compiler: "C (test_mock)",
      } as never;
    if (url === "/submissions/assessment-1")
      return {
        id: "assessment-1",
        problem_id: "problem-001",
        status: "accepted",
        feedback: { mastery_updated: true },
      } as never;
    throw new Error("Unexpected API: " + url);
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={["/practice/problem-001?submission=assessment-1"]}
      >
        <Routes>
          <Route path="/practice/:id" element={<Practice />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText("测试终态评测结果")).toBeInTheDocument();
  await waitFor(() => {
    for (const key of ["states", "path", "report", "submissions", "adaptive-plan", "course-learning"]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
      expect(client.getQueryState([key])?.isInvalidated).toBe(true);
    }
  });
});
