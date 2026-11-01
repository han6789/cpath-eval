import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CourseHome from "../pages/courses/CourseHome";
import CourseChapters from "../pages/courses/CourseChapters";
import CurriculumManager from "../pages/teacher/CurriculumManager";
import Chat from "../pages/Chat";
import { api, post, put } from "../api";

// test_mock: API contract regression; no provider or assessment acceptance.
vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), put: vi.fn() }));
beforeEach(() => {
  vi.mocked(api).mockReset(); vi.mocked(post).mockReset(); vi.mocked(put).mockReset();
  vi.mocked(api).mockImplementation(async url => {
    if (url === "/courses" || url === "/teacher/curriculum/courses") return [{ id: "a", title: "课程 A" }, { id: "b", title: "课程 B" }] as never;
    if (url === "/courses/a/structure") return { course_id: "a", title: "课程 A", status: "published", number: 2, edition_id: "current-a", nodes: [{ id: "section-a", kind: "Section", name: "A 的正文", position: 0 }], resources: [], relations: [] } as never;
    if (url.startsWith("/courses/a/learning")) return { status: "published", totals: { sections: 1, read_sections: 0, available_sections: 1 }, sections: [], resume: null } as never;
    if (url === "/teacher/course-editions/foreign-b") return { id: "foreign-b", course_id: "b", curriculum: { nodes: [{ name: "B 的私有编排" }] } } as never;
    if (url === "/problems") return [] as never;
    if (url === "/chat/sessions") return [{ id: "session-b", course_id: "b", problem_id: null, created_at: "2026-10-30T00:00:00Z" }] as never;
    if (url === "/chat/sessions/session-b") return [{ role: "user", content: "B 课程的历史问题" }] as never;
    if (url.startsWith("/teacher/courses/")) return [] as never;
    throw new Error("Unexpected " + url);
  });
});
function mount(element: React.ReactNode, path: string, route = "/courses/:courseId/*") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["me"], { id: "u", role: "student" });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={element} /></Routes><CurrentRoute /></MemoryRouter></QueryClientProvider>);
}
function CurrentRoute() { const location = useLocation(); return <output aria-label="课程路由">{location.pathname}{location.search}</output>; }

it.each([["home", CourseHome], ["chapters", CourseChapters]] as const)("test_mock: %s rejects an obsolete edition instead of presenting current data as that edition", async (kind, Page) => {
  mount(<Page />, `/courses/a/${kind === "chapters" ? "chapters" : ""}?edition=old-a`);
  await screen.findByText("课程版本已变化");
  expect(screen.queryByText("A 的正文")).not.toBeInTheDocument();
  await waitFor(() => expect(api).toHaveBeenCalledWith("/courses/a/learning?expected_edition_id=old-a", expect.anything()));
});

it("test_mock: course overview keeps the verified edition in its directory link", async () => {
  mount(<CourseHome />, "/courses/a?edition=current-a");
  expect(await screen.findByRole("link", { name: "进入章节目录 →" })).toHaveAttribute("href", "/courses/a/chapters?edition=current-a");
});

it("test_mock: teacher refuses an edition from another course and performs no writes", async () => {
  mount(<CurriculumManager initialCourseId="a" initialEditionId="foreign-b" />, "/teacher", "/teacher");
  await screen.findByText("所选版本不属于当前课程，请重新选择课程版本。");
  expect(screen.queryByText("B 的私有编排")).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
});

it("test_mock: chat course selection updates its URL and drops the previous edition", async () => {
  mount(<Chat />, "/chat?course=a&edition=current-a", "/chat");
  await screen.findByRole("option", { name: "课程 B" });
  await userEvent.selectOptions(screen.getByLabelText("问答课程"), "b");
  expect(screen.getByLabelText("课程路由").textContent).toBe("/chat?course=b");
  expect(screen.getByLabelText("问答课程")).toHaveValue("b");
  expect(post).not.toHaveBeenCalled();
});

it("test_mock: opening another course's chat history retains that session without the old edition", async () => {
  mount(<Chat />, "/chat?course=a&edition=current-a", "/chat");
  await userEvent.click(await screen.findByRole("button", { name: /课程 B/ }));
  await screen.findByText("B 课程的历史问题");
  expect(screen.getByLabelText("课程路由")).toHaveTextContent("course=b");
  expect(screen.getByLabelText("课程路由")).toHaveTextContent("session=session-b");
  expect(screen.getByLabelText("课程路由").textContent).not.toContain("current-a");
  expect(screen.getByLabelText("问答课程")).toHaveValue("b");
});
