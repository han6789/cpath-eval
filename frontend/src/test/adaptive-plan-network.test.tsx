/** test_mock: real TanStack online state with synthetic API responses, never learner evidence. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ApiError, api, put } from "../api";
import LearningPlan, { LearningPlanBody } from "../features/adaptive-learning/LearningPlan";
import { useAdaptivePlan, type AdaptivePlan } from "../features/adaptive-learning/api";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn(), put: vi.fn() }));
const baseline: AdaptivePlan = {
  version: "adaptive-plan.v1", course_id: "c1", edition_id: "e1", revision: 1,
  mode: "checkpoint", round: 1, round_label: "逐点闯关", level: "standard", preferred_level: "auto", level_label: "标准节奏",
  reason: "test_mock 规则", evidence_note: "test_mock 无能力结论",
  summary: { total: 0, completed: 0, available: 0, needs_content: 0 },
  current_unit_id: null, can_advance: false, notices: [], units: [],
};
const clients: QueryClient[] = [];
function mount(plan = baseline, client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }), actor = "student") {
  clients.push(client);
  client.setQueryData(["me"], { id: actor });
  client.setQueryData(["adaptive-plan", actor, plan.course_id, plan.edition_id], plan);
  const element = (value: AdaptivePlan) => <QueryClientProvider client={client}><MemoryRouter><LearningPlanBody plan={value} courseTitle="test_mock C语言" onRefresh={vi.fn().mockResolvedValue(value)} /></MemoryRouter></QueryClientProvider>;
  const view = render(element(plan));
  return { view, client, rerender: (value: AdaptivePlan) => view.rerender(element(value)) };
}
beforeEach(() => { vi.mocked(api).mockReset(); vi.mocked(put).mockReset(); onlineManager.setOnline(true); });
afterEach(() => { clients.forEach(client => client.clear()); clients.length = 0; onlineManager.setOnline(true); });

it.each(["mode", "preference", "advance"] as const)("fails an offline %s write immediately and never replays it on reconnect", async action => {
  const plan = action === "advance" ? { ...baseline, mode: "spiral" as const, can_advance: true } : baseline;
  const { client } = mount(plan);
  vi.mocked(put).mockRejectedValue(new ApiError("test_mock 离线，写入结果待核对", 0, true));
  if (action === "mode") fireEvent.click(screen.getByRole("button", { name: /迭代学习 先建立/ }));
  act(() => { onlineManager.setOnline(false); });
  fireEvent.click(screen.getByRole("button", { name: action === "mode" ? "使用迭代学习" : action === "preference" ? "我想先打好基础" : "进入第 2 轮" }));
  await screen.findByText("test_mock 离线，写入结果待核对");
  expect(put).toHaveBeenCalledTimes(1);
  expect(client.getMutationCache().getAll()[0]?.state.isPaused).toBe(false);
  expect(screen.getByRole("button", { name: "根据表现自动调整" })).toBeDisabled();
  act(() => { onlineManager.setOnline(true); });
  await act(async () => { await client.resumePausedMutations(); });
  expect(put).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "读取服务器进度后再操作" })).toBeEnabled();
  if (action === "mode") expect(screen.getByRole("button", { name: "使用迭代学习" })).toBeDisabled();
});

it("ignores a detached plan write after a new same-account visit has newer progress", async () => {
  let finish!: (value: AdaptivePlan) => void;
  vi.mocked(put).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { view, client } = mount();
  fireEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  view.unmount();
  const current = { ...baseline, revision: 7, preferred_level: "auto" as const };
  mount(current, client);
  await act(async () => { finish({ ...baseline, revision: 2, preferred_level: "support" }); });
  expect(client.getQueryData(["adaptive-plan", "student", "c1", "e1"])).toEqual(current);
});

it("does not put a previous account's late response into the active account's cache", async () => {
  let finish!: (value: AdaptivePlan) => void;
  vi.mocked(put).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { client, rerender } = mount();
  fireEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  const other = { ...baseline, revision: 7 };
  act(() => {
    client.setQueryData(["me"], { id: "other-student" });
    client.setQueryData(["adaptive-plan", "other-student", "c1", "e1"], other);
  });
  rerender(other);
  await act(async () => { finish({ ...baseline, revision: 2, preferred_level: "support" }); });
  expect(client.getQueryData(["adaptive-plan", "other-student", "c1", "e1"])).toEqual(other);
});

it("keeps a higher same-edition revision learned while a write response is delayed", async () => {
  let finish!: (value: AdaptivePlan) => void;
  vi.mocked(put).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { client } = mount();
  fireEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  const newer = { ...baseline, revision: 7 };
  act(() => { client.setQueryData(["adaptive-plan", "student", "c1", "e1"], newer); });
  await act(async () => { finish({ ...baseline, revision: 2, preferred_level: "support" }); });
  expect(client.getQueryData(["adaptive-plan", "student", "c1", "e1"])).toEqual(newer);
});

it("keeps fresher evidence at the same settings revision instead of replacing it with a delayed snapshot", async () => {
  let finish!: (value: AdaptivePlan) => void;
  vi.mocked(put).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { client } = mount();
  fireEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  const fresher = { ...baseline, revision: 2, preferred_level: "support" as const,
    summary: { ...baseline.summary, total: 1, completed: 1 } };
  act(() => { client.setQueryData(["adaptive-plan", "student", "c1", "e1"], fresher); });
  await act(async () => { finish({ ...baseline, revision: 2, preferred_level: "support" }); });
  expect(client.getQueryData(["adaptive-plan", "student", "c1", "e1"])).toEqual(fresher);
});

it("does not replace a current-edition alias with a delayed response for an older edition", async () => {
  let finish!: (value: AdaptivePlan) => void;
  vi.mocked(put).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { client } = mount();
  client.setQueryData(["adaptive-plan", "student", "c1", null], baseline);
  fireEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  const currentEdition = { ...baseline, edition_id: "e2", revision: 1 };
  act(() => { client.setQueryData(["adaptive-plan", "student", "c1", null], currentEdition); });
  await act(async () => { finish({ ...baseline, revision: 2, preferred_level: "support" }); });
  expect(client.getQueryData(["adaptive-plan", "student", "c1", null])).toEqual(currentEdition);
});

it.each(["account", "course", "edition", "session"] as const)("does not send a captured write if its %s changes during query cancellation", async change => {
  let finishCancellation!: () => void;
  const { client, rerender } = mount();
  vi.spyOn(client, "cancelQueries").mockImplementation(() => new Promise(resolve => { finishCancellation = resolve; }));
  fireEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
  await waitFor(() => expect(client.cancelQueries).toHaveBeenCalledTimes(1));
  const next = { ...baseline, course_id: change === "course" ? "c2" : "c1", edition_id: change === "edition" ? "e2" : "e1" };
  if (change === "account") act(() => { client.setQueryData(["me"], { id: "other-student" }); });
  if (change === "session") sessionStorage.setItem("cpatheval-token", "test_mock_other_session");
  rerender(next);
  await act(async () => { finishCancellation(); });
  expect(put).not.toHaveBeenCalled();
});

it("an explicit offline plan read fails without waiting for reconnect or resuming later", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  client.setQueryData(["me"], { id: "student" });
  vi.mocked(api).mockResolvedValueOnce(baseline).mockRejectedValue(new ApiError("test_mock 离线读取失败", 0));
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useAdaptivePlan("c1", "e1"), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  act(() => { onlineManager.setOnline(false); });
  await act(async () => { await result.current.refetch(); });
  await waitFor(() => expect(result.current.error?.message).toBe("test_mock 离线读取失败"));
  expect(result.current.fetchStatus).toBe("idle");
  expect(api).toHaveBeenCalledTimes(2);
  act(() => { onlineManager.setOnline(true); });
  await act(async () => { await Promise.resolve(); });
  expect(api).toHaveBeenCalledTimes(2);
});

it.each(["e1", undefined])("keeps a completed write when a later-started GET for edition %s returns its older snapshot", async edition => {
  const { client } = mount();
  vi.mocked(api).mockResolvedValueOnce(baseline);
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useAdaptivePlan("c1", edition), { wrapper });
  await waitFor(() => { expect(result.current.data).toEqual(baseline); expect(api).toHaveBeenCalledTimes(1); expect(result.current.fetchStatus).toBe("idle"); });
  let finishRead!: (value: AdaptivePlan) => void, finishWrite!: (value: AdaptivePlan) => void;
  vi.mocked(api).mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
  vi.mocked(put).mockImplementationOnce(() => new Promise(resolve => { finishWrite = resolve; }));
  fireEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  let read!: Promise<unknown>;
  act(() => { read = result.current.refetch(); });
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  const saved = { ...baseline, revision: 2, preferred_level: "support" as const };
  await act(async () => { finishWrite(saved); });
  // Cache commits precede batched React notifications; establish the visible write before releasing the old GET.
  await waitFor(() => { expect(result.current.data).toEqual(saved); expect(result.current.fetchStatus).toBe("fetching"); });
  expect(client.getQueryData(["adaptive-plan", "student", "c1", edition || null])).toEqual(saved);
  await act(async () => { finishRead(baseline); await read; });
  await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
  expect(client.getQueryData(["adaptive-plan", "student", "c1", edition || null])).toEqual(saved);
  expect(result.current.data).toEqual(saved);
});

it("accepts fresher GET evidence at an unchanged settings revision", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  client.setQueryData(["me"], { id: "student" });
  const fresh = { ...baseline, summary: { ...baseline.summary, total: 1, completed: 1 } };
  vi.mocked(api).mockResolvedValueOnce(baseline).mockResolvedValueOnce(fresh);
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useAdaptivePlan("c1", "e1"), { wrapper });
  await waitFor(() => expect(result.current.data).toEqual(baseline));
  await act(async () => { await result.current.refetch(); });
  await waitFor(() => expect(result.current.data).toEqual(fresh));
});

it("accepts a new published edition even when the head alias has a higher old-edition revision", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  client.setQueryData(["me"], { id: "student" });
  const old = { ...baseline, revision: 7 }, next = { ...baseline, edition_id: "e2" };
  vi.mocked(api).mockResolvedValueOnce(old).mockResolvedValueOnce(next);
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useAdaptivePlan("c1"), { wrapper });
  await waitFor(() => expect(result.current.data).toEqual(old));
  await act(async () => { await result.current.refetch(); });
  await waitFor(() => expect(result.current.data).toEqual(next));
});

it("observes account changes without retaining the previous account's plan query", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  client.setQueryData(["me"], { id: "student" });
  const other = { ...baseline, revision: 7 };
  vi.mocked(api).mockResolvedValueOnce(baseline).mockResolvedValueOnce(other);
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useAdaptivePlan("c1", "e1"), { wrapper });
  await waitFor(() => expect(result.current.data).toEqual(baseline));
  act(() => { client.setQueryData(["me"], { id: "other-student" }); });
  await waitFor(() => expect(result.current.data).toEqual(other));
  expect(client.getQueryData(["adaptive-plan", "other-student", "c1", "e1"])).toEqual(other);
  expect(api).toHaveBeenCalledTimes(2);
});

it("remounts page choices and pending controls for a different learner in the same course edition", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  client.setQueryData(["me"], { id: "student" });
  const other = { ...baseline, revision: 7 };
  vi.mocked(api).mockImplementation(async path => (path === "/courses" ? [] :
    client.getQueryData<{ id: string }>(["me"])?.id === "other-student" ? other : baseline) as never);
  let finish!: (value: AdaptivePlan) => void;
  vi.mocked(put).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/courses/c1/plan?edition=e1"]}><Routes><Route path="/courses/:courseId/plan" element={<LearningPlan />} /></Routes></MemoryRouter></QueryClientProvider>);
  await screen.findByRole("button", { name: "我想先打好基础" });
  fireEvent.click(screen.getByRole("button", { name: /迭代学习 先建立/ }));
  fireEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("button", { name: "正在保存…" })).toBeDisabled();
  act(() => {
    client.setQueryData(["adaptive-plan", "other-student", "c1", "e1"], other);
    client.setQueryData(["me"], { id: "other-student" });
  });
  await waitFor(() => expect(screen.getByRole("button", { name: "我想先打好基础" })).toBeEnabled());
  expect(screen.queryByRole("button", { name: "使用迭代学习" })).not.toBeInTheDocument();
  await act(async () => { finish({ ...baseline, revision: 2, preferred_level: "support" }); });
  expect(client.getQueryData(["adaptive-plan", "other-student", "c1", "e1"])).toEqual(other);
});

it("retains the full page, mode choice and write guard when explicit offline reconciliation fails", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  client.setQueryData(["me"], { id: "student" });
  let failReads = false;
  const planReads = () => vi.mocked(api).mock.calls.filter(([path]) => path.startsWith("/courses/c1/adaptive-plan")).length;
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/courses") return [] as never;
    if (failReads) throw new ApiError("test_mock 读取服务器进度失败", 0);
    return baseline as never;
  });
  vi.mocked(put).mockRejectedValue(new ApiError("test_mock 写入结果待核对", 0, true));
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/courses/c1/plan?edition=e1"]}><Routes><Route path="/courses/:courseId/plan" element={<LearningPlan />} /></Routes></MemoryRouter></QueryClientProvider>);
  await screen.findByRole("button", { name: "我想先打好基础" });
  fireEvent.click(screen.getByRole("button", { name: /迭代学习 先建立/ }));
  act(() => { onlineManager.setOnline(false); });
  fireEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
  await screen.findByText("test_mock 写入结果待核对");
  failReads = true;
  fireEvent.click(screen.getByRole("button", { name: "读取服务器进度后再操作" }));
  await screen.findByText("test_mock 读取服务器进度失败");
  expect(screen.getByRole("heading", { name: "一关一关，把理解走扎实。" })).toBeVisible();
  expect(screen.getByRole("button", { name: "使用迭代学习" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "根据表现自动调整" })).toBeDisabled();
  expect(put).toHaveBeenCalledTimes(1);
  expect(planReads()).toBe(2);
  act(() => { onlineManager.setOnline(true); });
  await act(async () => { await Promise.resolve(); });
  expect(planReads()).toBe(2);
  expect(put).toHaveBeenCalledTimes(1);
  failReads = false;
  fireEvent.click(screen.getByRole("button", { name: "读取服务器进度后再操作" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "使用迭代学习" })).toBeEnabled());
  expect(planReads()).toBe(3);
  expect(put).toHaveBeenCalledTimes(1);
});
