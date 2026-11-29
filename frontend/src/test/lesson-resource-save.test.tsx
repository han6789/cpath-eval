/** test_mock: editor integration over safe resource DTOs, no services or execution. */
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import LessonContentEditor from "../pages/teacher/LessonContentEditor";
import { api, post, put } from "../api";
import { readLessons, type Lesson, type LessonResourceRef, type LessonWriteContent } from "../lessonTypes";
import type { CourseEdition } from "../curriculumTypes";
import type { LessonResourceOption } from "../lessonResourceTypes";
import { localLessonKey } from "../lessonWorkingDraftTypes";
import { workingEnvelope } from "./lessonWorkingDraftFixture";
import { AUTOSAVE_DELAY } from "../pages/teacher/useDraftAutosave";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn(), put: vi.fn() }));
const initial = (): CourseEdition => {
  const base = { description: "test_mock", position: 0, knowledge_type: "概念" as const, is_demo: true, source: { kind: "manual" as const, locator: "test_mock" } };
  const lesson: Lesson = { version: "lesson-content.v1", section_id: "test_mock_s", content_revision: 2,
    active_generation_id: null, title: "test_mock 正文", knowledge_ids: ["test_mock_k"], relation_refs: [], citations: [],
    blocks: [{ id: "test_mock_b", type: "explanation", body: { text: "test_mock 原讲解", origin: "teacher", citation_ids: [], note: "" } }],
    resource_links: [{ kind: "problem", target_id: "test_mock_bound" }], resource_gaps: [], generations: [], last_edit: null };
  return { id: "test_mock_v", course_id: "test_mock_c", number: 2, revision: 3, status: "draft", origin: "teacher", current: false, base_id: "test_mock_base", reviews: [],
    curriculum: { version: "course-ontology.v2", nodes: [
      { ...base, id: "test_mock_ch", kind: "Chapter", parent_id: "test_mock_c", name: "test_mock 章" },
      { ...base, id: "test_mock_s", kind: "Section", parent_id: "test_mock_ch", name: "test_mock 节" },
      { ...base, id: "test_mock_k", kind: "KnowledgePoint", parent_id: "test_mock_s", name: "test_mock 知识" },
    ], relations: [], resources: [{ kind: "problem", target_id: "test_mock_bound", knowledge_ids: ["test_mock_k"], visibility: "student", source: base.source }], lessons: [lesson] } };
};
const kinds = ["problem", "document", "project", "card"] as const;
const refs: LessonResourceRef[] = kinds.map(kind => ({ kind, target_id: `test_mock_${kind}` }));
const options: LessonResourceOption[] = refs.map(ref => ({ kind: ref.kind, id: ref.target_id, title: ref.target_id,
  knowledge_ids: ["test_mock_k"], revision: "test_mock_revision", is_demo: true, source_type: "test_mock_fixture", description_excerpt: "test_mock 摘要",
  binding_visibility: null, in_lesson: false, selectable: true, blocked_reasons: [], authoring_verification: ref.kind === "problem" ? "legacy_unverified" : null }));
