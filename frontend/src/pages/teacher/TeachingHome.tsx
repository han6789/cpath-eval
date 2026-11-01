import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BookOpen, FileText, GraduationCap, Sparkles, Network, Search, Users, Code2, Plus } from "lucide-react";
import { api } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { teacherHref } from "../../app/navigation";
import { CourseCover, StudioHeading } from "../../components/Studio";

export type ManagedCourse = {
  id: string; title: string; description: string; published_id: string | null; number: number | null;
  section_count: number; lesson_count: number; document_count: number; indexed_count: number;
  problem_count: number; student_count: number; draft_count: number;
  workflow?: { stage: "materials" | "curriculum" | "overview"; label: string; detail: string };
};
export const courseWorkspace = (workspace: string, course: string) =>
  teacherHref(workspace, { courseId: course });

function workflowFor(course: ManagedCourse) {
  if (course.workflow) return course.workflow;
  if (course.published_id && course.draft_count) return { stage: "curriculum" as const, label: "继续课程编排", detail: "继续当前草稿，完成正文和发布检查。" };
  if (!course.document_count) return { stage: "materials" as const, label: "上传教学资料", detail: "先上传教学资料，开始课程知识构建。" };
  if (course.indexed_count < course.document_count) return { stage: "materials" as const, label: "完成资料索引", detail: "仍有资料需要完成索引。" };
  if (!course.published_id) return { stage: "curriculum" as const, label: "继续课程编排", detail: "完成课程结构、正文和发布检查。" };
  return { stage: "overview" as const, label: "查看学生学情", detail: "根据真实学习数据调整教学。" };
}

