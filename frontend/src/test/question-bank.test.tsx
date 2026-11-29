/** test_mock presentation and request contracts. Real grading/Judge0 acceptance is separate. */
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError, api, post, put } from "../api";
import JsonImport from "../components/JsonImport";
import ObjectivePractice from "../pages/ObjectivePractice";
import ObjectiveQuestionEditor, { SingleChoiceEditor, MultipleChoiceEditor, FillBlankEditor } from "../pages/teacher/ObjectiveQuestionEditor";
import { ObjectiveImportPreview } from "../pages/teacher/ObjectiveQuestionBank";
import { emptyObjective, type ObjectiveContent, type PrivateQuestion, type PublicQuestion, type ObjectiveResult } from "../questions";

vi.mock("../api", async original => ({ ...await original<typeof import("../api")>(), api: vi.fn(), post: vi.fn(), put: vi.fn() }));
beforeEach(() => { vi.mocked(api).mockReset(); vi.mocked(post).mockReset(); vi.mocked(put).mockReset(); });
function mount(child: React.ReactNode, path = "/practice?course=c&type=single_choice&question=q", client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) { return render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={client}>{child}</QueryClientProvider></MemoryRouter>); }
const publicQuestion: PublicQuestion = { id: "q", course_id: "c", revision: 1, kind: "single_choice", title: "变量声明", prompt: "哪种写法正确？", options: [{ id: "A", text: "int a;" }, { id: "B", text: "a int;" }], blank_count: 0, blank_case_sensitive: [], points: 100, difficulty: 1, section_id: null, knowledge_points: [{ id: "k", name: "变量知识点" }], source_type: "teacher_authored" };
const result: ObjectiveResult = { id: "attempt", question_id: "q", question_revision: 1, created_at: "2026-10-31T10:00:00Z", score: 0, points: 100, correct: false, explanation: "PRIVATE_EXPLANATION_AFTER_SUBMIT", question: publicQuestion, correct_answer: { option_ids: ["B"] }, blank_feedback: [] };

it("test_mock: only server-returned grade and explanation appear after submission, not a local grade", async () => {
  vi.mocked(api).mockImplementation(async path => path.startsWith("/questions/q") ? publicQuestion as never : path === "/question-attempts/attempt" ? result as never : Promise.reject(new Error(path)));
  vi.mocked(post).mockResolvedValue(result as never);
  mount(<ObjectivePractice kind="single_choice" courses={[{ id: "c", title: "C课程" }]} />);
  await screen.findByText("哪种写法正确？");
  expect(screen.queryByText(result.explanation)).not.toBeInTheDocument(); expect(screen.queryByText("正确答案")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("radio", { name: "A int a;" }));
  await userEvent.click(screen.getByRole("button", { name: "提交作答并查看解析" }));
  await screen.findByText(result.explanation);
  expect(screen.getByText("继续巩固")).toBeInTheDocument();
  expect(screen.getByText("0", { selector: "strong" })).toBeInTheDocument();
  expect(vi.mocked(post).mock.calls[0]).toEqual(["/questions/q/answers", expect.objectContaining({ question_revision: 1, option_ids: ["A"], boolean: null, blanks: [], request_id: expect.any(String) })]);
  expect(vi.mocked(post).mock.calls[0][1]).not.toHaveProperty("score");
});

it("test_mock: another question's result does not disclose its answer", async () => {
  vi.mocked(api).mockImplementation(async path => path.startsWith("/questions/q") ? publicQuestion as never : { ...result, question_id: "someone-else" } as never);
  mount(<ObjectivePractice kind="single_choice" courses={[{ id: "c", title: "C课程" }]} />, "/practice?course=c&type=single_choice&question=q&attempt=foreign");
  await screen.findByRole("alert"); expect(screen.queryByText(result.explanation)).not.toBeInTheDocument(); expect(screen.queryByText("正确答案")).not.toBeInTheDocument();
  expect(screen.queryByText("本次作答已记录，学习路线会据此更新下一步安排。")).not.toBeInTheDocument();
});

it("test_mock: failed result reads offer recovery without claiming a confirmed attempt or replaying the answer", async () => {
  let available = false;
  vi.mocked(api).mockImplementation(async path => {
    if (path.startsWith("/questions/q")) return publicQuestion as never;
    if (!available) throw new ApiError("test_mock 结果暂不可用", 503);
    return result as never;
  });
  mount(<ObjectivePractice kind="single_choice" courses={[{ id: "c", title: "C课程" }]} />, "/practice?course=c&type=single_choice&question=q&attempt=attempt&edition=e1");
  await screen.findByText("test_mock 结果暂不可用");
  expect(screen.queryByText("本次作答已记录，学习路线会据此更新下一步安排。")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "再练一次" })).not.toBeInTheDocument();
  available = true;
  await userEvent.click(screen.getByRole("button", { name: "重新读取本次作答" }));
  expect(await screen.findByText(result.explanation)).toBeVisible();
  expect(screen.getByRole("link", { name: "回到学习路线，查看下一步 →" })).toHaveAttribute("href", "/courses/c/plan?edition=e1");
  expect(post).not.toHaveBeenCalled();
});

