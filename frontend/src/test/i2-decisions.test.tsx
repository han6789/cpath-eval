/** test_mock API; publish/rejection flows are exercised by backend test_curriculum.py and test_i2_contract_decisions.py. */
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api, post, put } from "../api";
import CurriculumManager from "../pages/teacher/CurriculumManager";
import CourseMaterials from "../pages/teacher/CourseMaterials";
import type { CourseEdition, CurriculumNode } from "../curriculumTypes";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), put: vi.fn() }));

const manual = { kind: "manual" as const, locator: "教师核对" };
const node = (id: string, kind: CurriculumNode["kind"], name: string, parent_id: string | null): CurriculumNode => ({
  id,
  kind,
  name,
  description: "",
  parent_id,
  position: 0,
  knowledge_type: "概念",
  is_demo: false,
  source: manual,
});
const base = (row: Partial<CourseEdition>): CourseEdition => ({
  id: "ed",
  course_id: "c",
  number: 1,
  revision: 0,
  status: "draft",
  origin: "teacher",
  current: false,
  reviews: [],
  curriculum: { version: "course-ontology.v1", nodes: [], relations: [], resources: [], extraction: null },
  ...row,
});

function mount(component: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>{component}</QueryClientProvider>
    </MemoryRouter>,
  );
}

function mockEdition(row: CourseEdition) {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === "/teacher/curriculum/courses")
      return [{ id: "c", title: "C 课程", published_id: "pub-1" }] as never;
    if (path === "/teacher/courses/c/editions")
      return [{ id: row.id, number: row.number, status: row.status }] as never;
    if (path === "/teacher/courses/c/resource-catalog") return [] as never;
    if (path === `/teacher/course-editions/${row.id}`) return structuredClone(row) as never;
    throw new Error(`Unexpected test_mock request: ${path}`);
  });
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(put).mockReset();
});

it("rejected editions stay read-only and the new-draft entry starts a fresh review cycle", async () => {
  const rejected = base({
    id: "ed-9",
    number: 3,
    revision: 2,
    status: "rejected",
    origin: "extraction_candidate",
    reviews: [{ reviewer_id: "teacher", approved: false, reason: "先修依据不足，请补充原文依据" }],
    curriculum: {
      version: "course-ontology.v1",
      nodes: [node("kp", "KnowledgePoint", "变量声明", "ch")],
      relations: [],
      resources: [],
      extraction: null,
    },
  });
  mockEdition(rejected);
  mount(<CurriculumManager />);
  await screen.findByRole("option", { name: "第 3 版 · 已驳回" });
  await userEvent.selectOptions(screen.getByLabelText("课程版本与历史"), "ed-9");
  expect(await screen.findByText("第 3 版 · 已驳回", { selector: "span" })).toBeInTheDocument();
  expect(screen.getByText(/已驳回并保持只读：没有原位重开或撤销送审/)).toBeInTheDocument();
  expect(screen.getByText("驳回：先修依据不足，请补充原文依据")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /重开|恢复|撤销送审/ })).not.toBeInTheDocument();

  vi.mocked(post).mockResolvedValueOnce(
    base({ id: "ed-10", number: 4, status: "draft" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "基于当前课程新建草稿重新编排" }),
  );
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/teacher/courses/c/editions", {
      expected_edition_id: "pub-1",
    }),
  );
  expect(await screen.findByText("第 4 版 · 草稿", { selector: "span" })).toBeInTheDocument();
  expect(screen.queryByText(/先修依据不足/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "保存并送审" })).toBeEnabled();
});

it("presents explicit publish steps and never auto-publishes an approved edition", async () => {
  const approved = base({
    id: "ed-11",
    number: 5,
    revision: 3,
    status: "approved",
    curriculum: {
      version: "course-ontology.v1",
      nodes: [node("kp", "KnowledgePoint", "变量声明", null)],
      relations: [],
      resources: [],
      extraction: null,
    },
  });
  mockEdition(approved);
  mount(<CurriculumManager />);
  await screen.findByRole("option", { name: "第 5 版 · 审核通过" });
  await userEvent.selectOptions(screen.getByLabelText("课程版本与历史"), "ed-11");
  expect(await screen.findByText("第 5 版 · 审核通过", { selector: "span" })).toBeInTheDocument();
  expect(screen.getByText(/发布是显式动作/)).toBeInTheDocument();
  expect(screen.getByText(/两层发布/)).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  vi.mocked(post).mockResolvedValueOnce({
    ...approved,
    status: "published",
    current: true,
    revision: 4,
  });
  await userEvent.click(screen.getByRole("button", { name: "发布审核通过的版本" }));
  expect(await screen.findByText(/已写入当前发布指针/)).toBeInTheDocument();
  expect(screen.getByText(/旧版本与学习记录保留/)).toBeInTheDocument();
});

