import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Code2, Sparkles } from "lucide-react";
import { api, statusLabel } from "../api";
import { Badge, Empty, ErrorBox, Loading, More, PageTitle, Panel } from "../components";
import type { Health, LearningPath, PathItem, Problem, Submission, User } from "../types";
import LearningCourses from "./courses/LearningCourseCard";
import { knowledgeSubtitle, knowledgeTitle } from "../knowledgeDisplay";

function pathItemUrl(item: PathItem) {
  return `/path#item-${encodeURIComponent(item.id)}`;
}

function taskUrl(item: PathItem) {
  if (item.task_type === "knowledge")
    return item.evidence.course_source ? pathItemUrl(item) : `/graph?center=${item.target_id}`;
  if (item.task_type === "project") return `/projects/${item.target_id}`;
  return `/practice/${item.target_id}`;
}

export default function Dashboard({ user }: { user: User }) {
  const submissions = useQuery({ queryKey: ["submissions"], queryFn: () => api<Submission[]>("/submissions") });
  const path = useQuery({ queryKey: ["path"], queryFn: () => api<LearningPath | null>("/learning/path") });
  const problems = useQuery({ queryKey: ["problems"], queryFn: () => api<Problem[]>("/problems") });
  const health = useQuery({ queryKey: ["health"], queryFn: () => api<Health>("/health") });
  const knowledge = useQuery({
    queryKey: ["knowledge"],
    queryFn: () => api<{ id: string; name: string; chapter: string }[]>("/knowledge"),
  });
  if (submissions.isLoading || path.isLoading || problems.isLoading) return <Loading />;
  const submissionsList = submissions.data ?? [];
  const problemList = problems.data ?? [];
  const items = path.data?.items ?? [];
  const upcoming = items.filter((item) => !item.completed);
  const next = upcoming[0];
  const completed = items.length - upcoming.length;
  const hasGap = next?.evidence.resource_gap === true;
  const isBlocked = next?.admission?.ready === false;
  const isMissingPrerequisites = isBlocked && Boolean(next?.admission?.missing_knowledge_ids.length);
  const nextUrl = !next ? "/path" : hasGap || isBlocked ? pathItemUrl(next) : taskUrl(next);
  const nextLabel = !path.data
    ? "去安排"
    : !next
      ? "查看计划"
      : hasGap
        ? "查看说明"
        : isBlocked
          ? isMissingPrerequisites
            ? "查看先修要求"
            : "查看资源状态"
          : next.task_type === "knowledge"
            ? "去阅读"
            : next.task_type === "project"
              ? "查看项目"
              : "去做题";
  const chapterOf = (id: string) =>
    knowledge.data?.find((k) => k.id === id)?.chapter;
  const nextTitle = !path.data
    ? "先完成一次练习，系统会安排下一步"
    : !next
      ? items.length
        ? "这一轮任务已完成"
        : "还没有可执行的任务"
      : hasGap
        ? `缺少配套内容：${next.title}`
        : isBlocked
          ? isMissingPrerequisites
            ? `先补基础：${next.title}`
            : `暂时打不开：${next.title}`
          : next.task_type === "knowledge"
            ? knowledgeTitle(next.title, chapterOf(next.target_id))
            : next.title;
  const nextDescription = !path.data
    ? "完成任意一道练习后，系统会依据真实评测证据安排阅读与练习的顺序。"
    : !next
      ? items.length
        ? "可以继续选一门课程阅读，或者做几道题更新学习记录。"
        : "先去课程里读一节，或做一道练习。"
      : hasGap
        ? "这一步缺少可用的课程内容，请查看说明或联系教师。"
        : isBlocked
          ? next.admission?.message || "先修条件尚未满足。"
          : next.reason;
  return (
    <>
      <PageTitle
        eyebrow="我的学习"
        title={`${user.display_name}，继续学习吧`}
        description="接着上次的进度，或者直接看下一步该做什么。"
      />
      <LearningCourses compact />
      <section className="welcome-banner">
        <div className="welcome-content">
          <Badge tone="mint">
            <Sparkles size={13} /> 下一步
          </Badge>
          <h2>{nextTitle}</h2>
          {next?.task_type === "knowledge" &&
            knowledgeSubtitle(next.title, chapterOf(next.target_id)) && (
              <p className="fine">
                {knowledgeSubtitle(next.title, chapterOf(next.target_id))}
              </p>
            )}
          <p>{nextDescription}</p>
          <Link className="primary" to={nextUrl}>
            {nextLabel}
            <ArrowRight size={16} />
          </Link>
        </div>
        <div className="next-progress">
          <span>学习计划</span>
          <strong>{path.data ? `${completed} / ${items.length}` : "待安排"}</strong>
          <small>{path.data ? "项任务已完成" : "完成一次练习后自动生成"}</small>
          {items.length > 0 && (
            <div
              className="next-progress-track"
              role="progressbar"
              aria-label="当前学习路径完成进度"
              aria-valuenow={completed}
              aria-valuemin={0}
              aria-valuemax={items.length}
            >
              <i style={{ width: `${(completed / items.length) * 100}%` }} />
            </div>
          )}
          <Link to="/path">
            查看完整计划 <ArrowRight size={14} />
          </Link>
        </div>
      </section>
      <Panel title="最近提交" action={<More to="/practice">全部题目</More>}>
        {submissions.error ? (
          <ErrorBox error={submissions.error} />
        ) : submissionsList.length ? (
          <div className="recent-list">
            {submissionsList.slice(0, 4).map((s) => (
              <Link key={s.id} to={`/practice/${s.problem_id}?submission=${s.id}`}>
                <span className={`result-dot ${s.status === "accepted" ? "success" : "pending"}`} />
                <div>
                  <h3>{problemList.find((p) => p.id === s.problem_id)?.title || "练习记录"}</h3>
                  <small>{new Date(s.created_at).toLocaleString("zh-CN")}</small>
                </div>
                <Badge tone={s.status === "accepted" ? "mint" : "neutral"}>
                  {statusLabel[s.status]}
                </Badge>
              </Link>
            ))}
          </div>
        ) : (
          <Empty>
            <Code2 size={30} />
            <h3>还没有提交记录</h3>
            <p>完成第一道练习，开始积累学习记录。</p>
            <More to="/practice">去做第一题</More>
          </Empty>
        )}
      </Panel>
      {health.data && !health.data.judge_configured && (
        <div className="notice">
          在线评测暂未配置：可以阅读和写代码，提交时会明确提示。
        </div>
      )}
    </>
  );
}
