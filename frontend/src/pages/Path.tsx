import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, BookOpen, Check, Code2, Layers, RefreshCw, Route } from "lucide-react";
import { api, post } from "../api";
import { Badge, Empty, ErrorBox, Loading, PageTitle, Panel } from "../components";
import type { Knowledge, LearningPath } from "../types";
import CourseSources from "../CourseSources";
import { knowledgeSubtitle, knowledgeTitle } from "../knowledgeDisplay";

// 学习计划页只回答一个问题：接下来做什么。
// 目标选择、负荷调节、AI 路线预览等高级选项已移除；路径由系统依据真实评测证据自动生成。
export default function Path() {
  const { hash } = useLocation();
  const client = useQueryClient();
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [chapters, setChapters] = useState<Map<string, string>>(new Map());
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
    if (knowledge.data) {
      setNames(new Map(knowledge.data.map((n) => [n.id, n.name])));
      setChapters(new Map(knowledge.data.map((n) => [n.id, n.chapter])));
    }
  }, [knowledge.data]);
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
  const generate = useMutation({
    mutationFn: () => post<LearningPath>("/learning/path", {}),
    onSuccess: (p) => client.setQueryData(["path"], p),
  });
  const complete = useMutation({
    mutationFn: (id: string) => post<LearningPath>(`/learning/items/${id}/complete`),
    onSuccess: (p) => client.setQueryData(["path"], p),
  });
  if (path.isLoading) return <Loading />;
  const items = path.data?.items ?? [];
  const done = items.filter((i) => i.completed).length;
  return (
    <>
      <PageTitle
        eyebrow="下一步"
        title="学习计划"
        description="按先修顺序与真实评测证据安排。完成阅读或练习后，计划会自动更新。"
        action={
          <button className="secondary" disabled={generate.isPending} onClick={() => generate.mutate()}>
            <RefreshCw size={15} />
            {generate.isPending ? "正在更新…" : "重新安排"}
          </button>
        }
      />
      {(path.error || generate.error || complete.error) && (
        <ErrorBox error={path.error || generate.error || complete.error} />
      )}
      <div className="path-summary">
        <span>{items.length ? `${items.length} 项任务 · 已完成 ${done} 项` : "还没有学习任务"}</span>
      </div>
      {path.data?.planning?.warnings.map((warning, i) => (
        <div className="notice" role="status" key={`${warning.knowledge_id}-${i}`}>
          {warning.message} {warning.suggestion}
        </div>
      ))}
      {items.length ? (
        <div className="learning-timeline">
          {items.map((item, i) => {
            const courseSource = item.evidence.course_source;
            const Icon = {
              knowledge: BookOpen,
              exercise: Code2,
              diagnostic: Code2,
              project: Layers,
            }[item.task_type];
            const blocked = item.admission?.ready === false;
            return (
              <article
                key={item.id}
                id={`item-${item.id}`}
                className="path-task"
                tabIndex={-1}
              >
                <div className="timeline-marker">
                  {item.completed ? <Check size={18} /> : String(i + 1).padStart(2, "0")}
                </div>
                <div className="task-body">
                  <header>
                    <Badge tone={item.task_type === "knowledge" ? "mint" : "neutral"}>
                      <Icon size={13} />
                      {{
                        knowledge: "知识学习",
                        exercise: "专项练习",
                        diagnostic: "诊断任务",
                        project: "综合项目",
                      }[item.task_type]}
                    </Badge>
                  </header>
                  <h2>
                    {item.task_type === "knowledge"
                      ? knowledgeTitle(item.title, chapters.get(item.target_id))
                      : item.title}
                  </h2>
                  {item.task_type === "knowledge" &&
                    knowledgeSubtitle(item.title, chapters.get(item.target_id)) && (
                      <p className="fine">
                        {knowledgeSubtitle(item.title, chapters.get(item.target_id))}
                      </p>
                    )}
                  <p>{item.reason}</p>
                  {blocked ? (
                    <p className="notice">
                      还需要先完成：
                      {item.admission?.missing_knowledge_ids.map((k) => names.get(k) || k).join("、") || item.admission?.message}
                    </p>
                  ) : courseSource ? (
                    <CourseSources
                      retrieval={{
                        version: "course-retrieval.v1",
                        status: "available",
                        message: "本任务对应的课程原文：",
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
                          : item.task_type === "project"
                            ? `/projects/${item.target_id}`
                            : `/practice/${item.target_id}`
                      }
                    >
                      {item.task_type === "knowledge" ? "开始学习" : "开始任务"}
                      <ArrowRight size={15} />
                    </Link>
                  )}
                  {item.task_type === "knowledge" && !item.completed && !item.evidence.resource_gap && (
                    <button
                      className="secondary"
                      disabled={complete.isPending || blocked}
                      onClick={() => complete.mutate(item.id)}
                    >
                      已阅读，继续下一步
                    </button>
                  )}
                  {item.completed && <Badge tone="mint">已完成</Badge>}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <Panel>
          <Empty>
            <Route size={34} />
            <h3>还没有安排学习任务</h3>
            <p>先完成一道练习，或打开一门课程开始阅读，系统会依据证据安排下一步。</p>
            <div className="tags">
              <Link className="primary" to="/courses">去选课程<ArrowRight size={15} /></Link>
              <Link className="secondary" to="/practice">去做练习</Link>
            </div>
          </Empty>
        </Panel>
      )}
    </>
  );
}
