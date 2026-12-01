/** test_mock: personal evidence joins published knowledge IDs, never engine entities. */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import CourseKnowledgeMap from "../features/knowledge-map/CourseKnowledgeMap";
import TeacherLearnerProfile from "../features/adaptive-learning/TeacherLearnerProfile";
import type { AdaptivePlan, AdaptiveUnit, TeacherLearnerPlan } from "../features/adaptive-learning/api";
import type { KnowledgeMapData } from "../features/knowledge-map/model";

vi.mock("../api", async importOriginal => ({ ...await importOriginal<typeof import("../api")>(), api: vi.fn() }));
vi.mock("../CourseSources", () => ({ downloadMaterial: vi.fn() }));
vi.mock("../features/knowledge-map/MapCanvas", () => ({ default: ({ model, selected, focusId }: {
  model: { nodes: { id: string }[] }; selected: string; focusId: string;
}) => <div aria-label="test_mock画布" data-visible-node-ids={model.nodes.map(node => node.id).join(",")}
  data-selected-node={selected} data-focus-node={focusId}>test_mock画布</div> }));
vi.mock("../features/knowledge-map/EngineGraph", () => ({ default: () => <div>test_mock实体图</div> }));

const nodeBase = { description: "课程知识", position: 0, chapter_id: "ch", section_ids: ["s"], source: null };
const map: KnowledgeMapData = {
  version: "course-knowledge-map.v1", course_id: "c", edition_id: "e", title: "test_mock课程",
  number: 1, status: "published", counts: { chapters: 1, sections: 1, knowledge_points: 2 }, message: "",
  nodes: [
    { ...nodeBase, id: "c", name: "test_mock课程", kind: "Course", parent_id: null, chapter_id: null, section_ids: [] },
    { ...nodeBase, id: "ch", name: "第一章", kind: "Chapter", parent_id: "c" },
    { ...nodeBase, id: "s", name: "课程小节", kind: "Section", parent_id: "ch" },
    { ...nodeBase, id: "k1", name: "变量", kind: "KnowledgePoint", parent_id: "s" },
    { ...nodeBase, id: "k2", name: "条件", kind: "KnowledgePoint", parent_id: "s" },
  ], edges: [], relations: [{ source: "k1", target: "k2", kind: "PREREQUISITE_OF" }],
};
function unit(id: string, title: string, status: AdaptiveUnit["status"]): AdaptiveUnit {
  return {
    id, title, status, section_id: "s", href: `/courses/c/sections/s?edition=e&knowledge=${id}`,
    reason: status === "locked" ? "先完成变量的本轮检查" : "先补充不同题的独立检查",
    prerequisite_ids: id === "k2" ? ["k1"] : [], reading_complete: false,
    required_checks: 2, passed_checks: 1, evidence: { attempts: 2, correct: 1, accepted: 0, distinct_checks: 1 }, tasks: [],
    ability: { model: "test_mock", state: "developing", estimate: .3, interval: [.1, .7], confidence: "limited",
      independent_observations: 1, distinct_items: 1, effective_evidence: .4, formats: ["objective"],
      max_difficulty: 1, last_evidence_at: null, review_due_at: null, review_due: false, note: "test_mock未校准证据" },
    follow_up: { state: "awaiting_independent_check", reason: "订正后尚需一次独立检查", trigger: null, corrected_at: null, resolved_by: null },
  };
}
const plan: AdaptivePlan = {
  version: "adaptive-plan.v1", course_id: "c", edition_id: "e", revision: 1, mode: "checkpoint", round: 1,
  round_label: "逐点检查", level: "standard", level_label: "标准节奏", preferred_level: "auto", reason: "继续学习", evidence_note: "尚未校准",
  summary: { total: 2, completed: 0, available: 1, needs_content: 0 }, current_unit_id: "k1", can_advance: false, notices: [],
  units: [unit("k1", "变量", "current"), unit("k2", "条件", "locked")],
};
const teacherPlan: TeacherLearnerPlan = { ...plan, subject: { id: "student", display_name: "测试学生" }, class_id: "class", generated_at: "2026-12-01T06:00:00Z" };
function Controls() {
  const navigate = useNavigate();
  return <><output aria-label="地图位置">{useLocation().search}</output>
    <button onClick={() => navigate("?course=c&edition=e&student=other&class=class&map_node=k1")}>test_mock换学生</button>
    <button onClick={() => navigate("?course=c&edition=e&map_node=k2&center=k2")}>test_mock定位条件</button></>;
}
function mount({ teacher = false, query = "course=c&edition=e&map_node=k1" } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["me"], { id: teacher ? "teacher" : "self", role: teacher ? "teacher" : "student" });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/graph?${query}`]}>
    <CourseKnowledgeMap teacher={teacher} /><Controls />
  </MemoryRouter></QueryClientProvider>);
  return client;
}
function ProfileToMapRoutes() {
  const location = useLocation();
  return <><output aria-label="test_mock profile map route">{location.search}</output><Routes>
    <Route path="/teacher/analytics" element={<TeacherLearnerProfile courseId="c" studentId="student" classId="class" editionId="e" />} />
    <Route path="/teacher/courses/c/graph" element={<CourseKnowledgeMap teacher initialCourseId="c" />} />
  </Routes></>;
}
beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/courses" || path === "/teacher/curriculum/courses") return [{ id: "c", title: "test_mock课程" }, { id: "other", title: "另一课程" }] as never;
    if (path.startsWith("/courses/c/knowledge-map")) return map as never;
    if (path.startsWith("/courses/c/adaptive-plan")) return plan as never;
    if (path.startsWith("/teacher/courses/c/students/student/adaptive-plan")) return teacherPlan as never;
    throw new ApiError("test_mock无权访问", 404);
  });
});

it("test_mock: a selected knowledge point reuses learner evidence and follows server locking", async () => {
  mount();
  const evidence = await screen.findByRole("region", { name: "知识点个人学习证据" });
  expect(within(evidence).getByText("我的学习证据")).toBeVisible();
  expect(within(evidence).getByText("已订正 · 待独立复评")).toBeVisible();
  expect(within(evidence).getByText("1 次独立观察 · 1 道不同检查")).toBeVisible();
  expect(within(evidence).getByText(/先补充不同题的独立检查/)).toBeVisible();
  expect(screen.getByRole("link", { name: "查看我的学习路线 →" })).toHaveAttribute("href", "/courses/c/plan?edition=e#learning-unit-k1");
  expect(api).toHaveBeenCalledWith("/courses/c/adaptive-plan?expected_edition_id=e", expect.anything());
  await userEvent.click(screen.getByRole("button", { name: /后续：条件/ }));
  expect(await screen.findByRole("heading", { name: "条件" })).toBeVisible();
  expect(within(evidence).getByText("等待解锁")).toBeVisible();
  expect(within(evidence).getByText("变量 · 正在学习")).toBeVisible();
  expect(within(evidence).queryByRole("link", { name: "学习这个知识点 →" })).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "变量的学习证据" })).not.toBeInTheDocument();
});

it("test_mock: public teacher structure has no personal evidence request", async () => {
  mount({ teacher: true });
  expect(await screen.findByText(/当前为课程公共结构/)).toBeVisible();
  expect(screen.queryByRole("region", { name: "知识点个人学习证据" })).not.toBeInTheDocument();
  expect(vi.mocked(api).mock.calls.some(([path]) => path.includes("adaptive-plan"))).toBe(false);
});

it("test_mock: learner selection reads the authorized class and returns to the same personal scope", async () => {
  mount({ teacher: true, query: "course=c&edition=e&map_node=k1&student=student&class=class" });
  expect(await screen.findByText("测试学生的学习证据")).toBeVisible();
  expect(api).toHaveBeenCalledWith("/teacher/courses/c/students/student/adaptive-plan?class_id=class&expected_edition_id=e", expect.anything());
  const link = screen.getByRole("link", { name: "查看该生个人学习详情 →" });
  const params = new URL(link.getAttribute("href")!, "http://test_mock").searchParams;
  expect(params.get("course")).toBe("c"); expect(params.get("edition")).toBe("e");
  expect(params.get("student")).toBe("student"); expect(params.get("class")).toBe("class"); expect(params.get("map_node")).toBe("k1");
  expect(screen.queryByRole("link", { name: "学习这个知识点 →" })).not.toBeInTheDocument();
});

it("test_mock: profile location expands and focuses its knowledge point on the teacher map", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["me"], { id: "teacher", role: "teacher" });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/teacher/analytics"]}>
    <ProfileToMapRoutes />
  </MemoryRouter></QueryClientProvider>);
  await userEvent.click((await screen.findAllByRole("link", { name: "在知识地图定位 →" }))[0]);
  const canvas = await screen.findByLabelText("test_mock画布");
  await waitFor(() => expect(canvas.getAttribute("data-visible-node-ids")?.split(",")).toEqual(expect.arrayContaining(["c", "ch", "s", "k1", "k2"])));
  expect(canvas).toHaveAttribute("data-selected-node", "k1");
  expect(canvas).toHaveAttribute("data-focus-node", "k1");
  expect(screen.getByRole("heading", { name: "变量" })).toBeVisible();
  const location = new URLSearchParams(screen.getByLabelText("test_mock profile map route").textContent || "");
  expect(location.getAll("map_open")).toEqual(["s", "ch"]);
});

it("test_mock: a new location target expands and focuses the point on the mounted map", async () => {
  mount();
  const canvas = await screen.findByLabelText("test_mock画布");
  expect(canvas.getAttribute("data-visible-node-ids")?.split(",")).not.toContain("k2");
  await userEvent.click(screen.getByRole("button", { name: "test_mock定位条件" }));
  await waitFor(() => expect(canvas.getAttribute("data-visible-node-ids")?.split(",")).toContain("k2"));
  expect(canvas).toHaveAttribute("data-selected-node", "k2");
  expect(canvas).toHaveAttribute("data-focus-node", "k2");
});

it("test_mock: a course change removes the learner, class, edition and point selection", async () => {
  mount({ teacher: true, query: "course=c&edition=e&map_node=k1&student=student&class=class" });
  await screen.findByText("测试学生的学习证据");
  await userEvent.selectOptions(screen.getByLabelText("知识地图课程"), "other");
  expect(screen.getByLabelText("地图位置")).toHaveTextContent("course=other");
  for (const stale of ["student=", "class=", "edition=", "map_node="]) expect(screen.getByLabelText("地图位置")).not.toHaveTextContent(stale);
  expect(screen.queryByRole("region", { name: "知识点个人学习证据" })).not.toBeInTheDocument();
});

it("test_mock: a learner switch clears the former learner while the new request is pending", async () => {
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation((path, options) => path.includes("/students/other/") ? new Promise(() => {}) : read(path, options));
  mount({ teacher: true, query: "course=c&edition=e&map_node=k1&student=student&class=class" });
  await screen.findByText("测试学生的学习证据");
  await userEvent.click(screen.getByRole("button", { name: "test_mock换学生" }));
  expect(screen.queryByText("测试学生的学习证据")).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "知识点个人学习证据" })).not.toBeInTheDocument();
});

it.each(["subject", "edition", "class"])("test_mock: mismatched %s cannot display personal evidence", async mismatch => {
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation((path, options) => path.includes("/students/student/") ? Promise.resolve({
    ...teacherPlan, ...(mismatch === "subject" ? { subject: { id: "foreign", display_name: "他人" } } :
      mismatch === "edition" ? { edition_id: "old" } : { class_id: "foreign" }),
  } as never) : read(path, options));
  mount({ teacher: true, query: "course=c&edition=e&map_node=k1&student=student&class=class" });
  expect(await screen.findByRole("alert")).toHaveTextContent("不一致");
  expect(screen.queryByRole("region", { name: "知识点个人学习证据" })).not.toBeInTheDocument();
});

it("test_mock: a failed refresh hides cached personal evidence without hiding the course map", async () => {
  const client = mount();
  await screen.findByRole("region", { name: "知识点个人学习证据" });
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation((path, options) => path.includes("adaptive-plan") ? Promise.reject(new ApiError("test_mock读取失败", 503)) : read(path, options));
  await act(async () => { await client.refetchQueries({ queryKey: ["adaptive-plan"] }); });
  expect(await screen.findByRole("alert")).toHaveTextContent("test_mock读取失败");
  expect(screen.queryByRole("region", { name: "知识点个人学习证据" })).not.toBeInTheDocument();
  expect(screen.getByText("test_mock画布")).toBeInTheDocument();
});

it("test_mock: account changes discard the former student's evidence", async () => {
  const client = mount();
  await screen.findByRole("region", { name: "知识点个人学习证据" });
  const read = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation((path, options) => path.includes("adaptive-plan") ? new Promise(() => {}) : read(path, options));
  act(() => { client.setQueryData(["me"], { id: "new-self", role: "student" }); });
  await waitFor(() => expect(screen.queryByRole("region", { name: "知识点个人学习证据" })).not.toBeInTheDocument());
});

it.each(["course=c&edition=e", "course=c&edition=e&map_node=s", "course=c&edition=e&map_node=k1&map_view=engine"])(
  "test_mock: no individual projection outside a selected course knowledge point (%s)", async query => {
    mount({ query });
    await waitFor(() => expect(api).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("加载中…")).not.toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "知识点个人学习证据" })).not.toBeInTheDocument();
    expect(vi.mocked(api).mock.calls.some(([path]) => path.includes("adaptive-plan"))).toBe(false);
  },
);
