import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, RefreshCw } from "lucide-react";
import { api } from "../../api";
import { ErrorBox, Loading } from "../../components";
import { teacherHref } from "../../app/navigation";

type Target = {
  workspace: "materials" | "curriculum";
  edition_id: string | null;
  params: Record<string, string>;
};
export type Preparation = {
  course_id: string;
  title: string;
  active: boolean;
  published_number: number | null;
  edition_id: string | null;
  next: { label: string; target: Target };
  steps: { id: string; label: string; state: "available" | "empty" | "attention" | "working"; detail: string; target: Target }[];
};

export default function CoursePreparation({ course, editionId, resume, current }: {
  course: string; editionId?: string; resume: boolean; current: string;
}) {
  const cache = useQueryClient(), navigate = useNavigate();
  const query = useQuery({
    queryKey: ["course-preparation", course, resume ? null : editionId || null],
    queryFn: ({ signal }) => api<Preparation>(
      `/teacher/course-management/${encodeURIComponent(course)}/preparation` +
      (!resume && editionId ? `?edition_id=${encodeURIComponent(editionId)}` : ""), { signal }),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: q => q.state.data?.active ? 3000 : false,
  });
  // Existing authoring mutations remain authoritative. Refresh metadata after a save,
  // adoption, review or publication, without adding side effects to those workflows.
  useEffect(() => cache.getMutationCache().subscribe(event => {
    if (event.type === "updated" && event.action.type === "success")
      void cache.invalidateQueries({ queryKey: ["course-preparation", course] });
  }), [cache, course]);
  const href = (t: Target) => teacherHref(t.workspace, { courseId: course, editionId: t.edition_id || undefined }, new URLSearchParams(t.params));
  const row = query.data;
  useEffect(() => {
    if (resume && row && !query.isFetching && !query.error && row.course_id === course)
      navigate(href(row.next.target), { replace: true });
  }, [resume, row, course, query.isFetching, query.error, navigate]);
  return <section className="course-preparation" aria-label="课程备课工作区">
    <div className="preparation-heading">
      <div><span className="studio-overline">课程备课工作区</span><h2>{row?.course_id === course ? row.title : "正在读取课程进度"}</h2>
        <p className="fine">{!row ? "发布状态待读取。" : row.published_number ? `学生当前读取第 ${row.published_number} 版。` : "尚无正式发布版。"} 进度来自已保存记录，来源与发布条件仍由原流程复核。</p></div>
      <button type="button" className="text-link" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw size={14} />刷新进度</button>
    </div>
    {query.isLoading ? <Loading /> : query.error ? <ErrorBox error={query.error} /> : row && <>
      <div className="preparation-next"><div><strong>{row.next.label}</strong><p className="fine">继续已有任务，不会自动生成、采纳、建索引或发布。</p></div>
        <Link className="primary" to={href(row.next.target)}>继续备课 <ArrowRight size={16} /></Link></div>
      <nav aria-label="备课流程" className="preparation-steps">{row.steps.map((step, index) => <Link key={step.id} to={href(step.target)} data-state={step.state} aria-current={current === step.id ? "step" : undefined}>
        <strong>{index + 1} · {step.label}</strong><span>{step.detail}</span>
      </Link>)}</nav>
    </>}
    <div className="preparation-other">
      <span className="studio-overline">其它入口</span>
      <Link to={teacherHref("curriculum", { courseId: course }, new URLSearchParams({ tool: "draft" }))}>AI 整课草稿 · 修改与审核</Link>
      <Link to={teacherHref("curriculum", { courseId: course, editionId: resume ? undefined : editionId }, new URLSearchParams({ tool: "edit", editor: "structure" }))}>直接编写课程</Link>
      <Link to={teacherHref("problems", { courseId: course })}>配置题目</Link>
    </div>
  </section>;
}
