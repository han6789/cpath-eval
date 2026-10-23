import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, post } from "../api";
import {
  pollAssessment,
  recordAssessmentRender,
  submitAssessment,
} from "../ojTiming";
import type { Submission } from "../types";

vi.mock("../api", () => ({ api: vi.fn(), post: vi.fn() }));
let entries: {
  name: string;
  start: number;
  end: number;
  detail: Record<string, unknown>;
}[];
beforeEach(() => {
  entries = [];
  vi.stubGlobal("performance", {
    now: () => Date.now(),
    measure: (
      name: string,
      options: { start: number; end: number; detail: Record<string, unknown> },
    ) => entries.push({ name, ...options }),
    getEntriesByName: (name: string) => entries.filter((e) => e.name === name),
    clearMeasures: (name: string) => {
      entries = entries.filter((e) => e.name !== name);
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it("records submission, polling interval and terminal DOM commit without code or output", async () => {
  const data = {
    id: "timing-id",
    status: "accepted",
    code: "PRIVATE_CODE",
    tests: [{ stdout: "PRIVATE_OUTPUT" }],
  } as Submission;
  vi.mocked(api).mockResolvedValue(data);
  vi.mocked(post).mockResolvedValue(data);
  await submitAssessment({
    problem_id: "p",
    code: "PRIVATE_CODE",
    language: "c",
  });
  await pollAssessment(data.id);
  await pollAssessment(data.id);
  recordAssessmentRender(data.id, data.status);
  expect(entries.map((e) => e.name)).toEqual([
    "oj.submit",
    "oj.poll",
    "oj.poll",
    "oj.render",
  ]);
  expect(entries[2].detail.start_interval_ms).toBeGreaterThanOrEqual(0);
  expect(entries[3].detail.rendered_epoch_ms).toBeTypeOf("number");
  expect(JSON.stringify(entries)).not.toMatch(/PRIVATE_CODE|PRIVATE_OUTPUT/);
  recordAssessmentRender(data.id, "judging");
  expect(entries).toHaveLength(4);
});

it("bounds long polling without losing the submission start", async () => {
  vi.mocked(post).mockResolvedValue({
    id: "long-job",
    status: "queued",
  } as Submission);
  await submitAssessment({ problem_id: "p", code: "test_mock", language: "c" });
  vi.mocked(api).mockResolvedValue({
    id: "long-job",
    status: "queued",
  } as Submission);
  for (let i = 0; i < 300; i++) await pollAssessment("long-job");
  expect(entries.length).toBeLessThanOrEqual(256);
  expect(entries.some((entry) => entry.name === "oj.submit")).toBe(true);
});
