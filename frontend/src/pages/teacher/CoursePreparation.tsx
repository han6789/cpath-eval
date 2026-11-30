import { useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, RefreshCw } from "lucide-react";
import { api, post } from "../../api";
import { ErrorBox, Loading } from "../../components";
import { teacherHref } from "../../app/navigation";
import type { CourseEdition } from "../../curriculumTypes";
import { readAuthoringPosition } from "./authoringPosition";
import "./authoringWorkspace.css";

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
  published_id?: string | null;
  edition_id: string | null;
  edition_status?: CourseEdition["status"] | null;
  next: { label: string; target: Target };
  steps: { id: string; label: string; state: "available" | "empty" | "attention" | "working"; detail: string; target: Target }[];
};

export default function CoursePreparation({ course, editionId, resume, current }: {
  course: string; editionId?: string; resume: boolean; current: string;
}) {
  const cache = useQueryClient(), navigate = useNavigate();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const query = useQuery({
    queryKey: ["course-preparation", course, resume ? null : editionId || null],
    queryFn: ({ signal }) => api<Preparation>(
      `/teacher/course-management/${encodeURIComponent(course)}/preparation` +
      (!resume && editionId ? `?edition_id=${encodeURIComponent(editionId)}` : ""), { signal }),
    retry: false, staleTime: 0, refetchOnMount: "always",
    refetchInterval: q => q.state.data?.active ? 3000 : false,
  });
  useEffect(() => cache.getMutationCache().subscribe(event => {
    if (event.type === "updated" && event.action.type === "success")
      void cache.invalidateQueries({ queryKey: ["course-preparation", course] });
  }), [cache, course]);
  const href = (t: Target) => {
    const params = new URLSearchParams(t.params);
    const position = t.edition_id ? readAuthoringPosition(course, t.edition_id) : null;
    if (position && t.workspace === "curriculum" && params.get("tool") === "edit" && params.get("editor") !== "release") {
      if (!params.has("section") && position.section) params.set("section", position.section);
      if (resume) params.set("editor", position.workspace);
    }
    return teacherHref(t.workspace, { courseId: course, editionId: t.edition_id || undefined }, params);
  };
  const row = query.data?.course_id === course ? query.data : undefined;
  useEffect(() => {
    if (!resume || !row || query.isFetching || query.error) return;
    const position = row.edition_status === "draft" && row.edition_id ? readAuthoringPosition(course, row.edition_id) : null;
    const next: Target = position ? { workspace: "curriculum", edition_id: row.edition_id, params: { tool: "edit", editor: position.workspace } } : row.next.target;
    navigate(href(next), { replace: true });
  }, [resume, row, query.isFetching, query.error, navigate]);
  const edit = useMutation({
    retry: false,
    mutationFn: () => post<CourseEdition>(`/teacher/course-management/${encodeURIComponent(course)}/editing-draft`, {
      expected_edition_id: row?.published_id ?? null,
    }),
    onSuccess: next => {
      if (!mounted.current || next.course_id !== course) return;
      for (const key of ["course-editions", "curriculum-editions", "managed-courses"])
        void cache.invalidateQueries({ queryKey: [key] });
      const position = readAuthoringPosition(course, next.id);
      navigate(teacherHref("curriculum", { courseId: course, editionId: next.id }, new URLSearchParams({ tool: "edit", editor: "lessons", ...(position?.section ? { section: position.section } : {}) })));
    },
  });
  const materials = row?.steps.find(s => s.id === "materials");
  const outline = row?.steps.find(s => s.id === "outline");
  const body = row?.steps.find(s => s.id === "body");
  const release = row?.steps.find(s => s.id === "release");
  const writing = body && body.state !== "empty" ? body : outline;
  const stages = [
    { id: "materials", label: "教学资料（按需）", step: materials, detail: materials?.detail },
    { id: "writing", label: "编排与完善", step: writing, detail: body?.state !== "empty" ? body?.detail : outline?.detail },
    { id: "release", label: "预览发布", step: release, detail: release?.detail },
  ];
  const stage = ["outline", "body"].includes(current) ? "writing" : current;
  const published = row?.edition_status === "published";
  return <section className="course-preparation" aria-label="课程备课工作区">
    <div className="preparation-heading">
      <div><span className="studio-overline">课程备课</span><h2>{row?.title || "正在读取课程进度"}</h2>
        <p className="fine">{!row ? "发布状态待读取。" : row.published_number ? `学生当前读取第 ${row.published_number} 版。` : "尚无正式发布版。"}{row && (published ? " 修改课程将优先继续已有草稿。" : ` ${row.next.label}`)}</p></div>
      <div className="preparation-actions">
        <button type="button" className="text-link" aria-label="刷新进度" disabled={query.isFetching || edit.isPending} onClick={() => query.refetch()}><RefreshCw size={14} /></button>
        {row && (published ? <><Link className="secondary" to={href(row.next.target)}>查看发布版</Link><button className="primary" disabled={edit.isPending || query.isFetching} onClick={() => edit.mutate()}>{edit.isPending ? "正在打开草稿…" : "修改课程"}<ArrowRight size={16} /></button></>
          : <Link className="primary" to={href(row.next.target)}>继续备课 <ArrowRight size={16} /></Link>)}
      </div>
    </div>
    {query.isLoading ? <Loading /> : query.error ? <ErrorBox error={query.error} /> : row && <details className="preparation-route"><summary>查看备课流程<span>资料 · 编排 · 发布</span></summary><nav aria-label="备课流程" className="preparation-steps">
      {stages.filter(s => s.step).map((s, index) => <Link key={s.id} to={href(s.step!.target)} data-state={s.step!.state} aria-current={stage === s.id ? "step" : undefined}>
        <strong><span>{index + 1}</span>{s.label}</strong><small>{s.detail}</small>
      </Link>)}
    </nav></details>}
    {edit.error && <ErrorBox error={edit.error} />}
    {!row && !query.isLoading && <Link className="secondary" to={teacherHref("curriculum", { courseId: course }, new URLSearchParams({ tool: "edit" }))}>直接编写课程</Link>}
  </section>;
}
