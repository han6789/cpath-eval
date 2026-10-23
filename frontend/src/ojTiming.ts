// Invisible, bounded User Timing entries. No source code, inputs, outputs or tokens.
import { api, post } from "./api";
import type { Submission } from "./types";

const receipts = new Map<string, { at: number; started: number }>();
function record(name: string, start: number, detail: Record<string, unknown>) {
  if (typeof performance.measure !== "function") return;
  // Retain the submission start even if a long queue exhausts the polling ring.
  if (
    performance.getEntriesByName(name).length >= (name === "oj.poll" ? 192 : 32)
  )
    performance.clearMeasures(name);
  performance.measure(name, { start, end: performance.now(), detail });
}

export async function submitAssessment(request: {
  problem_id: string;
  code: string;
  language: "c";
}) {
  const started = performance.now();
  const data = await post<Submission>("/submissions", request);
  record("oj.submit", started, {
    submission_id: data.id,
    response_received_epoch_ms: Date.now(),
  });
  return data;
}

export async function pollAssessment(id: string) {
  const started = performance.now();
  const data = await api<Submission>(`/submissions/${id}`);
  const previous = receipts.get(id);
  receipts.set(id, { at: performance.now(), started });
  if (receipts.size > 64) receipts.delete(receipts.keys().next().value!);
  record("oj.poll", started, {
    submission_id: id,
    status: data.status,
    start_interval_ms: previous ? started - previous.started : null,
    response_received_epoch_ms: Date.now(),
  });
  return data;
}

export function recordAssessmentRender(id: string, status: string) {
  const receipt = receipts.get(id);
  if (receipt && !["queued", "judging"].includes(status))
    record("oj.render", receipt.at, {
      submission_id: id,
      status,
      rendered_epoch_ms: Date.now(),
    });
}
