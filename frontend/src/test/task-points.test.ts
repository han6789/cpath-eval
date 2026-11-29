/** test_mock: 任务点聚合的口径测试；不访问服务，也不合成成绩或掌握度。 */
import { describe, expect, it } from "vitest";
import type { ProblemSearchItem } from "../catalogSearchTypes";
import type { PublicQuestion } from "../questions";
import type { CourseLearningSummary, LearningSummarySection } from "../studentLearningTypes";
import {
  buildTaskBoard,
  courseTotals,
  difficultyLabel,
  objectivePracticeHref,
  problemStatus,
  readingProgress,
} from "../pages/courses/taskPoints";

function section(overrides: Partial<LearningSummarySection> = {}): LearningSummarySection {
  return {
    section_id: "s1",
    content_revision: 1,
    availability: "available",
    message: "",
    block_ids: ["b1", "b2", "b3"],
    read_block_ids: [],
    reading_state: null,
    previously_read: false,
    ...overrides,
  };
}

function question(id: string, sectionId: string | null): PublicQuestion {
  return {
    id,
    course_id: "c1",
    revision: 1,
    kind: "single_choice",
    title: `题目 ${id}`,
    prompt: "…",
    options: [],
    blank_count: 0,
    blank_case_sensitive: [],
    points: 100,
    difficulty: 2,
    section_id: sectionId,
    knowledge_points: [{ id: "k1", name: "循环" }],
    source_type: "teacher",
  };
}

function problem(id: string, overrides: Partial<ProblemSearchItem> = {}): ProblemSearchItem {
  return {
    id,
    course_id: "c1",
    title: `编程题 ${id}`,
    difficulty: 3,
    is_demo: false,
    description_excerpt: "…",
    knowledge_ids: ["k1"],
    knowledge_tags: [{ id: "k1", name: "循环" }],
    publication_scope: "published",
    authoring_verification: "passed_at_publish",
    ...overrides,
  };
}

function summary(sections: LearningSummarySection[], practices: CourseLearningSummary["practices"] = []) {
  return { sections, practices } as unknown as CourseLearningSummary;
}

describe("阅读任务点", () => {
  it("按当前正文的块集合计数，忽略不属于本版的已读块", () => {
    const board = buildTaskBoard({
      sectionIds: ["s1"],
      summary: summary([section({ read_block_ids: ["b1", "b2", "gone"] })]),
      questions: [],
      problems: [],
      attempts: [],
    });
    expect(board.bySection.get("s1")!.reading).toEqual({ total: 3, done: 2, state: "in_progress" });
  });

  it("全部块已读即已读完；服务器 reading_state 优先", () => {
    const full = buildTaskBoard({
      sectionIds: ["s1"],
      summary: summary([section({ read_block_ids: ["b1", "b2", "b3"] })]),
      questions: [],
      problems: [],
      attempts: [],
    });
    expect(full.bySection.get("s1")!.reading.state).toBe("read");
    const declared = buildTaskBoard({
      sectionIds: ["s1"],
      summary: summary([section({ reading_state: "read", read_block_ids: [] })]),
      questions: [],
      problems: [],
      attempts: [],
    });
    expect(declared.bySection.get("s1")!.reading.state).toBe("read");
  });

  it("正文未发布或摘要缺失时不编造阅读进度", () => {
    const board = buildTaskBoard({
      sectionIds: ["s1", "s2"],
      summary: summary([section({ availability: "not_authored", block_ids: [], read_block_ids: [] })]),
      questions: [],
      problems: [],
      attempts: null,
    });
    expect(board.bySection.get("s1")!.reading).toEqual({ total: 0, done: 0, state: "unavailable" });
    expect(board.bySection.get("s2")!.reading.state).toBe("unavailable");
  });

  it("章节进度分母是全部小节，未开始也算在内", () => {
    const board = buildTaskBoard({
      sectionIds: ["s1", "s2", "s3"],
      summary: summary([
        section({ section_id: "s1", reading_state: "read" }),
        section({ section_id: "s2", read_block_ids: ["b1"] }),
        section({ section_id: "s3" }),
      ]),
      questions: [],
      problems: [],
      attempts: [],
    });
    expect(readingProgress([...board.bySection.values()])).toEqual({
      read: 1,
      total: 3,
      percent: 33,
      blocksDone: 1,
      blocksTotal: 9,
    });
  });
});

