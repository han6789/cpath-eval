/** test_mock: teacher learner scope and profile projection; no live student records. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Teacher from "../pages/Teacher";
import { api, apiBlob, downloadBlob } from "../api";
import { useTeacherLearnerPlan, type TeacherLearnerPlan } from "../features/adaptive-learning/api";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn(), apiBlob: vi.fn(), downloadBlob: vi.fn() }));

const learnerPlan: TeacherLearnerPlan = {
  version: "adaptive-plan.v1", course_id: "c1", edition_id: "e1", revision: 1,
  mode: "checkpoint", round: 1, round_label: "逐点闯关", level: "standard", preferred_level: "auto",
  level_label: "标准节奏", reason: "test_mock 标准节奏", evidence_note: "test_mock 仅使用独立检查证据",
  summary: { total: 1, completed: 0, available: 1, needs_content: 0 }, current_unit_id: "k1", can_advance: false, notices: [],
  units: [{ id: "k1", title: "变量", section_id: "s1", href: "/courses/c1/sections/s1?edition=e1", status: "current",
    reason: "test_mock 先检查变量", prerequisite_ids: [], reading_complete: true, required_checks: 1, passed_checks: 0,
    evidence: { attempts: 1, correct: 0, accepted: 0, distinct_checks: 1 }, tasks: [
      { id: "q1", kind: "objective", title: "变量边界", difficulty: 2, href: "/practice?question=q1", status: "passed",
        latest_status: "retry", latest_check_status: "retry", round_passed: false, recommended: true },
    ], ability: { model: "test_mock", state: "developing", estimate: 0.3, interval: [0.1, 0.6], confidence: "limited",
      effective_evidence: 1, independent_observations: 1, distinct_items: 1, formats: ["single_choice"], max_difficulty: 2,
      last_evidence_at: "2026-12-01T00:00:00Z", review_due_at: null, review_due: false, note: "test_mock evidence" },
    follow_up: { state: "awaiting_independent_check", reason: "test_mock 订正后待独立复评", trigger: null, corrected_at: null, resolved_by: null },
  }],
  subject: { id: "u1", display_name: "test_mock 学生甲" }, class_id: "class-a", generated_at: "2026-12-01T00:00:00Z",
};

const report = (classId: string | null, studentId: string | null) => ({
  classes: [{ id: "class-a", title: "test_mock 甲班", course_id: "c1" }, { id: "class-b", title: "test_mock 乙班", course_id: "c1" }],
  courses: [{ id: "c1", title: "test_mock C课程" }],
  students: studentId ? [{ id: studentId, display_name: studentId === "u1" ? "test_mock 学生甲" : "test_mock 学生乙", observed_knowledge: 0, mean_mastery: null, submissions: 0, states: [] }] : [],
  filters: { course_id: "c1", class_id: classId, student_id: studentId },
  filter_options: { courses: [{ id: "c1", title: "test_mock C课程" }],
    classes: [{ id: "class-a", title: "test_mock 甲班", course_id: "c1" }, { id: "class-b", title: "test_mock 乙班", course_id: "c1" }],
    students: classId === "class-b" ? [{ id: "u2", display_name: "test_mock 学生乙" }] : [{ id: "u1", display_name: "test_mock 学生甲" }] },
  errors: {}, submission_count: 0, accepted_count: 0, data_note: "test_mock 真实记录范围",
  objective: { attempt_count: 0, correct_count: 0, accuracy: null, average_score: null, earned_points: 0, total_points: 0, by_type: {}, by_knowledge: [], wrong_questions: [], recent: [] },
  programming: { submission_count: 0, accepted_count: 0, pass_rate: null, average_score: null, judge0_count: 0, by_status: {}, by_knowledge: [], recent: [] },
  progress: { learners: 1, courses: [] },
});

function Host() {
  const location = useLocation();
  return <><output aria-label="test_mock URL">{location.pathname}{location.search}</output>
    <Routes><Route path="/teacher/analytics" element={<Teacher workspace="overview" />} /></Routes></>;
}
function mount(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  client.setQueryData(["me"], { id: "test_mock_teacher", role: "teacher" });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}><Host /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(apiBlob).mockReset().mockResolvedValue(new Blob(["test_mock report"]));
  vi.mocked(downloadBlob).mockReset();
});

afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

function snapshots() {
  const state = { generation: 1, failOverview: false, failDetail: false };
  vi.mocked(api).mockImplementation(async (path: string) => {
    const query = new URLSearchParams(path.split("?")[1] || "");
    const classId = query.get("class_id"), studentId = query.get("student_id");
    if (path.startsWith("/teacher/overview")) {
      if (state.failOverview) throw new Error("test_mock 班级统计暂不可用");
      return { ...report(classId, studentId), data_note: `test_mock overview ${classId} ${state.generation}` } as never;
    }
    if (path.startsWith("/teacher/students/")) {
      if (state.failDetail) throw new Error("test_mock 个人记录暂不可用");
      return { user: { id: "u1", display_name: "test_mock 学生甲" }, course_id: "c1", class_id: classId, states: [], submissions: [],
        objective: report(classId, "u1").objective, programming: report(classId, "u1").programming,
        progress: report(classId, "u1").progress,
        objective_attempts: [{ id: `test_mock_${state.generation}`, question_id: "q1", kind: "single_choice",
          title: `test_mock detail record ${state.generation}`, score: 0, points: 1, correct: false, created_at: "2026-12-01T00:00:00Z" }],
      } as never;
    }
    if (path.includes("/adaptive-overview")) return { course_id: "c1", edition_id: "e1", class_id: classId,
      summary: { students: 1, started: 1, needs_support: 1 }, students: [], gaps: [], notices: [] } as never;
    if (path.includes("/adaptive-plan")) return learnerPlan as never;
    throw new Error(`Unexpected test_mock API ${path}`);
  });
  return state;
}

async function focusRefresh() {
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

it("test_mock: teacher profile requests and renders only the selected learner scope", async () => {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path.startsWith("/teacher/overview?")) return report("class-a", "u1") as never;
    if (path === "/teacher/students/u1?course_id=c1&class_id=class-a") return {
      user: { id: "u1", display_name: "test_mock 学生甲" }, course_id: "c1", class_id: "class-a", states: [], submissions: [],
      objective: report("class-a", "u1").objective, programming: report("class-a", "u1").programming,
      objective_attempts: [], progress: report("class-a", "u1").progress,
    } as never;
    if (path.startsWith("/teacher/courses/c1/adaptive-overview?")) return {
      course_id: "c1", edition_id: "e1", class_id: "class-a", summary: { students: 1, started: 1, needs_support: 1 },
      students: [], gaps: [], notices: [],
    } as never;
    if (path === "/teacher/courses/c1/students/u1/adaptive-plan?class_id=class-a&expected_edition_id=e1") return learnerPlan as never;
    throw new Error(`Unexpected test_mock API ${path}`);
  });
  mount("/teacher/analytics?course=c1&edition=e1&class=class-a&student=u1");
  expect(await screen.findByRole("heading", { name: "test_mock 学生甲的本课知识点画像" })).toBeVisible();
  expect(screen.getByRole("region", { name: "变量的学习证据" })).toHaveTextContent("1 道不同检查");
  expect(screen.getByRole("region", { name: "变量的订正与复评" })).toHaveTextContent("已订正 · 待独立复评");
  expect(screen.getByLabelText("变量的知识点画像")).toHaveTextContent("历史曾通过");
  expect(screen.getByLabelText("变量的知识点画像")).not.toHaveTextContent("本轮已通过");
  expect(screen.getByRole("link", { name: "在知识地图定位 →" })).toHaveAttribute("href", "/teacher/courses/c1/graph?student=u1&class=class-a&map_node=k1&center=k1&map_open=s1&edition=e1");
  expect(api).toHaveBeenCalledWith("/teacher/overview?course_id=c1&class_id=class-a&student_id=u1", expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(api).toHaveBeenCalledWith("/teacher/courses/c1/students/u1/adaptive-plan?class_id=class-a&expected_edition_id=e1", expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(vi.mocked(api).mock.calls.some(([path]) => typeof path === "string" && path.includes("/adaptive-plan") && path.includes("PUT"))).toBe(false);
});

it("test_mock: switching class clears the learner and scopes analysis, adaptive overview, and CSV", async () => {
  vi.mocked(api).mockImplementation(async (path: string) => {
    const query = path.includes("?") ? new URLSearchParams(path.slice(path.indexOf("?") + 1)) : new URLSearchParams();
    if (path.startsWith("/teacher/overview")) return report(query.get("class_id"), query.get("student_id")) as never;
    if (path.startsWith("/teacher/courses/c1/adaptive-overview")) return {
      course_id: "c1", edition_id: "e1", class_id: query.get("class_id"), summary: { students: 0, started: 0, needs_support: 0 }, students: [], gaps: [], notices: [],
    } as never;
    throw new Error(`Unexpected test_mock API ${path}`);
  });
  mount("/teacher/analytics?course=c1&edition=e1&class=class-a&student=u1");
  await screen.findByRole("combobox", { name: "班级筛选" });
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "班级筛选" }), "class-b");
  await waitFor(() => expect(screen.getByLabelText("test_mock URL")).toHaveTextContent("class=class-b"));
  expect(screen.getByLabelText("test_mock URL")).not.toHaveTextContent("student=");
  await waitFor(() => expect(api).toHaveBeenCalledWith("/teacher/overview?course_id=c1&class_id=class-b", expect.anything()));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/teacher/courses/c1/adaptive-overview?class_id=class-b&expected_edition_id=e1", expect.anything()));
  await userEvent.click(screen.getByRole("button", { name: "导出学习报告" }));
  await waitFor(() => expect(apiBlob).toHaveBeenCalledWith("/teacher/report.csv?course_id=c1&class_id=class-b", "报告导出失败"));
  expect(screen.getByRole("combobox", { name: "学生筛选" })).toHaveValue("");
});

it("test_mock: teacher learner hook rejects another subject or mismatched class and exposes no stale profile", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["me"], { id: "test_mock_teacher", role: "teacher" });
  vi.mocked(api).mockResolvedValue({ ...learnerPlan, subject: { id: "other-student", display_name: "test_mock 他人" } });
  const { result } = renderHook(() => useTeacherLearnerPlan("c1", "u1", "class-a", "e1"), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.data).toBeUndefined();
  expect(api).toHaveBeenCalledWith("/teacher/courses/c1/students/u1/adaptive-plan?class_id=class-a&expected_edition_id=e1", expect.objectContaining({ signal: expect.any(AbortSignal) }));
});

it("test_mock: teacher statistics and personal records refresh on focus and hide failed snapshots", async () => {
  const state = snapshots();
  mount("/teacher/analytics?course=c1&edition=e1&class=class-a&student=u1");
  await screen.findByText("test_mock detail record 1");
  state.generation = 2;
  await focusRefresh();
  expect(await screen.findByText("test_mock overview class-a 2")).toBeVisible();
  expect(await screen.findByText("test_mock detail record 2")).toBeVisible();
  expect(screen.queryByText("test_mock detail record 1")).not.toBeInTheDocument();
  state.failDetail = true;
  await focusRefresh();
  expect(await screen.findByText("test_mock 个人记录暂不可用")).toBeVisible();
  expect(screen.queryByText("test_mock detail record 2")).not.toBeInTheDocument();
  state.failOverview = true;
  await focusRefresh();
  expect(await screen.findByText("test_mock 班级统计暂不可用")).toBeVisible();
  expect(screen.queryByText("test_mock overview class-a 2")).not.toBeInTheDocument();
});

it("test_mock: teacher statistics and records poll in the foreground and pause in the background", async () => {
  const state = snapshots();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  mount("/teacher/analytics?course=c1&edition=e1&class=class-a&student=u1");
  await screen.findByText("test_mock detail record 1");
  vi.useFakeTimers();
  state.generation = 2;
  await act(async () => {
    focusManager.setFocused(false); focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(100);
  });
  expect(screen.getByText("test_mock detail record 2")).toBeVisible();
  state.generation = 3;
  await act(() => vi.advanceTimersByTimeAsync(15000));
  expect(screen.getByText("test_mock overview class-a 3")).toBeVisible();
  expect(screen.getByText("test_mock detail record 3")).toBeVisible();
  const ordinaryCalls = () => vi.mocked(api).mock.calls.filter(([path]) => path.startsWith("/teacher/overview") || path.startsWith("/teacher/students/")).length;
  const before = ordinaryCalls();
  hidden.mockReturnValue(true); focusManager.setFocused(false); state.generation = 4;
  await act(() => vi.advanceTimersByTimeAsync(30000));
  expect(ordinaryCalls()).toBe(before);
  expect(screen.queryByText("test_mock detail record 4")).not.toBeInTheDocument();
  hidden.mockReturnValue(false);
  await act(async () => { focusManager.setFocused(true); await vi.advanceTimersByTimeAsync(100); });
  expect(screen.getByText("test_mock overview class-a 4")).toBeVisible();
  expect(screen.getByText("test_mock detail record 4")).toBeVisible();
});

it("test_mock: changing class aborts pending report reads and never paints late prior-scope records", async () => {
  snapshots();
  mount("/teacher/analytics?course=c1&edition=e1&class=class-a&student=u1");
  await screen.findByText("test_mock detail record 1");
  const read = vi.mocked(api).getMockImplementation()!;
  const signals: AbortSignal[] = [], finish: (() => void)[] = [];
  vi.mocked(api).mockImplementation((path, options) => {
    if ((path.startsWith("/teacher/overview") || path.startsWith("/teacher/students/")) && path.includes("class_id=class-a")) {
      signals.push(options!.signal!);
      return new Promise(resolve => { finish.push(async () => resolve(await read(path, options))); });
    }
    return read(path, options);
  });
  await focusRefresh();
  await waitFor(() => expect(signals).toHaveLength(2));
  fireEvent.change(screen.getByRole("combobox", { name: "班级筛选" }), { target: { value: "class-b" } });
  expect(await screen.findByText("test_mock overview class-b 1")).toBeVisible();
  expect(signals.every(signal => signal.aborted)).toBe(true);
  expect(screen.queryByText("test_mock detail record 1")).not.toBeInTheDocument();
  await act(async () => { finish.forEach(resolve => resolve()); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(screen.getByText("test_mock overview class-b 1")).toBeVisible();
  expect(screen.queryByText("test_mock overview class-a 1")).not.toBeInTheDocument();
  expect(screen.queryByText("test_mock detail record 1")).not.toBeInTheDocument();
});
