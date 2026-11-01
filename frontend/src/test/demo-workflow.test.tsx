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

it("test_mock: graph reads the selected published course and exposes actual relationship provenance", async () => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/teacher/curriculum/courses") return [{ id: "c", title: "循环结构" }] as never;
    if (path === "/courses/c/structure") return structure as never;
    throw new Error("Unexpected " + path);
  });
  mount(<CourseKnowledgeGraph />);
  expect(await screen.findByText("发布版 5")).toBeInTheDocument();
  await userEvent.click(screen.getByText(/循环条件 → while 循环/));
  expect(screen.getByText("必须先理解循环条件")).toBeVisible();
  expect(screen.getByText("段落 8")).toBeVisible();
  expect(screen.getByText("循环前先检查条件。")).toBeVisible();
  expect(vi.mocked(api).mock.calls.some(([p]) => p === "/graph")).toBe(false);
});

it("test_mock: an empty report offers learning actions without fabricated scores or blank charts", async () => {
  vi.mocked(api).mockResolvedValue({ trend: [], errors: {}, data_note: "只计真实记录", states: [
    { knowledge_id: "while", name: "while", chapter: "循环", observations: 0, mastery: 0.5 },
  ] } as never);
  mount(<Report />);
  expect(await screen.findByText("从第一次真实练习开始")).toBeVisible();
  expect(screen.getByRole("link", { name: "进入课程学习" })).toHaveAttribute("href", "/courses");
  expect(screen.queryByText("50%")).not.toBeInTheDocument();
  expect(screen.queryByText("客观评分趋势")).not.toBeInTheDocument();
  await userEvent.click(screen.getByLabelText("只看有提交证据的知识点"));
  expect(screen.getByText("未观测")).toBeInTheDocument();
});

it("renders code as text and never executes model HTML", () => {
  const view = render(<AnswerText text={'解释\n```c\nwhile (i < 3) { i++; }\n```\n<img src=x onerror=alert(1)>'} />);
  expect(view.container.querySelector("code")).toHaveTextContent("while (i < 3)");
  expect(view.container.querySelector("img")).toBeNull();
});
