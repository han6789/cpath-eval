/** test_mock: product routing and evidence presentation, not live service acceptance. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "../api";
import Report from "../pages/Report";
import TeacherAdaptiveOverview from "../features/adaptive-learning/TeacherAdaptiveOverview";
import LearningContext from "../features/adaptive-learning/LearningContext";
import type { AdaptiveOverview, AdaptivePlan } from "../features/adaptive-learning/api";
import AbilityEvidence from "../features/adaptive-learning/AbilityEvidence";
import FollowUpEvidence from "../features/adaptive-learning/FollowUpEvidence";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn() }));
vi.mock("../components", async original => ({ ...(await original<object>()), Chart: () => <p>test_mock chart</p> }));
function mount(element: React.ReactNode, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["me"], { id: "test_mock_student" });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{element}</MemoryRouter></QueryClientProvider>);
}
beforeEach(() => vi.mocked(api).mockReset());

it("keeps correction pending without implying mastery or retracting progress", () => {
  const followUp = { state: "awaiting_independent_check" as const, reason: "test_mock 订正后仍需独立检查",
    trigger: { kind: "objective", id: "a1", task_id: "q1", at: "2026-12-01T00:00:00Z" },
    corrected_at: "2026-12-01T00:01:00Z", resolved_by: null };
  mount(<FollowUpEvidence title="变量" followUp={followUp} />);
  expect(screen.getByRole("region", { name: "变量的订正与复评" })).toHaveTextContent("已订正 · 待独立复评");
  expect(screen.getByText(/本轮完成记录保留，可以继续学习/)).toBeVisible();
  expect(screen.queryByText("已通过一次独立检查")).not.toBeInTheDocument();
});

it("describes a resolved follow-up as one independent check", () => {
  mount(<FollowUpEvidence title="变量" followUp={{ state: "independently_checked", reason: "test_mock 新题通过",
    trigger: null, corrected_at: null, resolved_by: { kind: "objective", id: "a2", task_id: "q2", at: "2026-12-01T00:02:00Z" } }} />);
  expect(screen.getByText("已通过一次独立检查")).toBeVisible();
  expect(screen.getByText(/知识掌握仍需结合证据范围判断/)).toBeVisible();
});

it("counts corrected students in teacher attention and respects the individual filter", async () => {
  vi.mocked(api).mockResolvedValue({ course_id: "c1", edition_id: "e1", class_id: null,
    summary: { students: 2, started: 2, needs_support: 0, needs_attention: 1, pending_reassessment: 1 },
    students: [
      { id: "u1", display_name: "test_mock 已订正学生", status: "active", mode: "checkpoint", level: "support", completed: 1, total: 2,
        current_title: "条件", needs_support: false, needs_attention: true, pending_reassessment_count: 1 },
      { id: "u2", display_name: "test_mock 其他学生", status: "active", mode: "checkpoint", level: "standard", completed: 0, total: 2,
        current_title: "变量", needs_support: false, needs_attention: false, pending_reassessment_count: 0 },
    ], gaps: [{ knowledge_id: "k1", title: "变量", students: 1, support_students: 0, pending_reassessment_students: 1 }], notices: [] } as AdaptiveOverview);
  mount(<TeacherAdaptiveOverview courseId="c1" studentId="u1" />);
  expect(await screen.findByText("1 个知识点已订正，待独立复评")).toBeVisible();
  expect(screen.getByText("1 位学生有已订正、待独立复评的知识点。")).toBeVisible();
  expect(screen.getByText("建议关注").previousElementSibling).toHaveTextContent("1");
  expect(screen.queryByText("按当前安排继续")).not.toBeInTheDocument();
  expect(screen.queryByText("test_mock 其他学生")).not.toBeInTheDocument();
});

it("historical-only evidence remains visible without inventing a current ability estimate", () => {
  mount(<AbilityEvidence title="变量" ability={{ model: "test_mock", state: "unobserved", estimate: null, interval: null,
    confidence: "limited", effective_evidence: 0, independent_observations: 0, distinct_items: 0, formats: [],
    max_difficulty: null, last_evidence_at: null, review_due_at: "2026-11-01T00:00:00Z", review_due: true,
    note: "test_mock", historical_distinct_items: 3, last_activity_at: "2026-01-01T00:00:00Z", evidence_window: "historical_only" }} />);
  expect(screen.getByText("历史做过 3 道不同检查；近期证据不足，先安排复习。")).toBeVisible();
  expect(screen.getByText(/上次作答/)).toBeVisible();
  expect(screen.queryByText("尚无足够独立作答，不显示能力分数。")).not.toBeInTheDocument();
  expect(screen.queryByText(/参考题预计表现范围/)).not.toBeInTheDocument();
});

it("requests course and edition scoped reports and preserves the course in result links", async () => {
  vi.mocked(api).mockImplementation(async path => typeof path === "string" && path.startsWith("/learning/report") ? {
    course_id: "c1", edition_id: "e1", data_note: "test_mock", errors: {},
    trend: [{ id: "s1", problem_id: "p1", course_id: "c1", at: "2026-11-01T00:00:00Z", score: 100, status: "accepted" }],
    objective_summary: { attempt_count: 0, correct_count: 0, accuracy: null },
  } as never : [] as never);
  mount(<Report />, "/report?course=c1&edition=e1");
  expect(await screen.findByRole("heading", { name: "本课程学习记录" })).toBeVisible();
  expect(api).toHaveBeenCalledWith("/learning/report?course_id=c1&expected_edition_id=e1");
  expect(screen.getByRole("link", { name: "查看题目 →" })).toHaveAttribute("href", "/practice/p1?submission=s1&course=c1&edition=e1");
  expect(screen.getByRole("link", { name: "回到本课学习路线 →" })).toHaveAttribute("href", "/courses/c1/plan?edition=e1");
});

it("refuses to label another course's report as the selected course", async () => {
  vi.mocked(api).mockResolvedValue({ course_id: "other", trend: [], errors: {}, data_note: "test_mock" } as never);
  mount(<Report />, "/report?course=c1");
  expect(await screen.findByText("学习记录返回的课程范围与当前选择不一致，请重新读取。")).toBeVisible();
  expect(screen.queryByRole("heading", { name: "本课程学习记录" })).not.toBeInTheDocument();
});

it("teacher gaps provide existing content and personal evidence actions without creating work", async () => {
  const overview: AdaptiveOverview = { course_id: "c1", edition_id: "e1", class_id: null, summary: { students: 1, started: 1, needs_support: 1 },
    students: [{ id: "u1", display_name: "test_mock 学生", status: "active", mode: "checkpoint", level: "support", completed: 0, total: 2,
      current_title: "变量", needs_support: true, observed_concepts: 1, review_due_count: 1, execution_support_count: 2, detail_href: "/teacher/analytics?course=c1&student=u1" }],
    gaps: [{ knowledge_id: "k1", title: "变量", students: 1, support_students: 1, review_due_students: 1, code_support_students: 1, actions: [{ label: "查看知识地图", href: "/teacher/courses/c1/graph?center=k1" }] }],
    content_gaps: [{ id: "k2:checks", knowledge_id: "k2", title: "数组", section_id: "s2", kind: "checks", reason: "test_mock 缺少独立检查", action: { label: "补充检查题", href: "/teacher/courses/c1/problems" } }], notices: [] };
  vi.mocked(api).mockResolvedValue(overview);
  mount(<TeacherAdaptiveOverview courseId="c1" />);
  expect(await screen.findByRole("link", { name: "补充检查题 →" })).toHaveAttribute("href", "/teacher/courses/c1/problems");
  expect(screen.getByRole("link", { name: "查看个人证据 →" })).toHaveAttribute("href", "/teacher/analytics?course=c1&student=u1");
  expect(screen.getByRole("link", { name: "查看知识地图 →" })).toHaveAttribute("href", "/teacher/courses/c1/graph?center=k1");
  expect(screen.getByText("1 个知识点待复习")).toBeVisible();
  expect(screen.getByText("1 / 2 个知识点")).toBeVisible();
  expect(screen.getByText("2 项代码订正待跟进")).toBeVisible();
  expect(vi.mocked(api).mock.calls).toHaveLength(1);
});

it("teacher overview separates code correction from knowledge support", async () => {
  vi.mocked(api).mockResolvedValue({ course_id: "c1", edition_id: "e1", class_id: null, summary: { students: 1, started: 1, needs_support: 1 },
    students: [{ id: "u1", display_name: "test_mock 代码订正学生", status: "active", mode: "checkpoint", level: "standard", completed: 1, total: 1, current_title: "变量", needs_support: true,
      support_concepts: 0, execution_support_count: 1 }], gaps: [], notices: [] } as AdaptiveOverview);
  mount(<TeacherAdaptiveOverview courseId="c1" />);
  expect(await screen.findByText("1 项代码订正待跟进")).toBeVisible();
  expect(screen.queryByText("建议给予基础支持")).not.toBeInTheDocument();
});

it("teacher overview refuses to present another course's learner evidence", async () => {
  vi.mocked(api).mockResolvedValue({ course_id: "other", edition_id: "e1", class_id: null, summary: { students: 1, started: 1, needs_support: 0 },
    students: [{ id: "u1", display_name: "test_mock 其他课程学生", status: "active", mode: "checkpoint", level: "standard", completed: 1, total: 1, current_title: "变量", needs_support: false }],
    gaps: [], notices: [] } as AdaptiveOverview);
  mount(<TeacherAdaptiveOverview courseId="c1" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("学习路线返回的课程范围与当前选择不一致，请重新读取。");
  expect(screen.queryByText("test_mock 其他课程学生")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "重新读取学习路线" })).toBeVisible();
});

it("course context displays the exact server next action instead of computing a second route", async () => {
  vi.mocked(api).mockResolvedValue({ course_id: "c1", edition_id: "e1", mode: "checkpoint", level: "challenge", reason: "test_mock",
    current_unit_id: "k1", units: [{ id: "k1", section_id: "s1", status: "current", level: "support", reason: "test_mock" }],
    next_action: { kind: "review", unit_id: "k1", title: "test_mock 复习变量", href: "/practice?question=next", reason: "test_mock 服务端选择依据" },
  } as AdaptivePlan);
  mount(<LearningContext courseId="c1" editionId="e1" />);
  await waitFor(() => expect(screen.getByRole("link", { name: "test_mock 复习变量" })).toHaveAttribute("href", "/practice?question=next"));
  expect(screen.getByText("test_mock 服务端选择依据")).toBeVisible();
  expect(screen.getByText("闯关学习 · 基础支持")).toBeVisible();
});

it("course context takes its level from a due review rather than the next uncompleted concept", async () => {
  vi.mocked(api).mockResolvedValue({ course_id: "c1", edition_id: "e1", mode: "checkpoint", level: "support", reason: "test_mock",
    current_unit_id: "next", units: [
      { id: "review", section_id: "s1", status: "completed", level: "support", reason: "test_mock 复习变量" },
      { id: "next", section_id: "s2", status: "current", level: "challenge", reason: "test_mock 下一节进阶" },
    ], next_action: { kind: "review", unit_id: "review", title: "test_mock 先复习变量", href: "/practice?question=review", reason: "test_mock 到期复习优先" },
  } as AdaptivePlan);
  mount(<LearningContext courseId="c1" editionId="e1" />);
  expect(await screen.findByRole("link", { name: "test_mock 先复习变量" })).toHaveAttribute("href", "/practice?question=review");
  expect(screen.getByText("闯关学习 · 基础支持")).toBeVisible();
  expect(screen.queryByText("闯关学习 · 进阶挑战")).not.toBeInTheDocument();
});
