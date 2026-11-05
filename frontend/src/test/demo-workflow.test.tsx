import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import Report from "../pages/Report";
import CourseKnowledgeGraph from "../pages/teacher/CourseKnowledgeGraph";
import AnswerText from "../components/AnswerText";

vi.mock("../api", () => ({ api: vi.fn(), statusLabel: {} }));
vi.mock("cytoscape", () => ({ default: () => ({ on: vi.fn(), resize: vi.fn(), fit: vi.fn(), destroy: vi.fn() }) }));
vi.mock("../features/knowledge-map/MapCanvas", () => ({ default: () => <div>test_mock地图画布</div> }));
const source = { kind: "document", reference_id: "real-doc", revision: "doc-hash", locator: "段落 8", quote: "循环前先检查条件。" };
const structure = { status: "published", number: 5, nodes: [
  { id: "condition", kind: "KnowledgePoint", name: "循环条件", source },
  { id: "while", kind: "KnowledgePoint", name: "while 循环", source },
], relations: [{ source: "condition", target: "while", kind: "PREREQUISITE_OF", reason: "必须先理解循环条件", provenance: source }] };
function mount(element: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{element}</MemoryRouter></QueryClientProvider>);
}
beforeEach(() => { vi.mocked(api).mockReset(); });

it("test_mock: map reads the selected published course and exposes its real node provenance", async () => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/teacher/curriculum/courses") return [{ id: "c", title: "循环结构" }] as never;
    if (path.startsWith("/courses/c/knowledge-map")) return { ...structure, course_id: "c", title: "循环结构", edition_id: "e5", counts: { chapters: 1, sections: 1, knowledge_points: 2 }, edges: [], nodes: [
      { id: "c", kind: "Course", name: "循环结构", parent_id: null, position: 0, chapter_id: null, section_ids: [] },
      { id: "chapter", kind: "Chapter", name: "循环章节", parent_id: "c", position: 0, chapter_id: "chapter", section_ids: [] },
      { id: "section", kind: "Section", name: "循环小节", parent_id: "chapter", position: 0, chapter_id: "chapter", section_ids: ["section"] },
      ...structure.nodes.map(n => ({ ...n, parent_id: "section", chapter_id: "chapter", section_ids: ["section"], position: 0 })),
    ] } as never;
    throw new Error("Unexpected " + path);
  });
  mount(<CourseKnowledgeGraph />);
  await userEvent.type(await screen.findByLabelText("搜索课程知识点"), "while");
  await userEvent.click(screen.getByRole("button", { name: /while 循环.*循环章节/ }));
  expect(screen.getByText("段落 8")).toBeVisible();
  expect(screen.getByText("循环前先检查条件。")).toBeVisible();
  expect(vi.mocked(api).mock.calls.some(([p]) => p === "/graph")).toBe(false);
});

it("test_mock: an empty report offers learning actions without fabricated scores or blank charts", async () => {
  vi.mocked(api).mockResolvedValue({ trend: [], errors: {}, data_note: "只计真实记录", states: [
    { knowledge_id: "while", name: "while", chapter: "循环", observations: 0, mastery: 0.5 },
  ] } as never);
  mount(<Report />);
  expect(await screen.findByText("从第一次练习开始")).toBeVisible();
  expect(screen.getByRole("link", { name: "进入课程" })).toHaveAttribute("href", "/courses");
  expect(screen.queryByText("50%")).not.toBeInTheDocument();
  expect(screen.queryByText("客观评分趋势")).not.toBeInTheDocument();
  expect(screen.queryByText("已掌握知识点")).not.toBeInTheDocument();
});

it("test_mock: report keeps objective attempts separate from mastery evidence", async () => {
  vi.mocked(api).mockResolvedValue({
    trend: [], errors: {}, data_note: "只计真实记录", states: [],
    objective_summary: {
      attempt_count: 2, correct_count: 1, accuracy: 0.5, average_score: 75,
      by_type: { single_choice: { attempt_count: 2, correct_count: 1, accuracy: 0.5, average_score: 75 } },
    },
    objective_attempts: [{ id: "attempt-1", question_id: "q-1", kind: "single_choice", title: "变量判断", score: 50, points: 100, correct: false, created_at: "2026-11-01T00:00:00Z", knowledge_points: [{ id: "k-1", name: "变量" }] }],
  } as never);
  mount(<Report />);
  expect(await screen.findByText("客观题记录")).toBeVisible();
  expect(screen.getByText("50%")).toBeInTheDocument();
  expect(screen.getByText(/成绩来自实际作答/)).toBeInTheDocument();
  expect(screen.getByText("变量判断")).toBeInTheDocument();
});

it("renders code as text and never executes model HTML", () => {
  const view = render(<AnswerText text={'解释\n```c\nwhile (i < 3) { i++; }\n```\n<img src=x onerror=alert(1)>'} />);
  expect(view.container.querySelector("code")).toHaveTextContent("while (i < 3)");
  expect(view.container.querySelector("img")).toBeNull();
});
