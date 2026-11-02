import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpen,
  Check,
  Code2,
  Layers,
  Route,
} from "lucide-react";
import { api, post } from "../api";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
import type { CourseSource, Knowledge, LearningPath } from "../types";
import GoalRoutePlanner, { RoutePhases } from "./GoalRoutePlanner";
import CourseSources from "../CourseSources";
import RouteAdjustments from "./RouteAdjustments";
export default function Path() {
  const { hash } = useLocation();
  const client = useQueryClient(),
    [goals, setGoals] = useState<string[]>([]),
    [load, setLoad] = useState(6),
    [replaceAI, setReplaceAI] = useState(false);
  const knowledge = useQuery({
    queryKey: ["knowledge"],
    queryFn: () => api<Knowledge[]>("/knowledge"),
  });
  const path = useQuery({
    queryKey: ["path"],
    queryFn: () => api<LearningPath | null>("/learning/path"),
    refetchOnMount: "always",
  });
  useEffect(() => {
    if (!hash || !path.data?.items.length) return;
    let id: string;
    try {
      id = decodeURIComponent(hash.slice(1));
    } catch {
      return;
    }
    const target = document.getElementById(id);
    if (!target?.classList.contains("path-task")) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "start" });
  }, [hash, path.data?.items]);
  useEffect(() => {
    if (path.data) {
      setGoals(path.data.goals);
      setLoad(path.data.max_load);
    }
  }, [path.data?.id]);
  const generate = useMutation({
    mutationFn: () =>
      post<LearningPath>("/learning/path", {
        goals,
        max_load: load,
        ...(replaceAI ? { replace_ai: true } : {}),
      }),
    onSuccess: (p) => client.setQueryData(["path"], p),
  });
  const complete = useMutation({
    mutationFn: (id: string) =>
      post<LearningPath>(`/learning/items/${id}/complete`),
    onSuccess: (p) => client.setQueryData(["path"], p),
  });
  const names = new Map(knowledge.data?.map((n) => [n.id, n.name]));
  if (path.isLoading) return <Loading />;
  return (
    <>
      <PageTitle
        eyebrow="ONE STEP AT A TIME"
        title="我的学习路径"
        description="描述目标，由 AI 规划阶段与顺序，预览确认后开始学习。"
      />
      <GoalRoutePlanner maxLoad={load} onLoadChange={setLoad} />
      {path.data?.planning?.origin === "llm_goal" && (
        <RouteAdjustments pathId={path.data.id} />
      )}
      <details className="advanced-planning">
      <summary>高级选项：不用模型时的规则规划</summary>
      <p className="fine">默认使用上方“目标 → 预览 → 确认”流程。只有需要规则回退时才展开；切换不会删除 AI 路线历史。</p>
      <Panel title="调整学习目标">
        <div className="path-settings">
          <label>
            目标知识点（可多选，最多10项）
            <select
              multiple
              aria-label="学习目标"
              value={goals}
              onChange={(e) =>
                setGoals(
                  Array.from(e.target.selectedOptions)
                    .map((o) => o.value)
                    .slice(0, 10),
                )
              }
            >
              {knowledge.data?.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.chapter} · {n.name}
                </option>
              ))}
            </select>
          </label>
          <div>
            <label>
              认知负荷上限 <strong>{load}/10</strong>
              <input
                aria-label="认知负荷上限"
                type="range"
                min="1"
                max="10"
                value={load}
                onChange={(e) => setLoad(Number(e.target.value))}
              />
            </label>
            <p className="muted">
              留空目标时延续当前目标，首次使用将从基本数据类型与分支循环开始。
            </p>
            <button
              className="primary"
              disabled={
                generate.isPending ||
                (path.data?.planning?.origin === "llm_goal" && !replaceAI)
              }
              onClick={() => generate.mutate()}
            >
              <Route size={17} />
              {generate.isPending
                ? "正在规划…"
                : path.data
                  ? "重新规划路径"
                  : "生成学习路径"}
            </button>
            {path.data?.planning?.origin === "llm_goal" && (
              <label>
                <input
                  type="checkbox"
                  checked={replaceAI}
                  onChange={(e) => setReplaceAI(e.target.checked)}
                />
                明确切换到规则规划（保留 AI 路径历史）
              </label>
            )}
          </div>
        </div>
        {knowledge.error && <ErrorBox error={knowledge.error} />}
      </Panel>
      </details>
      {(path.error || generate.error || complete.error) && (
        <ErrorBox error={path.error || generate.error || complete.error} />
      )}
      <div className="path-summary">
        <span>
          {path.data ? `${path.data.items.length} 项学习任务` : "尚未规划"}
        </span>
        <span>先修约束 · 薄弱覆盖 · 负荷限制 · 多样性</span>
      </div>
      {path.data?.planning?.origin === "llm_goal" && (
        <Panel title={path.data.planning.title || "已确认 AI 路线"}>
          <p>学习目标：{path.data.planning.goal_text}</p>
          <p>路线建立时的规划依据：{path.data.planning.personalization}</p>
          {!!path.data.planning.uncovered_topics?.length && (
            <p className="notice">
              仅概念覆盖，尚缺课程资源：
              {path.data.planning.uncovered_topics.join("、")}
            </p>
          )}
          <RoutePhases phases={path.data.planning.phases || []} />
          <CourseSources
            retrieval={path.data.planning.course_materials}
            citations={path.data.planning.course_citations}
          />
        </Panel>
      )}
      {path.data?.planning?.warnings.map((warning, i) => (
        <div
          className="notice"
          role="status"
          key={`${warning.knowledge_id}-${i}`}
        >
          {warning.message} {warning.suggestion}
        </div>
      ))}
      {path.data?.items.length ? (
        <div className="learning-timeline">
          {path.data.items.map((item, i) => {
            const courseSource = item.evidence.course_source;
            const Icon = {
              knowledge: BookOpen,
              exercise: Code2,
              diagnostic: Code2,
              project: Layers,
            }[item.task_type];
            return (
              <article
                key={item.id}
                id={`item-${item.id}`}
                className="path-task"
                tabIndex={-1}
              >
                <div className="timeline-marker">
                  {item.completed ? (
                    <Check size={18} />
                  ) : (
                    String(i + 1).padStart(2, "0")
                  )}
                </div>
                <div className="task-body">
                  <header>
                    <Badge
                      tone={item.task_type === "knowledge" ? "mint" : "neutral"}
                    >
                      <Icon size={13} />
                      {
                        {
                          knowledge: "知识学习",
                          exercise: "专项练习",
                          diagnostic: "诊断任务",
                          project: "综合项目",
                        }[item.task_type]
                      }
                    </Badge>
                    <span className="fine">难度 {item.difficulty}/5</span>
                  </header>
                  <h2>{item.title}</h2>
                  <p>{item.reason}</p>
                  <div className="tags">
                    {item.knowledge_ids.map((k) => (
                      <Link className="badge" key={k} to={`/graph?center=${k}`}>
                        {names.get(k) || k}
                      </Link>
                    ))}
                  </div>
                  {item.prerequisites.length > 0 && (
                    <p className="fine">
                      前置要求：
                      {item.prerequisites
                        .map((k) => names.get(k) || k)
                        .join("、")}
                    </p>
                  )}
                  <details>
                    <summary>查看推荐证据与权重</summary>
                    <pre>{JSON.stringify(item.evidence, null, 2)}</pre>
                  </details>
                  <div className="flex-row">
                    {item.admission && !item.admission.ready ? (
                      <p className="notice">
                        暂不可执行：
                        {item.admission.message || "需取得先修评测证据"}
                        {item.admission.missing_knowledge_ids
                          .map((k) => names.get(k) || k)
                          .join("、")}
                      </p>
                    ) : courseSource ? (
                      <CourseSources
                        retrieval={{
                          version: "course-retrieval.v1",
                          status: "available",
                          message: "阅读本任务对应的课程片段，或下载原资料。",
                          sources: [courseSource],
                          resource_gaps: [],
                        }}
                      />
                    ) : (
                      <Link
                        className="primary"
                        to={
                          item.task_type === "knowledge"
                            ? `/graph?center=${item.target_id}`
                            : item.task_type === "exercise" ||
                                item.task_type === "diagnostic"
                              ? `/practice/${item.target_id}`
                              : `/projects/${item.target_id}`
                        }
                      >
                        开始{item.task_type === "knowledge" ? "学习" : "任务"}
                        <ArrowRight size={15} />
                      </Link>
                    )}
                    {item.task_type === "knowledge" &&
                      !item.completed &&
                      !item.evidence.resource_gap && (
                        <button
                          className="secondary"
                          disabled={
                            complete.isPending ||
                            item.admission?.ready === false
                          }
                          onClick={() => complete.mutate(item.id)}
                        >
                          已阅读，继续下一步
                        </button>
                      )}
                    {item.completed && (
                      <Badge tone="mint">
                        {item.task_type === "knowledge" ? "已阅读" : "已完成"}
                      </Badge>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : path.data?.planning?.origin === "llm_goal" ? (
        <p className="notice">本路线目前只有概念规划，没有可执行的课程任务。</p>
      ) : path.data ? (
        <Empty>
          <Route size={34} />
          <h3>当前目标暂无待完成任务</h3>
          <p>请到学习报告核对已有证据，或调整目标与负荷后重新规划。没有待完成任务不代表所有知识已完全掌握。</p>
        </Empty>
      ) : (
        <Empty>
          <Route size={34} />
          <h3>规划下一步，从一个目标开始</h3>
          <p>生成路径后，推荐理由和相关证据会与每项任务一起呈现。</p>
        </Empty>
      )}
    </>
  );
}
