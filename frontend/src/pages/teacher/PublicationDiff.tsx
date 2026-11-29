import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ChevronDown, GitCompareArrows, RefreshCw } from "lucide-react";
import { api } from "../../api";
import { Badge, ErrorBox } from "../../components";
import type { CourseEdition } from "../../curriculumTypes";
import { validatePublicationDiff } from "../../publicationDiffTypes";
import type { PublicationChange, PublicationChangeType, PublicationDiffResult, PublicationDiffSection } from "../../publicationDiffTypes";
import "./publicationDiff.css";

const categoryLabel: Record<PublicationChange["category"], string> = { structure: "课程结构", lesson: "小节正文", relation: "知识关联", resource: "资源绑定", review: "审核标记" };
const changeLabel: Record<PublicationChangeType, string> = { added: "新增", removed: "删除", renamed: "改名", moved: "移动", updated: "修改" };
const visibilityLabel = { student: "学生可见", teacher: "仅教师", mixed: "含教师专用字段" };
const statusLabel: Record<CourseEdition["status"], string> = { draft: "草稿", in_review: "审核中", approved: "审核通过", rejected: "待修改", published: "已发布" };

/** Linear prefix/suffix comparison; a one-character edit marks exactly that edit. */
function ChangedText({ value, other, side }: { value: string | null; other: string | null; side: "before" | "after" }) {
  if (value === null) return <span className="publication-diff-empty">（无）</span>;
  if (value === "") return <span className="publication-diff-empty">（空文本）</span>;
  const chars = Array.from(value), opposite = Array.from(other ?? "");
  let start = 0, end = chars.length, otherEnd = opposite.length;
  while (start < end && start < otherEnd && chars[start] === opposite[start]) start++;
  while (end > start && otherEnd > start && chars[end - 1] === opposite[otherEnd - 1]) { end--; otherEnd--; }
  return <>{chars.slice(0, start).join("")}{end > start && <mark className={side} aria-label={side === "before" ? "改前差异" : "改后差异"}>{chars.slice(start, end).join("")}</mark>}{chars.slice(end).join("")}</>;
}

function SectionPositions({ title, sections }: { title: string; sections: PublicationDiffSection[] }) {
  return <div><h5>{title}</h5>{sections.length ? <ul>{sections.map(section => <li key={section.id}>{section.title}</li>)}</ul> : <p className="publication-diff-empty">未关联小节</p>}</div>;
}

function Change({ change, single, sectionTitles, onFix }: { change: PublicationChange; single: boolean; sectionTitles: Map<string, string>; onFix?: (area: string, sectionId?: string) => void }) {
  const fields = change.fields.filter(field => field.before !== field.after);
  const currentSections = [...new Set([...change.sections_after, ...change.sections_before].map(section => section.id))].filter(id => sectionTitles.has(id)).map(id => ({ id, title: sectionTitles.get(id)! }));
  return <details className="publication-diff-change" open={single}>
    <summary><span className="publication-diff-change-title"><span className="publication-diff-tags"><Badge>{categoryLabel[change.category]}</Badge>{change.change_types.map(type => <span className={`publication-diff-type ${type}`} key={type}>{changeLabel[type]}</span>)}</span><strong>{change.label}</strong></span><span className="publication-diff-visibility">{visibilityLabel[change.visibility]}</span><ChevronDown size={18} aria-hidden="true" /></summary>
    <div className="publication-diff-change-body">
      {fields.length ? fields.map((field, index) => <section className="publication-diff-field" key={`${field.key}:${index}`} data-code={/code|snippet|program|test|sql/i.test(field.key) || undefined} aria-label={`${field.label}前后对照`}>
        <header><h4>{field.label}</h4><Badge>{visibilityLabel[field.visibility]}</Badge></header>
        <div className="publication-diff-columns"><div><h5>当前正式版</h5><pre><ChangedText value={field.before} other={field.after} side="before" /></pre></div><div><h5>服务器保存版本</h5><pre><ChangedText value={field.after} other={field.before} side="after" /></pre></div></div>
      </section>) : <p className="fine">此项没有独立文本字段变化，请核对改动类型及影响小节。</p>}
      <section className="publication-diff-positions" aria-label="影响小节"><h4>影响小节</h4><div className="publication-diff-columns"><SectionPositions title="改动前" sections={change.sections_before} /><SectionPositions title="改动后" sections={change.sections_after} /></div>
        {onFix && currentSections.length > 0 && <nav aria-label="打开当前版本小节">{currentSections.map(section => <button key={section.id} type="button" className="text-link" onClick={() => onFix("lessons", section.id)}>查看《{section.title}》正文 →</button>)}</nav>}
      </section>
    </div>
  </details>;
}