const onWrite = vi.fn(async (_stage: string, run: () => Promise<CourseEdition>) => run());
const testScope = { author_id: "test_mock_teacher", course_id: "test_mock_c", edition_id: "test_mock_v", section_id: "test_mock_s" };
const authoringDraftKey = (_course: string, _edition: string, _section: string) => localLessonKey(testScope);
function setup() {
  let row = initial();
  vi.mocked(api).mockImplementation(async path => {
    if (path.endsWith("/lesson-working-draft")) return workingEnvelope(null, 0, testScope) as never;
    if (path.startsWith("/teacher/materials?")) return [] as never;
    if (path.includes("/resource-options")) {
      const url = new URL(path, "http://test_mock.local"), revision = Number(url.searchParams.get("expected_revision"));
      const scope = { course_id: row.course_id, edition_id: row.id, section_id: "test_mock_s", edition_revision: revision, knowledge_ids: ["test_mock_k"] };
      const detail = url.pathname.match(/resource-options\/(problem|document|project|card)\/([^/]+)$/);
      if (detail) return { scope, item: { ...options.find(item => item.id === detail[2]), preview: { sections: [{ label: "公开说明", text: "test_mock 安全预览" }], truncated: false, notices: [] } } } as never;
      return { items: options, total: options.length, page: 1, page_size: 20, scope } as never;
    }
    throw new Error(`Unexpected test_mock API: ${path}`);
  });
  vi.mocked(put).mockImplementation(async (_path, body) => {
    const payload = body as { revision: number; content_revision: number; content: LessonWriteContent; add_resources?: LessonResourceRef[] };
    expect(payload.revision).toBe(row.revision);
    expect(payload.content_revision).toBe(readLessons(row.curriculum)[0].content_revision);
    row = { ...row, revision: row.revision + 1, curriculum: { ...row.curriculum, version: "course-ontology.v2",
      resources: [...row.curriculum.resources, ...(payload.add_resources ?? []).map(ref => ({ ...ref, knowledge_ids: ["test_mock_k"], visibility: "student" as const, source: { kind: "manual" as const, locator: "test_mock" } }))],
      lessons: [{ ...readLessons(row.curriculum)[0], ...payload.content, blocks: payload.content.blocks as Lesson["blocks"], content_revision: payload.content_revision + 1 }] } };
    return structuredClone(row) as never;
  });
  return { current: () => row };
}
function Harness() {
  const [row, setRow] = useState(initial);
  return <LessonContentEditor edition={row} curriculum={row.curriculum} section={row.curriculum.nodes[1]} catalog={[]}
    editable busy={false} onEdition={setRow} onWrite={onWrite} studio />;
}
const mount = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(["me"], { id: testScope.author_id });
  return render(<MemoryRouter><QueryClientProvider client={client}><Harness /></QueryClientProvider></MemoryRouter>);
};
beforeEach(() => { vi.resetAllMocks(); sessionStorage.clear(); onWrite.mockImplementation(async (_stage, run) => run()); });
afterEach(() => vi.useRealTimers());
async function openPicker() {
  fireEvent.click(screen.getByRole("button", { name: "添加练习或资料" }));
  return screen.findByRole("list", { name: "课程资源搜索结果" });
}