it("test_mock: a successful answer refreshes route, course task facts and learning reports", async () => {
  vi.mocked(api).mockImplementation(async path => path.startsWith("/questions/q") ? publicQuestion as never : result as never);
  vi.mocked(post).mockResolvedValue(result);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  mount(<ObjectivePractice kind="single_choice" courses={[{ id: "c", title: "C课程" }]} />, undefined, client);
  await userEvent.click(await screen.findByRole("radio", { name: "A int a;" }));
  await userEvent.click(screen.getByRole("button", { name: "提交作答并查看解析" }));
  await screen.findByText(result.explanation);
  for (const key of ["adaptive-plan", "course-objective-progress", "course-learning", "report", "states"])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
});

it("test_mock: unpublished question errors do not render an answer form or solution", async () => {
  vi.mocked(api).mockRejectedValue(new ApiError("题目未发布或没有权限", 404));
  mount(<ObjectivePractice kind="single_choice" courses={[{ id: "c", title: "C课程" }]} />);
  await screen.findByRole("alert"); expect(screen.queryByRole("radio")).not.toBeInTheDocument(); expect(screen.queryByText("正确答案")).not.toBeInTheDocument();
});

it("test_mock: single and multiple editors enforce their independent selection controls", async () => {
  function ChoiceTest({ multiple }: { multiple: boolean }) { const [value, setValue] = useState({ ...emptyObjective(multiple ? "multiple_choice" : "single_choice"), options: [{ id: "A", text: "甲" }, { id: "B", text: "乙" }] }); const Editor = multiple ? MultipleChoiceEditor : SingleChoiceEditor; return <><Editor value={value} disabled={false} onChange={setValue} /><output>{value.correct_option_ids.join(",")}</output></>; }
  const view = render(<ChoiceTest multiple={false} />);
  await userEvent.click(screen.getByLabelText("正确选项 1")); await userEvent.click(screen.getByLabelText("正确选项 2")); expect(screen.getByRole("status")).toHaveTextContent("B"); expect(screen.getByLabelText("正确选项 1")).not.toBeChecked();
  view.unmount(); render(<ChoiceTest multiple />);
  await userEvent.click(screen.getByLabelText("正确选项 1")); await userEvent.click(screen.getByLabelText("正确选项 2")); expect(screen.getByRole("status")).toHaveTextContent("A,B");
});

it("test_mock: fill editor retains multiple accepted values and explicit case-sensitivity", async () => {
  function FillTest() { const [value, setValue] = useState(emptyObjective("fill_blank")); return <><FillBlankEditor value={value} onChange={setValue} disabled={false} /><output>{JSON.stringify(value.blanks)}</output></>; }
  render(<FillTest />); await userEvent.type(screen.getByLabelText("第 1 空标准答案"), "scanf\nSCANF"); await userEvent.click(screen.getByLabelText("区分大小写"));
  expect(screen.getByRole("status")).toHaveTextContent('"accepted_answers":["scanf","SCANF"]'); expect(screen.getByRole("status")).toHaveTextContent('"case_sensitive":false');
});

it("test_mock: import preview is read-only, changed JSON invalidates confirmation, malformed JSON never calls server", async () => {
  const preview = vi.fn().mockResolvedValue({ count: 1 }), confirm = vi.fn().mockResolvedValue({}), saved = vi.fn();
  render(<JsonImport title="测试导入" description="test_mock" preview={preview} confirm={confirm} onSaved={saved} renderPreview={data => <p>预览 {data.count} 题</p>} />);
  fireEvent.change(screen.getByLabelText("测试导入内容"), { target: { value: '{"items":1}' } });
  await userEvent.click(screen.getByRole("button", { name: "预览并检查格式" })); await screen.findByText("预览 1 题"); expect(confirm).not.toHaveBeenCalled();
  await userEvent.clear(screen.getByLabelText("测试导入内容")); expect(screen.queryByRole("button", { name: "确认导入并保存" })).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText("测试导入内容"), "invalid-json"); await userEvent.click(screen.getByRole("button", { name: "预览并检查格式" })); await screen.findByRole("alert"); expect(preview).toHaveBeenCalledTimes(1); expect(confirm).not.toHaveBeenCalled();
});