export default function PublicationDiff({ edition, dirty, onFix, onReadinessChange }: { edition: CourseEdition; dirty: boolean; onFix?: (area: string, sectionId?: string) => void; onReadinessChange?: (ready: boolean) => void }) {
  const query = useQuery({
    queryKey: ["publication-diff", edition.course_id, edition.id, edition.revision, edition.status],
    queryFn: async ({ signal }) => validatePublicationDiff(await api<unknown>(`/teacher/course-editions/${encodeURIComponent(edition.id)}/publication-diff?expected_revision=${encodeURIComponent(edition.revision)}`, { signal }), edition),
    retry: false, staleTime: 0, refetchOnWindowFocus: true,
  });
  const checked = useMemo(() => {
    if (!query.data) return { data: undefined, error: undefined };
    try { return { data: validatePublicationDiff(query.data, edition), error: undefined }; }
    catch (error) { return { data: undefined, error }; }
  }, [query.data, edition.course_id, edition.id, edition.number, edition.revision, edition.status]);
  const error = query.error ?? checked.error;
  const data: PublicationDiffResult | undefined = !query.isFetching && !error ? checked.data : undefined;
  const ready = !!data && !query.isFetching && !query.isError && !dirty && data.base_matches_published;
  const readinessCallback = useRef(onReadinessChange);
  useEffect(() => { readinessCallback.current = onReadinessChange; }, [onReadinessChange]);
  useEffect(() => {
    readinessCallback.current?.(ready);
    return () => readinessCallback.current?.(false);
  }, [ready, edition.course_id, edition.id, edition.revision, edition.status]);
  const sectionTitles = new Map(edition.curriculum.nodes.filter(node => node.kind === "Section").map(node => [node.id, node.name]));
  const staleBase = !!data && data.candidate.status !== "published" && !data.base_matches_published;
  return <section className="publication-diff" aria-label="本次改动" aria-busy={query.isFetching}>
    <header className="publication-diff-heading"><div><span className="studio-overline">课程版本对照</span><h2>本次改动</h2><p className="fine">核对当前正式版与第 {edition.number} 版服务器已保存内容的差异。</p></div><button type="button" className="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={15} aria-hidden="true" />{query.isFetching ? "正在读取…" : "重新读取改动"}</button></header>
    {dirty && <p className="publication-diff-warning" role="status"><AlertCircle size={18} aria-hidden="true" />有未保存内容。以下对照只包含服务器已保存版本，不包含本地输入；请先保存后重新核对。</p>}
    {query.isFetching ? <p className="publication-diff-loading" role="status">正在读取本次改动…</p> : error ? <><ErrorBox error={error} /><p className="fine">本次差异尚未确认，请重新读取后核对。</p></> : data ? <>
      {data.is_current ? <p className="publication-diff-context">这是学生当前可见的正式版本，不是待发布草稿。</p> : data.candidate.status === "published" ? <p className="publication-diff-context">这是历史已发布版本，不是待发布草稿；以下仅作历史对照。</p> : null}
      {staleBase && <p className="publication-diff-warning" role="alert"><AlertCircle size={18} aria-hidden="true" />当前版本的草稿基线与最新正式版不一致。请先核对正式版变化并处理基线，此对照不能作为可发布确认。</p>}
      <div className="publication-diff-version-pair"><p><span>当前正式版</span><strong>{data.published ? `第 ${data.published.number} 版 · 修订 ${data.published.revision}` : "尚无正式发布版"}</strong></p><GitCompareArrows size={22} aria-hidden="true" /><p><span>服务器保存版本</span><strong>第 {data.candidate.number} 版 · 修订 {data.candidate.revision}</strong><small>{statusLabel[data.candidate.status]}</small></p></div>
      <section className="publication-diff-summary" aria-label={data.published ? "改动概况" : "首次发布概况"}><h3>{data.published ? "改动概况" : "首次发布概况"}</h3>{!data.published && <p className="fine">课程尚无正式发布版。以下是首次发布将包含的服务器保存内容。</p>}<dl>{(["total", "added", "removed", "renamed", "moved", "updated", "affected_sections"] as const).map(key => <div key={key}><dt>{key === "total" ? "改动项" : key === "affected_sections" ? "影响小节" : changeLabel[key]}</dt><dd>{data.summary[key]}</dd></div>)}</dl></section>
      {data.changes.length ? <div className="publication-diff-changes">{data.changes.map(change => <Change key={`${data.candidate.id}:${data.candidate.revision}:${change.id}`} change={change} single={data.changes.length === 1} sectionTitles={sectionTitles} onFix={onFix} />)}</div> : <p className="publication-diff-no-changes">{staleBase ? "本次对照未列出内容差异；草稿基线仍需处理。" : data.is_current ? "当前版本就是正式发布版，未发现内容差异。" : data.candidate.status === "published" ? "该历史版本与当前正式版没有可见内容差异。" : !data.published ? "服务器保存版本暂未提供可对照的课程内容。" : "服务器保存版本与当前正式版无改动。发布条件仍以发布前核对为准。"}</p>}
      {data.notices.length > 0 && <aside className="publication-diff-notices" aria-label="对照范围与提示"><h3>对照范围与提示</h3><ul>{data.notices.map((notice, index) => <li key={index}>{notice}</li>)}</ul></aside>}
    </> : <p className="fine">本次差异尚未确认，请重新读取后核对。</p>}
  </section>;
}