it("test_mock: open and preview are read-only; one save adds four unbound kinds and preserves the existing binding", async () => {
  const state = setup(); mount();
  const results = await openPicker();
  fireEvent.click(within(results).getByRole("button", { name: "预览编程练习：test_mock_problem" }));
  await screen.findByText("test_mock 安全预览");
  expect(put).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
  for (const name of ["编程练习：test_mock_problem", "教学资料：test_mock_document", "项目任务：test_mock_project", "学习卡片：test_mock_card"]) {
    fireEvent.click(within(results).getByRole("button", { name: `关联${name}` }));
  }
  fireEvent.click(screen.getByRole("button", { name: "正文内容块" }));
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock 保留正文输入" } });
  fireEvent.click(screen.getByRole("button", { name: "保存本节正文" }));
  await screen.findByRole("button", { name: "编辑小节正文" });
  expect(put).toHaveBeenCalledOnce(); expect(post).not.toHaveBeenCalled();
  expect(vi.mocked(put).mock.calls[0]).toEqual(["/teacher/course-editions/test_mock_v/sections/test_mock_s/lesson", expect.objectContaining({ revision: 3, content_revision: 2, add_resources: refs })]);
  expect(readLessons(state.current().curriculum)[0].resource_links).toHaveLength(5);
  expect(readLessons(state.current().curriculum)[0].blocks[0]).toMatchObject({ body: { text: "test_mock 保留正文输入" } });
  expect(state.current().curriculum.resources).toHaveLength(5);
  fireEvent.click(screen.getByRole("button", { name: "编辑小节正文" }));
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock 再次编辑" } });
  fireEvent.click(screen.getByRole("button", { name: "保存本节正文" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
  expect(vi.mocked(put).mock.calls[1][1]).not.toHaveProperty("add_resources");
});

it("test_mock: opening resource tools retains typed body; a CAS failure retains selected refs and recovery baseline without retries", async () => {
  setup(); const view = mount();
  fireEvent.click(screen.getByRole("button", { name: "编辑小节正文" }));
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock 冲突前正文" } });
  const results = await openPicker();
  fireEvent.click(within(results).getByRole("button", { name: "关联学习卡片：test_mock_card" }));
  vi.mocked(put).mockRejectedValue(Object.assign(new Error("test_mock version conflict"), { status: 409 }));
  fireEvent.click(screen.getByRole("button", { name: "保存本节正文" }));
  await waitFor(() => expect(screen.getByText(/保存结果待核对/)).toBeInTheDocument());
  expect(within(screen.getByRole("region", { name: "本节已选资源" })).getByText("test_mock_card")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "正文内容块" }));
  expect(screen.getByLabelText("讲解文本")).toHaveValue("test_mock 冲突前正文");
  vi.useFakeTimers(); await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 3));
  expect(put).toHaveBeenCalledOnce(); expect(post).not.toHaveBeenCalled();
  const stored = JSON.parse(sessionStorage.getItem(authoringDraftKey("test_mock_c", "test_mock_v", "test_mock_s"))!);
  expect(stored.draftVersion).toEqual({ edition: 3, content: 2 });
  expect(stored.draft.resource_links).toContainEqual(refs[3]);
  vi.useRealTimers(); view.unmount(); mount();
  fireEvent.click(screen.getByRole("button", { name: "恢复本地正文" }));
  expect(screen.getByLabelText("讲解文本")).toHaveValue("test_mock 冲突前正文");
  await openPicker();
  expect(within(screen.getByRole("region", { name: "本节已选资源" })).getByText("test_mock_card")).toBeInTheDocument();
});

it("test_mock: input during an atomic autosave keeps the selected ref and the next save uses updated revisions without adding twice", async () => {
  const state = setup(), original = vi.mocked(put).getMockImplementation()!;
  let finish = () => {};
  vi.mocked(put).mockImplementationOnce(async (path, payload) => {
    await new Promise<void>(resolve => { finish = resolve; });
    return original(path, payload);
  });
  mount(); const results = await openPicker();
  vi.useFakeTimers();
  fireEvent.click(within(results).getByRole("button", { name: "关联学习卡片：test_mock_card" }));
  fireEvent.click(screen.getByRole("button", { name: "正文内容块" }));
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock 请求内正文" } });
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY));
  expect(put).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByLabelText("讲解文本"), { target: { value: "test_mock 请求后继续输入" } });
  await act(async () => { finish(); await vi.advanceTimersByTimeAsync(20); });
  expect(screen.getByLabelText("讲解文本")).toHaveValue("test_mock 请求后继续输入");
  expect(JSON.parse(sessionStorage.getItem(authoringDraftKey("test_mock_c", "test_mock_v", "test_mock_s"))!).draftVersion).toEqual({ edition: 4, content: 3 });
  await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY + 100));
  expect(put).toHaveBeenCalledTimes(2);
  expect(vi.mocked(put).mock.calls[0][1]).toMatchObject({ add_resources: [refs[3]] });
  expect(vi.mocked(put).mock.calls[1][1]).toMatchObject({ revision: 4, content_revision: 3, content: { resource_links: [expect.objectContaining({ target_id: "test_mock_bound" }), refs[3]] } });
  expect(vi.mocked(put).mock.calls[1][1]).not.toHaveProperty("add_resources");
  expect(state.current().curriculum.resources).toHaveLength(2);
  expect(readLessons(state.current().curriculum)[0].blocks[0]).toMatchObject({ body: { text: "test_mock 请求后继续输入" } });
});
