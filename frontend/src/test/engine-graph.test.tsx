/** test_mock graph/provider responses, no paid call. */
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import EngineGraph from "../features/knowledge-map/EngineGraph";
import { api, post } from "../api";
vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn() }));
vi.mock("cytoscape", () => ({ default: () => ({ on: vi.fn(), resize: vi.fn(), destroy: vi.fn(), center: vi.fn(), getElementById: () => ({ length: 1, select: vi.fn() }) }) }));
let state: string, remaining: number;
beforeEach(() => {
  vi.clearAllMocks(); state = "missing"; remaining = 10;
  vi.mocked(api).mockImplementation(async path => path.includes("engine-capabilities") ? {
    vision_configured: true, vision_model: "test_mock", pdf_renderer: true,
    budget: { limit_cny: 10, remaining_estimate_cny: remaining, charged_estimate_cny: 0, reserved_cny: 0, calls: [] },
  } as never : {
    state, message: "test_mock graph state", nodes: state === "ready" ? [{ id: "while", name: "while", kind: "concept", description: "先判断", chunk_ids: ["c1"] }] : [],
    edges: [], total_nodes: state === "ready" ? 1 : 0, truncated: false, job: null,
    sources: [{ chunk_id: "c1", document_name: "test_mock.png", locator: "第1页", excerpt: "AI提取文字", parse_method: "vision" }],
  } as never);
  vi.mocked(post).mockResolvedValue({ id: "test_mock-job", status: "queued" });
});
function mount(teacher = true) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><EngineGraph course="c" teacher={teacher} highlight="while" /></QueryClientProvider>);
}
it("test_mock: reading progress is free and construction is explicit", async () => {
  mount();
  const button = await screen.findByRole("button", { name: "构建实体关系图（计入预算）" });
  await screen.findByText(/本轮预算/);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(post).toHaveBeenCalledWith("/teacher/courses/c/engine-graph", { scope: "student", acknowledge_retry: false }));
});
it("test_mock: budget exhaustion prevents submitting new construction", async () => {
  remaining = 0; mount();
  await screen.findByText(/可用估算 ¥0.0000/);
  expect(screen.getByRole("button", { name: "构建实体关系图（计入预算）" })).toBeDisabled();
  expect(post).not.toHaveBeenCalled();
});
it("test_mock: students can inspect graph provenance but cannot build or inspect staff scope", async () => {
  state = "ready"; mount(false);
  await screen.findByLabelText("引擎实体关系证据");
  expect(screen.getByText(/AI视觉识别\/图示描述/)).toBeInTheDocument();
  expect(screen.queryByLabelText("引擎图谱资料范围")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /构建实体关系图/ })).not.toBeInTheDocument();
  expect(vi.mocked(api).mock.calls.every(([path]) => !path.includes("engine-capabilities"))).toBe(true);
});
