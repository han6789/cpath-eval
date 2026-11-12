// 任务点聚合：把"本节要完成什么"拆成阅读、客观题、编程题三类，全部取自真实接口。
// 三类事实的口径不同，不合成一个百分比：阅读来自学习摘要（精确）；编程题来自题库的
// has_accepted（精确）；客观题只有最近 100 条作答记录，缺失只能表述为"暂无记录"。
// 任务点表示读过/做过/通过过，不合成成绩，也不推断掌握度。
import { statusLabel } from "../../api";
import type { ProblemSearchItem } from "../../catalogSearchTypes";
import type { PublicQuestion } from "../../questions";
import type { ObjectiveAttemptFact } from "../../studentLearning";
import type {
  CourseLearningSummary,
  LearningSummarySection,
} from "../../studentLearningTypes";

export type ReadingState = "not_started" | "in_progress" | "read" | "unavailable";
export type ObjectiveState = "correct" | "incorrect" | "unknown";

export type ObjectiveTask = {
  question: PublicQuestion;
  state: ObjectiveState;
  attempts: number;
  lastAttemptAt: string | null;
};

export type SectionTasks = {
  sectionId: string;
  reading: { total: number; done: number; state: ReadingState };
  objective: ObjectiveTask[];
  programming: ProblemSearchItem[];
};

export type CourseTaskBoard = {
  bySection: Map<string, SectionTasks>;
  unassignedProblems: ProblemSearchItem[];
  unassignedQuestions: ObjectiveTask[];
};

const DIFFICULTY_LABELS = ["入门", "基础", "中等", "较难", "挑战"];

export function difficultyLabel(difficulty: number): string {
  const index = Math.min(Math.max(Math.round(difficulty) - 1, 0), DIFFICULTY_LABELS.length - 1);
  return DIFFICULTY_LABELS[index];
}

export function problemStatus(problem: ProblemSearchItem): {
  tone: "mint" | "amber" | "neutral";
  label: string;
} {
  if (problem.has_accepted) return { tone: "mint", label: "已通过" };
  if (problem.latest_status)
    return { tone: "amber", label: `最近：${statusLabel[problem.latest_status] ?? problem.latest_status}` };
  return { tone: "neutral", label: "未提交" };
}

export const READING_STATE_LABEL: Record<ReadingState, string> = {
  read: "已读完",
  in_progress: "阅读中",
  not_started: "未开始",
  unavailable: "正文待补",
};

export const OBJECTIVE_STATE_LABEL: Record<ObjectiveState, string> = {
  correct: "已答对",
  incorrect: "未答对",
  unknown: "暂无记录",
};

function readingOf(section: LearningSummarySection | undefined): SectionTasks["reading"] {
  if (!section || section.availability !== "available")
    return { total: 0, done: 0, state: "unavailable" };
  const total = section.block_ids.length;
  const done = section.read_block_ids.filter((id) => section.block_ids.includes(id)).length;
  const state: ReadingState =
    section.reading_state === "read" || (total > 0 && done >= total)
      ? "read"
      : section.reading_state === "in_progress" || done > 0
        ? "in_progress"
        : "not_started";
  return { total, done, state };
}

type AttemptFacts = { attempts: number; correct: boolean; lastAttemptAt: string | null };

function attemptIndex(attempts: ObjectiveAttemptFact[] | null): Map<string, AttemptFacts> {
  const index = new Map<string, AttemptFacts>();
  for (const attempt of attempts ?? []) {
    const hit = index.get(attempt.question_id);
    if (!hit) {
      index.set(attempt.question_id, {
        attempts: 1,
        correct: attempt.correct,
        lastAttemptAt: attempt.created_at,
      });
      continue;
    }
    hit.attempts += 1;
    hit.correct = hit.correct || attempt.correct;
    if (!hit.lastAttemptAt || attempt.created_at > hit.lastAttemptAt)
      hit.lastAttemptAt = attempt.created_at;
  }
  return index;
}

