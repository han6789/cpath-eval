// 课程任务点数据：完整课程题库与当前题目修订的全部作答汇总共用缓存键。
// 任一来源失败时如实标注该来源不可用，不用零值冒充"没有题"。
import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listAllCourseQuestions } from "../../questions";
import { getAllCourseProblems, getCourseObjectiveProgress } from "../../studentLearning";
import type { CourseLearningSummary } from "../../studentLearningTypes";
import type { User } from "../../types";
import { buildTaskBoard, courseTotals } from "./taskPoints";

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
      listAllCourseQuestions(
        args.courseId!,
        args.editionId!,
        { signal },
      ),
    enabled,
    retry: false,
    staleTime: 30000,
  });
  const problemsQuery = useQuery({
    queryKey: ["course-task-problems", me?.id, args.courseId, args.editionId],
    queryFn: ({ signal }) =>
      getAllCourseProblems(
        args.courseId!,
        args.editionId!,
        { signal },
      ),
    enabled,
    retry: false,
    staleTime: 30000,
  });
  const attemptsQuery = useQuery({
    queryKey: ["course-objective-progress", me?.id, args.courseId, args.editionId],
    queryFn: ({ signal }) => getCourseObjectiveProgress(args.courseId!, args.editionId!, { signal }),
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
        attempts: attemptsQuery.data?.items ?? null,
      }),
    [sectionKey, args.summary, questionsQuery.data, problemsQuery.data, attemptsQuery.data],
  );
  const totals = useMemo(() => courseTotals(board), [board]);

  return {
    board,
    totals,
    problemsById: new Map((problemsQuery.data?.items ?? []).map((p) => [p.id, p])),
    loading: questionsQuery.isLoading || problemsQuery.isLoading,
    // 分页未完整读取时 query 会失败，不以部分数据冒充完整题库。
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
