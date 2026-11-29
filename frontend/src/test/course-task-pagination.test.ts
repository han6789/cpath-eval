/** test_mock: complete course catalogs and server-aggregated current-revision facts. */
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import { listAllCourseQuestions } from "../questions";
import { getAllCourseProblems, getCourseObjectiveProgress } from "../studentLearning";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn() }));
beforeEach(() => { vi.mocked(api).mockReset(); });

it("test_mock: reads objective questions beyond the first 100 with the same edition and signal", async () => {
  const signal = new AbortController().signal;
  vi.mocked(api).mockImplementation(async path => {
    const query = new URLSearchParams(path.split("?")[1]);
    const page = Number(query.get("page"));
    return { items: page === 1 ? Array.from({ length: 100 }, (_, i) => ({ id: `q${i}` })) : [{ id: "q100" }], total: 101, page, page_size: 100 } as never;
  });
  const result = await listAllCourseQuestions("c1", "ed-1", { signal });
  expect(result.items).toHaveLength(101);
  expect(result.items[100].id).toBe("q100");
  expect(api).toHaveBeenCalledTimes(2);
  for (const [path, options] of vi.mocked(api).mock.calls) {
    expect(path).toContain("expected_edition_id=ed-1");
    expect(options?.signal).toBe(signal);
  }
});

it("test_mock: reads programming facts past the first page, preserving accepted state", async () => {
  vi.mocked(api).mockImplementation(async path => {
    const page = Number(new URLSearchParams(path.split("?")[1]).get("page"));
    return { items: page === 1 ? Array.from({ length: 100 }, (_, i) => ({ id: `p${i}` })) : [{ id: "p100", has_accepted: true }], total: 101, page, page_size: 100, scope: { course_id: "c1", edition_id: "ed-1", edition_revision: 1 } } as never;
  });
  const result = await getAllCourseProblems("c1", "ed-1");
  expect(result.items).toHaveLength(101);
  expect(result.items[100]).toMatchObject({ id: "p100", has_accepted: true });
});

it("test_mock: a failed later page never resolves as a complete partial catalog", async () => {
  vi.mocked(api).mockResolvedValueOnce({ items: [{ id: "q1" }], total: 2, page: 1, page_size: 1 } as never)
    .mockRejectedValueOnce(new Error("test_mock second page unavailable"));
  await expect(listAllCourseQuestions("c1", "ed-1")).rejects.toThrow("test_mock second page unavailable");
});

it("test_mock: changed or repeated pages fail instead of silently omitting questions", async () => {
  vi.mocked(api).mockResolvedValueOnce({ items: [{ id: "q1" }], total: 2, page: 1, page_size: 1 } as never)
    .mockResolvedValueOnce({ items: [{ id: "q1" }], total: 2, page: 2, page_size: 1 } as never);
  await expect(listAllCourseQuestions("c1", "ed-1")).rejects.toThrow(/分页不完整/);
});

it("test_mock: objective progress uses the scoped aggregate endpoint rather than a recent report", async () => {
  const data = { version: "course-objective-progress.v1", course_id: "c1", edition_id: "ed-1", items: [
    { question_id: "q1", question_revision: 3, attempt_count: 150, ever_correct: true, last_attempt_at: "2026-11-27T00:00:00Z" },
  ] };
  vi.mocked(api).mockResolvedValue(data as never);
  expect(await getCourseObjectiveProgress("c1", "ed-1")).toEqual(data);
  expect(api).toHaveBeenCalledWith("/courses/c1/objective-progress?expected_edition_id=ed-1", { signal: undefined });
});
