// test_mock: a CAS-enforcing server model, not real learning evidence.
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import { getLearningSummary, putLearningPosition } from "../studentLearning";
import type { CourseLearningSummary, LearningPositionResult, LearningPositionWrite } from "../studentLearningTypes";
import { usePositionSync } from "../pages/courses/usePositionSync";

vi.mock("../studentLearning", () => ({ getLearningSummary: vi.fn(), putLearningPosition: vi.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

let server: CourseLearningSummary;
let requests: LearningPositionWrite[];

function applyWrite(body: LearningPositionWrite): LearningPositionResult {
  if (body.revision !== server.progress_revision) throw new ApiError("stale revision", 409);
  const section = server.sections.find((row) => row.section_id === body.section_id)!;
  section.read_block_ids = [...new Set([...section.read_block_ids, ...body.read_block_ids])];
  server.progress_revision += 1;
  server.last_write_id = body.write_id;
  server.position = {
    section_id: body.section_id, content_revision: body.content_revision, block_id: body.block_id,
    offset_ratio: body.offset_ratio, updated_at: "2026-10-27T10:00:00Z",
  };
  return {
    version: "course-position.v1", course_id: server.course_id, edition_id: server.edition_id!,
    progress_revision: server.progress_revision, last_write_id: body.write_id, position: server.position,
    section: { section_id: body.section_id, content_revision: body.content_revision,
      read_block_ids: [...section.read_block_ids], reading_state: "in_progress" },
  };
}

beforeEach(() => {
  vi.mocked(getLearningSummary).mockReset();
  vi.mocked(putLearningPosition).mockReset();
  requests = [];
  server = {
    version: "course-learning.v1", course_id: "course", status: "published", edition_id: "edition", number: 1,
    progress_revision: 11, last_write_id: "previous-write",
    sections: ["s1", "s2"].map((id) => ({
      section_id: id, content_revision: 2, availability: "available", message: "",
      block_ids: id === "s1" ? ["b1", "b2", "b3"] : ["c1", "c2"],
      read_block_ids: id === "s1" ? ["b1"] : ["c1"], reading_state: "in_progress", previously_read: true,
    })),
    totals: { sections: 2, available_sections: 2, read_sections: 0 },
    position: { section_id: "s1", content_revision: 2, block_id: "b1", offset_ratio: 0.2, updated_at: "2026-10-27T09:00:00Z" },
    resume: { status: "current", source_edition_id: "edition", section_id: "s1", block_id: "b1", offset_ratio: 0.2, href: null },
    knowledge: [], practices: [],
  };
  vi.mocked(getLearningSummary).mockImplementation(async () => structuredClone(server));
  vi.mocked(putLearningPosition).mockImplementation(async (_course, body) => {
    requests.push(structuredClone(body));
    return applyWrite(body);
  });
});

function mount(client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })) {
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(({ sectionId }) => usePositionSync({
    courseId: "course", editionId: "edition", sectionId, contentRevision: 2, enabled: true,
  }), { wrapper, initialProps: { sectionId: "s1" } });
}

it("test_mock: rapid read marks serialize with acknowledged revisions and retain the latest intent", async () => {
  const response = deferred<LearningPositionResult>();
  vi.mocked(putLearningPosition).mockImplementationOnce(async (_course, body) => {
    requests.push(structuredClone(body));
    return response.promise;
  });
  const { result } = mount();
  await waitFor(() => expect(result.current.view.progressRevision).toBe(11));
  act(() => result.current.markRead("b2"));
  act(() => result.current.markRead("b3"));
  expect(requests).toHaveLength(1);
  expect(result.current.view.readBlockIds).toEqual(["b1", "b2", "b3"]);
  await act(async () => response.resolve(applyWrite(requests[0])));
  await waitFor(() => expect(result.current.view.progressRevision).toBe(13));
  expect(requests.map(body => body.revision)).toEqual([11, 12]);
  expect(result.current.view.status).toBe("synced");
  expect(result.current.view.readBlockIds).toEqual(["b1", "b2", "b3"]);
});

it("test_mock: lesson writes invalidate the same identity-scoped summaries used by course pages", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["me"], { id: "reader" });
  client.setQueryData(["course-learning", "reader", "course", null], structuredClone(server));
  client.setQueryData(["course-learning", "other", "course", null], structuredClone(server));
  const { result } = mount(client);
  await waitFor(() => expect(result.current.view.progressRevision).toBe(11));
  act(() => result.current.markRead("b2"));
  await waitFor(() => expect(result.current.view.progressRevision).toBe(12));
  await waitFor(() => expect(client.getQueryState(["course-learning", "reader", "course", null])?.isInvalidated).toBe(true));
  expect(client.getQueryState(["course-learning", "other", "course", null])?.isInvalidated).toBe(false);
});

it("test_mock: failed recovery reads cannot adopt retained cache data as confirmed server state", async () => {
  const { result } = await conflict();
  vi.mocked(getLearningSummary).mockRejectedValue(new Error("test_mock offline"));
  await act(async () => { await result.current.adoptServer(); });
  expect(result.current.view.status).toBe("conflict");
  expect(result.current.view.readBlockIds).toContain("b2");
  expect(result.current.view.reconcileNotice).toBe("读取服务器进度失败，本地勾选仍保留，请重试。");
  await act(async () => { expect(await result.current.reconcile()).toBe("failed"); });
  expect(result.current.view.status).toBe("conflict");
  expect(requests).toHaveLength(1);
});

