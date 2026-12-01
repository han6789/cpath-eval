/** test_mock: isolated UI fixtures; no production roster or credentials. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "../api";
import ClassroomManager from "../features/teaching-tasks/ClassroomManager";
import { createClassroom, createClassroomStudent, listClassrooms, saveClassroomMembers } from "../features/teaching-tasks/classroomApi";

vi.mock("../features/teaching-tasks/classroomApi", async original => ({
  ...(await original<object>()), createClassroom: vi.fn(), createClassroomStudent: vi.fn(), listClassrooms: vi.fn(), saveClassroomMembers: vi.fn(),
}));
const student = { id: "test_mock_u1", username: "test_mock_student", display_name: "test_mock 学生甲" };
const classroom = { id: "test_mock_c1", course_id: "test_mock_course", title: "test_mock 甲班", roster_token: "a".repeat(64), members: [student] };
const initial = { course_id: classroom.course_id, classes: [classroom], eligible_students: [student] };
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  client.setQueryData(["me"], { id: "test_mock_teacher", role: "teacher" });
  return { ...render(<QueryClientProvider client={client}><ClassroomManager courseId={classroom.course_id} /></QueryClientProvider>), client };
}
beforeEach(() => {
  vi.mocked(listClassrooms).mockReset().mockResolvedValue(initial);
  vi.mocked(createClassroom).mockReset(); vi.mocked(createClassroomStudent).mockReset(); vi.mocked(saveClassroomMembers).mockReset();
});
afterEach(() => onlineManager.setOnline(true));

it("test_mock: failed roster saves preserve selection and stale snapshots need explicit review", async () => {
  vi.mocked(saveClassroomMembers).mockRejectedValue(new Error("test_mock 名单冲突"));
  mount();
  const checkbox = await screen.findByRole("checkbox", { name: "test_mock 学生甲（test_mock_student）" });
  await userEvent.click(checkbox);
  await userEvent.click(screen.getByRole("button", { name: "保存班级成员" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("test_mock 名单冲突");
  expect(checkbox).not.toBeChecked();
  expect(saveClassroomMembers).toHaveBeenCalledTimes(1);
  const changed = { ...classroom, roster_token: "b".repeat(64) };
  vi.mocked(listClassrooms).mockResolvedValue({ ...initial, classes: [changed] });
  await userEvent.click(screen.getByRole("button", { name: "重新读取班级名单" }));
  expect(await screen.findByText(/服务器名单已变化/)).toBeVisible();
  expect(screen.getByRole("button", { name: "保存班级成员" })).toBeDisabled();
  expect(checkbox).not.toBeChecked();
  await userEvent.click(screen.getByRole("button", { name: "核对后保留我的名单选择" }));
  expect(screen.getByRole("button", { name: "保存班级成员" })).toBeEnabled();
});

it("test_mock: account failures preserve typed input, mask password and reuse stable identity", async () => {
  vi.mocked(createClassroomStudent).mockRejectedValue(new Error("test_mock 用户名不可用"));
  mount();
  await screen.findByRole("combobox", { name: "管理教学班" });
  fireEvent.click(screen.getByText("为新生创建学生账号并入班"));
  fireEvent.change(screen.getByLabelText("学生登录名"), { target: { value: "test_mock_new" } });
  fireEvent.change(screen.getByLabelText("学生姓名"), { target: { value: "test_mock 新生" } });
  const password = screen.getByLabelText("学生初始密码");
  fireEvent.change(password, { target: { value: "Test-Only-Password!" } });
  expect(password).toHaveAttribute("type", "password");
  await userEvent.click(screen.getByRole("button", { name: "创建学生并加入本班" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("test_mock 用户名不可用");
  expect(screen.getByLabelText("学生登录名")).toHaveValue("test_mock_new");
  expect(password).toHaveValue("Test-Only-Password!");
  expect(screen.queryByText("Test-Only-Password!")).not.toBeInTheDocument();
  const first = vi.mocked(createClassroomStudent).mock.calls[0][1];
  await userEvent.click(screen.getByRole("button", { name: "创建学生并加入本班" }));
  await waitFor(() => expect(createClassroomStudent).toHaveBeenCalledTimes(2));
  expect(vi.mocked(createClassroomStudent).mock.calls[1][1].id).toBe(first.id);
});

it.each([
  { status: 408, message: "test_mock 请求超时" },
  { status: 504, message: "test_mock 结构化网关超时" },
  { status: 0, message: "test_mock 连接中断" },
])("test_mock: HTTP $status freezes enrollment and confirms only the original payload after read-back", async ({ status, message }) => {
  const other = { ...classroom, id: "test_mock_c2", title: "test_mock 乙班" };
  vi.mocked(listClassrooms).mockResolvedValue({ ...initial, classes: [classroom, other] });
  // The shared API can report structured timeout errors without outcomeUnknown=true.
  vi.mocked(createClassroomStudent).mockRejectedValueOnce(new ApiError(message, status)).mockResolvedValueOnce(classroom);
  if (status === 0) onlineManager.setOnline(false);
  mount();
  await screen.findByRole("combobox", { name: "管理教学班" });
  fireEvent.click(screen.getByText("为新生创建学生账号并入班"));
  fireEvent.change(screen.getByLabelText("学生登录名"), { target: { value: "test_mock_new" } });
  fireEvent.change(screen.getByLabelText("学生姓名"), { target: { value: "test_mock 新生" } });
  const password = screen.getByLabelText("学生初始密码");
  fireEvent.change(password, { target: { value: "Test-Only-First-Password!" } });
  await userEvent.click(screen.getByRole("button", { name: "创建学生并加入本班" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  const [originalClass, originalPayload] = vi.mocked(createClassroomStudent).mock.calls[0];
  expect(screen.getByLabelText("学生登录名")).toBeDisabled();
  expect(screen.getByLabelText("学生姓名")).toBeDisabled();
  expect(password).toBeDisabled();
  expect(screen.getByRole("combobox", { name: "管理教学班" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "使用原请求确认开户" })).toBeDisabled();
  await userEvent.type(password, "Changed-Password!");
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "管理教学班" }), other.id);
  expect(password).toHaveValue("Test-Only-First-Password!");
  expect(screen.getByRole("combobox", { name: "管理教学班" })).toHaveValue(originalClass);
  await act(async () => { onlineManager.setOnline(true); await Promise.resolve(); });
  expect(createClassroomStudent).toHaveBeenCalledTimes(1);
  vi.mocked(listClassrooms).mockResolvedValue({ ...initial, classes: [
    { ...classroom, roster_token: "b".repeat(64) }, other,
  ] });
  await userEvent.click(screen.getByRole("button", { name: "重新读取班级名单" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "使用原请求确认开户" })).toBeEnabled());
  expect(createClassroomStudent).toHaveBeenCalledTimes(1);
  expect(password).toHaveValue("Test-Only-First-Password!");
  expect(screen.queryByText(/学生账号已创建并加入本班/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "使用原请求确认开户" }));
  expect(await screen.findByText(/学生账号已创建并加入本班/)).toHaveTextContent("首次提交的初始密码");
  expect(createClassroomStudent).toHaveBeenCalledTimes(2);
  expect(vi.mocked(createClassroomStudent).mock.calls[1]).toEqual([originalClass, originalPayload]);
  expect(originalPayload.expected_roster_token).toBe("a".repeat(64));
  expect(screen.getByLabelText("学生登录名")).toHaveValue("");
  expect(screen.getByLabelText("学生姓名")).toHaveValue("");
  expect(password).toHaveValue("");
  expect(password).toBeEnabled();
});

it("test_mock: failed enrollment read-back keeps the original password locked and cannot confirm success", async () => {
  vi.mocked(createClassroomStudent).mockRejectedValueOnce(new ApiError("test_mock 响应丢失", 0, true));
  mount();
  await screen.findByRole("combobox", { name: "管理教学班" });
  fireEvent.click(screen.getByText("为新生创建学生账号并入班"));
  fireEvent.change(screen.getByLabelText("学生登录名"), { target: { value: "test_mock_new" } });
  fireEvent.change(screen.getByLabelText("学生姓名"), { target: { value: "test_mock 新生" } });
  fireEvent.change(screen.getByLabelText("学生初始密码"), { target: { value: "Test-Only-First-Password!" } });
  await userEvent.click(screen.getByRole("button", { name: "创建学生并加入本班" }));
  await screen.findByRole("alert");
  vi.mocked(listClassrooms).mockRejectedValueOnce(new Error("test_mock 名单读取失败"));
  await userEvent.click(screen.getByRole("button", { name: "重新读取班级名单" }));
  await screen.findByText("test_mock 名单读取失败");
  expect(screen.getByRole("button", { name: "使用原请求确认开户" })).toBeDisabled();
  expect(screen.getByLabelText("学生初始密码")).toBeDisabled();
  expect(screen.getByLabelText("学生初始密码")).toHaveValue("Test-Only-First-Password!");
  expect(createClassroomStudent).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/学生账号已创建并加入本班/)).not.toBeInTheDocument();
});

it("test_mock: successful new class creation clears the name only after acknowledgement", async () => {
  vi.mocked(createClassroom).mockRejectedValueOnce(new Error("test_mock 保存失败")).mockResolvedValueOnce(classroom);
  mount();
  await screen.findByRole("combobox", { name: "管理教学班" });
  fireEvent.change(screen.getByLabelText("新教学班名称"), { target: { value: "test_mock 新班" } });
  await userEvent.click(screen.getByRole("button", { name: "创建教学班" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("test_mock 保存失败");
  expect(screen.getByLabelText("新教学班名称")).toHaveValue("test_mock 新班");
  const firstId = vi.mocked(createClassroom).mock.calls[0][1].id;
  await userEvent.click(screen.getByRole("button", { name: "创建教学班" }));
  expect(await screen.findByText("教学班已创建。")).toBeVisible();
  expect(screen.getByLabelText("新教学班名称")).toHaveValue("");
  expect(vi.mocked(createClassroom).mock.calls[1][1].id).toBe(firstId);
});

it("test_mock: an offline save fails immediately and is never replayed on reconnection", async () => {
  onlineManager.setOnline(false);
  vi.mocked(saveClassroomMembers).mockRejectedValue(new Error("test_mock 离线保存失败"));
  mount();
  const checkbox = await screen.findByRole("checkbox", { name: "test_mock 学生甲（test_mock_student）" });
  await userEvent.click(checkbox);
  await userEvent.click(screen.getByRole("button", { name: "保存班级成员" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("test_mock 离线保存失败");
  expect(saveClassroomMembers).toHaveBeenCalledTimes(1);
  await act(async () => { onlineManager.setOnline(true); await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(saveClassroomMembers).toHaveBeenCalledTimes(1);
  expect(checkbox).not.toBeChecked();
});

it("test_mock: changing the authenticated teacher clears roster drafts and prior names", async () => {
  const { client } = mount();
  const checkbox = await screen.findByRole("checkbox", { name: "test_mock 学生甲（test_mock_student）" });
  await userEvent.click(checkbox);
  fireEvent.change(screen.getByLabelText("新教学班名称"), { target: { value: "test_mock 未保存班名" } });
  const other = { ...classroom, id: "test_mock_other", title: "test_mock 他班", members: [] };
  vi.mocked(listClassrooms).mockResolvedValue({ ...initial, classes: [other], eligible_students: [] });
  await act(async () => { client.setQueryData(["me"], { id: "test_mock_other_teacher", role: "teacher" }); });
  await screen.findByRole("option", { name: "test_mock 他班" });
  expect(screen.queryByRole("checkbox", { name: "test_mock 学生甲（test_mock_student）" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("新教学班名称")).toHaveValue("");
  expect(screen.getByRole("button", { name: "保存班级成员" })).toBeDisabled();
});
