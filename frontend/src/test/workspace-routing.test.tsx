import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  MemoryRouter,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import App from "../App";
import { readCourseScope, scopedHref, teacherHref } from "../app/navigation";

// test_mock: navigation/identity fixtures only; these do not accept real AI or OJ services.
vi.mock("../api", () => ({
  api: vi.fn(),
  post: vi.fn(),
  token: () => "test_mock",
}));
vi.mock("../pages/Teacher", () => ({
  default: ({ workspace }: { workspace: string }) => {
    const { courseId } = useParams();
    const [draft, setDraft] = useState("");
    return (
      <>
        <h1>教师功能 {workspace}</h1>
        <p>业务课程 {courseId || "全局"}</p>
        <input
          aria-label="课程本地输入"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      </>
    );
  },
}));
vi.mock("../pages/Dashboard", () => ({
  default: () => <h1>真实学习页入口</h1>,
}));
vi.mock("../pages/courses/Courses", () => ({
  default: () => <h1>课程列表入口</h1>,
}));
vi.mock("../pages/courses/CourseHome", () => ({
  default: () => <h1>课程概览 {useParams().courseId}</h1>,
}));
vi.mock("../pages/courses/SectionPage", () => ({
  default: () => <h1>小节 {useParams().courseId}</h1>,
}));
vi.mock("../pages/Practice", () => ({
  default: () => <h1>OJ {useParams().id || "题库"}</h1>,
}));
vi.mock("../pages/Chat", () => ({ default: () => <h1>原聊天入口</h1> }));

function HistoryControls() {
  const location = useLocation(),
    navigate = useNavigate();
  return (
    <>
      <output aria-label="当前路由">
        {location.pathname}
        {location.search}
        {location.hash}
      </output>
      <button onClick={() => navigate(-1)}>历史后退</button>
      <button onClick={() => navigate(1)}>历史前进</button>
    </>
  );
}
function mount(path: string, role = "teacher", preferPublished = false) {
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/auth/me")
      return { id: role, role, display_name: "导航验收" } as never;
    if (url === "/courses" || url === "/teacher/curriculum/courses")
      return [
        { id: "course-a", title: "课程 A" },
        { id: "course-b", title: "课程 B", ...(preferPublished ? { published_id: "edition-b" } : {}) },
      ] as never;
    if (url === "/courses/course-a/structure")
      return { edition_id: "edition-a", number: 1 } as never;
    if (url === "/courses/course-b/structure")
      return { edition_id: "edition-b", number: 2 } as never;
    throw new Error("Unexpected " + url);
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <HistoryControls />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.mocked(api).mockReset();
});
const route = () => screen.getByLabelText("当前路由");

it("test_mock: legacy teacher URL migrates once and preserves course, edition and extra parameters", async () => {
  mount(
    "/teacher?workspace=materials&course=course-a&edition=edition-a&focus=source",
  );
  await screen.findByRole("heading", { name: "教师功能 materials" });
  expect(route()).toHaveTextContent(
    "/teacher/courses/course-a/materials?focus=source&edition=edition-a",
  );
  const nav = within(screen.getByRole("navigation"));
  expect(nav.getByRole("link", { name: "AI课程规划" })).toHaveAttribute(
    "href",
    "/teacher/courses/course-a/curriculum?edition=edition-a",
  );
  expect(nav.getByRole("link", { name: "班级学情" })).toHaveAttribute(
    "href",
    "/teacher/analytics?course=course-a&edition=edition-a",
  );
});

it("test_mock: teacher course switch clears old edition and local inputs; back/forward restores URL scope", async () => {
  mount("/teacher/courses/course-a/materials?edition=edition-a");
  await screen.findByRole("heading", { name: "教师功能 materials" });
  await userEvent.type(screen.getByLabelText("课程本地输入"), "A 的未保存内容");
  await screen.findByRole("option", { name: "课程 B" });
  await userEvent.selectOptions(
    screen.getByLabelText("切换工作区课程"),
    "course-b",
  );
  expect(await screen.findByText("业务课程 course-b")).toBeInTheDocument();
  expect(route()).toHaveTextContent("/teacher/courses/course-b/materials");
  expect(route().textContent).not.toContain("edition-a");
  expect(screen.getByLabelText("课程本地输入")).toHaveValue("");
  await userEvent.click(screen.getByRole("button", { name: "历史后退" }));
  await screen.findByText("业务课程 course-a");
  expect(route()).toHaveTextContent("edition=edition-a");
  await userEvent.click(screen.getByRole("button", { name: "历史前进" }));
  await screen.findByText("业务课程 course-b");
});

