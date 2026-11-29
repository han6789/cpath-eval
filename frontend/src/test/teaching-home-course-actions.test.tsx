/** test_mock: teacher course-card routes are factual and never trigger AI or publication. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { api, post } from "../api";
import TeachingHome, { type ManagedCourse } from "../pages/teacher/TeachingHome";
import type { Preparation } from "../pages/teacher/CoursePreparation";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn(), post: vi.fn() }));

const courses: ManagedCourse[] = [
  { id: "published", title: "手工正式课", description: "", published_id: "edition-1", number: 1, section_count: 3, lesson_count: 3, document_count: 0, indexed_count: 0, problem_count: 0, student_count: 4, draft_count: 0, workflow: { stage: "materials", label: "上传教学资料", detail: "资料可选" } },
  { id: "draft", title: "直接编写草稿", description: "", published_id: null, number: null, section_count: 0, lesson_count: 0, document_count: 0, indexed_count: 0, problem_count: 0, student_count: 0, draft_count: 1, workflow: { stage: "curriculum", label: "上传教学资料", detail: "误导提示" } },
  { id: "review", title: "待审核课程", description: "", published_id: "edition-live", number: 2, section_count: 2, lesson_count: 2, document_count: 0, indexed_count: 0, problem_count: 0, student_count: 2, draft_count: 1 },
];
const preparation = (course: ManagedCourse, status: NonNullable<Preparation["edition_status"]>, edition: string): Preparation => ({
  course_id: course.id, title: course.title, active: false, published_number: course.number,
  edition_id: edition, edition_status: status, published_id: course.published_id,
  next: { label: status === "in_review" || status === "approved" ? "等待教师审核" : "继续课程内容", target: { workspace: "curriculum", edition_id: edition, params: { tool: "edit", editor: status === "in_review" || status === "approved" ? "release" : "lessons" } } },
  steps: [],
});
const prepared = new Map<string, Preparation>([
  ["published", preparation(courses[0], "published", "edition-1")],
  ["draft", preparation(courses[1], "draft", "draft-1")],
  ["review", preparation(courses[2], "in_review", "review-1")],
]);

function Location() { const location = useLocation(); return <output aria-label="test_mock 位置">{location.pathname}{location.search}</output>; }
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/teacher"]}><Location /><Routes><Route path="/teacher" element={<TeachingHome />} /><Route path="/teacher/:workspace" element={<p>test_mock workspace</p>} /><Route path="/teacher/courses/:courseId/:workspace" element={<p>test_mock workspace</p>} /></Routes></MemoryRouter></QueryClientProvider>);
  return client;
}

beforeEach(() => {
  vi.mocked(post).mockReset();
  vi.mocked(api).mockReset().mockImplementation(async path => {
    if (path === "/teacher/course-management") return courses as never;
    const match = path.match(/^\/teacher\/course-management\/([^/]+)\/preparation$/);
    if (match) return prepared.get(decodeURIComponent(match[1])) as never;
    if (path === "/teacher/overview") return { students: [], submission_count: 0, accepted_count: 0 } as never;
    throw new Error(`Unexpected test_mock API ${path}`);
  });
});

it("uses the current edition state for course-card actions and makes source materials optional", async () => {
  mount();
  const publishedHeading = await screen.findByRole("heading", { name: "手工正式课" });
  const published = within(publishedHeading.closest("article")!);
  expect(published.getByRole("button", { name: "修改课程" })).toBeVisible();
  expect(published.queryByText(/上传教学资料|知识构建/)).not.toBeInTheDocument();
  expect(published.getByRole("link", { name: "查看班级学情" })).toHaveAttribute("href", "/teacher/analytics?course=published&edition=edition-1");

  const draft = within(screen.getByRole("heading", { name: "直接编写草稿" }).closest("article")!);
  expect(draft.getByText("继续编辑", { selector: "strong" })).toBeVisible();
  expect(draft.getByRole("link", { name: "继续编辑" })).toHaveAttribute("href", "/teacher/courses/draft/curriculum?resume=1");

  const review = within(screen.getByRole("heading", { name: "待审核课程" }).closest("article")!);
  expect(review.getByText("检查并发布", { selector: "strong" })).toBeVisible();
  expect(review.getByRole("link", { name: "检查并发布" })).toHaveAttribute("href", "/teacher/courses/review/curriculum?tool=edit&editor=release&edition=review-1");
  expect(post).not.toHaveBeenCalled();
});

it("opens an editing draft only when a published course's explicit Modify action is clicked", async () => {
  const client = mount();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  vi.mocked(post).mockResolvedValue({ id: "new-draft", course_id: "published" } as never);
  const publishedHeading = await screen.findByRole("heading", { name: "手工正式课" });
  const published = within(publishedHeading.closest("article")!);
  await userEvent.click(published.getByRole("button", { name: "修改课程" }));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith("/teacher/course-management/published/editing-draft", { expected_edition_id: "edition-1" }));
  await waitFor(() => expect(screen.getByLabelText("test_mock 位置")).toHaveTextContent("/teacher/courses/published/curriculum?tool=edit&editor=lessons&edition=new-draft"));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["managed-courses"] });
});