it("test_mock: unknown import reuses exact preview and request ID, with no blind duplicate batch", async () => {
  const preview = vi.fn().mockResolvedValue({ count: 2 }), confirm = vi.fn().mockRejectedValueOnce(new ApiError("写入结果未知", 0, true)).mockResolvedValue({ count: 2 });
  render(<JsonImport title="批量导入" description="test_mock" preview={preview} confirm={confirm} onSaved={vi.fn()} renderPreview={data => <p>{data.count} 题</p>} />);
  fireEvent.change(screen.getByLabelText("批量导入内容"), { target: { value: "[]" } }); await userEvent.click(screen.getByRole("button", { name: "预览并检查格式" })); await userEvent.click(await screen.findByRole("button", { name: "确认导入并保存" }));
  expect(await screen.findByLabelText("批量导入内容")).toBeDisabled(); await userEvent.click(screen.getByRole("button", { name: "核对原导入请求（不重复追加）" }));
  await screen.findByText(/导入已保存/); expect(confirm).toHaveBeenCalledTimes(2); expect(confirm.mock.calls[1]).toEqual(confirm.mock.calls[0]);
});

it("test_mock: uploaded UTF-8 BOM JSON is previewed and an oversized replacement invalidates the old preview", async () => {
  const preview = vi.fn().mockResolvedValue({ count: 1 }), confirm = vi.fn();
  render(<JsonImport title="文件导入" description="test_mock" preview={preview} confirm={confirm} onSaved={vi.fn()} renderPreview={data => <p>文件预览 {data.count}</p>} />);
  await userEvent.upload(screen.getByLabelText("文件导入文件"), new File(['\uFEFF{"questions":[]}'], "questions.json", { type: "application/json" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "预览并检查格式" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "预览并检查格式" })); await screen.findByText("文件预览 1");
  expect(preview).toHaveBeenCalledWith({ questions: [] });
  await userEvent.upload(screen.getByLabelText("文件导入文件"), new File([" ".repeat(2 * 1024 * 1024 + 1)], "oversize.json", { type: "application/json" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("JSON 文件不能超过 2MiB");
  expect(screen.queryByRole("button", { name: "确认导入并保存" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "预览并检查格式" })).toBeDisabled(); expect(confirm).not.toHaveBeenCalled();
});

it("test_mock: teacher import preview exposes the actual question and private solution for review before saving", () => {
  const question = { ...emptyObjective("fill_blank"), title: "导入填空", prompt: "请输入函数", blanks: [{ accepted_answers: ["scanf"], case_sensitive: true }], explanation: "教师导入解析" };
  render(<ObjectiveImportPreview data={{ version: "objective-bank.v1", preview_digest: "digest", questions: [question], count: 1, effect: "只新增草稿" }} />);
  fireEvent.click(screen.getByText("查看题干、答案与解析"));
  expect(screen.getByText("请输入函数")).toBeVisible();
  expect(screen.getByText("第 1 空：scanf · 区分大小写")).toBeVisible();
  expect(screen.getByText("解析：教师导入解析")).toBeVisible(); expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("test_mock: objective draft must be saved before explicit publication", async () => {
  const content: ObjectiveContent = { ...emptyObjective("single_choice"), title: "待发布题", prompt: "选择答案", options: [{ id: "A", text: "甲" }, { id: "B", text: "乙" }], correct_option_ids: ["A"], knowledge_ids: ["k"] };
  const row: PrivateQuestion = { id: "new", course_id: "c", kind: "single_choice", status: "draft", revision: 0, source_type: "teacher_authored", content };
  vi.mocked(api).mockImplementation(async path => path.includes("/structure") ? { nodes: [] } as never : { items: [{ id: "k", name: "知识点", course_id: "c", persisted: true }], total: 1, page: 1, page_size: 20, scope: { course_id: "c", edition_id: null, edition_revision: null } } as never);
  vi.mocked(post).mockResolvedValueOnce(row as never).mockResolvedValueOnce({ ...row, status: "published", revision: 1 } as never);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  mount(<ObjectiveQuestionEditor course="c" courseTitle="C课程" kind="single_choice" initial={{ ...row, id: "" }} onClose={vi.fn()} onSaved={vi.fn()} onDirtyChange={vi.fn()} />);
  expect(screen.getByRole("button", { name: "确认发布到课程题库" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "保存客观题草稿" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "确认发布到课程题库" })).toBeEnabled());
  expect(vi.mocked(post).mock.calls[0][0]).toBe("/teacher/courses/c/questions");
  await userEvent.click(screen.getByRole("button", { name: "确认发布到课程题库" })); await screen.findByText("已发布，只读");
  expect(vi.mocked(post).mock.calls[1]).toEqual(["/teacher/questions/new/publish", { revision: 0 }]);
});
