/** test_mock: task views use isolated projected facts and explicit manual writes. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TeachingTasks from "../features/teaching-tasks/TeachingTasks";
import { api, ApiError, post } from "../api";
import type { TeachingTask } from "../features/teaching-tasks/api";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn(), post: vi.fn() }));
vi.mock("../features/teaching-tasks/ClassroomManager", () => ({ default: () => <p>test_mock isolated roster component</p> }));
const task: TeachingTask = {
  id: "task1", request_id: "request1", course_id: "c1", edition_id: "e1", class_id: "class1", title: "test_mock 定向练习",
  instruction: "test_mock 回到原路线检查", kind: "knowledge_practice", knowledge_ids: ["k1"], due_at: null,
  created_at: "2026-12-01T00:00:00Z", status: "active", overdue: false, revision: 0,
  progress: { student_id: "u1", display_name: "test_mock 学生甲", status: "pending", completed_knowledge_ids: [], completed_count: 0, total_count: 1,
    knowledge: [{ knowledge_id: "k1", name: "test_mock 变量", status: "locked", evidence: null, href: "/courses/c1/plan?edition=e1", reason: "test_mock 先完成前一关" }] },
};
let items: TeachingTask[] = [];
beforeEach(() => {
  items = [];
  vi.mocked(post).mockReset();
  vi.mocked(api).mockReset().mockImplementation(async path => {
    if (path === "/courses" || path === "/teacher/curriculum/courses") return [{ id: "c1", title: "test_mock C课程", published_id: "e1" }] as never;
    if (path.includes("/teaching-tasks?")) return { items, total: items.length, limit: 20, offset: 0 } as never;
    if (path.endsWith("/classes")) return { course_id: "c1", classes: [
      { id: "class1", title: "test_mock 甲班", roster_token: "t1", members: [{ id: "u1", display_name: "test_mock 学生甲", username: "test_mock_u1" }] },
      { id: "class2", title: "test_mock 乙班", roster_token: "t2", members: [{ id: "u2", display_name: "test_mock 学生乙", username: "test_mock_u2" }] },
    ], eligible_students: [] } as never;
    if (path.endsWith("/knowledge-map")) return { course_id: "c1", edition_id: "e1", nodes: [{ id: "k1", kind: "KnowledgePoint", name: "test_mock 变量" }] } as never;
    throw new Error(`Unexpected test_mock API ${path}`);
  });
});
function mount(teacher = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } } });
  client.setQueryData(["me"], { id: teacher ? "t1" : "u1", role: teacher ? "teacher" : "student" });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`${teacher ? "/teacher" : ""}/tasks?course=c1`]}><TeachingTasks teacher={teacher} /></MemoryRouter></QueryClientProvider>);
}
async function prepare() {
  await screen.findByRole("heading", { name: "发布定向练习任务" });
  await userEvent.type(await screen.findByLabelText("任务名称"), "test_mock 变量检查");
  await userEvent.type(screen.getByLabelText("任务说明"), "test_mock 用新的练习检查理解");
  await userEvent.selectOptions(screen.getByLabelText("任务班级"), "class1");
  await userEvent.click(screen.getByRole("checkbox", { name: /test_mock 学生甲/ }));
  await userEvent.click(screen.getByRole("checkbox", { name: "test_mock 变量" }));
}
it("test_mock: publishes the selected class, learner and current edition once", async () => {
  vi.mocked(post).mockResolvedValue(task);
  mount(); await prepare();
  await userEvent.click(screen.getByRole("button", { name: "发布教学任务" }));
  await screen.findByText(/已发布教学任务“test_mock 定向练习”/);
  expect(post).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledWith("/teacher/courses/c1/teaching-tasks", expect.objectContaining({
    title: "test_mock 变量检查", class_id: "class1", student_ids: ["u1"], knowledge_ids: ["k1"], expected_edition_id: "e1", kind: "knowledge_practice", due_at: null,
  }));
  expect(screen.getByLabelText("任务名称")).toHaveValue("");
});
it("test_mock: changing task class clears recipients rather than carrying another class learner", async () => {
  mount(); await prepare();
  await userEvent.selectOptions(screen.getByLabelText("任务班级"), "class2");
  expect(screen.queryByRole("checkbox", { name: /test_mock 学生甲/ })).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: /test_mock 学生乙/ })).not.toBeChecked();
  expect(screen.getByRole("button", { name: "发布教学任务" })).toBeDisabled();
});
it("test_mock: lost response preserves input, requires read-back and recognizes the server task", async () => {
  vi.mocked(post).mockRejectedValue(new ApiError("test_mock 响应丢失", 0, true));
  mount(); await prepare();
  await userEvent.click(screen.getByRole("button", { name: "发布教学任务" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("任务名称")).toHaveValue("test_mock 变量检查");
  expect(screen.getByRole("button", { name: "使用原请求再次确认发布" })).toBeDisabled();
  const payload = vi.mocked(post).mock.calls[0][1] as { request_id: string };
  items = [{ ...task, request_id: payload.request_id, recipients: [] }];
  await userEvent.click(screen.getByRole("button", { name: "重新读取任务" }));
  await screen.findByText(/已发布教学任务“test_mock 定向练习”/);
  expect(post).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("任务名称")).toHaveValue("");
});
it.each([
  { status: 408, message: "test_mock 请求超时" },
  { status: 504, message: "test_mock 结构化网关超时" },
])("test_mock: HTTP $status requires read-back and retries the original publication request", async ({ status, message }) => {
  // Match ApiError from an HTTP timeout with a structured JSON error.message.
  vi.mocked(post).mockRejectedValueOnce(new ApiError(message, status)).mockResolvedValue(task);
  mount(); await prepare();
  await userEvent.click(screen.getByRole("button", { name: "发布教学任务" }));
  await screen.findByRole("alert");
  const original = vi.mocked(post).mock.calls[0][1];
  expect(screen.getByLabelText("任务名称")).toBeDisabled();
  expect(screen.getByLabelText("任务名称")).toHaveValue("test_mock 变量检查");
  expect(screen.getByRole("button", { name: "使用原请求再次确认发布" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "重新读取任务" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "使用原请求再次确认发布" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "使用原请求再次确认发布" }));
  await screen.findByText(/已发布教学任务“test_mock 定向练习”/);
  expect(post).toHaveBeenCalledTimes(2);
  expect(vi.mocked(post).mock.calls[1][1]).toEqual(original);
});
it("test_mock: student task links preserve the original prerequisite route and have no manual completion", async () => {
  items = [task]; mount(false);
  const card = await screen.findByRole("article", { name: "教学任务：test_mock 定向练习" });
  expect(within(card).getByText(/先完成前一关/)).toBeVisible();
  expect(within(card).getByRole("link", { name: "按学习路线完成练习" })).toHaveAttribute("href", "/courses/c1/plan?edition=e1");
  expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});
it("test_mock: cancellation requires explicit confirmation and leaves the evidence route accessible", async () => {
  items = [{ ...task, recipients: [task.progress!] }];
  vi.mocked(post).mockImplementation(async () => { items = [{ ...items[0], status: "cancelled", revision: 1 }]; return items[0] as never; });
  mount(); const card = await screen.findByRole("article", { name: "教学任务：test_mock 定向练习" });
  await userEvent.click(within(card).getByRole("button", { name: "取消任务" }));
  expect(post).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "确认取消任务" }));
  await waitFor(() => expect(screen.getByText("已取消")).toBeVisible());
  expect(post).toHaveBeenCalledWith("/teacher/teaching-tasks/task1/cancel", { expected_revision: 0 });
  expect(screen.getByRole("link", { name: "查看班级学习证据" })).toHaveAttribute("href", "/teacher/analytics?class=class1&course=c1&edition=e1");
});
