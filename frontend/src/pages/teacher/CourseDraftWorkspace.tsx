import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { teacherHref } from "../../app/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put } from "../../api";
import { ErrorBox, Loading } from "../../components";
import { PlanEditor } from "./CoursePlanningWorkspace";
import CourseDraftLesson from "./CourseDraftLesson";
import type { BookAnalysis } from "./bookAnalysisTypes";
import type { CoursePlan } from "./coursePlanTypes";
import type { BodyImportResult, BodyWorkspace } from "./bodyTypes";
import { useAuthoringLeaveProtection } from "./authoringDrafts";
import "./courseDraft.css";

type PlanSummary = { id: string; title: string; status: string };
export default function CourseDraftWorkspace({ course, onImported }: { course: string; onImported: (edition: string) => void }) {
  const [params, setParams] = useSearchParams(), cache = useQueryClient();
  const [requirements, setRequirements] = useState("");
  const [analysis, setAnalysis] = useState(params.get("analysis") || ""), [requestId, setRequestId] = useState(crypto.randomUUID());
  const [dirty, setDirty] = useState(false), [editOutline, setEditOutline] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false), [unknownAck, setUnknownAck] = useState(false), [note, setNote] = useState("");
  useAuthoringLeaveProtection(dirty);
  const sources = useQuery({ queryKey: ["planning-knowledge", course], queryFn: () => api<BookAnalysis[]>(`/teacher/courses/${course}/book-analyses?limit=100`) });
  const reviewed = sources.data?.filter(s => s.status === "reviewed") || [];
  const analysisId = analysis || reviewed[0]?.id || "";
  const history = useQuery({ queryKey: ["course-plans", course], queryFn: () => api<PlanSummary[]>(`/teacher/courses/${course}/course-plans`),
    refetchInterval: q => q.state.data?.some(p => ["queued", "running"].includes(p.status)) ? 2500 : false });
  const id = params.get("plan") || params.get("body_plan") || (!params.has("new_draft") && !params.has("analysis") ? history.data?.[0]?.id : "") || "";
  const choose = (plan: string) => {
    const next = new URLSearchParams(params); next.set("tool", "draft"); next.delete("body_plan"); next.delete("draft_section");
    if (plan) { next.set("plan", plan); next.delete("new_draft"); } else { next.delete("plan"); next.set("new_draft", "1"); }
    setParams(next); setEditOutline(false); setAcknowledged(false); setUnknownAck(false);
  };
  const planQuery = useQuery({ queryKey: ["course-plan", id], enabled: !!id,
    queryFn: () => api<CoursePlan>(`/teacher/course-plans/${id}`),
    refetchInterval: q => ["queued", "running"].includes(q.state.data?.status || "") || ["pending", "starting"].includes(q.state.data?.whole_course?.state || "") ? 1200 : false });
  const wrongCourse = !!planQuery.data && planQuery.data.course_id !== course;
  const plan = wrongCourse ? undefined : planQuery.data;
  const bodyQuery = useQuery({ queryKey: ["body-workspace", id], enabled: !!plan?.outline,
    queryFn: () => api<BodyWorkspace | null>(`/teacher/course-plans/${id}/body`),
    refetchInterval: q => q.state.data?.jobs.some(j => ["queued", "running"].includes(j.status) || (j.counts.running || 0) > 0) || plan?.whole_course?.state === "pending" ? 1800 : false });
  const body = bodyQuery.data;
  const courseInfo = useQuery({ queryKey: ["curriculum-courses"], queryFn: () => api<{ id: string; published_id: string | null }[]>("/teacher/curriculum/courses") });
  const generating = ["queued", "running"].includes(plan?.status || "") || !!body?.jobs.some(j => ["queued", "running"].includes(j.status) || (j.counts.running || 0) > 0);
  const unknown = !!body?.jobs.some(j => (j.counts.uncertain || 0) > 0);
  const selected = params.get("draft_section") || body?.sections[0]?.section_id || "";
  const updatePlan = (next: CoursePlan) => { cache.setQueryData(["course-plan", next.id], next); cache.invalidateQueries({ queryKey: ["course-plans", course] }); if (next.id !== id) choose(next.id); };
  const generate = useMutation({ retry: false, mutationFn: () => post<CoursePlan>(`/teacher/book-analyses/${analysisId}/course-plans`,
    { request_id: requestId, requirements, whole_course: true, acknowledge_uncertain: unknownAck }),
    onSuccess: next => { updatePlan(next); choose(next.id); setRequestId(crypto.randomUUID()); } });
  const continueBody = useMutation({ retry: false, mutationFn: async () => {
    const paused = body?.jobs.filter(j => j.status === "paused") || [];
    if (body && paused.length) {
      let latest = body;
      for (const job of paused) latest = await post<BodyWorkspace>(`/teacher/course-bodies/${latest.id}/jobs/${job.id}/resume`, { revision: latest.revision, reason: "教师继续整课草稿生成" });
      return latest;
    }
    return post<BodyWorkspace>(`/teacher/course-plans/${id}/draft-body`, { revision: plan!.revision, request_id: requestId, acknowledge_uncertain: unknownAck });
  },
    onSuccess: next => { cache.setQueryData(["body-workspace", id], next); setRequestId(crypto.randomUUID()); planQuery.refetch(); } });
  const pause = useMutation({ retry: false, mutationFn: async () => {
    let latest = body!;
    for (const job of latest.jobs.filter(j => ["queued", "running"].includes(j.status))) latest = await post<BodyWorkspace>(`/teacher/course-bodies/${latest.id}/jobs/${job.id}/pause`, { revision: latest.revision, reason: "教师暂停整课草稿生成" });
    return latest;
  }, onSuccess: next => cache.setQueryData(["body-workspace", id], next) });
  const review = useMutation({ retry: false, mutationFn: () => post<{ plan: CoursePlan; body: BodyWorkspace }>(`/teacher/course-plans/${id}/review-course`, {
    revision: plan!.revision, body_revision: body!.revision, reason: note.trim() || "教师通过整课目录与正文审核",
    acknowledge_warnings: acknowledged, acknowledge_unassigned: acknowledged, acknowledge_duplicates: acknowledged,
  }), onSuccess: next => { updatePlan(next.plan); cache.setQueryData(["body-workspace", id], next.body); } });
  const importEdition = useMutation({ retry: false, mutationFn: () => post<BodyImportResult>(`/teacher/course-bodies/${body!.id}/import-edition`,
    { expected_edition_id: courseInfo.data?.find(c => c.id === course)?.published_id ?? null, reason: "将教师已审核整课草稿导入待发布版本" }),
    onSuccess: next => onImported(next.edition.id) });
  const reopen = useMutation({ retry: false, mutationFn: () => put<CoursePlan>(`/teacher/course-plans/${id}/whole-course-outline`,
    { revision: plan!.revision, outline: plan!.outline }), onSuccess: updatePlan });
  useEffect(() => { setAcknowledged(false); }, [plan?.revision, body?.revision]);
  const busy = generate.isPending || continueBody.isPending || pause.isPending || review.isPending || importEdition.isPending || reopen.isPending;
  const error = sources.error || history.error || planQuery.error || bodyQuery.error || generate.error || continueBody.error || pause.error || review.error || importEdition.error || reopen.error || courseInfo.error;
  const complete = !!body && body.progress.total > 0 && body.progress.generated === body.progress.total && body.progress.verified === body.progress.total;
  return <section className="course-draft" aria-label="AI 整课备课工作台">
    <header className="draft-heading"><div><span className="studio-overline">AI 备课草稿</span><h1>{plan?.outline?.title || "让 AI 先写出一份完整课程"}</h1>
      <p>提出教学要求，AI 编排目录并逐节写作；你在这里修改和审核，发布前学生看不到草稿。</p></div>
      {id && <button className="secondary" disabled={dirty || busy} onClick={() => choose("")}>新建备课草稿</button>}</header>
    {error && <ErrorBox error={error} />}
    {wrongCourse && <p role="alert">这份草稿不属于当前课程。请从历史列表选择本课草稿，或新建备课草稿。</p>}
    {(sources.isLoading || history.isLoading || planQuery.isLoading && !!id) && <Loading />}
    {!id && <div className="draft-start">
      <label>这门课希望怎样讲？<textarea aria-label="整课备课要求" value={requirements} maxLength={3000} rows={5}
        placeholder="例如：面向零基础学生，先用实例引入，再解释概念；每章安排一次练习，重点讲清循环和数组。章节数量与正文组织由 AI 根据教材安排。"
        onChange={e => setRequirements(e.target.value)} disabled={busy} /></label>
      <label>使用的已审核教材知识<select aria-label="整课教材知识" value={analysisId} onChange={e => setAnalysis(e.target.value)} disabled={busy}>
        {!reviewed.length && <option value="">尚无已审核教材知识</option>}{reviewed.map(s => <option key={s.id} value={s.id}>{s.documents.map(d => d.filename).join("、")}</option>)}</select></label>
      <button disabled={!analysisId || busy} onClick={() => generate.mutate()}>{generate.isPending ? "正在安排生成…" : "AI 生成目录和全部正文"}</button>
      <Link className="secondary" to={teacherHref("curriculum", { courseId: course }, new URLSearchParams({ tool: "edit" }))}>手动编写课程</Link>
      <p className="fine">会调用 AI，沿用原目录与正文累计预算限制；遇到预算、来源或内容校验问题会停下，不自动重试。代码示例沿用 Judge0 验证。</p>
      {!reviewed.length && !sources.isLoading && <p>先完成教材分析和知识审核，已有资料可以直接选用。 <Link to={teacherHref("materials", { courseId: course })}>准备教材 →</Link></p>}
    </div>}
    {plan && <>
      <div className="draft-progress" role="status"><strong>{body?.status === "reviewed" ? "整课审核已通过" : generating ? "AI 正在准备整课草稿" : "草稿等待教师核对"}</strong>
        <span>目录 {plan.outline ? "已生成" : "待完成"} · 正文 {body?.progress.generated || 0}/{body?.progress.total || plan.diagnostics?.section_count || 0} 节 · 代码检查就绪 {body?.progress.verified || 0} 节</span>
        {generating && body && <button className="secondary" disabled={busy || dirty || !body.jobs.some(j => ["queued", "running"].includes(j.status))} onClick={() => pause.mutate()}>{body.jobs.some(j => ["queued", "running"].includes(j.status)) ? "暂停正文生成" : "等待当前小节结束…"}</button>}
      </div>
      {plan.whole_course?.error && <p role="alert">{plan.whole_course.error}</p>}
      {plan.error_code && <p role="alert">目录生成未完成：{plan.error_code}。原任务和调用记录已保留。</p>}
      {unknown && <p role="alert">有调用结果未知，暂不能通过整课审核。请先在历史任务中核对保存的响应与费用，避免重复调用。</p>}
      {plan.outline && <>
        <div className="draft-tools"><button className="secondary" disabled={dirty || generating || busy} onClick={() => setEditOutline(value => !value)}>{editOutline ? "返回整课阅读" : "修改课程目录"}</button>
          {!generating && body?.status !== "reviewed" && <button className="secondary" disabled={dirty || busy || bodyQuery.isLoading || !!bodyQuery.error || !!plan.diagnostics?.errors.length || complete} onClick={() => continueBody.mutate()}>继续生成缺少的正文</button>}
          <button className="text-link" disabled={dirty || busy} onClick={() => { planQuery.refetch(); bodyQuery.refetch(); }}>刷新草稿进度</button></div>
        {editOutline ? <PlanEditor key={plan.id} row={plan} wholeCourse onDirty={setDirty} onUpdated={updatePlan} /> : <div className="draft-reading">
          <nav aria-label="整课草稿目录" className="draft-outline">{plan.outline.chapters.map((chapter, ci) => <div key={chapter.id}><h3>{ci + 1}. {chapter.title}</h3>
            {chapter.sections.map((section, si) => { const state = body?.sections.find(s => s.section_id === section.id); return <button key={section.id} disabled={dirty}
              aria-current={selected === section.id ? "page" : undefined} onClick={() => { const next = new URLSearchParams(params); next.set("plan", id); next.set("draft_section", section.id); setParams(next); }}>
              <span>{ci + 1}.{si + 1} {section.title}</span><small>{state?.status === "active" ? "教师已保存" : state?.has_success ? "AI 草稿" : state?.status === "running" ? "正在写作" : state?.status === "failed" || state?.status === "uncertain" ? "需要处理" : "待生成"}</small></button>; })}</div>)}</nav>
          <div className="draft-content">{body && selected ? <CourseDraftLesson key={`${body.id}:${selected}`} body={body} section={selected} onDirty={setDirty} /> : <p>目录已生成，正文将依次写入这里。无需先确认目录。</p>}</div>
        </div>}
        {!!plan.diagnostics?.errors.length && <div role="alert">目录仍需修改：{plan.diagnostics.errors.map(e => e.message).join("；")}</div>}
        {!editOutline && body && <section className="draft-review" aria-label="整课审核">
          <h2>{body.status === "reviewed" ? "准备发布" : "核对完成后，统一通过整课审核"}</h2>
          {body.status === "reviewed" ? <><p>课程草稿审核完成，接下来预览课程并核对发布检查。</p><div className="inline-actions"><button disabled={busy || !courseInfo.data} onClick={() => importEdition.mutate()}>进入预览发布</button><button className="secondary" disabled={busy} onClick={() => reopen.mutate()}>继续修改这份草稿</button></div></>
            : <><p>尚未完成或代码检查未通过的小节会阻止审核。你已保存的修改优先保留，其余小节在此操作中明确采纳当前成功草稿。</p>
              <label className="draft-check"><input type="checkbox" checked={acknowledged} disabled={dirty || busy} onChange={e => setAcknowledged(e.target.checked)} />我已核对目录、正文、教材依据及重复/未分配提示，确认采用这份整课草稿</label>
              <label>审核备注（可选）<input aria-label="整课审核备注" value={note} onChange={e => setNote(e.target.value)} disabled={busy} /></label>
              <button disabled={dirty || busy || generating || unknown || !complete || !acknowledged || !!plan.diagnostics?.errors.length} onClick={() => review.mutate()}>通过整课审核</button></>}
        </section>}
      </>}
    </>}
    <details className="draft-advanced"><summary>历史草稿、用量与异常处理</summary>
      <label>已保存的备课草稿<select aria-label="整课草稿历史" value={id} disabled={dirty || busy} onChange={e => choose(e.target.value)}><option value="">新建草稿</option>{history.data?.map(p => <option key={p.id} value={p.id}>{p.title} · {p.id.slice(0, 8)}</option>)}</select></label>
      <label className="draft-check"><input type="checkbox" checked={unknownAck} onChange={e => setUnknownAck(e.target.checked)} />如有未知调用，我已核对记录并接受再次尝试可能重复计费</label>
      <p>目录累计估算及预留 ¥{plan?.usage.cumulative_estimate_cny.toFixed(6) || "0"} / ¥3；正文累计估算及预留 ¥{body?.usage.estimate_cny.toFixed(6) || "0"} / ¥3。修改目录另存草稿不会重置已发生的正文费用。估算不是供应商账单。</p>
      {body?.jobs.map(j => <p key={j.id}>任务 {j.id.slice(0, 8)} · {j.status} · {Object.entries(j.counts).map(([state, count]) => `${state}: ${count}`).join("，")}</p>)}
      {plan?.diagnostics?.warnings.map((w, i) => <p key={i}>{w.message}</p>)}
      {plan?.outline?.unassigned.map(u => <p key={u.knowledge_id}>未分配：{plan.knowledge.find(k => k.id === u.knowledge_id)?.name || u.knowledge_id} · {u.reason}</p>)}
      {body?.duplicate_warnings.map((w, i) => <p key={i}>跨节重复：{w.sections.map(s => body.sections.find(section => section.section_id === s)?.title || s).join("、")}</p>)}
    </details>
  </section>;
}