it("test_mock: leaving and reopening a lesson restores acknowledged reads within the summary cache freshness window", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 60000 } } });
  const first = mount(client);
  await waitFor(() => expect(first.result.current.view.progressRevision).toBe(11));
  act(() => first.result.current.markRead("b2"));
  await waitFor(() => expect(first.result.current.view.progressRevision).toBe(12));
  first.unmount();
  const reopened = mount(client);
  await waitFor(() => expect(reopened.result.current.view.progressRevision).toBe(12));
  expect(reopened.result.current.view.readBlockIds).toEqual(["b1", "b2"]);
  expect(requests).toHaveLength(1);
});

async function conflict() {
  const hook = mount();
  await waitFor(() => expect(hook.result.current.view.progressRevision).toBe(11));
  // Another device commits after this view read revision 11.
  server.progress_revision = 12;
  act(() => hook.result.current.markRead("b2"));
  await waitFor(() => expect(hook.result.current.view.status).toBe("conflict"));
  expect(requests[0].revision).toBe(11);
  return hook;
}

it("recovers 11 -> GET 12 -> PUT 12 -> 13, preserves local block/read marks and consumes the PUT revision", async () => {
  const { result } = await conflict();
  await act(async () => { await result.current.saveMine(); });
  await waitFor(() => expect(result.current.view.status).toBe("synced"));
  expect(requests.map((body) => body.revision)).toEqual([11, 12]);
  expect(requests[1]).toMatchObject({ block_id: "b2", offset_ratio: 0, read_block_ids: ["b1", "b2"] });
  expect(result.current.view.progressRevision).toBe(13);
  expect(result.current.view.readBlockIds).toEqual(["b1", "b2"]);
  expect(result.current.view.serverPosition?.block_id).toBe("b2");
  act(() => result.current.markRead("b3"));
  await waitFor(() => expect(result.current.view.progressRevision).toBe(14));
  expect(requests[2].revision).toBe(13);
});

it("preserves the local cursor offset instead of replacing it with the server cursor", async () => {
  const { result } = mount();
  await waitFor(() => expect(result.current.view.progressRevision).toBe(11));
  server.progress_revision = 12;
  act(() => result.current.saveCursor("b2", 0.625));
  await waitFor(() => expect(result.current.view.status).toBe("conflict"), { timeout: 2500 });
  await act(async () => { await result.current.saveMine(); });
  await waitFor(() => expect(result.current.view.progressRevision).toBe(13));
  expect(requests[1]).toMatchObject({ revision: 12, block_id: "b2", offset_ratio: 0.625 });
});

it("does not PUT cached revision data when recovery GET fails and preserves local marks", async () => {
  const { result } = await conflict();
  vi.mocked(getLearningSummary).mockRejectedValueOnce(new ApiError("read failed", 503));
  await act(async () => { await result.current.saveMine(); });
  expect(requests).toHaveLength(1);
  expect(result.current.view.status).toBe("conflict");
  expect(result.current.view.readBlockIds).toEqual(["b1", "b2"]);
  expect(result.current.view.reconcileNotice).toMatch(/读取.*失败/);
  await act(async () => { await result.current.saveMine(); });
  await waitFor(() => expect(result.current.view.progressRevision).toBe(13));
  expect(requests[1].block_id).toBe("b2");
});

it("keeps local intent after another conflict and waits for another explicit recovery", async () => {
  const { result } = await conflict();
  vi.mocked(putLearningPosition).mockImplementationOnce(async (_course, body) => {
    requests.push(structuredClone(body));
    server.progress_revision = 13;
    return applyWrite(body);
  });
  await act(async () => { await result.current.saveMine(); });
  await waitFor(() => expect(result.current.view.status).toBe("conflict"));
  expect(requests.map((body) => body.revision)).toEqual([11, 12]);
  expect(result.current.view.readBlockIds).toEqual(["b1", "b2"]);
  await act(async () => { await result.current.saveMine(); });
  await waitFor(() => expect(result.current.view.progressRevision).toBe(14));
  expect(requests[2]).toMatchObject({ revision: 13, block_id: "b2", read_block_ids: ["b1", "b2"] });
});

it("does not replay an old section after its recovery GET finishes late", async () => {
  const { result, rerender } = await conflict();
  const late = deferred<CourseLearningSummary>();
  vi.mocked(getLearningSummary).mockReturnValueOnce(late.promise);
  let recovering!: Promise<void>;
  act(() => { recovering = result.current.saveMine(); });
  rerender({ sectionId: "s2" });
  await act(async () => { late.resolve(structuredClone(server)); await recovering; });
  expect(requests).toHaveLength(1);
  expect(result.current.view.readBlockIds).toEqual(["c1"]);
  expect(result.current.view.status).not.toBe("conflict");
});

it("ignores an old section's late recovery PUT response", async () => {
  const { result, rerender } = await conflict();
  const late = deferred<LearningPositionResult>();
  vi.mocked(putLearningPosition).mockImplementationOnce((_course, body) => {
    requests.push(structuredClone(body));
    return late.promise;
  });
  await act(async () => { await result.current.saveMine(); });
  await waitFor(() => expect(requests).toHaveLength(2));
  const response = applyWrite(requests[1]);
  rerender({ sectionId: "s2" });
  await act(async () => { late.resolve(response); });
  expect(result.current.view.readBlockIds).toEqual(["c1"]);
  expect(result.current.view.progressRevision).toBe(12);
  expect(result.current.view.status).not.toBe("conflict");
});
