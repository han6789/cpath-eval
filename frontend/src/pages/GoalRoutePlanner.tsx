import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../api";
import { Badge, ErrorBox, Panel } from "../components";
import CourseSources from "../CourseSources";
import type {
  GoalRouteProposal,
  LearningPath,
  RoutePhaseView,
  User,
} from "../types";

export function RoutePhases({ phases }: { phases: RoutePhaseView[] }) {
  return (
    <div className="learning-timeline">
      {phases.map((phase, index) => (
        <section className="panel" key={index}>
          <h3>
            阶段 {index + 1} · {phase.title}
          </h3>
          <p>{phase.objective}</p>
          <ol>
            {phase.steps.map((step) => (
              <li key={step.key}>
                <strong>{step.candidate?.title || step.topic}</strong>{" "}
                <Badge>
                  {step.kind === "concept"
                    ? "概念规划 · 无执行任务"
                    : step.completed
                      ? "已完成"
                      : step.kind === "challenge"
                        ? "挑战尝试"
                        : step.kind === "diagnostic"
                          ? "诊断"
                          : step.kind === "study"
                            ? "学习"
                            : "实践"}
                </Badge>
                {step.candidate?.is_demo && <Badge>演示资源</Badge>}
                <p>{step.reason}</p>
                {step.admission && !step.admission.ready && (
                  <p className="notice">
                    {step.admission.message ||
                      "后续任务：须先取得必要知识的有效通过证据。阅读不能替代评测。"}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

const errors: Record<string, string> = {
  model_unavailable: "模型服务暂不可用；没有生成或保存规则替代路线。",
  route_interrupted: "后台规划已中断，请重试。",
  state_changed: "学习状态、资源或路径已变化，请重新生成预览。",
  mandatory_admission: "模型未正确处理必要先修条件，本次路线未保存，请重试。",
  prerequisite_order: "模型的先修顺序未通过检查，本次路线未保存，请重试。",
};

export default function GoalRoutePlanner({
  maxLoad,
  onLoadChange,
}: {
  maxLoad: number;
  onLoadChange: (load: number) => void;
}) {
  const client = useQueryClient();
  const storageKey = `goal-route-${client.getQueryData<User>(["me"])?.id || "session"}`;
  const [goal, setGoal] = useState("");
  const [course, setCourse] = useState("");
  const [id, setId] = useState<string | null>(() =>
    sessionStorage.getItem(storageKey),
  );
  const courses = useQuery({
    queryKey: ["goal-route-courses"],
    queryFn: () => api<{ id: string; title: string }[]>("/materials/courses"),
    retry: false,
  });
  const query = useQuery({
    queryKey: ["goal-route", id],
    queryFn: () => api<GoalRouteProposal>(`/teaching/routes/${id}`),
    enabled: !!id,
    refetchInterval: (q) =>
      !q.state.error &&
      ["queued", "processing"].includes(q.state.data?.status || "")
        ? 1500
        : false,
    retry: false,
  });
  const generate = useMutation({
    mutationFn: async () => {
      const current = await api<LearningPath | null>("/learning/path");
      return post<GoalRouteProposal>("/teaching/routes", {
        goal_text: goal.trim(),
        course_id: course || null,
        max_load: maxLoad,
        expected_path_id: current?.id || null,
      });
    },
    onSuccess: (preview) => {
      client.setQueryData(["goal-route", preview.id], preview);
      setId(preview.id);
      sessionStorage.setItem(storageKey, preview.id);
      void client.invalidateQueries({ queryKey: ["goal-route", preview.id] });
    },
    retry: false,
  });
  const confirm = useMutation({
    mutationFn: () =>
      post<LearningPath>(`/teaching/routes/${id}/confirm`, {
        state_revision: query.data!.state_revision,
      }),
    onSuccess: (path) => {
      client.setQueryData(["path"], path);
      void client.invalidateQueries({ queryKey: ["goal-route", id] });
    },
    retry: false,
  });
  const retry = useMutation({
    mutationFn: () => post<GoalRouteProposal>(`/teaching/routes/${id}/retry`),
    onSuccess: (preview) => {
      client.setQueryData(["goal-route", preview.id], preview);
      void client.invalidateQueries({ queryKey: ["goal-route", preview.id] });
    },
    retry: false,
  });
  const preview = query.data,
    result = preview?.result;
  const busy =
    generate.isPending ||
    retry.isPending ||
    ["queued", "processing"].includes(preview?.status || "");
  return (
    <Panel title="告诉 AI，你想学什么">
      <p>
        没有做题记录也可以规划。AI
        会区分未知基础与真实薄弱证据；课程未覆盖的内容只生成概念计划。
      </p>
      <label>
        用自然语言描述学习目标
        <textarea
          aria-label="自然语言学习目标"
          maxLength={1000}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="例如：我想学习动态规划算法，希望先诊断基础，再循序练习。"
        />
      </label>
      <div className="path-settings">
        <label>
          可用课程
          <select
            aria-label="规划课程"
            value={course}
            onChange={(e) => setCourse(e.target.value)}
          >
            <option value="">全部有权限的课程</option>
            {courses.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          路线任务负荷上限 {maxLoad}/10
          <input
            type="range"
            aria-label="路线任务负荷上限"
            min={1}
            max={10}
            value={maxLoad}
            onChange={(e) => onLoadChange(Number(e.target.value))}
          />
        </label>
      </div>
      <button
        className="primary"
        disabled={goal.trim().length < 2 || busy || confirm.isPending}
        onClick={() => generate.mutate()}
      >
        {busy ? "AI 正在规划阶段与顺序…" : "生成 AI 路线预览"}
      </button>
      {(generate.error || confirm.error || retry.error || query.error) && (
        <ErrorBox
          error={generate.error || confirm.error || retry.error || query.error}
        />
      )}
      {preview?.status === "failed" && (
        <div className="notice">
          {errors[preview.error_code || ""] ||
            "模型路线未通过事实或输出合同校验，没有保存。"}
          <button
            className="text-link"
            disabled={busy}
            onClick={() => retry.mutate()}
          >
            重试路线规划
          </button>
        </div>
      )}
      {preview?.status === "stale" && (
        <p className="notice">{errors.state_changed}</p>
      )}
      {preview?.status === "confirmed" && (
        <p className="notice">
          这份路线已确认保存。当前有效版本与学习进度显示在下方。
        </p>
      )}
      {result && preview?.status === "ready" && (
        <div aria-label="AI 路线预览">
          <h2>{result.output.title}</h2>
          <p>目标：{preview.goal_text}</p>
          <Badge>
            {result.goal_match.coverage === "covered"
              ? "课程内规划"
              : result.goal_match.coverage === "partial"
                ? "部分覆盖"
                : "概念规划"}
          </Badge>
          <p>{result.output.personalization}</p>
          {!!result.goal_match.uncovered_topics.length && (
            <p className="notice">
              课程覆盖缺口：{result.goal_match.uncovered_topics.join("、")}
              。概念步骤没有真实题目或执行入口。
            </p>
          )}
          <RoutePhases phases={result.phases} />
          <CourseSources
            retrieval={result.course_materials}
            citations={result.course_citations}
          />
          <p className="fine">
            预览不会改变正式路径。确认时后端会重新检查权限、资源、强制先修和学习状态版本；原路径会保留为历史。
          </p>
          <button
            className="primary"
            disabled={confirm.isPending || busy}
            onClick={() => confirm.mutate()}
          >
            {confirm.isPending ? "正在校验并保存…" : "确认并保存为正式路径"}
          </button>
        </div>
      )}
    </Panel>
  );
}
