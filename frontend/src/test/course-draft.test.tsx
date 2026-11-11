/** test_mock API fixtures. No model, Judge0, publication or paid request. */
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CourseDraftWorkspace from "../pages/teacher/CourseDraftWorkspace";
import { api, post, put } from "../api";
import type { CoursePlan } from "../pages/teacher/coursePlanTypes";
import type { BodyBundle, BodyDetail, BodyWorkspace } from "../pages/teacher/bodyTypes";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), put: vi.fn(), downloadBlob: vi.fn() }));
let plan: CoursePlan, body: BodyWorkspace, item: BodyDetail;
beforeEach(() => {
  vi.resetAllMocks(); sessionStorage.clear();
  const section = { id: "s", title: "循环", objectives: ["理解循环"], knowledge_ids: ["k"] };
  plan = { id: "p", analysis_id: "a", course_id: "c", status: "draft", revision: 2, parent_plan_id: null,
    model: "test_mock", teacher_edits: 0, error_code: "", confirmation_note: "", confirmed_at: null,
    requirements: "围绕实例讲解", whole_course: { state: "body_queued", error: "" }, knowledge: [], relations: [],
    outline: { version: "course-outline.v1", title: "C语言", objectives: ["编程"], unassigned: [],
      chapters: [{ id: "chapter", title: "控制流程", rationale: "", sections: [section] }] },
    diagnostics: { errors: [], warnings: [], total_knowledge: 1, assigned_knowledge: 1, unassigned_knowledge: 0,
      coverage: 1, chapter_count: 1, section_count: 1 },
    usage: { budget_cny: 3, cumulative_estimate_cny: .01, call_count: 1, calls: [] } };
  body = { id: "b", plan_id: "p", course_id: "c", status: "draft", revision: 3, model: "test_mock",
    chapters: plan.outline!.chapters, sections: [{ section_id: "s", chapter_id: "chapter", title: "循环",
      revision: 0, status: "succeeded", has_success: true, code_verified: true, teacher_edits: 0, latest_generation_id: "g" }],
    progress: { total: 1, generated: 1, active: 0, verified: 1 }, jobs: [], duplicate_warnings: [], review_note: "",
    usage: { call_count: 1, input_tokens: 100, output_tokens: 100, estimate_cny: .01, unknown_usage: 0, budget_cny: 3 } };
  const candidate: BodyBundle = { content: { title: "循环", knowledge_ids: ["k"], citations: [], relation_refs: [], resource_links: [],
    blocks: [{ id: "lecture", type: "explanation", body: { text: "test_mock 自由讲义", origin: "ai_supplement", citation_ids: [], note: "" } }] },
    coverage: { k: ["lecture"] }, example_tests: [], code_checks: [], warnings: [] };
  item = { section_id: "s", title: "循环", revision: 0, content: null, coverage: {}, example_tests: [], code_checks: [], code_verified: false,
    teacher_edits: 0, last_edit: {}, generations: [{ id: "g", job_id: "j", base_revision: 0, status: "succeeded", candidate,
      input_tokens: 100, output_tokens: 100, usage_status: "reported", reserved_cny: .01, estimate_cny: .01, error_code: "" }] };
  vi.mocked(api).mockImplementation(async path => {
    if (path.includes("book-analyses")) return [{ id: "a", status: "reviewed", documents: [{ filename: "test_mock 教材" }] }] as never;
    if (path === "/teacher/curriculum/courses") return [{ id: "c", published_id: null }] as never;
    if (path.endsWith("/course-plans")) return [{ id: "p", title: "C语言", status: "draft" }] as never;
    if (path.endsWith("/body")) return structuredClone(body) as never;
    if (path.includes("/sections/")) return structuredClone(item) as never;
    return structuredClone(plan) as never;
  });
  vi.mocked(post).mockImplementation(async path => {
    if (path.endsWith("/review-course")) { plan = { ...plan, status: "confirmed", revision: 3 }; body = { ...body, status: "reviewed", revision: 4 }; return { plan, body } as never; }
    return { ...plan, id: "new", status: "queued", outline: null, whole_course: { state: "pending", error: "" } } as never;
  });
  vi.mocked(put).mockImplementation(async (_path, payload) => {
    const value = payload as { content: BodyBundle["content"]; coverage: BodyBundle["coverage"]; example_tests: [] };
    item = { ...item, revision: 2, content: value.content, coverage: value.coverage, example_tests: value.example_tests, teacher_edits: 1 };
    return structuredClone(item) as never;
  });
});
function mount(search = "?tool=draft&plan=p") {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[`/teacher/courses/c/curriculum${search}`]}><CourseDraftWorkspace course="c" onImported={vi.fn()} /></MemoryRouter>
  </QueryClientProvider>);
}
it("reads existing whole-course drafts without generating, adopting or confirming anything", async () => {
  mount(); await screen.findByText("test_mock 自由讲义");
  expect(post).not.toHaveBeenCalled(); expect(put).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "通过整课审核" })).toBeDisabled();
});
it("does not load a body from a plan linked to another course", async () => {
  plan.course_id = "another-course";
  mount();
  await screen.findByRole("alert");
  expect(screen.getByText(/这份草稿不属于当前课程/)).toBeInTheDocument();
  expect(vi.mocked(api).mock.calls.some(([path]) => path.endsWith("/p/body"))).toBe(false);
  expect(post).not.toHaveBeenCalled();
});
it("accepts a free teaching brief and explicitly requests the full draft", async () => {
  mount("?tool=draft&new_draft=1");
  await screen.findByRole("option", { name: "test_mock 教材" });
  fireEvent.change(screen.getByLabelText("整课备课要求"), { target: { value: "先讲生活实例，再讲循环；不要固定栏目" } });
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "AI 生成目录和全部正文" }));
  await waitFor(() => expect(post).toHaveBeenCalledWith("/teacher/book-analyses/a/course-plans",
    expect.objectContaining({ requirements: "先讲生活实例，再讲循环；不要固定栏目", whole_course: true })));
});
it("edits the AI proposal directly in one save, without a separate adoption click", async () => {
  mount(); fireEvent.click(await screen.findByRole("button", { name: "修改这一节" }));
  fireEvent.change(screen.getByLabelText("编辑1-讲义"), { target: { value: "test_mock 教师修改后的讲义" } });
  fireEvent.click(screen.getByRole("button", { name: "保存本节修改" }));
  await waitFor(() => expect(put).toHaveBeenCalledWith("/teacher/course-bodies/b/sections/s", expect.objectContaining({ generation_id: "g", revision: 0 })));
  expect(post).not.toHaveBeenCalled();
  expect(await screen.findByText("test_mock 教师修改后的讲义")).toBeInTheDocument();
});
it("one explicit teacher review confirms the whole draft without publishing", async () => {
  mount(); await screen.findByText("test_mock 自由讲义");
  fireEvent.click(screen.getByRole("checkbox", { name: /我已核对目录、正文/ }));
  fireEvent.click(screen.getByRole("button", { name: "通过整课审核" }));
  await screen.findByRole("button", { name: "生成待发布版本并进入发布确认" });
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith("/teacher/course-plans/p/review-course", expect.objectContaining({ revision: 2, body_revision: 3, acknowledge_warnings: true }));
});
it("resumes the paused SQL task instead of creating duplicate generation jobs", async () => {
  body.progress.generated = 0; body.progress.verified = 0;
  body.jobs = [{ id: "paused", status: "paused", counts: { queued: 1 }, selection: { scope: "course", skipped: [], regenerate: false } }];
  vi.mocked(post).mockResolvedValue({ ...body, jobs: [{ ...body.jobs[0], status: "queued" }] });
  mount();
  const button = await screen.findByRole("button", { name: "继续生成缺少的正文" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(post).toHaveBeenCalledWith("/teacher/course-bodies/b/jobs/paused/resume", expect.objectContaining({ revision: 3 })));
  expect(vi.mocked(post).mock.calls.some(([path]) => path.endsWith("/draft-body"))).toBe(false);
});
it("reopens a reviewed draft as a preserved copy without calling a model", async () => {
  plan.status = "confirmed"; body.status = "reviewed";
  vi.mocked(put).mockResolvedValue({ ...plan, id: "new", status: "draft" });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "继续修改这份草稿" }));
  await waitFor(() => expect(put).toHaveBeenCalledWith("/teacher/course-plans/p/whole-course-outline", { revision: 2, outline: plan.outline }));
  expect(post).not.toHaveBeenCalled();
});