export default function TeachingHome() {
  const [query, setQuery] = useState("");
  const [params] = useSearchParams();
  const courses = useQuery({ queryKey: ["managed-courses"], queryFn: () => api<ManagedCourse[]>("/teacher/course-management") });
  const overview = useQuery({ queryKey: ["teacher-overview"], queryFn: () => api<{
    students: { id: string }[]; submission_count: number; accepted_count: number;
  }>("/teacher/overview") });
  if (courses.isLoading) return <Loading />;
  if (courses.error) return <ErrorBox error={courses.error} />;
  const list = courses.data || [];
  const visible = list.filter(c => `${c.title} ${c.description}`.toLowerCase().includes(query.trim().toLowerCase()));
  const current = list.find(c => c.id === params.get("course")) || list[0];
  const href = (workspace: string, c = current) => teacherHref(workspace, c ? { courseId: c.id, editionId: params.get("course") === c.id ? params.get("edition") || c.published_id || undefined : c.published_id || undefined } : {});
  return <>
    <div className="studio-teaching-home">
    <div className="studio-metrics">
      <div><BookOpen size={19} /><span>我的课程</span><strong>{list.length}<small>门</small></strong><p>{list.filter(c => c.published_id).length} 门已有正式版本</p></div>
      <div><FileText size={19} /><span>教学资料</span><strong>{list.reduce((n, c) => n + c.document_count, 0)}<small>份</small></strong><p>{list.reduce((n, c) => n + c.indexed_count, 0)} 份已建立索引</p></div>
      <div><Users size={19} /><span>班级学生</span><strong>{overview.error ? "—" : overview.data?.students.length ?? "—"}<small>人</small></strong><p>按实际选课去重</p></div>
      <div><Code2 size={19} /><span>实际提交</span><strong>{overview.error ? "—" : overview.data?.submission_count ?? "—"}<small>次</small></strong><p>{overview.data && !overview.error ? `${overview.data.accepted_count} 次全部通过` : "学习数据暂不可用"}</p></div>
    </div>
    {overview.error && <ErrorBox error={overview.error} />}
    <div className="studio-dashboard-grid"><section>
    <StudioHeading label="COURSES / 教学空间" title="课程工作区" action={<Link to="/teacher/courses" className="secondary"><Plus size={16} />管理我的课程</Link>}>资料、内容与学生学习，都从课程出发。</StudioHeading>
    <label className="studio-search"><Search size={17} /><input aria-label="搜索教学课程" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索课程名称或介绍" /><span>{list.length} 门课程</span></label>
    {!list.length ? <Empty>从“课程管理”创建第一门课程，然后上传教学资料。</Empty> : !visible.length ? <Empty>没有匹配的课程，请调整搜索内容。</Empty> :
      <div className="studio-teaching-courses">{visible.map(c => { const workflow = workflowFor(c); return <article className="studio-teaching-course" key={c.id}>
        <CourseCover compact />
        <div className="studio-course-body"><div className="studio-card-status"><Badge tone={c.published_id ? "mint" : "amber"}>{c.published_id ? `已发布 · 第 ${c.number} 版` : "准备中"}</Badge><span>{c.draft_count} 个未发布版本</span></div>
        <h3>{c.title}</h3><p className="studio-course-description">{c.description || "暂无课程介绍，可在课程管理中查看课程信息。"}</p>
        <div className="studio-course-facts"><span><FileText size={14} />{c.document_count} 份资料</span><span><BookOpen size={14} />{c.section_count} 个小节</span><span><Users size={14} />{c.student_count} 位学生</span></div>
        <div className="studio-course-next"><strong>{workflow.label}</strong><span>{workflow.detail}</span></div>
        <div className="studio-course-actions"><Link className="primary" to={href(workflow.stage, c)}>{workflow.stage === "overview" ? "查看学情" : "继续备课"} <ArrowRight size={15} /></Link><Link className="text-link" to={href("materials", c)}>教学资料</Link><Link className="text-link" to={href("graph", c)}>知识图谱</Link><Link className="text-link" to={href("problems", c)}>题目管理</Link></div></div>
      </article>})}</div>}
    </section><aside className="studio-dashboard-aside">
      <section className="studio-ai-card"><span className="studio-icon-ai"><Sparkles size={21} /></span><span className="studio-overline">AI ASSISTED TEACHING</span><h2>让备课更有条理</h2><p>从真实资料中提炼知识，再由你决定课程内容。</p><Link className="studio-ai-link" to={href("materials")}>进入资料与知识构建 <ArrowRight size={16} /></Link><small>AI 生成候选 · 教师审核后发布</small></section>
      <Panel title="课程快捷入口"><nav className="studio-quick-links">{[["materials", "教学资料", FileText], ["graph", "课程知识图谱", Network], ["curriculum", "课程编排与发布", GraduationCap]].map(([id, text, Icon]) => { const I = Icon as typeof BookOpen; return <Link key={String(id)} to={href(String(id))}><I size={18} /><span>{String(text)}</span><ArrowRight size={15} /></Link>; })}</nav><p className="fine">{current ? `当前：${current.title}` : "选择课程后继续教学准备"}</p></Panel>
    </aside></div>
    <Panel title="待处理任务" className="studio-pending-tasks">
      {!list.length ? <Empty>创建课程后，这里会根据真实资料、版本和发布状态显示下一步。</Empty> : <div className="studio-task-list">{list.map(c => ({ course: c, workflow: workflowFor(c) })).filter(item => item.workflow.stage !== "overview").slice(0, 5).map(({ course: c, workflow }) => <Link key={c.id} to={href(workflow.stage, c)}><span><strong>{workflow.label}</strong><small>{c.title} · {workflow.detail}</small></span><ArrowRight size={16} /></Link>)}{list.every(c => workflowFor(c).stage === "overview") && <p className="fine">当前没有待处理备课任务。可以进入学习分析查看学生反馈。</p>}</div>}
    </Panel>
    <Panel title="备课与发布流程" className="workflow-guide studio-workflow-guide">
      <div className="teaching-steps">{[
        ["01", "建立课程", "填写课程目标，选择现有班级学生。", "courses", BookOpen],
        ["02", "整理教学资料", "上传文档，核对原文与检索索引。", "materials", FileText],
        ["03", "AI 辅助备课", "抽取知识候选，编排小节并编辑正文。", "curriculum", Sparkles],
        ["04", "审核与发布", "核对内容与练习，再发布给学生。", "curriculum", GraduationCap],
      ].map(([number, title, description, workspace, Icon]) => {
        const StepIcon = Icon as typeof BookOpen;
        return <Link key={String(number)} to={href(String(workspace))}><span className="step-number">{String(number)}</span><StepIcon size={20} /><h3>{String(title)}</h3><p>{String(description)}</p></Link>;
      })}</div>
    </Panel></div>
  </>;
}
