import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Code2, MessagesSquare } from "lucide-react";
import { api, statusLabel } from "../api";
import { Badge, Empty, ErrorBox, Loading, More, Panel } from "../components";
import type { Health, Problem, Submission, User } from "../types";
import LearningCourses from "./courses/LearningCourseCard";
import LearningArt from "../components/LearningArt";
import "./learning-spring.css";

export default function Dashboard({ user }: { user: User }) {
  const submissions = useQuery({ queryKey: ["submissions"], queryFn: () => api<Submission[]>("/submissions") });
  const problems = useQuery({ queryKey: ["problems"], queryFn: () => api<Problem[]>("/problems") });
  const health = useQuery({ queryKey: ["health"], queryFn: () => api<Health>("/health") });
  const submissionsList = submissions.data ?? [];
  const problemList = problems.data ?? [];
  return (
    <div className="learning-hub spring-hub">
      <header className="hub-greeting"><p><span className="greeting-dot" />{user.display_name}，欢迎回来</p><Link className="text-link" to="/report">学习记录 <ArrowRight size={16} /></Link></header>
      <section className="hub-opening" aria-label="学习起点">
        <div className="hub-story"><span className="studio-overline">从好奇，到真正理解</span><h1>让想法，<br /><em>生长成代码。</em></h1><p>读懂一个概念，动手验证它。<br />按自己的节奏，把下一步走扎实。</p><LearningArt /><span className="hub-art-caption">阅读 <i /> 实践 <i /> 理解</span></div>
        <LearningCourses compact />
      </section>
      <div className="hub-lower"><div className="learning-hub-main">
      <section className="learning-modes" aria-labelledby="learning-modes-title">
        <header className="workspace-heading"><div><span className="studio-overline">两种方式，同一个目标</span><h2 id="learning-modes-title">选择你的学习方式</h2></div><Link className="text-link" to="/plan">查看学习规划 <ArrowRight size={15} /></Link></header>
        <div className="learning-mode-grid">
          <Link className="learning-mode-card checkpoint" to="/plan?mode=checkpoint"><div className="mode-card-heading"><span>一步，一次突破</span><ArrowRight size={22} /></div><LearningArt kind="checkpoint" /><h3>闯关学习</h3><p>一次专注一个知识点。学懂、检查，再向前一步。</p><span className="learning-mode-link">循序渐进，打好基础</span></Link>
          <Link className="learning-mode-card spiral" to="/plan?mode=spiral"><div className="mode-card-heading"><span>每一轮，都有新理解</span><ArrowRight size={22} /></div><LearningArt kind="spiral" /><h3>迭代学习</h3><p>先看全貌，再巩固、应用。从熟悉的地方发现新问题。</p><span className="learning-mode-link">快速概览 · 练习巩固 · 进阶应用</span></Link>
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
