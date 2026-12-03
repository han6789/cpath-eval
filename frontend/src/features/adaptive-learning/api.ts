import { useSyncExternalStore } from "react";
import { replaceEqualDeep, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, put } from "../../api";
import type { User } from "../../types";

export type LearningMode = "checkpoint" | "spiral";
export type LearningLevel = "support" | "standard" | "challenge";
export type LearnerAbility = {
  model: string; state: "unobserved" | "review_due" | "developing" | "consolidating";
  estimate: number | null; interval: [number, number] | null; confidence: "limited" | "moderate";
  effective_evidence: number; independent_observations: number; distinct_items: number;
  formats: string[]; max_difficulty: number | null; last_evidence_at: string | null;
  review_due_at: string | null; review_due: boolean; note: string; schedule_reason?: string;
  last_activity_at?: string | null; historical_distinct_items?: number;
  evidence_window?: "recent" | "historical_only" | "none";
};
export type LearningAction = {
  kind: "practice" | "review" | "read" | "content_issue" | "advance" | "complete";
  unit_id: string | null; title: string; href: string | null; reason: string; task_id?: string | null;
};
export type AdaptiveTask = {
  id: string; kind: "objective" | "programming"; title: string; difficulty: number;
  href: string; status: "unattempted" | "retry" | "passed";
  latest_status: "unattempted" | "retry" | "passed"; recommended: boolean;
  predicted_success?: number; selection_reason?: string; information?: number; round_passed?: boolean;
  question_kind?: string;
  latest_outcome?: string | null;
  latest_check_status?: "unattempted" | "retry" | "passed";
};
export type EvidenceReference = { kind: string; id: string; task_id: string; at: string };
export type LearningFollowUp = {
  state: "none" | "needs_correction" | "awaiting_independent_check" | "independently_checked";
  reason: string; trigger: EvidenceReference | null; corrected_at: string | null;
  resolved_by: EvidenceReference | null;
};
export type PrerequisiteRemediation = {
  version: "prerequisite-remediation.v1"; trigger: EvidenceReference; reason: string;
  candidates: { knowledge_id: string; title: string; depth: number; path: string[];
    relation_reasons: string[];
    evidence_state: "needs_correction" | "awaiting_independent_check" | "execution_support" | "recent_success" | "observed" | "historical_only" | "unobserved";
    reason: string; href: string | null; check: { title: string; href: string } | null;
    status: AdaptiveUnit["status"] }[];
  common_patterns: { id: string; title: string; reason: string; observed: false }[];
  truncated: boolean; limits: { max_depth: number; max_candidates: number };
};
export type AdaptiveUnit = {
  id: string; title: string; section_id: string | null; href: string | null;
  status: "completed" | "current" | "available" | "locked" | "needs_content";
  reason: string; prerequisite_ids: string[]; reading_complete: boolean;
  required_checks: number; passed_checks: number;
  evidence: { attempts: number; correct: number; accepted: number; distinct_checks: number };
  tasks: AdaptiveTask[];
  ability?: LearnerAbility; level?: LearningLevel; level_label?: string; level_reason?: string;
  target_success?: number;
  execution_support?: boolean;
  follow_up?: LearningFollowUp;
  remediation?: PrerequisiteRemediation | null;
};
export type AdaptivePlan = {
  version: "adaptive-plan.v1"; course_id: string; edition_id: string | null; revision: number;
  mode: LearningMode; round: number; round_label: string; level: LearningLevel;
  preferred_level: "auto" | "support"; level_label: string; reason: string; evidence_note: string;
  summary: { total: number; completed: number; available: number; needs_content: number };
  current_unit_id: string | null; units: AdaptiveUnit[]; can_advance: boolean; notices: string[];
  round_started_at?: string | null; next_action?: LearningAction;
  model?: { version: string; method: string; calibration: "uncalibrated_policy"; note: string;
    evidence_half_life_days: number; evidence_policy: string };
  learning_contract?: { progress: "current_round_activity"; ability: "uncalibrated_evidence_estimate";
    course_goal_attainment: "not_evaluated"; note: string };
};
export type PlanWrite = {
  edition_id: string; revision: number; mode: LearningMode;
  preferred_level?: "auto" | "support"; action?: "save" | "advance";
};
export const MODE_LABEL: Record<LearningMode, string> = { checkpoint: "闯关学习", spiral: "迭代学习" };
export const LEVEL_LABEL: Record<LearningLevel, string> = { support: "基础支持", standard: "标准节奏", challenge: "进阶挑战" };
export const planHref = (course: string, edition?: string | null, mode?: LearningMode) => {
  const query = new URLSearchParams();
  if (edition) query.set("edition", edition);
  if (mode) query.set("mode", mode);
  return `/courses/${encodeURIComponent(course)}/plan${query.size ? `?${query}` : ""}`;
};
export function useAdaptiveLearner() {
  const client = useQueryClient();
  return useSyncExternalStore(
    notify => client.getQueryCache().subscribe(event => {
      if (event.query.queryKey.length === 1 && event.query.queryKey[0] === "me") notify();
    }),
    () => client.getQueryData<User>(["me"]),
  );
}
function confirmPlanScope(plan: AdaptivePlan, courseId: string, editionId?: string | null, writing = false) {
  if (!plan || plan.course_id !== courseId || (editionId && plan.edition_id !== editionId))
    throw new ApiError(writing
      ? "学习规划返回的课程或版本与本次保存不一致；写入结果待确认，请先读取服务器进度。"
      : "学习规划返回的课程或版本与当前选择不一致，请重新读取。", 200, writing);
  return plan;
}
export function useAdaptivePlan(courseId?: string, editionId?: string | null) {
  const me = useAdaptiveLearner();
  return useQuery({
    queryKey: ["adaptive-plan", me?.id, courseId, editionId || null],
    queryFn: async ({ signal }) => confirmPlanScope(await api<AdaptivePlan>(`/courses/${encodeURIComponent(courseId!)}/adaptive-plan${editionId ? `?expected_edition_id=${encodeURIComponent(editionId)}` : ""}`, { signal }), courseId!, editionId),
    structuralSharing: (previous, incoming) => {
      const before = previous as AdaptivePlan | undefined, next = incoming as AdaptivePlan;
      // Compare at cache commit: an in-flight GET may finish after a newer PUT.
      return before && before.course_id === next.course_id && before.edition_id === next.edition_id
        && before.revision > next.revision ? before : replaceEqualDeep(previous, incoming);
    },
    enabled: !!courseId && !!me?.id, retry: false, networkMode: "always", staleTime: 0,
    refetchOnWindowFocus: true, refetchOnReconnect: false,
    refetchInterval: () => document.hidden ? false : 15000,
  });
}
export const saveAdaptivePlan = async (courseId: string, value: PlanWrite) =>
  confirmPlanScope(await put<AdaptivePlan>(`/courses/${encodeURIComponent(courseId)}/adaptive-plan`, value), courseId, value.edition_id, true);

