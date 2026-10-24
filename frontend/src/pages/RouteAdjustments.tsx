import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../api";
import { ErrorBox, Panel } from "../components";
import CourseSources from "../CourseSources";
import { RoutePhases } from "./GoalRoutePlanner";
import type { CourseSource, LearningPath, RoutePhaseView } from "../types";

export type RouteAdjustment = {
  id: string;
  status: string;
  base_path_id: string;
  saved_path_id: string | null;
  state_revision: string | null;
  error_code: string | null;
  message: string | null;
  updated_at: string;
  result: null | {
    output: { rationale: string };
    phases: RoutePhaseView[];
    changes: { kind: string; title: string; reason: string }[];
    course_citations: CourseSource[];
  };
};

export default function RouteAdjustments({ pathId }: { pathId: string }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["route-adjustments", pathId],
    queryFn: () => api<RouteAdjustment | null>("/teaching/adjustments"),
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      if (!status) return 10000; // 尚无建议：慢轮询发现正式评测新触发的调整
      if (status === "queued" || status === "processing") return 2000;
      if (status === "needs_confirmation") return 10000; // 可能被更新的证据取代
      return false; // applied/unchanged/failed/stale/superseded/rejected 终态
    },
    retry: false,
  });
  const row = query.data;
  useEffect(() => {
    if (row) void client.invalidateQueries({ queryKey: ["path"] });
  }, [row?.id, row?.status, row?.updated_at, client]);
  const act = useMutation<
    LearningPath | RouteAdjustment,
    Error,
    "confirm" | "dismiss" | "retry"
  >({
    mutationFn: (action: "confirm" | "dismiss" | "retry") =>
      action === "confirm"
        ? post<LearningPath>(`/teaching/adjustments/${row!.id}/confirm`, {
            state_revision: row!.state_revision,
          })
        : post<RouteAdjustment>(`/teaching/adjustments/${row!.id}/${action}`),
    onSuccess: (result, action) => {
      if (action === "confirm") client.setQueryData(["path"], result);
      void client.invalidateQueries({ queryKey: ["route-adjustments"] });
    },
    retry: false,
  });
  if (!row) return query.error ? <ErrorBox error={query.error} /> : null;
  const pending =
    row.status === "needs_confirmation" && row.base_path_id === pathId;
  const busy = ["queued", "processing"].includes(row.status);
  return (
    <Panel title="根据新评测动态调整">
      {busy ? (
        <p role="status">
          新的有效证据已入队，AI 正在后台评估当前路线。你可以继续学习。
        </p>
      ) : row.status === "applied" ? (
        <p role="status">
          AI 已完成
          {row.saved_path_id === pathId ? "当前路线的局部调整" : "一次路线调整"}
          ，历史版本和已完成任务已保留。
        </p>
      ) : row.status === "unchanged" ? (
        <p role="status">AI 建议继续原路线，没有创建新的路径版本。</p>
      ) : pending ? (
        <p role="status">这次变化较大，需要你确认；当前路线仍然有效。</p>
      ) : row.status === "rejected" ? (
        <p>你已保留原路线，未执行本次调整。</p>
      ) : (
        <p role="status">
          {row.message || "这份调整已过期，当前有效路线保留。"}
        </p>
      )}
      {row.result &&
        !["stale", "superseded", "failed"].includes(row.status) && (
          <>
            <p>{row.result.output.rationale}</p>
            <ul>
              {row.result.changes.map((change, i) => (
                <li key={i}>
                  {{ insert: "增加", move: "调序", remove: "减少" }[
                    change.kind
                  ] || change.kind}
                  ：{change.title} — {change.reason}
                </li>
              ))}
            </ul>
            {pending && (
              <>
                <details>
                  <summary>查看调整后阶段与任务</summary>
                  <RoutePhases phases={row.result.phases} />
                </details>
                <CourseSources
                  retrieval={{
                    version: "course-retrieval.v1",
                    status: "available",
                    message: "本次调整引用的课程依据",
                    sources: [],
                    resource_gaps: [],
                  }}
                  citations={row.result.course_citations}
                />
                <div className="flex-row">
                  <button
                    className="primary"
                    disabled={act.isPending}
                    onClick={() => act.mutate("confirm")}
                  >
                    确认路线调整
                  </button>
                  <button
                    className="secondary"
                    disabled={act.isPending}
                    onClick={() => act.mutate("dismiss")}
                  >
                    保留原路线
                  </button>
                </div>
              </>
            )}
          </>
        )}
      {row.status === "failed" && (
        <button
          className="secondary"
          disabled={act.isPending}
          onClick={() => act.mutate("retry")}
        >
          重试后台评估
        </button>
      )}
      {(query.error || act.error) && (
        <ErrorBox error={query.error || act.error} />
      )}
    </Panel>
  );
}
