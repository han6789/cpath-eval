/** test_mock: learning route decisions are server facts, never invented client scores. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ApiError, api, put } from "../api";
import LearningPlan, { LearningPlanBody, requestedMode } from "../features/adaptive-learning/LearningPlan";
import type { AdaptivePlan } from "../features/adaptive-learning/api";
import TeacherAdaptiveOverview from "../features/adaptive-learning/TeacherAdaptiveOverview";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn(), put: vi.fn() }));
const baseline: AdaptivePlan = {
  version: "adaptive-plan.v1", course_id: "c1", edition_id: "e1", revision: 1,
  mode: "checkpoint", round: 1, round_label: "逐点闯关", level: "standard", preferred_level: "auto", level_label: "标准节奏",
  reason: "从标准检查开始，依据真实结果调整。", evidence_note: "当前没有足够证据判断能力。",
  summary: { total: 2, completed: 0, available: 1, needs_content: 0 }, current_unit_id: "k1", can_advance: false, notices: [],
  units: [{ id: "k1", title: "认识变量", section_id: "s1", href: "/courses/c1/sections/s1?edition=e1", status: "current", reason: "先学变量，再用检查验证", prerequisite_ids: [], reading_complete: true, required_checks: 1, passed_checks: 0, evidence: { attempts: 0, correct: 0, accepted: 0, distinct_checks: 0 }, tasks: [{ id: "q1", kind: "objective", title: "变量的类型", difficulty: 2, href: "/practice?course=c1&question=q1", status: "unattempted", latest_status: "unattempted", recommended: true }] },
    { id: "k2", title: "数组遍历", section_id: "s2", href: "/courses/c1/sections/s2?edition=e1", status: "locked", reason: "先完成变量的检查", prerequisite_ids: ["k1"], reading_complete: false, required_checks: 1, passed_checks: 0, evidence: { attempts: 0, correct: 0, accepted: 0, distinct_checks: 0 }, tasks: [{ id: "p2", kind: "programming", title: "遍历练习", difficulty: 3, href: "/practice/p2", status: "unattempted", latest_status: "unattempted", recommended: true }] }],
};
function renderBody(plan: AdaptivePlan = structuredClone(baseline), onRefresh = vi.fn().mockResolvedValue(baseline)) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(["me"], { id: "student" });
  client.setQueryData(["adaptive-plan", "student", "c1", "e1"], plan);
  render(<QueryClientProvider client={client}><MemoryRouter><LearningPlanBody plan={plan} courseTitle="C语言" onRefresh={onRefresh} /></MemoryRouter></QueryClientProvider>);
  return { client, onRefresh };
}
beforeEach(() => { vi.mocked(api).mockReset(); vi.mocked(put).mockReset(); });

describe("test_mock: adaptive learning", () => {
  it("keeps the saved checkpoint workspace active until a mode choice is confirmed", async () => {
    renderBody();
    await userEvent.click(screen.getByRole("button", { name: /迭代学习 先建立/ }));
    expect(screen.getByRole("heading", { name: "你的闯关路线" })).toBeVisible();
    expect(document.querySelector("[data-learning-mode]")).toHaveAttribute("data-learning-mode", "checkpoint");
    expect(screen.queryByRole("region", { name: "本轮学习工作面" })).not.toBeInTheDocument();
    expect(screen.getByText(/尚未切换，当前仍显示闯关学习/)).toBeVisible();
    expect(put).not.toHaveBeenCalled();
  });
  it("lets learners inspect spiral course coverage without changing their saved progress", async () => {
    const plan = structuredClone(baseline);
    plan.mode = "spiral";
    plan.round_label = "快速概览";
    plan.units[1].status = "available";
    renderBody(plan);
    expect(screen.getByRole("region", { name: "本轮学习工作面" })).toBeVisible();
    const coverage = screen.getByRole("region", { name: "全课覆盖" });
    await userEvent.click(within(coverage).getByRole("button", { name: /数组遍历/ }));
    expect(within(screen.getByRole("region", { name: "当前查看的知识点" })).getByRole("heading", { name: "数组遍历" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "你的闯关路线" })).not.toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
  });
  it("uses the server review action after course completion and keeps model uncertainty distinct from scores", () => {
    const plan = structuredClone(baseline);
    plan.units = [{ ...plan.units[0], status: "completed", level: "support", level_reason: "test_mock 局部检查证据有限", ability: {
      model: "nominal-bayes-grid.v1", state: "review_due", estimate: .6, interval: [.2, .9], confidence: "limited",
      effective_evidence: 1, independent_observations: 2, distinct_items: 2, formats: ["single_choice"],
      max_difficulty: 2, last_evidence_at: "2026-11-01T00:00:00Z", review_due_at: "2026-11-10T00:00:00Z", review_due: true,
      note: "test_mock 未校准的参考题预计表现", schedule_reason: "test_mock 复习安排与独立证据分开" } }];
    plan.summary = { total: 1, completed: 1, available: 0, needs_content: 0 };
    plan.current_unit_id = null;
    plan.next_action = { kind: "review", unit_id: "k1", title: "复习变量检查", href: "/practice?course=c1&question=review", reason: "test_mock 到期复习依据" };
    plan.model = { version: "nominal-bayes-grid.v1", method: "test_mock", calibration: "uncalibrated_policy", note: "test_mock 模型边界", evidence_half_life_days: 21, evidence_policy: "test_mock 同题重复不增加独立证据" };
    renderBody(plan);
    expect(screen.getByRole("link", { name: "复习变量检查" })).toHaveAttribute("href", plan.next_action.href);
    expect(screen.getByText("test_mock 到期复习依据")).toBeVisible();
    expect(screen.getByText("2 次独立观察 · 2 道不同检查")).toBeVisible();
    expect(screen.getByText(/参考题预计表现范围：较低 — 较高/)).toBeVisible();
    expect(screen.queryByText("60%")).not.toBeInTheDocument();
    expect(screen.getByText("1 个知识点到了复习时间")).toBeVisible();
    expect(put).not.toHaveBeenCalled();
  });
  it("new learners show missing independent evidence rather than a prior score", () => {
    const plan = structuredClone(baseline);
    plan.units[0].ability = { model: "nominal-bayes-grid.v1", state: "unobserved", estimate: null,
      interval: null, confidence: "limited", effective_evidence: 0, independent_observations: 0,
      distinct_items: 0, formats: [], max_difficulty: null, last_evidence_at: null, review_due_at: null,
      review_due: false, note: "test_mock 冷启动" };
    renderBody(plan);
    expect(screen.getByText("尚无足够独立作答，不显示能力分数。")).toBeVisible();
    expect(screen.queryByText(/参考题预计表现范围/)).not.toBeInTheDocument();
  });
  it("renders real plan evidence and never writes when opening the page", () => {
    renderBody();
    expect(screen.getByRole("heading", { name: "你的闯关路线" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "完成本关检查" })).toHaveAttribute("href", "/practice?course=c1&question=q1");
    expect(put).not.toHaveBeenCalled();
    expect(screen.getByText("当前没有足够证据判断能力。")).toBeInTheDocument();
  });
  it("locked units cannot expose a start-task link, including when expanded", () => {
    renderBody();
    const locked = screen.getByText("数组遍历").closest("details")!;
    fireEvent.click(within(locked).getByText("数组遍历"));
    expect(locked.querySelector('a[href="/practice/p2"]')).toBeNull();
    expect(locked.querySelector('a[href*="sections/s2"]')).toBeNull();
    expect(within(locked).getByText("先完成前一关")).toBeInTheDocument();
  });
  it("mode choice requires explicit confirmation and sends edition plus CAS revision", async () => {
    const user = userEvent.setup(); renderBody();
    vi.mocked(put).mockResolvedValue({ ...baseline, revision: 2, mode: "spiral" });
    await user.click(screen.getByRole("button", { name: /迭代学习 先建立/ }));
    expect(put).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "使用迭代学习" }));
    expect(put).toHaveBeenCalledWith("/courses/c1/adaptive-plan", { edition_id: "e1", revision: 1, mode: "spiral", preferred_level: "auto", action: "save" });
  });
  it("requesting support changes preference without client-side granting a pass", async () => {
    const user = userEvent.setup(); renderBody(); vi.mocked(put).mockResolvedValue(baseline);
    await user.click(screen.getByRole("button", { name: "我想先打好基础" }));
    expect(put).toHaveBeenCalledWith("/courses/c1/adaptive-plan", expect.objectContaining({ preferred_level: "support", revision: 1 }));
    expect(screen.getByText("等待解锁")).toBeInTheDocument();
  });
  it("saves only the current student's current edition and keeps another mode choice pending", async () => {
    const { client } = renderBody();
    const old = { ...baseline, edition_id: "old-edition", revision: 5 };
    const other = { ...baseline, revision: 7 };
    client.setQueryData(["adaptive-plan", "student", "c1", "old-edition"], old);
    client.setQueryData(["adaptive-plan", "other-student", "c1", "e1"], other);
    client.setQueryData(["adaptive-plan", "student", "c1", null], baseline);
    const cancel = vi.spyOn(client, "cancelQueries");
    const updated = { ...baseline, revision: 2, preferred_level: "support" };
    vi.mocked(put).mockResolvedValue(updated);
    await userEvent.click(screen.getByRole("button", { name: /迭代学习 先建立/ }));
    await userEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
    await waitFor(() => expect(client.getQueryData(["adaptive-plan", "student", "c1", "e1"])).toEqual(updated));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(["adaptive-plan", "student", "c1", null])).toEqual(updated);
    expect(client.getQueryData(["adaptive-plan", "student", "c1", "old-edition"])).toEqual(old);
    expect(client.getQueryData(["adaptive-plan", "other-student", "c1", "e1"])).toEqual(other);
    expect(screen.getByRole("button", { name: "使用迭代学习" })).toBeEnabled();
  });
  it("spiral overview offers reading and refuses advancement until server allows it", () => {
    renderBody({ ...baseline, mode: "spiral", round: 1, round_label: "快速概览", can_advance: false });
    expect(screen.getByRole("link", { name: "开始本节概览" })).toHaveAttribute("href", "/courses/c1/sections/s1?edition=e1");
    expect(screen.getByRole("button", { name: "进入第 2 轮" })).toBeDisabled();
    expect(screen.getByText("这里是学习流程进度，不是考试成绩或能力认证。")).toBeInTheDocument();
  });
  it("advancement is an explicit revision-protected server action", async () => {
    const user = userEvent.setup(); renderBody({ ...baseline, mode: "spiral", round_label: "快速概览", can_advance: true });
    vi.mocked(put).mockResolvedValue({ ...baseline, mode: "spiral", round: 2, revision: 2 });
    await user.click(screen.getByRole("button", { name: "进入第 2 轮" }));
    expect(put).toHaveBeenCalledWith("/courses/c1/adaptive-plan", expect.objectContaining({ mode: "spiral", action: "advance", revision: 1 }));
  });
  it("unknown write cannot be blindly replayed before a server read", async () => {
    const user = userEvent.setup(); const refresh = vi.fn().mockResolvedValue(baseline); renderBody(baseline, refresh);
    vi.mocked(put).mockRejectedValue(new ApiError("写入结果待确认", 500, true));
    await user.click(screen.getByRole("button", { name: "我想先打好基础" }));
    await screen.findByText("写入结果待确认");
    expect(screen.getByRole("button", { name: "根据表现自动调整" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "读取服务器进度后再操作" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole("button", { name: "根据表现自动调整" })).toBeEnabled());
    expect(put).toHaveBeenCalledTimes(1);
  });
  it("global course picker preserves requested learning mode and rejects unknown modes", async () => {
    vi.mocked(api).mockResolvedValue([{ id: "c1", title: "C语言", description: "基础课程" }]);
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/plan?mode=spiral"]}><LearningPlan /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByRole("link", { name: "规划这门课" })).toHaveAttribute("href", "/courses/c1/plan?mode=spiral");
    expect(requestedMode("skip-all")).toBeUndefined();
  });
  it("teacher view shows no ability label for students without evidence", async () => {
    vi.mocked(api).mockResolvedValue({ course_id: "c1", edition_id: "e1", class_id: null, summary: { students: 1, started: 0, needs_support: 0 }, students: [{ id: "u1", display_name: "测试学生", status: "not_started", mode: null, level: null, completed: 0, total: 2, current_title: null, needs_support: false }], gaps: [], notices: [] });
    const client = new QueryClient();
    client.setQueryData(["me"], { id: "test_mock_teacher", role: "teacher" });
    render(<QueryClientProvider client={client}><TeacherAdaptiveOverview courseId="c1" /></QueryClientProvider>);
    expect(await screen.findByText("等待真实检查")).toBeInTheDocument();
    expect(screen.queryByText("基础支持")).not.toBeInTheDocument();
  });
  it("teacher student filtering does not retain course-wide learners or aggregate gaps", async () => {
    vi.mocked(api).mockResolvedValue({ course_id: "c1", edition_id: "e1", class_id: null, summary: { students: 2, started: 1, needs_support: 1 }, students: [
      { id: "u1", display_name: "当前学生", status: "not_started", mode: null, level: null, completed: 0, total: 2, current_title: null, needs_support: false },
      { id: "u2", display_name: "其他学生", status: "active", mode: "checkpoint", level: "support", completed: 0, total: 2, current_title: "数组", needs_support: true },
    ], gaps: [{ knowledge_id: "arrays", title: "全课程复讲知识", students: 1 }], notices: [] });
    const client = new QueryClient();
    client.setQueryData(["me"], { id: "test_mock_teacher", role: "teacher" });
    render(<QueryClientProvider client={client}><TeacherAdaptiveOverview courseId="c1" studentId="u1" /></QueryClientProvider>);
    expect(await screen.findByText("当前学生")).toBeVisible();
    expect(screen.queryByText("其他学生")).not.toBeInTheDocument();
    expect(screen.queryByText("全课程复讲知识")).not.toBeInTheDocument();
    expect(screen.getByText("当前筛选学生").previousElementSibling).toHaveTextContent("1");
    expect(screen.getByText("已开始学习").previousElementSibling).toHaveTextContent("0");
    expect(screen.getByText("建议关注").previousElementSibling).toHaveTextContent("0");
  });
  it("unpublished courses show a waiting state without mode or preference writes", async () => {
    const refresh = vi.fn().mockResolvedValue({ ...baseline, edition_id: null });
    renderBody({ ...baseline, edition_id: null, revision: 0, units: [], current_unit_id: null, summary: { total: 0, completed: 0, available: 0, needs_content: 0 } }, refresh);
    expect(screen.getByRole("heading", { name: "课程待发布" })).toBeVisible();
    expect(screen.getByRole("link", { name: "返回课程" })).toHaveAttribute("href", "/courses/c1");
    expect(screen.queryByRole("button", { name: /使用闯关学习|使用迭代学习|我想先打好基础|进入第/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "重新读取发布状态" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(put).not.toHaveBeenCalled();
  });
  it("prioritizes recommended checks, groups their kinds and folds the remaining practice away", async () => {
    const plan = structuredClone(baseline);
    const recommended = plan.units[0].tasks[0];
    plan.units[0].required_checks = 2;
    plan.units[0].passed_checks = 1;
    plan.units[0].tasks = [
      { ...recommended, id: "q_extra", title: "额外类型练习", href: "/practice?question=q_extra", recommended: false },
      recommended,
      { ...recommended, id: "p_recommended", title: "编写变量程序", href: "/practice/p_recommended", kind: "programming", recommended: true },
    ];
    renderBody(plan);
    const unit = screen.getByText("认识变量", { selector: "strong" }).closest("details")!;
    expect(within(unit).getByText("本关需通过 2 项检查")).toBeVisible();
    expect(within(unit).getByText("已通过 1 项")).toBeVisible();
    expect(screen.getByRole("link", { name: "完成本关检查" })).toHaveAttribute("href", recommended.href);
    expect(within(unit).getByRole("region", { name: "推荐理解检查" })).toHaveTextContent("变量的类型");
    expect(within(unit).getByRole("region", { name: "推荐编程实践" })).toHaveTextContent("编写变量程序");
    expect(within(unit).getByText("额外类型练习")).not.toBeVisible();
    await userEvent.click(within(unit).getByText("更多练习"));
    expect(within(unit).getByText("额外类型练习")).toBeVisible();
    expect(put).not.toHaveBeenCalled();
  });
  it("content gaps ask the teacher to supplement without preventing review of existing lessons", () => {
    const plan = structuredClone(baseline);
    plan.units = [{ ...plan.units[0], status: "needs_content", reason: "本轮缺少深化检查题，请联系教师补充。" }];
    plan.current_unit_id = null;
    plan.summary = { total: 1, completed: 0, available: 0, needs_content: 1 };
    renderBody(plan);
    expect(screen.getByText("本关需要教师补充内容或检查题")).toBeVisible();
    expect(screen.getByText("可以复习已有课程内容；补充完成前，本关不会自动记为通过。")).toBeVisible();
    expect(screen.getByRole("link", { name: "复习已有课程内容" })).toHaveAttribute("href", plan.units[0].href);
    expect(screen.queryByRole("link", { name: "完成本关检查" })).not.toBeInTheDocument();
  });
  it("offers review for a recently incorrect attempt without erasing the server's previous pass", () => {
    const plan = structuredClone(baseline);
    plan.units[0].tasks[0] = { ...plan.units[0].tasks[0], status: "passed", latest_status: "retry" };
    plan.units[0].required_checks = 2;
    plan.units[0].passed_checks = 1;
    renderBody(plan);
    expect(screen.getByRole("link", { name: "复习核对" })).toHaveAttribute("href", plan.units[0].tasks[0].href);
    expect(screen.getByRole("link", { name: "完成本关检查" })).toHaveAttribute("href", plan.units[0].tasks[0].href);
    expect(screen.getByText(/曾通过，最近作答需核对/)).toBeVisible();
    expect(screen.getByText("已通过 1 项")).toBeVisible();
    expect(put).not.toHaveBeenCalled();
  });
  it("keeps compilation correction separate from a passed knowledge check", () => {
    const plan = structuredClone(baseline);
    plan.units[0].tasks[0] = { ...plan.units[0].tasks[0], kind: "programming", status: "passed", latest_status: "retry", latest_check_status: "passed", latest_outcome: "compile_error" };
    plan.units[0].execution_support = true;
    renderBody(plan);
    expect(screen.getByRole("link", { name: "订正编译问题" })).toHaveAttribute("href", plan.units[0].tasks[0].href);
    expect(screen.getByText(/最近编译未通过，先订正代码/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "复习核对" })).not.toBeInTheDocument();
    expect(screen.queryByText(/曾通过，最近作答需核对/)).not.toBeInTheDocument();
    expect(screen.getByText("先订正代码执行问题。编译错误不作为该知识点的独立能力观察。")).toBeVisible();
  });
  it("labels a historical pass that still needs a fresh answer as a current-round check", () => {
    const plan = structuredClone(baseline);
    plan.mode = "spiral";
    plan.round = 2;
    plan.units[0].tasks[0] = { ...plan.units[0].tasks[0], status: "passed", latest_status: "passed", round_passed: false };
    renderBody(plan);
    expect(screen.getByRole("link", { name: "完成本轮检查" })).toHaveAttribute("href", plan.units[0].tasks[0].href);
    expect(screen.getByRole("link", { name: "完成本关检查" })).toHaveAttribute("href", plan.units[0].tasks[0].href);
    expect(screen.queryByRole("link", { name: "已通过 · 可复习" })).not.toBeInTheDocument();
    expect(screen.getByText("历史已通过；本轮还需新的作答")).toBeVisible();
  });
  it.each([
    ["checkpoint", 1, "本课程闯关已完成"],
    ["spiral", 3, "迭代学习已完成"],
    ["spiral", 1, "本轮学习已完成"],
  ] as const)("uses an accurate completion message for %s round %s", (mode, round, title) => {
    const plan = structuredClone(baseline);
    plan.units.forEach(unit => { unit.status = "completed"; });
    renderBody({ ...plan, mode, round, current_unit_id: null, summary: { total: 2, completed: 2, available: 0, needs_content: 0 } });
    expect(screen.getByRole("heading", { name: title })).toBeVisible();
    expect(screen.queryByText("这一阶段，完成了")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "完成本关检查" })).not.toBeInTheDocument();
  });
  it("requires saving a newly selected spiral plan before its first round advancement", async () => {
    renderBody({ ...baseline, mode: "spiral", revision: 0, can_advance: true });
    expect(screen.getByRole("button", { name: "进入第 2 轮" })).toBeDisabled();
    expect(screen.getByText("请先在上方保存学习方式，再进入下一轮。")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "进入第 2 轮" }));
    expect(put).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "使用迭代学习" })).toBeEnabled();
  });
  it.each([409, 500])("keeps writes paused after %s until reconciliation actually succeeds", async status => {
    const refresh = vi.fn().mockRejectedValueOnce(new Error("test_mock read failed")).mockResolvedValueOnce(baseline);
    renderBody(baseline, refresh);
    vi.mocked(put).mockRejectedValue(new ApiError("test_mock 需要核对", status, status === 500));
    await userEvent.click(screen.getByRole("button", { name: "我想先打好基础" }));
    await screen.findByText("test_mock 需要核对");
    await userEvent.click(screen.getByRole("button", { name: "读取服务器进度后再操作" }));
    expect(screen.getByRole("button", { name: "根据表现自动调整" })).toBeDisabled();
    expect(put).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "读取服务器进度后再操作" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "根据表现自动调整" })).toBeEnabled());
    expect(put).toHaveBeenCalledTimes(1);
  });
  it("shows a failed refresh and keeps writes paused while a server read is pending", async () => {
    let finish!: () => void;
    const refresh = vi.fn().mockRejectedValueOnce(new Error("test_mock 读取服务器进度失败"))
      .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    renderBody(baseline, refresh);
    await userEvent.click(screen.getByRole("button", { name: "更新进度" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("test_mock 读取服务器进度失败");
    await userEvent.click(screen.getByRole("button", { name: "更新进度" }));
    expect(screen.getByRole("button", { name: "我想先打好基础" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "正在更新…" })).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.getByRole("button", { name: "更新进度" })).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
