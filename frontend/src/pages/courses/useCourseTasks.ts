// 课程任务点数据：题目、题库与最近作答记录统一在这里读取，三页共用同一份缓存键。
// 任一来源失败时如实标注该来源不可用，不用零值冒充"没有题"。
import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { searchProblems } from "../../catalogSearch";
import { listCourseQuestions } from "../../questions";
import { getRecentObjectiveAttempts } from "../../studentLearning";
import type { CourseLearningSummary } from "../../studentLearningTypes";
import type { User } from "../../types";
import { buildTaskBoard, courseTotals } from "./taskPoints";

const PAGE_SIZE = 100;

export function useCourseTasks(args: {
  courseId: string | undefined;
  editionId: string | null;
  sectionIds: string[];
  summary: CourseLearningSummary | null;
}) {
  const client = useQueryClient();
  const me = client.getQueryData<User>(["me"]);
  const enabled = !!args.courseId && !!args.editionId;

  const questionsQuery = useQuery({
    queryKey: ["course-task-questions", me?.id, args.courseId, args.editionId],
    queryFn: ({ signal }) =>
      listCourseQuestions(
        args.courseId!,
        { expectedEditionId: args.editionId, pageSize: PAGE_SIZE },
        { signal },
      ),
    enabled,
    retry: false,
    staleTime: 30000,
  });
  const problemsQuery = useQuery({
    queryKey: ["course-task-problems", me?.id, args.courseId, args.editionId],
    queryFn: ({ signal }) =>
      searchProblems(
        {
          page: 1,
          page_size: PAGE_SIZE,
          course_id: args.courseId,
          expected_edition_id: args.editionId ?? undefined,
        },
        { signal },
      ),
    enabled,
    retry: false,
    staleTime: 30000,
  });
  const attemptsQuery = useQuery({
    queryKey: ["objective-attempt-facts", me?.id],
    queryFn: ({ signal }) => getRecentObjectiveAttempts({ signal }),
    enabled: enabled && !!me,
    retry: false,
    staleTime: 30000,
  });

  const sectionKey = args.sectionIds.join("|");
  const board = useMemo(
    () =>
      buildTaskBoard({
        sectionIds: sectionKey ? sectionKey.split("|") : [],
        summary: args.summary,
        questions: questionsQuery.data?.items ?? [],
        problems: problemsQuery.data?.items ?? [],
        attempts: attemptsQuery.data ?? null,
      }),
    [sectionKey, args.summary, questionsQuery.data, problemsQuery.data, attemptsQuery.data],
  );
  const totals = useMemo(() => courseTotals(board), [board]);

  return {
    board,
    totals,
    problemsById: new Map((problemsQuery.data?.items ?? []).map((p) => [p.id, p])),
    loading: questionsQuery.isLoading || problemsQuery.isLoading,
    // 题量只覆盖首页；超出时明确说明，不静默截断。
    questionsTruncated: (questionsQuery.data?.total ?? 0) > (questionsQuery.data?.items.length ?? 0),
    problemsTruncated: (problemsQuery.data?.total ?? 0) > (problemsQuery.data?.items.length ?? 0),
    catalogError: questionsQuery.error ?? problemsQuery.error ?? null,
    attemptsError: attemptsQuery.error ?? null,
    retry: () => {
      void questionsQuery.refetch();
      void problemsQuery.refetch();
      void attemptsQuery.refetch();
    },
  };
}

export type CourseTasks = ReturnType<typeof useCourseTasks>;
