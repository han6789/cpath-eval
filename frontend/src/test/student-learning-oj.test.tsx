import { expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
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

it("带合法课程来源时显示返回小节入口，提交后保留来源参数", async () => {
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/problems/p-1") return problem as never;
    if (url === "/judge/runtime")
      return { status: "ready", language: "c", compiler: "C (test_mock)" } as never;
    throw new Error("Unexpected API: " + url);
  });
  vi.mocked(submitAssessment).mockResolvedValue({
    id: "sub-1",
    problem_id: "p-1",
    status: "queued",
    created_at: "2026-10-27T00:00:00Z",
  } as never);
  const user = userEvent.setup();
  renderPractice(
    "/practice/p-1?from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=2&from_block=b3",
  );
  const back = await screen.findByRole("link", { name: "返回来源小节" });
  expect(back.getAttribute("href")).toBe(
    "/courses/c1/sections/s2?edition=ed-1#block-b3",
  );
  await user.click(screen.getByRole("button", { name: /正式提交/ }));
  await waitFor(() =>
    expect(screen.getByTestId("query").textContent).toBe(
      "from_course=c1&from_section=s2&from_edition=ed-1&from_content_revision=2&from_block=b3&submission=sub-1",
    ),
  );
});

it("来源参数不完整时不显示返回入口，提交后不残留来源", async () => {
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/problems/p-1") return problem as never;
    if (url === "/judge/runtime")
      return { status: "ready", language: "c", compiler: "C (test_mock)" } as never;
    throw new Error("Unexpected API: " + url);
  });
  vi.mocked(submitAssessment).mockResolvedValue({
    id: "sub-2",
    problem_id: "p-1",
    status: "queued",
    created_at: "2026-10-27T00:00:00Z",
  } as never);
  const user = userEvent.setup();
  renderPractice("/practice/p-1?from_course=c1");
  expect(
    screen.queryByRole("link", { name: "返回来源小节" }),
  ).not.toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: /正式提交/ }));
  await waitFor(() =>
    expect(screen.getByTestId("query").textContent).toBe("submission=sub-2"),
  );
});
