import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BookOpen, Code2, Flag, MessagesSquare, Route } from "lucide-react";
import { api, statusLabel } from "../api";
import { Badge, Empty, ErrorBox, Loading, More, PageTitle, Panel } from "../components";
import type { Health, Problem, Submission, User } from "../types";
import LearningCourses from "./courses/LearningCourseCard";

export default function Dashboard({ user }: { user: User }) {
  const submissions = useQuery({ queryKey: ["submissions"], queryFn: () => api<Submission[]>("/submissions") });
  const problems = useQuery({ queryKey: ["problems"], queryFn: () => api<Problem[]>("/problems") });
  const health = useQuery({ queryKey: ["health"], queryFn: () => api<Health>("/health") });
  const submissionsList = submissions.data ?? [];
  const problemList = problems.data ?? [];
  return (
    <div className="learning-hub">
      <PageTitle
        eyebrow="学习中心"
        title={`${user.display_name}，继续学习吧`}
        description="从课程接着学，在练习中找到进步的方向。"
        action={<Link className="secondary" to="/report">查看学习记录 <ArrowRight size={16} /></Link>}
      />
      <section className="learning-welcome" aria-labelledby="learning-welcome-title">
        <div><span className="studio-overline">保持自己的节奏</span><h2 id="learning-welcome-title">每次学懂一点，离目标更近一步。</h2><p>继续上次的课程，也可以选择适合自己的学习方式。</p><Link className="primary" to="/courses"><BookOpen size={17} />进入我的课程 <ArrowRight size={16} /></Link></div>
        <div className="learning-welcome-note"><Route size={25} /><strong>让下一步更清楚</strong><span>课程阅读 · 练习检验 · 适时回顾</span></div>
      </section>
      <div className="learning-hub-grid"><div className="learning-hub-main">
      <LearningCourses compact />
      <section className="learning-modes" aria-labelledby="learning-modes-title">
        <header className="workspace-heading"><div><span className="studio-overline">两种方式，同一个目标</span><h2 id="learning-modes-title">选择你的学习方式</h2></div><Link className="text-link" to="/plan">查看学习规划 <ArrowRight size={15} /></Link></header>
        <div className="learning-mode-grid">
          <Link className="learning-mode-card checkpoint" to="/plan?mode=checkpoint"><span className="learning-mode-icon"><Flag size={22} /></span><h3>闯关学习</h3><p>按知识顺序逐步学习，用练习检查理解，再进入下一步。</p><span className="learning-mode-link">适合循序渐进地打好基础 <ArrowRight size={16} /></span></Link>
          <Link className="learning-mode-card spiral" to="/plan?mode=spiral"><span className="learning-mode-icon"><Route size={22} /></span><h3>迭代学习</h3><p>先建立知识全貌，再练习巩固，最后逐步深入。</p><span className="learning-mode-link">快速概览 · 练习巩固 · 进阶应用 <ArrowRight size={16} /></span></Link>
        </div>
      </section>
      </div><aside className="learning-hub-aside" aria-label="练习与学习支持">
      <Panel title="最近提交" action={<More to="/practice">去练习</More>}>
        {submissions.isLoading ? <Loading /> : submissions.error ? (
          <><ErrorBox error={submissions.error} /><button className="secondary" onClick={() => void submissions.refetch()}>重新读取记录</button></>
        ) : submissionsList.length ? (
          <div className="recent-list">
            {submissionsList.slice(0, 4).map((s) => (
              <Link key={s.id} to={`/practice/${encodeURIComponent(s.problem_id)}?${new URLSearchParams({ submission: s.id, ...(s.course_id ? { course: s.course_id } : {}) })}`}>
                <span className={`result-dot ${s.status === "accepted" ? "success" : "pending"}`} />
                <div>
                  <h3>{problemList.find((p) => p.id === s.problem_id)?.title || "练习记录"}</h3>
                  <small>{new Date(s.created_at).toLocaleString("zh-CN")}</small>
                </div>
                <Badge tone={s.status === "accepted" ? "mint" : "neutral"}>
                  {statusLabel[s.status] || s.status}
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
      <section className="learning-support-card"><span className="learning-support-icon"><MessagesSquare size={21} /></span><h2>卡住了？一起想一想。</h2><p>带着问题找 AI 学伴，或回到课程核对知识与示例。</p><Link className="text-link" to="/chat">向 AI 学伴提问 <ArrowRight size={15} /></Link></section>
      </aside></div>
      {health.data && !health.data.judge_configured && (
        <div className="notice">
          在线评测暂未配置：可以阅读和写代码，提交时会明确提示。
        </div>
      )}
    </div>
  );
}