const indexedDoc = {
  id: "doc",
  filename: "讲义.txt",
  course_id: "c",
  status: "indexed",
  published: false,
  knowledge_ids: [],
  chunk_count: 1,
  error: "",
  warnings: [],
  embedding_space: "space",
};

function mockMaterials(structure: unknown) {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === "/materials/courses") return [{ id: "c", title: "C 课程" }] as never;
    if (path === "/teacher/curriculum/courses") return [] as never;
    if (path === "/courses/c/structure") return structure as never;
    if (path === "/teacher/materials?course_id=c") return [indexedDoc] as never;
    throw new Error(`Unexpected test_mock request: ${path}`);
  });
}

it("scopes knowledge options to the course's published structure and shows the two-layer steps", async () => {
  mockMaterials({
    course_id: "c",
    status: "published",
    edition_id: "pub-1",
    number: 1,
    nodes: [node("kp", "KnowledgePoint", "变量声明", "ch"), node("ch", "Chapter", "第一章", "c")],
    relations: [],
    resources: [],
    message: "已发布",
  });
  mount(<CourseMaterials />);
  expect(await screen.findByText(/资料公开步骤（两层发布，均为教师显式操作）/)).toBeInTheDocument();
  expect(screen.getByText(/先在课程编排中以“仅教师”资源绑定完成送审、审核、发布/)).toBeInTheDocument();
  expect(screen.getByText(/把该文档的资源访问范围改为“课程学生”/)).toBeInTheDocument();
  expect(await screen.findByRole("option", { name: /变量声明/ })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: /第一章/ })).not.toBeInTheDocument();
  expect(vi.mocked(api).mock.calls.every(([path]) => path !== "/knowledge")).toBe(true);
  expect(screen.getByRole("button", { name: "发布" })).toBeInTheDocument();
  expect(
    screen.getByText(/学生实际读取原件还需要课程发布版中的/),
  ).toBeInTheDocument();
});

it("keeps associations empty and defers binding when the course has no published edition", async () => {
  mockMaterials({
    course_id: "c",
    status: "legacy_compatibility",
    edition_id: null,
    number: null,
    nodes: [],
    relations: [],
    resources: [],
    message: "尚未发布经审核的课程结构",
  });
  mount(<CourseMaterials />);
  expect(await screen.findByText(/当前课程尚无已发布目录/)).toBeInTheDocument();
  const select = screen.getByLabelText("资料关联知识点") as HTMLSelectElement;
  expect(select.options).toHaveLength(0);
});

it("keeps the upload form and asks the teacher to verify after an uncertain upload", async () => {
  vi.mocked(api).mockImplementation(async (path: string, options?: RequestInit) => {
    if (path === "/materials/courses") return [{ id: "c", title: "C 课程" }] as never;
    if (path === "/teacher/curriculum/courses") return [] as never;
    if (path === "/courses/c/structure")
      return {
        course_id: "c",
        status: "published",
        edition_id: "pub-1",
        number: 1,
        nodes: [node("kp", "KnowledgePoint", "变量声明", "ch")],
        relations: [],
        resources: [],
        message: "已发布",
      } as never;
    if (path === "/teacher/materials?course_id=c") return [] as never;
    if (path === "/teacher/materials" && options?.body instanceof FormData)
      throw Object.assign(new Error("无法连接服务，请检查后端是否已启动。"), { status: 0 });
    throw new Error(`Unexpected test_mock request: ${path}`);
  });
  mount(<CourseMaterials />);
  const user = userEvent.setup();
  await user.upload(
    screen.getByLabelText("课程文件"),
    new File(["test_mock bytes"], "讲义.txt", { type: "text/plain" }),
  );
  fireEvent.submit(screen.getByLabelText("课程文件").closest("form")!);
  expect(await screen.findByText(/结果待确认/)).toBeVisible();
  expect(screen.getByText(/同一课程同一原件重复导入会按内容复用/)).toBeInTheDocument();
  expect((screen.getByLabelText("课程文件") as HTMLInputElement).files).toHaveLength(1);
  expect(put).not.toHaveBeenCalled();
});
