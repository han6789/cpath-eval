/** test_mock: isolated public references; no production grades, answers or credentials. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ApiError, post } from "../api";
import TaskFollowUps from "../features/teaching-tasks/TaskFollowUps";
import { readTaskFollowUps, reviewTaskFollowUp, type TaskFollowUp, type TaskFollowUpPage, type TeachingTask, type TaskProgress } from "../features/teaching-tasks/api";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn(), post: vi.fn() }));
const trigger = { kind: "objective", id: "test_mock-failure", task_id: "q1", at: "2026-12-01T01:00:00Z" };
const correction = { ...trigger, id: "test_mock-correction", at: "2026-12-01T02:00:00Z" };
const resolved = { ...trigger, id: "test_mock-independent", task_id: "q2", at: "2026-12-01T03:00:00Z" };
const initial: TaskFollowUp = { id: "f1", knowledge_id: "k1", revision: 0, state: "needs_correction",
  reason: "test_mock 固定错误需要订正", trigger, correction: null, resolved_by: null, review: null, can_review: false,
  next_action: { kind: "correction", href: "/practice/objective?test_mock=correction", reason: "test_mock 在原题页订正", available_at: null } };
const ready: TaskFollowUp = { ...initial, state: "awaiting_teacher_feedback", reason: "test_mock 已有独立检查", correction, resolved_by: resolved, can_review: true,
  next_action: { kind: "teacher_feedback", href: null, reason: "test_mock 等待教师核对", available_at: null } };
function closed(feedback = "test_mock 请继续检查变量边界"): TaskFollowUp {
  return { ...ready, revision: 1, state: "closed", can_review: false,
    next_action: { kind: "none", href: null, reason: "test_mock 本项已结案", available_at: null },
    review: { reviewer_id: "teacher", reviewed_at: "2026-12-01T04:00:00Z", checked_at: "2026-12-01T03:59:00Z",
      feedback, model: "nominal-bayes-grid.v1", trigger, correction, resolved_by: resolved } };
}
const progress: TaskProgress = { student_id: "student", display_name: "test_mock 学生甲", status: "completed", completed_count: 1, total_count: 1,
  completed_knowledge_ids: ["k1"], knowledge: [{ knowledge_id: "k1", name: "test_mock 变量", status: "completed", evidence: null, href: "/courses/c/plan?edition=e" }],
  follow_up_summary: { total: 1, closed: 0 } };
const task: TeachingTask = { id: "t1", course_id: "c", edition_id: "e", class_id: "class", title: "test_mock 订正任务", instruction: "", kind: "knowledge_practice",
  knowledge_ids: ["k1"], due_at: null, created_at: "2026-12-01T00:00:00Z", status: "active", overdue: false, revision: 0 };
let page: TaskFollowUpPage;
function mount(teacher = true, taskValue = task, progressValue = progress) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(["me"], { id: teacher ? "teacher" : "student", role: teacher ? "teacher" : "student" });
  const view = (nextTask = taskValue, nextProgress = progressValue) => <QueryClientProvider client={client}><MemoryRouter>
    <TaskFollowUps task={nextTask} progress={nextProgress} teacher={teacher} />
  </MemoryRouter></QueryClientProvider>;
  return { ...render(view()), client, view };
}
async function openTeacher() {
  await userEvent.click(screen.getByRole("button", { name: "查看test_mock 学生甲的订正与独立复评" }));
  await screen.findByText(page.items[0].reason);
}
beforeEach(() => {
  page = { task_id: "t1", student_id: "student", items: [initial] };
  vi.mocked(api).mockReset().mockImplementation(async () => page as never);
  vi.mocked(post).mockReset();
});
afterEach(() => { vi.useRealTimers(); });

it("test_mock: teacher details are lazy and cannot close a correction without independent evidence", async () => {
  mount();
  expect(api).not.toHaveBeenCalled();
  expect(screen.getByText("定向跟进：0 / 1 项已结案")).toBeVisible();
  await openTeacher();
  expect(api).toHaveBeenCalledWith("/teacher/teaching-tasks/t1/follow-ups?student_id=student", expect.anything());
  expect(screen.queryByRole("textbox", { name: "教师反馈" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "提交反馈并结案" })).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});

it("test_mock: completed activity retains the server independent check action for its student", async () => {
  page.items = [{ ...initial, state: "awaiting_independent_check", correction,
    next_action: { kind: "independent_check", href: "/practice/objective?test_mock=independent", reason: "test_mock 做另一道新检查", available_at: null } }];
  mount(false);
  const link = await screen.findByRole("link", { name: "进行独立复评" });
  expect(link).toHaveAttribute("href", "/practice/objective?test_mock=independent");
  expect(api).toHaveBeenCalledWith("/courses/c/teaching-tasks/t1/follow-ups", expect.anything());
  expect(screen.queryByRole("textbox", { name: "教师反馈" })).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});

it.each(["wait", "needs_content"] as const)("test_mock: server %s reasons do not invent an independent check", async kind => {
  page.items = [{ ...initial, state: "awaiting_independent_check", correction,
    next_action: { kind, href: null, reason: "test_mock 距首次订正尚未24小时，或等待教师补题", available_at: kind === "wait" ? "2026-12-02T02:00:00Z" : null } }];
  mount(false);
  expect(await screen.findByText(/test_mock 距首次订正尚未24小时/)).toBeVisible();
  expect(screen.queryByRole("link", { name: "进行独立复评" })).not.toBeInTheDocument();
  if (kind === "wait") expect(screen.getByText(/可再次核对时间/)).toBeVisible();
});

it.each(["cancelled", "version_changed"])("test_mock: %s tasks stop unclosed execution but retain closed feedback", async status => {
  page.items = [initial, { ...closed(), id: "f2" }];
  mount(false, { ...task, status });
  expect(await screen.findByText("test_mock 请继续检查变量边界")).toBeVisible();
  expect(screen.getByText(/反馈时间/)).toHaveTextContent("nominal-bayes-grid.v1");
  expect(screen.queryByRole("link", { name: "完成订正" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "提交反馈并结案" })).not.toBeInTheDocument();
});

it("test_mock: review requires explicit confirmation and sends only feedback with CAS and request id", async () => {
  page.items = [ready];
  vi.mocked(post).mockImplementation(async (_path, value) => closed((value as { feedback: string }).feedback) as never);
  mount(); await openTeacher();
  const button = screen.getByRole("button", { name: "提交反馈并结案" });
  await userEvent.type(screen.getByRole("textbox", { name: "教师反馈" }), "  test_mock 注意边界  ");
  expect(button).toBeDisabled();
  await userEvent.click(screen.getByRole("checkbox", { name: "我已核对独立复评依据，提交反馈并结案" }));
  await userEvent.click(button);
  expect(await screen.findByText("test_mock 注意边界")).toBeVisible();
  expect(post).toHaveBeenCalledWith("/teacher/teaching-tasks/t1/follow-ups/f1/review", {
    request_id: expect.any(String), expected_revision: 0, feedback: "test_mock 注意边界",
  });
  expect(screen.getByText("已结案")).toBeVisible();
  expect(screen.queryByRole("textbox", { name: "教师反馈" })).not.toBeInTheDocument();
});

it.each([0, 408, 504])("test_mock: uncertain HTTP %s freezes feedback until read-back and retries the original request", async status => {
  page.items = [ready];
  vi.mocked(post).mockRejectedValueOnce(new ApiError("test_mock 反馈响应待确认", status))
    .mockImplementationOnce(async (_path, value) => closed((value as { feedback: string }).feedback) as never);
  mount(); await openTeacher();
  const input = screen.getByRole("textbox", { name: "教师反馈" });
  await userEvent.type(input, "test_mock 首次反馈");
  await userEvent.click(screen.getByRole("checkbox", { name: "我已核对独立复评依据，提交反馈并结案" }));
  await userEvent.click(screen.getByRole("button", { name: "提交反馈并结案" }));
  await screen.findByRole("alert");
  const first = vi.mocked(post).mock.calls[0][1];
  expect(input).toBeDisabled();
  await userEvent.type(input, "不能替换");
  expect(input).toHaveValue("test_mock 首次反馈");
  expect(screen.getByRole("button", { name: "使用原请求确认反馈" })).toBeDisabled();
  page.items = [closed("test_mock 首次反馈")];
  await userEvent.click(screen.getByRole("button", { name: "重新读取跟进状态" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "使用原请求确认反馈" })).toBeEnabled());
  expect(post).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "使用原请求确认反馈" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "使用原请求确认反馈" })).not.toBeInTheDocument());
  expect(vi.mocked(post).mock.calls[1][1]).toEqual(first);
  expect(screen.getByText("test_mock 首次反馈")).toBeVisible();
});

it("test_mock: a failed detail refresh hides cached feedback and a student switch cannot reuse it", async () => {
  page.items = [closed()];
  const { rerender, view } = mount(); await openTeacher();
  const feedback = screen.getByText("test_mock 请继续检查变量边界");
  vi.mocked(api).mockRejectedValueOnce(new ApiError("test_mock 跟进读取失败", 503));
  await userEvent.click(screen.getByRole("button", { name: "重新读取跟进状态" }));
  await screen.findByText("test_mock 跟进读取失败");
  expect(feedback).not.toBeVisible();
  rerender(view(task, { ...progress, student_id: "other", display_name: "test_mock 学生乙" }));
  expect(screen.queryByText("test_mock 请继续检查变量边界")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "查看test_mock 学生乙的订正与独立复评" })).toBeVisible();
});

it("test_mock: an account change discards the former teacher's feedback draft and private cache", async () => {
  page.items = [ready];
  const { client } = mount(); await openTeacher();
  await userEvent.type(screen.getByRole("textbox", { name: "教师反馈" }), "test_mock 未提交内容");
  await act(async () => { client.setQueryData(["me"], { id: "other-teacher", role: "teacher" }); });
  expect(screen.queryByRole("textbox", { name: "教师反馈" })).not.toBeInTheDocument();
  expect(screen.queryByDisplayValue("test_mock 未提交内容")).not.toBeInTheDocument();
  vi.mocked(api).mockRejectedValueOnce(new ApiError("test_mock 不属于此班", 404));
  await userEvent.click(screen.getByRole("button", { name: "查看test_mock 学生甲的订正与独立复评" }));
  await screen.findByRole("alert");
  expect(screen.queryByRole("textbox", { name: "教师反馈" })).not.toBeInTheDocument();
});

it("test_mock: detail auto-refresh follows foreground expansion and stops while collapsed", async () => {
  vi.useFakeTimers();
  mount();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "查看test_mock 学生甲的订正与独立复评" })); await vi.advanceTimersByTimeAsync(1); });
  expect(api).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  expect(api).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "收起订正与独立复评" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(api).toHaveBeenCalledTimes(2);
});

it.each(["task", "student"])("test_mock: mismatched %s follow-up responses fail closed", async scope => {
  page = { ...page, ...(scope === "task" ? { task_id: "foreign" } : { student_id: "foreign" }) };
  await expect(readTaskFollowUps("c", "t1", "student", true)).rejects.toThrow("范围不一致");
});

it("test_mock: teacher follow-up reads require a student and malformed writes remain uncertain", async () => {
  await expect(readTaskFollowUps("c", "t1", "", true)).rejects.toThrow("选择跟进学生");
  expect(api).not.toHaveBeenCalled();
  vi.mocked(post).mockResolvedValue({ ...closed(), id: "foreign" });
  await expect(reviewTaskFollowUp("t1", "f1", { request_id: "test_mock-request", expected_revision: 0, feedback: "test_mock" }))
    .rejects.toMatchObject({ outcomeUnknown: true });
});