describe("客观题任务点", () => {
  it("有答对记录即已答对，只有错答记录是未答对，没有记录只能是暂无记录", () => {
    const board = buildTaskBoard({
      sectionIds: ["s1"],
      summary: summary([section()]),
      questions: [question("q1", "s1"), question("q2", "s1"), question("q3", "s1")],
      problems: [],
      attempts: [
        { question_id: "q1", question_revision: 1, attempt_count: 103, ever_correct: true, last_attempt_at: "2026-11-03T00:00:00Z" },
        { question_id: "q2", question_revision: 1, attempt_count: 1, ever_correct: false, last_attempt_at: "2026-11-02T00:00:00Z" },
      ],
    });
    const [q1, q2, q3] = board.bySection.get("s1")!.objective;
    expect(q1.state).toBe("correct");
    expect(q1.attempts).toBe(103);
    expect(q1.lastAttemptAt).toBe("2026-11-03T00:00:00Z");
    expect(q2.state).toBe("incorrect");
    expect(q3.state).toBe("unknown");
    expect(q3.lastAttemptAt).toBeNull();
  });

  it("作答记录不可用时全部为暂无记录，不当成未作答的事实", () => {
    const board = buildTaskBoard({
      sectionIds: ["s1"],
      summary: summary([section()]),
      questions: [question("q1", "s1")],
      problems: [],
      attempts: null,
    });
    expect(board.bySection.get("s1")!.objective[0].state).toBe("unknown");
    expect(courseTotals(board).objective).toEqual({ total: 1, recorded: 0, correct: 0 });
  });

  it("旧题目修订与明确零次作答不会算作当前题的答对证据", () => {
    const board = buildTaskBoard({ sectionIds: ["s1"], summary: summary([section()]),
      questions: [question("q1", "s1"), question("q2", "s1")], problems: [], attempts: [
        { question_id: "q1", question_revision: 0, attempt_count: 103, ever_correct: true, last_attempt_at: "2026-11-03T00:00:00Z" },
        { question_id: "q2", question_revision: 1, attempt_count: 0, ever_correct: false, last_attempt_at: null },
      ] });
    expect(board.bySection.get("s1")!.objective.every(task => task.state === "unknown")).toBe(true);
  });
});

describe("编程题归属", () => {
  it("test_mock: one programming item linked to two sections counts once in course totals", () => {
    const board = buildTaskBoard({ sectionIds: ["s1", "s2"],
      summary: summary([section(), section({ section_id: "s2" })], [
        { section_id: "s1", problem_id: "p1" } as never,
        { section_id: "s2", problem_id: "p1" } as never,
      ]), questions: [], problems: [problem("p1", { has_accepted: true })], attempts: [] });
    expect(board.bySection.get("s1")!.programming).toHaveLength(1);
    expect(board.bySection.get("s2")!.programming).toHaveLength(1);
    expect(courseTotals(board).programming).toEqual({ total: 1, accepted: 1, attempted: 1 });
  });
  it("只按学习摘要的 practices 归属，未挂小节的题单独列出", () => {
    const board = buildTaskBoard({
      sectionIds: ["s1", "s2"],
      summary: summary(
        [section(), section({ section_id: "s2" })],
        [
          { section_id: "s2", problem_id: "p1" } as never,
          { section_id: "s2", problem_id: "p1" } as never,
          { section_id: "s2", problem_id: "missing" } as never,
        ],
      ),
      questions: [question("q9", null)],
      problems: [problem("p1", { has_accepted: true }), problem("p2")],
      attempts: [],
    });
    expect(board.bySection.get("s1")!.programming).toEqual([]);
    expect(board.bySection.get("s2")!.programming.map((p) => p.id)).toEqual(["p1"]);
    expect(board.unassignedProblems.map((p) => p.id)).toEqual(["p2"]);
    expect(board.unassignedQuestions.map((t) => t.question.id)).toEqual(["q9"]);
    expect(courseTotals(board).programming).toEqual({ total: 2, accepted: 1, attempted: 1 });
  });

  it("历史通过优先于最近一次失败状态", () => {
    expect(problemStatus(problem("p", { has_accepted: true, latest_status: "wrong_answer" }))).toEqual({
      tone: "mint",
      label: "已通过",
    });
    expect(problemStatus(problem("p", { latest_status: "wrong_answer" }))).toEqual({
      tone: "amber",
      label: "最近：答案未通过",
    });
    expect(problemStatus(problem("p"))).toEqual({ tone: "neutral", label: "未提交" });
  });
});

describe("展示辅助", () => {
  it("难度标签限定在 1–5", () => {
    expect(difficultyLabel(1)).toBe("入门");
    expect(difficultyLabel(5)).toBe("挑战");
    expect(difficultyLabel(0)).toBe("入门");
    expect(difficultyLabel(9)).toBe("挑战");
  });

  it("客观题练习链接带上题型、课程、版本与题目", () => {
    expect(objectivePracticeHref("c1", "ed-1", question("q1", "s1"))).toBe(
      "/practice?type=single_choice&course=c1&question=q1&edition=ed-1",
    );
    expect(objectivePracticeHref("c1", null, question("q1", "s1"))).toBe(
      "/practice?type=single_choice&course=c1&question=q1",
    );
  });
});
