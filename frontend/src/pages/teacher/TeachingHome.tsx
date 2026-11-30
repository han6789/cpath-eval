import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NavigateFunction } from "react-router-dom";
import { ArrowRight, BookOpen, FileText, GraduationCap, Network, Search, Users, Code2, Plus, CheckCircle2 } from "lucide-react";
import { api, post } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { continuePreparationHref, teacherHref } from "../../app/navigation";
import type { CourseEdition } from "../../curriculumTypes";
import type { Preparation } from "./CoursePreparation";
import { readAuthoringPosition } from "./authoringPosition";

export type ManagedCourse = {
  id: string; title: string; description: string; published_id: string | null; number: number | null;
  section_count: number; lesson_count: number; document_count: number; indexed_count: number;
  problem_count: number; student_count: number; draft_count: number;
  workflow?: { stage: "materials" | "curriculum" | "overview"; label: string; detail: string };
};
export const courseWorkspace = (workspace: string, course: string) =>
  teacherHref(workspace, { courseId: course });

function workflowFor(course: ManagedCourse, progress?: Preparation) {
  if (progress?.course_id === course.id) {
    if (progress.edition_status === "in_review") return { stage: "curriculum" as const, label: "检查并发布", detail: progress.next.label };
    if (progress.edition_status === "approved") return { stage: "curriculum" as const, label: "检查并发布", detail: progress.next.label };
    if (progress.edition_status === "draft") return { stage: "curriculum" as const, label: "继续编辑", detail: progress.next.label };
    if (progress.edition_status === "rejected") return { stage: "curriculum" as const, label: "核对审核意见", detail: progress.next.label };
    if (progress.edition_status === "published") return { stage: "curriculum" as const, label: "修改课程", detail: `学生当前读取第 ${progress.published_number ?? course.number ?? "—"} 版。可直接编写新版本。` };
    return { stage: "curriculum" as const, label: "直接编写", detail: "从课程目录和正文开始；教学资料可以稍后添加。" };
  }
  if (course.published_id && !course.draft_count) return { stage: "curriculum" as const, label: "修改课程", detail: `学生当前读取第 ${course.number ?? "—"} 版。可直接编写新版本。` };
  if (course.draft_count) return { stage: "curriculum" as const, label: "继续编辑", detail: "继续当前版本，完成正文与发布检查。" };
  return { stage: "curriculum" as const, label: "直接编写", detail: "从课程目录和正文开始；教学资料可以稍后添加。" };
}

function targetHref(course: string, target: Preparation["next"]["target"]) {
  return teacherHref(target.workspace, { courseId: course, editionId: target.edition_id || undefined }, new URLSearchParams(target.params));
}

function editingDraftHref(course: string, edition: CourseEdition, navigate: NavigateFunction) {
  const position = readAuthoringPosition(course, edition.id);
  const params = new URLSearchParams({ tool: "edit", editor: position?.workspace ?? "lessons" });
  if (position?.section) params.set("section", position.section);
  navigate(teacherHref("curriculum", { courseId: course, editionId: edition.id }, params));
}

