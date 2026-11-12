/** test_mock: progress/navigation only; no model, indexing, Judge0 or publication call. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import { api, post } from "../api";
import CoursePreparation, { type Preparation } from "../pages/teacher/CoursePreparation";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn() }));
let snapshot: Preparation;
beforeEach(() => {
  snapshot = {
    course_id: "c", title: "test_mock 课程", active: false, published_number: 2, edition_id: null,
    next: { label: "test_mock 待核对目录", target: { workspace: "curriculum", edition_id: null, params: { tool: "extract", analysis: "a1", plan: "p1" } } },
    steps: [{ id: "outline", label: "课程目录", state: "attention", detail: "test_mock 提案已保存", target: { workspace: "curriculum", edition_id: null, params: { tool: "extract", plan: "p1" } } }],
  };
  vi.mocked(post).mockReset();
  vi.mocked(api).mockReset().mockImplementation(async () => structuredClone(snapshot) as never);
});
afterEach(() => vi.useRealTimers());

function Host({ resume = false }: { resume?: boolean }) {
  const location = useLocation();
  const save = useMutation({ mutationFn: async () => {
    snapshot.next.label = "test_mock 已保存，继续正文";
    snapshot.next.target = { workspace: "curriculum", edition_id: null, params: { tool: "body", body_plan: "p1" } };
  } });
  return <><output aria-label="test_mock 位置">{location.pathname}{location.search}</output>
    <button onClick={() => save.mutate()}>test_mock 完成原有保存</button>
    <CoursePreparation course="c" current="outline" resume={resume} /></>;
}
function mount(resume = false) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
    <MemoryRouter><Host resume={resume} /></MemoryRouter>
  </QueryClientProvider>);
}

it("test_mock: preserves task IDs and refreshing idle progress never starts paid work", async () => {
  mount();
  await screen.findByText(/test_mock 待核对目录/);
  expect(screen.getByRole("link", { name: "继续备课" })).toHaveAttribute("href", "/teacher/courses/c/curriculum?tool=extract&analysis=a1&plan=p1");
  expect(screen.getByText(/学生当前读取第 2 版/)).toBeInTheDocument();
  vi.useFakeTimers();
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(api).toHaveBeenCalledOnce();
  vi.useRealTimers();
  fireEvent.click(screen.getByRole("button", { name: "刷新进度" }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  expect(vi.mocked(api).mock.calls.every(([path, options]) => path.endsWith("/preparation") && !options?.method)).toBe(true);
});

it("test_mock: updates the next step after an existing authoring mutation succeeds", async () => {
  mount();
  await screen.findByText(/test_mock 待核对目录/);
  fireEvent.click(screen.getByRole("button", { name: "test_mock 完成原有保存" }));
  await screen.findByText(/test_mock 已保存，继续正文/);
  expect(screen.getByRole("link", { name: "继续备课" }).getAttribute("href")).toContain("body_plan=p1");
});

it("test_mock: a failed progress lookup does not redirect or invent a ready state", async () => {
  vi.mocked(api).mockRejectedValueOnce(new Error("test_mock 进度不可用"));
  mount(true);
  await screen.findByText("test_mock 进度不可用");
  expect(screen.queryByRole("link", { name: "继续备课" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("test_mock 位置")).toHaveTextContent("/");
  expect(screen.getByText(/发布状态待读取/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "直接编写课程" })).toBeInTheDocument();
});

it("test_mock: resume returns to the saved task with no write request", async () => {
  mount(true);
  await waitFor(() => expect(screen.getByLabelText("test_mock 位置")).toHaveTextContent("plan=p1"));
  expect(screen.getByLabelText("test_mock 位置")).toHaveTextContent("analysis=a1");
  expect(vi.mocked(api).mock.calls.every(([, options]) => !options?.method)).toBe(true);
});

it("test_mock: published course opens an editing draft only after the teacher clicks", async () => {
  snapshot.edition_id = snapshot.published_id = "live";
  snapshot.edition_status = "published";
  vi.mocked(post).mockResolvedValue({ id: "draft", course_id: "c" } as never);
  mount();
  await screen.findByRole("button", { name: "修改课程" });
  expect(post).not.toHaveBeenCalled();
  expect(screen.queryByRole("link", { name: "继续备课" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "修改课程" }));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith("/teacher/course-management/c/editing-draft", { expected_edition_id: "live" }));
  await waitFor(() => expect(screen.getByLabelText("test_mock 位置")).toHaveTextContent("editor=lessons&edition=draft"));
});

it("test_mock: failed editing action keeps the current view and does not retry automatically", async () => {
  snapshot.edition_status = "published";
  vi.mocked(post).mockRejectedValue(new Error("test_mock 正式课程已变化"));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "修改课程" }));
  await screen.findByText("test_mock 正式课程已变化");
  expect(post).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("test_mock 位置")).toHaveTextContent("/");
});
