import { testMockCatalog } from "./catalogFixture";
/** test_mock API; SQL publication/permissions are exercised by test_curriculum.py. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import CurriculumManager from "../pages/teacher/CurriculumManager";
import CourseStructure from "../CourseStructure";
import { api, post, put } from "../api";
import type { CourseEdition } from "../curriculumTypes";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock("../CourseSources", () => ({ downloadMaterial: vi.fn() }));

const src = { kind: "manual" as const, locator: "教师核对" };
const original: CourseEdition = {
  id: "edition-1",
  course_id: "c",
  number: 1,
  revision: 0,
  status: "draft",
  origin: "teacher",
  current: false,
  reviews: [],
  curriculum: {
    version: "course-ontology.v1",
    nodes: [
      {
        id: "chapter",
        kind: "Chapter",
        parent_id: "c",
        name: "基础章",
        description: "",
        position: 0,
        knowledge_type: "概念",
        is_demo: false,
        source: src,
      },
      {
        id: "section",
        kind: "Section",
        parent_id: "chapter",
        name: "输入输出节",
        description: "",
        position: 0,
        knowledge_type: "概念",
        is_demo: false,
        source: src,
      },
      {
        id: "k",
        kind: "KnowledgePoint",
        parent_id: "section",
        name: "整数输入",
        description: "真实知识",
        position: 0,
        knowledge_type: "概念",
        is_demo: false,
        source: src,
      },
    ],
    relations: [],
    resources: [
      {
        kind: "problem",
        target_id: "p",
        knowledge_ids: ["k"],
        visibility: "student",
        source: src,
      },
    ],
  },
};

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(put).mockReset();
});

function mount(component: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={client}>{component}</QueryClientProvider>
    </MemoryRouter>,
  );
  return { ...view, client };
}

function teacherApi(initial = original) {
  let row = structuredClone(initial);
  vi.mocked(api).mockImplementation(async (path) => {
    const catalogPage = testMockCatalog(path, original.curriculum.nodes);
    if (catalogPage) return catalogPage as never;
    if (path === "/teacher/curriculum/courses")
      return [
        { id: "c", title: "C 课程", published_id: row.current ? row.id : null },
      ] as never;
    if (path === "/teacher/courses/c/editions")
      return [{ id: row.id, number: row.number, status: row.status }] as never;
    if (path === "/teacher/courses/c/resource-catalog")
      return [
        { kind: "problem", id: "p", title: "整数练习", knowledge_ids: ["k"] },
      ] as never;
    if (path === "/teacher/course-editions/edition-1")
      return structuredClone(row) as never;
    throw new Error(`Unexpected test_mock request: ${path}`);
  });
  vi.mocked(put).mockImplementation(async (_path, payload) => {
    row = {
      ...row,
      revision: row.revision + 1,
      curriculum: (payload as { curriculum: CourseEdition["curriculum"] })
        .curriculum,
    };
    return structuredClone(row) as never;
  });
  vi.mocked(post).mockImplementation(async (path, payload) => {
    if (path.endsWith("/submit"))
      row = { ...row, status: "in_review", revision: row.revision + 1 };
    else if (path.endsWith("/review"))
      row = {
        ...row,
        status: "approved",
        revision: row.revision + 1,
        reviews: [
          { approved: true, reviewer_id: "test_mock", reason: (payload as { reason: string }).reason },
        ],
      };
    else if (path.endsWith("/publish"))
      row = {
        ...row,
        status: "published",
        revision: row.revision + 1,
        current: true,
      };
    return structuredClone(row) as never;
  });
  return () => row;
}

it("test_mock: changing document access preserves candidate knowledge mappings and provenance until explicit save", async () => {
  const initial = structuredClone(original);
  initial.curriculum.resources = [{ kind: "document", target_id: "doc", knowledge_ids: ["k"],
    visibility: "teacher", source: { kind: "document", reference_id: "doc", revision: "hash", locator: "第1页" } }];
  const current = teacherApi(initial);
  mount(<CurriculumManager studio initialCourseId="c" initialEditionId="edition-1" initialWorkspace="resources" />);
  await userEvent.selectOptions(await screen.findByRole("combobox", { name: "资源访问范围 doc" }), "student");
  expect(put).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(current().curriculum.resources[0]).toEqual({ ...initial.curriculum.resources[0], visibility: "student" }));
  expect(post).not.toHaveBeenCalled();
});

it("requires separate teacher save, review and publish actions and retains node IDs", async () => {
  const current = teacherApi();
  mount(<CurriculumManager />);
  await userEvent.click(
    await screen.findByRole("button", { name: "基于当前课程新建草稿" }),
  );
  await screen.findByText("第 1 版 · 草稿", { selector: "span" });
  await userEvent.click(await screen.findByRole("button", { name: /^选择知识点/ }));
  await userEvent.clear(screen.getByLabelText("课程节点名称"));
  await userEvent.type(
    screen.getByLabelText("课程节点名称"),
    "输入与格式说明符",
  );
  await userEvent.click(screen.getByRole("button", { name: "更新草稿节点" }));
  expect(put).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "保存并送审" }));
  await screen.findByText("第 1 版 · 待审核", { selector: "span" });
  expect(current().curriculum.nodes.find((n) => n.id === "k")?.name).toBe(
    "输入与格式说明符",
  );
  expect(screen.getByRole("button", { name: "确认审核通过" })).toBeDisabled();
  expect(
    vi.mocked(post).mock.calls.some(([path]) => path.endsWith("/publish")),
  ).toBe(false);
  await userEvent.type(
    screen.getByLabelText("课程审核意见"),
    "核对来源、知识归属和真实题目",
  );
  await userEvent.click(screen.getByRole("button", { name: "确认审核通过" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "发布审核通过的版本" }),
  );
  await screen.findByText("第 1 版 · 已发布 · 当前有效");
  expect(screen.getByLabelText("课程节点名称")).toBeDisabled();
  expect(current().current).toBe(true);
});

it("test_mock: published knowledge remains searchable for inspection while its fields are read-only", async () => {
  teacherApi();
  const originalRead = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path, options) => path === "/teacher/course-editions/edition-1"
    ? { ...structuredClone(original), status: "published", current: true } as never
    : originalRead(path, options));
  mount(<CurriculumManager initialEditionId="edition-1" initialCourseId="c" />);
  await userEvent.click(await screen.findByRole("button", { name: /^选择知识点/ }));
  expect(screen.getByLabelText("课程节点名称")).toHaveValue(original.curriculum.nodes.find(n => n.id === "k")!.name);
  expect(screen.getByLabelText("课程节点名称")).toBeDisabled();
});

it("shows version conflicts without claiming publication", async () => {
  teacherApi();
  mount(<CurriculumManager />);
  await userEvent.click(
    await screen.findByRole("button", { name: "基于当前课程新建草稿" }),
  );
  await screen.findByText("第 1 版 · 草稿", { selector: "span" });
  vi.mocked(put).mockRejectedValueOnce(new Error("草稿版本已变化，请刷新"));
  await userEvent.click(screen.getByRole("button", { name: "保存并送审" }));
  expect(await screen.findByText("草稿版本已变化，请刷新")).toBeVisible();
  expect(
    vi.mocked(post).mock.calls.some(([path]) => path.endsWith("/submit")),
  ).toBe(false);
});

it("keeps local edits on an unknown save and reads server state without replaying submit", async () => {
  teacherApi();
  mount(<CurriculumManager />);
  await userEvent.click(await screen.findByRole("button", { name: "基于当前课程新建草稿" }));
  await screen.findByText("第 1 版 · 草稿", { selector: "span" });
  await userEvent.click(await screen.findByRole("button", { name: /^选择知识点/ }));
  await userEvent.clear(screen.getByLabelText("课程节点名称"));
  await userEvent.type(screen.getByLabelText("课程节点名称"), "本地未确认内容");
  await userEvent.click(screen.getByRole("button", { name: "更新草稿节点" }));
  await userEvent.click(await screen.findByRole("button", { name: /^选择知识点/ }));
  vi.mocked(put).mockRejectedValueOnce(Object.assign(new Error("test_mock lost response"), { status: 0 }));
  await userEvent.click(screen.getByRole("button", { name: "保存并送审" }));
  expect(await screen.findByText(/结果待确认/)).toBeVisible();
  expect(screen.getByRole("button", { name: "保存并送审" })).toBeDisabled();
  expect(screen.getByLabelText("课程节点名称")).toHaveValue("本地未确认内容");
  await userEvent.click(screen.getByRole("button", { name: "核对服务器版本" }));
  expect(await screen.findByText(/服务器第 1 版 · 草稿 · 修订号 0/)).toBeInTheDocument();
  expect(screen.getByLabelText("课程节点名称")).toHaveValue("本地未确认内容");
  expect(vi.mocked(post).mock.calls.some(([path]) => path.endsWith("/submit"))).toBe(false);
  expect(put).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "保留本地输入，结束核对" }));
  expect(screen.getByRole("button", { name: "保存并送审" })).toBeEnabled();
  expect(screen.getByLabelText("课程节点名称")).toHaveValue("本地未确认内容");
});

it("reconciles an unknown publish only after an explicit read and adoption", async () => {
  teacherApi();
  const row = { ...structuredClone(original), status: "approved" as const, revision: 3 };
  const read = vi.mocked(api).getMockImplementation()!;
  let published = false;
  vi.mocked(api).mockImplementation(async (path, options) => path === "/teacher/course-editions/edition-1"
    ? { ...row, status: published ? "published" : "approved", revision: published ? 4 : 3, current: published } as never
    : read(path, options));
  mount(<CurriculumManager initialEditionId="edition-1" initialCourseId="c" />);
  await screen.findByRole("button", { name: "发布审核通过的版本" });
  vi.mocked(post).mockImplementationOnce(async () => {
    published = true;
    throw Object.assign(new Error("test_mock gateway timeout"), { status: 504 });
  });
  await userEvent.click(screen.getByRole("button", { name: "发布审核通过的版本" }));
  expect(await screen.findByText(/结果待确认/)).toBeVisible();
  expect(screen.queryByText(/已写入当前发布指针/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "核对服务器版本" }));
  expect(await screen.findByText(/服务器第 1 版 · 已发布 · 修订号 4/)).toBeInTheDocument();
  expect(post).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "采用服务器版本（替换本地草稿）" }));
  expect(await screen.findByText(/已写入当前发布指针/)).toBeInTheDocument();
  expect(post).toHaveBeenCalledTimes(1);
});

it("reads the published hierarchy and real resources again after refresh", async () => {
  let number = 1;
  vi.mocked(api).mockImplementation(async (path) => {
    const catalogPage = testMockCatalog(path, original.curriculum.nodes);
    if (catalogPage) return catalogPage as never;
    if (path === "/courses") return [{ id: "c", title: "C 课程" }] as never;
    if (path === "/courses/c/structure")
      return {
        course_id: "c",
        edition_id: `edition-${number}`,
        number,
        status: "published",
        nodes: original.curriculum.nodes,
        message: "已发布",
        resources: [
          {
            ...original.curriculum.resources[0],
            title: "真实整数题",
            available: true,
          },
        ],
      } as never;
    throw new Error(path);
  });
  const view = mount(<CourseStructure />);
  expect(await screen.findByText("基础章")).toBeVisible();
  expect(screen.getByText("输入输出节")).toBeVisible();
  expect(screen.getByRole("link", { name: "真实整数题 →" })).toHaveAttribute(
    "href",
    "/practice/p",
  );
  number = 2;
  await view.client.invalidateQueries({ queryKey: ["course-structure"] });
  await waitFor(() => expect(screen.getByText(/课程第 2 版/)).toBeVisible());
  expect(post).not.toHaveBeenCalled();
});

it("explains the legacy gap without pretending the course has been reviewed", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/courses"
      ? ([{ id: "c", title: "C 课程" }] as never)
      : ({
          course_id: "c",
          number: null,
          edition_id: null,
          status: "legacy_compatibility",
          nodes: [],
          resources: [],
          message: "尚未发布经审核的课程结构",
        } as never),
  );
  mount(<CourseStructure />);
  expect(await screen.findByText("尚未发布经审核的课程结构")).toBeVisible();
  expect(screen.queryByText("可用课程资源")).not.toBeInTheDocument();
});