export default function TeachingHome() {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const courses = useQuery({ queryKey: ["managed-courses"], queryFn: () => api<ManagedCourse[]>("/teacher/course-management") });
  const client = useQueryClient();
  const edit = useMutation({
    retry: false,
    mutationFn: (course: ManagedCourse) => post<CourseEdition>(`/teacher/course-management/${encodeURIComponent(course.id)}/editing-draft`, { expected_edition_id: course.published_id ?? null }),
    onSuccess: (edition, course) => {
      if (edition.course_id !== course.id) return;
      for (const key of ["course-editions", "curriculum-editions", "managed-courses"])
        void client.invalidateQueries({ queryKey: [key] });
      editingDraftHref(course.id, edition, navigate);
    },
    onError: () => void client.invalidateQueries({ queryKey: ["managed-courses"] }),
  });
  const progress = useQueries({ queries: (courses.data ?? []).map(course => ({
    queryKey: ["course-preparation", course.id, null],
    queryFn: ({ signal }: { signal: AbortSignal }) => api<Preparation>(`/teacher/course-management/${encodeURIComponent(course.id)}/preparation`, { signal }),
    retry: false,
    staleTime: 15000,
    refetchOnWindowFocus: true,
  })) });
  const overview = useQuery({ queryKey: ["teacher-overview"], queryFn: () => api<{
    students: { id: string }[]; submission_count: number; accepted_count: number;
  }>("/teacher/overview") });
  if (courses.isLoading) return <Loading />;
  if (courses.error) return <><ErrorBox error={courses.error} /><button className="secondary" onClick={() => void courses.refetch()}>重新读取课程</button></>;
  const list = courses.data || [];
  const visible = list.filter(c => `${c.title} ${c.description}`.toLowerCase().includes(query.trim().toLowerCase()));
  const current = list.find(c => c.id === params.get("course")) || list[0];
  const href = (workspace: string, c = current) => teacherHref(workspace, c ? { courseId: c.id, editionId: params.get("course") === c.id ? params.get("edition") || c.published_id || undefined : c.published_id || undefined } : {});
  return <>
    <div className="studio-teaching-home spring-teaching-home">
    <header className="spring-teacher-intro"><div><span className="studio-overline">教学工作台</span><h1>教学，让好奇生长<span>。</span></h1><p>从手边这门课开始，备好下一节，关注每一步学习。</p></div><Link className="secondary" to="/teacher/courses"><Plus size={17} />创建或管理课程</Link></header>
    <div className="studio-dashboard-grid spring-teaching-stage"><section className="spring-teaching-main">
    <div className="spring-section-heading"><h2>继续手边的课程</h2><Link to="/teacher/courses" className="text-link">全部课程 <ArrowRight size={15} /></Link></div>
    <label className="studio-search"><Search size={17} /><input aria-label="搜索教学课程" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索课程名称或介绍" /><span>{list.length} 门课程</span></label>
    {!list.length ? <Empty><BookOpen size={30} /><h3>从第一门课程开始</h3><p>填写课程名称即可开始编写，资料和课程介绍可以稍后完善。</p><Link className="primary" to="/teacher/courses">创建第一门课程 <ArrowRight size={15} /></Link></Empty> : !visible.length ? <Empty><Search size={28} /><p>没有匹配的课程，请调整搜索内容。</p><button className="secondary" onClick={() => setQuery("")}>清空搜索</button></Empty> :
      <div className="studio-teaching-courses">{visible.map(c => {
        const progressIndex = (courses.data ?? []).findIndex(row => row.id === c.id);
        const preparation = progress[progressIndex]?.data?.course_id === c.id ? progress[progressIndex].data : undefined;
        const workflow = workflowFor(c, preparation);
        const pendingPublish = ["in_review", "approved"].includes(preparation?.edition_status || "");
        const actionLabel = edit.isPending && edit.variables?.id === c.id ? "正在打开草稿…" : workflow.label;
        const action = pendingPublish && preparation?.edition_id
          ? <Link className="primary" to={targetHref(c.id, preparation.next.target)}>{actionLabel} <ArrowRight size={15} /></Link>
          : preparation?.edition_status === "draft" || preparation?.edition_status === "rejected" || !preparation && c.draft_count > 0
            ? <Link className="primary" to={continuePreparationHref(c.id)}>{actionLabel} <ArrowRight size={15} /></Link>
            : <button className="primary" disabled={edit.isPending || progress[progressIndex]?.isLoading} onClick={() => edit.mutate(c)}>{actionLabel} <ArrowRight size={15} /></button>;
        return <article className="studio-teaching-course" key={c.id}>
        <div className="teaching-course-monogram" aria-hidden="true"><span>教 · 学 · 生长</span><img src="/art/course-growth.svg" alt="" /></div>
        <div className="studio-course-body"><div className="studio-card-status"><Badge tone={c.published_id ? "mint" : "amber"}>{c.published_id ? `已发布 · 第 ${c.number} 版` : "准备中"}</Badge><span>{c.draft_count} 个未发布版本</span></div>
        <h3>{c.title}</h3><p className="studio-course-description">{c.description || "暂无课程介绍，可在课程管理中查看课程信息。"}</p>
        <div className="studio-course-facts"><span><FileText size={14} />{c.document_count} 份资料</span><span><BookOpen size={14} />{c.section_count} 个小节</span><span><Users size={14} />{c.student_count} 位学生</span></div>
        <div className="studio-course-next"><strong>{workflow.label}</strong><span>{workflow.detail}</span></div>
        {edit.error && edit.variables?.id === c.id && <ErrorBox error={edit.error} />}
        <div className="studio-course-actions">{action}<Link className="text-link" to={href("overview", c)}>查看班级学情</Link><Link className="text-link" to={href("materials", c)}>教学资料</Link><Link className="text-link" to={href("problems", c)}>题目管理</Link></div></div>
      </article>})}</div>}
    </section><aside className="studio-dashboard-aside">
      <section className="spring-teaching-overview" aria-label="教学概况"><h2>此刻，教学之间</h2><div className="studio-metrics teaching-home-metrics">
        <div><BookOpen size={18} /><span>我的课程</span><strong>{list.length}<small>门</small></strong><p>{list.filter(c => c.published_id).length} 门课程已发布</p></div>
        <div><Users size={18} /><span>班级学生</span><strong>{overview.error ? "—" : overview.data?.students.length ?? "—"}<small>人</small></strong><p>按实际选课去重</p></div>
        <div><Code2 size={18} /><span>编程提交</span><strong>{overview.error ? "—" : overview.data?.submission_count ?? "—"}<small>次</small></strong><p>{overview.isLoading ? "正在读取学习记录…" : overview.data && !overview.error ? `${overview.data.accepted_count} 次全部通过` : "学习数据暂不可用"}</p></div>
      </div>{overview.error && <ErrorBox error={overview.error} />}</section>
      <Panel title="本课快捷入口"><p className="teaching-current-course">{current ? current.title : "创建课程后开始备课"}</p><nav className="studio-quick-links">{[["materials", "教学资料", FileText], ["graph", "课程知识图谱", Network], ["curriculum", "课程编排与发布", GraduationCap]].map(([id, text, Icon]) => { const I = Icon as typeof BookOpen; return <Link key={String(id)} to={href(String(id))}><I size={18} /><span>{String(text)}</span><ArrowRight size={15} /></Link>; })}</nav></Panel>
      <section className="teaching-publish-note"><CheckCircle2 size={23} /><h2>准备好了，再发布。</h2><p>编辑中的内容先保留为草稿。核对正文与练习后，明确发布，学生才能看到新版本。</p><Link className="text-link" to={current ? continuePreparationHref(current.id) : "/teacher/courses"}>继续完善课程 <ArrowRight size={15} /></Link></section>
    </aside></div>
    <details className="workflow-guide studio-workflow-guide spring-workflow-guide"><summary><span>第一次备课？</span>查看备课与发布流程</summary>
      <div className="teaching-steps">{[
        ["01", "建立课程", "填课程名称，开始编写。", "courses", BookOpen],
        ["02", "完善教学内容", "直接写课，或从教材整理内容。", "curriculum", FileText],
        ["03", "准备练习", "给课程配置合适的题目。", "problems", Code2],
        ["04", "预览并发布", "核对学生视角，确认后发布。", "curriculum", GraduationCap],
      ].map(([number, title, description, workspace, Icon]) => {
        const StepIcon = Icon as typeof BookOpen;
        return <Link key={String(number)} to={href(String(workspace))}><span className="step-number">{String(number)}</span><StepIcon size={20} /><h3>{String(title)}</h3><p>{String(description)}</p></Link>;
      })}</div>
    </details></div>
  </>;
}