function objectiveTask(
  question: PublicQuestion,
  index: Map<string, AttemptFacts>,
): ObjectiveTask {
  const hit = index.get(question.id);
  if (!hit) return { question, state: "unknown", attempts: 0, lastAttemptAt: null };
  return {
    question,
    state: hit.correct ? "correct" : "incorrect",
    attempts: hit.attempts,
    lastAttemptAt: hit.lastAttemptAt,
  };
}

// 编程题与小节的归属以学习摘要的 practices 为准；题库里未挂到任何小节的题单独列出，
// 不猜测它属于哪一节。
export function buildTaskBoard(args: {
  sectionIds: string[];
  summary: CourseLearningSummary | null;
  questions: PublicQuestion[];
  problems: ProblemSearchItem[];
  attempts: ObjectiveAttemptFact[] | null;
}): CourseTaskBoard {
  const summarySections = new Map(
    (args.summary?.sections ?? []).map((s) => [s.section_id, s]),
  );
  const problemsById = new Map(args.problems.map((p) => [p.id, p]));
  const attempts = attemptIndex(args.attempts);
  const linked = new Map<string, ProblemSearchItem[]>();
  const usedProblemIds = new Set<string>();
  for (const practice of args.summary?.practices ?? []) {
    const problem = problemsById.get(practice.problem_id);
    if (!problem) continue;
    usedProblemIds.add(problem.id);
    const list = linked.get(practice.section_id) ?? [];
    if (!list.some((p) => p.id === problem.id)) list.push(problem);
    linked.set(practice.section_id, list);
  }

  const bySection = new Map<string, SectionTasks>();
  for (const sectionId of args.sectionIds) {
    bySection.set(sectionId, {
      sectionId,
      reading: readingOf(summarySections.get(sectionId)),
      objective: args.questions
        .filter((q) => q.section_id === sectionId)
        .map((q) => objectiveTask(q, attempts)),
      programming: linked.get(sectionId) ?? [],
    });
  }
  const assignedQuestionIds = new Set(
    args.sectionIds.flatMap((id) => (bySection.get(id)?.objective ?? []).map((t) => t.question.id)),
  );
  return {
    bySection,
    unassignedProblems: args.problems.filter((p) => !usedProblemIds.has(p.id)),
    unassignedQuestions: args.questions
      .filter((q) => !assignedQuestionIds.has(q.id))
      .map((q) => objectiveTask(q, attempts)),
  };
}

export function readingProgress(tasks: SectionTasks[]): {
  read: number;
  total: number;
  percent: number;
  blocksDone: number;
  blocksTotal: number;
} {
  const total = tasks.length;
  const read = tasks.filter((t) => t.reading.state === "read").length;
  const blocksTotal = tasks.reduce((sum, t) => sum + t.reading.total, 0);
  const blocksDone = tasks.reduce((sum, t) => sum + t.reading.done, 0);
  return {
    read,
    total,
    percent: total ? Math.round((read / total) * 100) : 0,
    blocksDone,
    blocksTotal,
  };
}

export function objectiveProgress(tasks: ObjectiveTask[]) {
  return {
    total: tasks.length,
    recorded: tasks.filter((t) => t.state !== "unknown").length,
    correct: tasks.filter((t) => t.state === "correct").length,
  };
}

export function programmingProgress(problems: ProblemSearchItem[]) {
  return {
    total: problems.length,
    accepted: problems.filter((p) => p.has_accepted).length,
    attempted: problems.filter((p) => p.has_accepted || p.latest_status).length,
  };
}

export function courseTotals(board: CourseTaskBoard) {
  const tasks = [...board.bySection.values()];
  return {
    reading: readingProgress(tasks),
    objective: objectiveProgress([
      ...tasks.flatMap((t) => t.objective),
      ...board.unassignedQuestions,
    ]),
    programming: programmingProgress([
      ...tasks.flatMap((t) => t.programming),
      ...board.unassignedProblems,
    ]),
  };
}

export function objectivePracticeHref(
  courseId: string,
  editionId: string | null,
  question: PublicQuestion,
): string {
  const params = new URLSearchParams({
    type: question.kind,
    course: courseId,
    question: question.id,
  });
  if (editionId) params.set("edition", editionId);
  return `/practice?${params}`;
}