export type TeacherLearnerPlan = AdaptivePlan & {
  subject: { id: string; display_name: string };
  class_id: string | null;
  generated_at: string;
};

/** A teacher reads the learner's public projection; this hook has no write action. */
export function useTeacherLearnerPlan(
  courseId?: string, studentId?: string, classId?: string | null,
  editionId?: string | null, enabled = true,
) {
  const me = useAdaptiveLearner();
  const active = enabled && !!me?.id && !!courseId && !!studentId;
  const query = useQuery({
    queryKey: ["teacher-learner-plan", me?.id, courseId, studentId, classId || null, editionId || null],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      if (classId) params.set("class_id", classId);
      if (editionId) params.set("expected_edition_id", editionId);
      const plan = await api<TeacherLearnerPlan>(`/teacher/courses/${encodeURIComponent(courseId!)}/students/${encodeURIComponent(studentId!)}/adaptive-plan${params.size ? `?${params}` : ""}`, { signal });
      if (!plan || plan.subject?.id !== studentId || plan.course_id !== courseId ||
        plan.class_id !== (classId || null) || (editionId && plan.edition_id !== editionId)) {
        throw new ApiError("学生画像返回的学生、课程、班级或版本与当前选择不一致，请重新读取。", 200);
      }
      return plan;
    },
    enabled: active, retry: false, staleTime: 0, networkMode: "always",
    refetchOnWindowFocus: true, refetchOnReconnect: false,
    refetchInterval: () => document.hidden ? false : 15000,
  });
  // Disabled scopes and failed refreshes must not display an earlier learner projection.
  return { ...query, data: active && !query.error ? query.data : undefined };
}

export type AdaptiveOverview = {
  course_id: string; edition_id: string | null; class_id: string | null;
  summary: { students: number; started: number; needs_support: number; needs_attention?: number; pending_reassessment?: number };
  students: { id: string; display_name: string; status: "not_started" | "active";
    mode: LearningMode | null; level: LearningLevel | null; completed: number; total: number;
    current_title: string | null; needs_support: boolean; observed_concepts?: number;
    support_concepts?: number; review_due_count?: number; detail_href?: string;
    actions?: { label: string; href: string }[]; data_available?: boolean;
    execution_support_count?: number; pending_reassessment_count?: number; needs_attention?: boolean }[];
  gaps: { knowledge_id: string; title: string; students: number; support_students?: number;
    review_due_students?: number; observed_students?: number; distinct_checks?: number;
    available_checks?: number; available_difficulties?: number[]; recommended_difficulties?: number[];
    code_support_students?: number; pending_reassessment_students?: number;
    actions?: { label: string; href: string }[] }[]; notices: string[];
  content_gaps?: { id: string; knowledge_id: string | null; title: string; section_id: string | null;
    kind: "structure" | "reading" | "checks" | "deepening" | "publication"; reason: string;
    action: { label: string; href: string } }[];
  interventions?: { review_due_students: number; observed_concepts: number; content_gaps: number };
  actions?: { label: string; href: string }[];
};