it("test_mock: navigation within the same teacher course preserves local planning state", async () => {
  mount("/teacher/courses/course-a/materials?edition=edition-a");
  await screen.findByRole("heading", { name: "教师功能 materials" });
  await userEvent.type(screen.getByLabelText("课程本地输入"), "同课草稿");
  await userEvent.click(within(screen.getByRole("navigation")).getByRole("link", { name: "AI课程规划" }));
  await screen.findByRole("heading", { name: "教师功能 curriculum" });
  expect(screen.getByLabelText("课程本地输入")).toHaveValue("同课草稿");
});

it("test_mock: direct student lesson navigation retains course and edition across main links", async () => {
  mount("/courses/course-a/sections/section-a?edition=edition-a", "student");
  await screen.findByRole("heading", { name: "小节 course-a" });
  const nav = within(screen.getByRole("navigation"));
  expect(nav.getByRole("link", { name: "编程练习" })).toHaveAttribute(
    "href",
    "/practice?course=course-a&edition=edition-a",
  );
  expect(screen.getByRole("link", { name: "本课目录 →" })).toHaveAttribute(
    "href",
    "/courses/course-a/chapters?edition=edition-a",
  );
  await userEvent.click(nav.getByRole("link", { name: "AI学伴" }));
  await screen.findByRole("heading", { name: "原聊天入口" });
  expect(route()).toHaveTextContent("/chat?course=course-a&edition=edition-a");
  await userEvent.click(screen.getByRole("button", { name: "历史后退" }));
  await screen.findByRole("heading", { name: "小节 course-a" });
});

it("test_mock: switching student courses returns to the new overview without an old section or edition", async () => {
  mount("/courses/course-a/sections/section-a?edition=edition-a", "student");
  await screen.findByRole("option", { name: "课程 B" });
  await userEvent.selectOptions(
    screen.getByLabelText("切换工作区课程"),
    "course-b",
  );
  await screen.findByRole("heading", { name: "课程概览 course-b" });
  expect(route().textContent).toBe("/courses/course-b");
  await waitFor(() =>
    expect(screen.getByRole("link", { name: "本课目录 →" })).toHaveAttribute(
      "href",
      "/courses/course-b/chapters?edition=edition-b",
    ),
  );
});

it.each(["teacher", "admin"])(
  "test_mock: %s cannot open a student workbench",
  async (role) => {
    mount("/practice/problem-a?submission=s", role);
    await screen.findByRole("heading", { name: "教师功能 home" });
    expect(
      screen.queryByRole("heading", { name: /OJ/ }),
    ).not.toBeInTheDocument();
  },
);

it("test_mock: student cannot open teacher authoring", async () => {
  mount("/teacher/courses/course-a/curriculum?edition=edition-a", "student");
  await screen.findByRole("heading", { name: "真实学习页入口" });
  expect(document.querySelector(".teacher-workspace")).toBeNull();
});

it.each([
  ["/practice/problem-a?submission=s", "OJ problem-a"],
  ["/practice", "OJ 题库"],
  ["/chat?problem=p&question=while", "原聊天入口"],
  ["/courses", "课程列表入口"],
])(
  "test_mock: existing student entry %s remains directly accessible",
  async (path, heading) => {
    mount(path, "student");
    await screen.findByRole("heading", { name: heading });
    expect(route().textContent).toBe(path);
  },
);

it("test_mock: helpers retain anchors and never carry an edition without a course context", () => {
  expect(scopedHref("/path#item-1", { courseId: "a", editionId: "e" })).toBe(
    "/path?course=a&edition=e#item-1",
  );
  expect(
    readCourseScope("/practice/p", "?from_course=a&from_edition=e"),
  ).toEqual({ courseId: undefined, editionId: undefined });
  expect(teacherHref("materials", { courseId: "a", editionId: "e" })).toBe(
    "/teacher/courses/a/materials?edition=e",
  );
});


it("test_mock: global teacher map opens published content instead of the first empty legacy course", async () => {
  mount("/teacher/graph", "teacher", true);
  await screen.findByRole("heading", { name: "教师功能 graph" });
  await waitFor(() => expect(route()).toHaveTextContent("/teacher/courses/course-b/graph"));
  expect(screen.getByText("业务课程 course-b")).toBeVisible();
});
