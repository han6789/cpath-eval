/** test_mock: graph candidates are a read-only projection, not a diagnosis or extra learning policy. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "../api";
import RemediationEvidence from "../features/adaptive-learning/RemediationEvidence";
import TeacherLearnerProfile from "../features/adaptive-learning/TeacherLearnerProfile";
import KnowledgePointEvidence from "../features/knowledge-map/KnowledgePointEvidence";
import { LearningPlanBody } from "../features/adaptive-learning/LearningPlan";
import type { AdaptivePlan, AdaptiveUnit, PrerequisiteRemediation } from "../features/adaptive-learning/api";

vi.mock("../api", async original => ({ ...await original<object>(), api: vi.fn() }));
const remediation: PrerequisiteRemediation = {
  version: "prerequisite-remediation.v1",
  trigger: { kind: "objective", id: "test_mock_failure", task_id: "test_mock_q", at: "2026-12-03T00:00:00Z" },
  reason: "test_mock 先核对已发布先修关系，不把候选判为错因。",
  candidates: [{ knowledge_id: "a", title: "变量", depth: 1, path: ["c", "a"], relation_reasons: ["条件需要变量基础"],
    evidence_state: "unobserved", reason: "test_mock 尚无相关独立作答", href: "/courses/c/sections/a?edition=e",
    check: { title: "变量检查", href: "/practice?question=a&course=c&edition=e" }, status: "current" }],
  common_patterns: [{ id: "test_mock_ep", title: "赋值与比较混淆", reason: "test_mock 课程作者整理的关联", observed: false }],
  truncated: false, limits: { max_depth: 2, max_candidates: 8 },
};
const unit: AdaptiveUnit = {
  id: "c", title: "条件", section_id: "s", href: "/courses/c/sections/s?edition=e", status: "current",
  reason: "test_mock 当前学习", prerequisite_ids: ["a"], reading_complete: true, required_checks: 2, passed_checks: 0,
  evidence: { attempts: 1, correct: 0, accepted: 0, distinct_checks: 1 }, tasks: [], remediation,
};
const plan: AdaptivePlan = {
  version: "adaptive-plan.v1", course_id: "c", edition_id: "e", revision: 1, mode: "checkpoint", round: 1,
  round_label: "逐点闯关", level: "standard", preferred_level: "auto", level_label: "标准节奏", reason: "test_mock",
  evidence_note: "test_mock", summary: { total: 2, completed: 0, available: 2, needs_content: 0 }, current_unit_id: "c",
  units: [{ ...unit, id: "a", title: "变量", remediation: null }, unit], can_advance: false, notices: [],
};
function mount(element: React.ReactNode, teacher = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["me"], { id: teacher ? "test_mock_teacher" : "test_mock_student" });
  return render(<QueryClientProvider client={client}><MemoryRouter>{element}</MemoryRouter></QueryClientProvider>);
}
beforeEach(() => vi.mocked(api).mockReset());

it("renders no extra panel when there is no current remediation projection", () => {
  const { container } = mount(<RemediationEvidence unit={{ ...unit, remediation: null }} plan={plan} />);
  expect(container).toBeEmptyDOMElement();
});

it("keeps unknown prerequisites and course-authored patterns distinct from observed difficulty", async () => {
  mount(<RemediationEvidence unit={unit} plan={plan} />);
  const panel = screen.getByRole("region", { name: "条件的先修检查候选" });
  expect(panel).toHaveTextContent("尚无独立观察，不能判为薄弱");
  expect(panel).toHaveTextContent("回溯路径：条件 ← 变量");
  expect(panel).toHaveTextContent("课程关系依据：条件需要变量基础");
  expect(within(panel).getByRole("link", { name: "检查：变量检查 →" })).toHaveAttribute("href", remediation.candidates[0].check?.href);
  await userEvent.click(within(panel).getByText("课程整理的常见困难候选"));
  expect(within(panel).getByText("以下为教师整理的课程关联，尚未观察为该生的错因。")).toBeVisible();
  expect(within(panel).getByText("赋值与比较混淆")).toBeVisible();
});

it("preserves locked and missing-content boundaries even if a stale candidate includes a link", () => {
  const value = { ...remediation, truncated: true, candidates: [{ ...remediation.candidates[0], status: "locked" as const }] };
  mount(<RemediationEvidence unit={{ ...unit, remediation: value }} plan={plan} />);
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  expect(screen.getByText("本点先修要求尚未完成，请先按原学习路线推进。")).toBeVisible();
  expect(screen.getByText(/已按深度 2、最多 8 个先修点/)).toBeVisible();
});

it("describes existing independent success as counterevidence and a missing check explicitly", () => {
  const value = { ...remediation, candidates: [{ ...remediation.candidates[0], evidence_state: "recent_success" as const, check: null }] };
  mount(<RemediationEvidence unit={{ ...unit, remediation: value }} plan={plan} />);
  expect(screen.getByText(/近期有独立成功，可作反证/)).toBeVisible();
  expect(screen.getByText("当前没有可用的检查入口，可回顾讲解并请教师核对。")).toBeVisible();
  expect(screen.queryByText(/已经掌握/)).not.toBeInTheDocument();
});

it("offers teachers an ordinary scoped check without transplanting the downstream failure", () => {
  mount(<RemediationEvidence unit={unit} plan={plan} teacher={{ studentId: "test_mock_student", classId: "test_mock_class" }} />, true);
  const link = screen.getByRole("link", { name: "安排变量的普通检查 →" });
  const url = new URL(link.getAttribute("href")!, "https://test.invalid");
  expect(url.pathname).toBe("/teacher/tasks");
  expect(Object.fromEntries(url.searchParams)).toEqual({ student: "test_mock_student", knowledge: "a", class: "test_mock_class", course: "c", edition: "e" });
  expect(url.searchParams.has("follow_up_id")).toBe(false);
  expect(screen.queryByRole("link", { name: /检查：/ })).not.toBeInTheDocument();
});

it("reuses the same server projection on the learning route", () => {
  mount(<LearningPlanBody plan={plan} courseTitle="test_mock课程" onRefresh={async () => plan} />);
  expect(screen.getByRole("region", { name: "条件的先修检查候选" })).toHaveTextContent(remediation.reason);
});

it("reuses the same server projection in the authorized teacher profile", async () => {
  vi.mocked(api).mockResolvedValue({ ...plan, subject: { id: "test_mock_student", display_name: "test_mock学生" }, class_id: "test_mock_class", generated_at: "2026-12-03T00:00:00Z" });
  mount(<TeacherLearnerProfile courseId="c" studentId="test_mock_student" classId="test_mock_class" editionId="e" />, true);
  expect(await screen.findByRole("region", { name: "条件的先修检查候选" })).toHaveTextContent(remediation.reason);
});

it("reuses the same server projection in the student's personal map evidence", async () => {
  vi.mocked(api).mockResolvedValue(plan);
  mount(<KnowledgePointEvidence course="c" edition="e" node="c" teacher={false} student="" classId={null} />);
  expect(await screen.findByRole("region", { name: "条件的先修检查候选" })).toHaveTextContent(remediation.reason);
});
