/** test_mock: navigation over published teacher blocks; no learning evidence or AI writes. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import LearningScaffold from "../features/adaptive-learning/LearningScaffold";
import LessonBlocks from "../pages/courses/LessonBlocks";
import { useAdaptivePlan } from "../features/adaptive-learning/api";
import type { AdaptivePlan } from "../features/adaptive-learning/api";
import type { StudentLessonBlock } from "../studentLearningTypes";

vi.mock("../features/adaptive-learning/api", () => ({ useAdaptivePlan: vi.fn() }));
const attributed = (text: string) => ({ text, origin: "teacher" as const, citation_ids: [], note: "" });
const blocks: StudentLessonBlock[] = [
  { id: "goal", type: "objective", body: attributed("test_mock 教师目标：理解变量") },
  { id: "example", type: "code", language: "c", execution_status: "not_run", code: attributed("int count = 2;"), explanation: attributed("test_mock 教师说明：定义变量") },
  { id: "mistake", type: "pitfall", mistake: attributed("test_mock 错误：遗漏分号"), correction: attributed("test_mock 更正：补充分号"), counterexample: null },
];
const task = { id: "q1", kind: "objective" as const, title: "test_mock 基础检查", difficulty: 1, href: "/practice?course=c1&question=q1", status: "unattempted" as const, latest_status: "unattempted" as const, recommended: true };
const plan: AdaptivePlan = {
  version: "adaptive-plan.v1", course_id: "c1", edition_id: "e1", revision: 1, mode: "checkpoint", round: 1, round_label: "逐点闯关", level: "support", level_label: "基础支持", preferred_level: "auto", reason: "test_mock 需要基础支持", evidence_note: "test_mock", summary: { total: 1, completed: 0, available: 1, needs_content: 0 }, current_unit_id: "k1", can_advance: false, notices: [],
  units: [{ id: "k1", title: "变量", section_id: "s1", href: "/courses/c1/sections/s1?edition=e1", status: "current", reason: "test_mock", prerequisite_ids: [], reading_complete: false, required_checks: 1, passed_checks: 0, evidence: { attempts: 0, correct: 0, accepted: 0, distinct_checks: 0 }, tasks: [task] }],
};
function mockPlan(value: AdaptivePlan | undefined = plan, isError = false) {
  vi.mocked(useAdaptivePlan).mockReturnValue({ data: value, isError } as ReturnType<typeof useAdaptivePlan>);
}
function mount() {
  const mark = vi.fn(), ask = vi.fn();
  render(<MemoryRouter><LearningScaffold courseId="c1" editionId="e1" sectionId="s1" blocks={blocks} /><LessonBlocks blocks={blocks} citations={[]} readBlockIds={new Set()} canMarkRead onMarkRead={mark} onAskTutor={ask} tutorBusyId={null} /></MemoryRouter>);
  const scroll = vi.fn();
  blocks.forEach(block => { document.getElementById(`block-${block.id}`)!.scrollIntoView = options => scroll(block.id, options); });
  return { mark, ask, scroll };
}
beforeEach(() => { vi.mocked(useAdaptivePlan).mockReset(); mockPlan(); });

it("test_mock: local concept support and the server action take precedence over a stronger course level", () => {
  mockPlan({ ...plan, level: "challenge", next_action: { kind: "review", unit_id: "k1", title: "回顾变量的新检查", href: "/practice?question=server-review", reason: "test_mock" },
    units: [{ ...plan.units[0], level: "support", level_reason: "test_mock 该知识点需要支持" }] });
  mount();
  expect(screen.getByRole("region", { name: "分步阅读支持" })).toBeVisible();
  expect(screen.getByRole("link", { name: "回顾变量的新检查" })).toHaveAttribute("href", "/practice?question=server-review");
  expect(screen.queryByRole("link", { name: "可直接尝试进阶检查" })).not.toBeInTheDocument();
});

it("test_mock: support steps navigate existing teacher blocks with the keyboard without marking reading or changing content", async () => {
  const original = JSON.stringify(blocks);
  const { mark, ask, scroll } = mount();
  expect(screen.getByRole("status")).toHaveTextContent("第 1 / 3 步 · 先明确学习目标");
  expect(scroll).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "回顾上一步" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "先看这一段" }));
  expect(scroll).toHaveBeenLastCalledWith("goal", { block: "start", behavior: "auto" });
  screen.getByRole("button", { name: "下一步" }).focus();
  await userEvent.keyboard("{Enter}");
  expect(screen.getByRole("status")).toHaveTextContent("第 2 / 3 步 · 读懂一个代码例子");
  expect(scroll).toHaveBeenLastCalledWith("example", expect.anything());
  await userEvent.click(screen.getByRole("button", { name: "回顾上一步" }));
  expect(scroll).toHaveBeenLastCalledWith("goal", expect.anything());
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "选择分步阅读内容" }), "mistake");
  expect(scroll).toHaveBeenLastCalledWith("mistake", expect.anything());
  expect(screen.getByRole("button", { name: "下一步" })).toBeDisabled();
  expect(screen.getByText("test_mock 教师目标：理解变量")).toBeVisible();
  expect(JSON.stringify(blocks)).toBe(original);
  expect(mark).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
});

it("test_mock: support offers only a public basic check in this unlocked section and allows hiding its hints", async () => {
  const current = structuredClone(plan);
  current.units[0].tasks.push({ ...task, id: "p3", difficulty: 4, href: "/practice/p3" });
  current.units.push({ ...current.units[0], id: "other", section_id: "s2", tasks: [{ ...task, href: "/practice/other-section" }] }, { ...current.units[0], id: "locked", status: "locked", tasks: [{ ...task, href: "/practice/locked" }] });
  mockPlan(current);
  const { mark } = mount();
  expect(screen.getByRole("link", { name: "去基础检查" })).toHaveAttribute("href", task.href);
  expect(document.querySelector('a[href="/practice/locked"]')).toBeNull();
  expect(document.querySelector('a[href="/practice/other-section"]')).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "收起提示" }));
  expect(screen.queryByRole("combobox", { name: "选择分步阅读内容" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "展开提示" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByText("test_mock 教师目标：理解变量")).toBeVisible();
  expect(mark).not.toHaveBeenCalled();
});

it("test_mock: challenge uses a quiet advanced-check link while standard adds no scaffold", () => {
  mockPlan({ ...plan, level: "challenge", units: [{ ...plan.units[0], tasks: [{ ...task, id: "challenge", difficulty: 4, href: "/practice/challenge" }] }] });
  const first = mount();
  expect(screen.getByRole("link", { name: "可直接尝试进阶检查" })).toHaveAttribute("href", "/practice/challenge");
  expect(screen.queryByRole("region", { name: "分步阅读支持" })).not.toBeInTheDocument();
  expect(first.mark).not.toHaveBeenCalled();
});

it.each(["standard", "failed", "wrong-edition"])("test_mock: %s keeps normal reading available without unsupported adaptive prompts", state => {
  mockPlan({ ...plan, level: state === "standard" ? "standard" : "support", edition_id: state === "wrong-edition" ? "old" : "e1" }, state === "failed");
  mount();
  expect(screen.queryByRole("region", { name: "分步阅读支持" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "可直接尝试进阶检查" })).not.toBeInTheDocument();
  expect(screen.getByText("test_mock 教师目标：理解变量")).toBeVisible();
});

it.each(["another-section", "locked", "needs_content"])("test_mock: %s does not inherit another concept's support level", state => {
  mockPlan({ ...plan, level: "support", units: [{ ...plan.units[0],
    section_id: state === "another-section" ? "s2" : "s1",
    status: state === "locked" ? "locked" : state === "needs_content" ? "needs_content" : "current",
  }] });
  mount();
  expect(screen.queryByRole("region", { name: "分步阅读支持" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "去基础检查" })).not.toBeInTheDocument();
  expect(screen.getByText("test_mock 教师目标：理解变量")).toBeVisible();
});
