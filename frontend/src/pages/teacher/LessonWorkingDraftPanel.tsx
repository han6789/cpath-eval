import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "../../api";
import { ErrorBox } from "../../components";
import type { CourseEdition, Curriculum } from "../../curriculumTypes";
import { BLOCK_LABELS, readLessons, toWriteContent, type AttributedText, type LessonCatalogItem, type LessonWriteContent } from "../../lessonTypes";
import { validWorkingContent, workingFingerprint, type WorkingScope, type WorkingSnapshot } from "../../lessonWorkingDraftTypes";
import type { LessonWorkingController } from "./useLessonWorkingDraft";
import "./lessonWorkingDraft.css";

export function WorkingContentView({ content, curriculum, catalog = [] }: { content: LessonWriteContent; curriculum: Curriculum; catalog?: LessonCatalogItem[] }) {
  const name = (id: string) => curriculum.nodes.find(node => node.id === id)?.name || id;
  return <div className="working-content-view">
    <h4>{content.title || "（空标题）"}</h4>
    <p>知识点：{content.knowledge_ids.map(name).join("、") || "未选择"}</p>
    <h5>正文全文 · {content.blocks.length} 个内容块</h5>
    {!content.blocks.length && <p>尚无内容块</p>}
    {content.blocks.map((block, index) => <section key={`${index}:${block.id}`} className="working-block">
      <strong>{index + 1} · {BLOCK_LABELS[block.type]} · {block.id}</strong>
      {block.type === "visualization" && <><p>{block.title || "（空演示标题）"}</p><pre>{JSON.stringify(block.spec, null, 2)}</pre></>}
      {Object.entries(block).filter(([, value]) => value && typeof value === "object" && "origin" in value).map(([field, value]) => {
        const text = value as AttributedText;
        return <div key={field}><small>{({ body: "讲义", code: "代码", explanation: "代码说明", mistake: "易错点", correction: "更正", counterexample: "反例", prompt: "课堂问题", caption: "演示说明" } as Record<string, string>)[field]} · 来源 {text.origin}</small>
          <pre>{text.text || "（空文本）"}</pre>{text.note && <p>备注：{text.note}</p>}<p>引用：{text.citation_ids.join("、") || "无"}</p></div>;
      })}
      {block.type === "check" && <><p>活动：{block.activity_id}</p><pre>教师批注：{block.teacher_notes || "（空）"}</pre></>}
    </section>)}
    <h5>知识关系</h5><ul>{content.relation_refs.map((ref, index) => <li key={index}>{name(ref.source)} → {name(ref.target)} · {ref.kind}</li>)}</ul>
    <h5>引文来源 · {content.citations.length} 条</h5>
    {content.citations.map((citation, index) => <section key={`${index}:${citation.id}`}><p>{citation.id} · {citation.source.kind} · {citation.source.reference_id || "无资料 ID"} · {citation.source.locator}</p>
      <pre>{citation.source.quote || "（空引文）"}</pre><p>来源版本：{citation.source.revision || "未填写"} · 分块：{citation.source.chunk_id || "未填写"} · 字符范围：{citation.source.char_start ?? "未填写"}–{citation.source.char_end ?? "未填写"}</p></section>)}
    <h5>关联资源 · {content.resource_links.length} 项</h5><ul>{content.resource_links.map((ref, index) => <li key={index}>{ref.kind} · {catalog.find(item => item.kind === ref.kind && item.id === ref.target_id)?.title || ref.target_id} · {ref.target_id}</li>)}</ul>
  </div>;
}
export type ApplyWorkingDraft = { snapshot: WorkingSnapshot; target: CourseEdition; cleanupRevision: number | null };
export default function LessonWorkingDraftPanel({ scope, edition, sectionId, working, candidate, editing, requiresReview, legacy, invalidLocal, storageFailed, catalog, applying, applyBlocked, onApply }: {
  scope: WorkingScope | null; edition: CourseEdition; sectionId: string; working: LessonWorkingController;
  candidate: WorkingSnapshot | null; editing: boolean; requiresReview: boolean; legacy: boolean; invalidLocal: boolean; storageFailed: boolean;
  catalog: LessonCatalogItem[]; applying: boolean; applyBlocked: boolean; onApply: (value: ApplyWorkingDraft) => void;
}) {
  const reviewKey = JSON.stringify([scope, edition.revision, edition.status, sectionId]);
  const scopeToken = useRef({ reviewKey }), mounted = useRef(true);
  if (scopeToken.current.reviewKey !== reviewKey) scopeToken.current = { reviewKey };
  const token = scopeToken.current;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [confirmed, setConfirmed] = useState(false), [reviewed, setReviewed] = useState<{ row: CourseEdition; fingerprint: string; reviewKey: string } | null>(null);
  const fingerprint = workingFingerprint(candidate);
  useEffect(() => { setConfirmed(false); }, [fingerprint]);
  const review = useMutation({ retry: false, networkMode: "always", mutationFn: async () => {
    if (!scope || !candidate) throw new Error("请先载入工作稿。");
    setConfirmed(false); setReviewed(null);
    const captured = workingFingerprint(candidate);
    const row = await api<CourseEdition>(`/teacher/course-editions/${encodeURIComponent(scope.edition_id)}`, { cache: "no-store" });
    if (row.id !== scope.edition_id || row.course_id !== scope.course_id || !row.curriculum?.nodes?.some(node => node.id === scope.section_id && node.kind === "Section")) throw new Error("当前课程或小节已变化，请保留工作稿并返回课程目录核对。");
    return { row, fingerprint: captured, reviewKey, token };
  }, onSuccess: value => { if (mounted.current && scopeToken.current === value.token) { setReviewed(value); setConfirmed(false); } } });
  useEffect(() => { setConfirmed(false); setReviewed(null); review.reset(); }, [reviewKey]);
  const remote = working.remote, waiting = working.query.isFetching, busy = working.save.isPending || working.discard.isPending || applying;
  const serverLesson = reviewed ? readLessons(reviewed.row.curriculum).find(lesson => lesson.section_id === sectionId) : null;
  const canConfirm = !!reviewed && reviewed.reviewKey === reviewKey && reviewed.fingerprint === fingerprint && reviewed.row.status === "draft"
    && confirmed && !applyBlocked && !busy && !review.isPending && !review.error;
  const synced = !!candidate && !!remote?.draft && fingerprint === workingFingerprint(remote.draft);
  return <section className="lesson-working-draft" aria-label="跨设备正文工作稿">
    <header><div><h3>跨设备正文工作稿</h3><p>未完成内容也能单独保存。工作稿仅当前教师可见，应用前不会改变课程正文。</p></div>
      <button type="button" className="secondary" disabled={!scope || waiting || busy} onClick={() => void working.refresh()}>重新读取工作稿</button></header>
    {!scope && <p>尚未识别教师账户，跨设备工作稿与账户本地恢复暂不可用。</p>}
    {legacy && <p className="notice">检测到旧格式、未标明账户的本地副本。为避免混用账户，此处未读取内容，也未删除原副本。</p>}
    {invalidLocal && <p role="alert">本地副本的格式或账户范围无法确认，未载入或删除。当前输入仍可继续编辑。</p>}
    {storageFailed && <p role="alert">本地恢复副本保存失败，请先保存跨设备工作稿或复制当前输入。</p>}
    <p role="status">{busy ? working.save.isPending ? "正在保存工作稿…" : working.discard.isPending ? "正在删除服务器工作稿…" : "正在应用正文…" : waiting ? "正在读取服务器工作稿…" : synced ? "工作稿已存服务器，尚未写入课程正文。" : candidate ? "此设备当前工作稿尚未同步到服务器。" : remote?.draft ? "发现服务器工作稿，可查看后明确恢复。" : scope && remote ? "服务器尚无本节工作稿。" : ""}</p>
    {working.notice && !(synced && working.notice === "工作稿已存服务器，尚未写入课程正文。") && <p>{!synced && working.notice === "工作稿已存服务器，尚未写入课程正文。" ? "上次快照已存服务器；当前输入尚未同步，尚未写入课程正文。" : working.notice}</p>}
    {working.query.error && <ErrorBox error={working.query.error} />}
    {(working.save.error || working.discard.error) && <ErrorBox error={working.save.error || working.discard.error} />}
    {working.backupError && <p role="alert">{working.backupError}</p>}
    {working.blocked && <p className="notice">工作稿写入冲突或结果待核对，已暂停写入，不会自动重试。请重新读取、比较两份内容，再明确选择。</p>}
    {remote?.draft && <p>服务器工作稿 r{remote.revision} · {remote.draft.updated_at} · 原基线：课程 r{remote.draft.base_edition_revision} / 正文 r{remote.draft.base_content_revision}</p>}
    {!!remote?.stale_reasons.length && <p className="notice">原工作稿基线已过时或目标状态已变化；仍可私人存稿。应用时必须核对当前正文并通过全部校验。</p>}
    {(candidate || remote?.draft) && <details open={working.needsChoice || requiresReview} className="working-comparison"><summary>比较此设备与服务器工作稿</summary><div className="working-comparison-grid">
      <section aria-label="此设备工作稿"><h4>此设备工作稿</h4>{candidate ? <><p>原基线：课程 r{candidate.base_edition_revision} / 正文 r{candidate.base_content_revision}</p><WorkingContentView content={candidate.editor_state.content} curriculum={edition.curriculum} catalog={catalog} /><pre>保存说明：{candidate.editor_state.reason || "（空）"}</pre></> : <p>此设备尚无工作稿。</p>}
        <button type="button" disabled={!candidate || !remote || waiting || !!working.query.error || working.needsRead || busy} onClick={working.chooseLocal}>继续此设备工作稿</button></section>
      <section aria-label="服务器工作稿"><h4>服务器工作稿</h4>{remote?.draft ? <><WorkingContentView content={remote.draft.editor_state.content} curriculum={edition.curriculum} catalog={catalog} /><pre>保存说明：{remote.draft.editor_state.reason || "（空）"}</pre></> : <p>服务器尚无工作稿。</p>}
        <button type="button" disabled={!remote?.draft || waiting || !!working.query.error || working.needsRead || busy} onClick={working.chooseCloud}>恢复服务器工作稿</button></section>
    </div></details>}
    {working.lastAttempt && working.blocked && <details><summary>上次尝试保存的快照</summary><WorkingContentView content={working.lastAttempt.editor_state.content} curriculum={edition.curriculum} catalog={catalog} /></details>}
    <div className="working-actions">
      {working.blocked && remote?.draft === null && <button type="button" disabled={working.needsRead || waiting || !!working.query.error || busy} onClick={working.confirmEmpty}>确认服务器暂无工作稿</button>}
      <button type="button" className="secondary" disabled={!scope || !candidate || !remote || waiting || !!working.query.error || working.needsChoice || busy || !validWorkingContent(candidate.editor_state.content)} onClick={() => working.save.mutate()}>保存跨设备工作稿</button>
      <button type="button" className="text-link" disabled={!remote?.draft || waiting || !!working.query.error || working.blocked || busy} onClick={() => { if (window.confirm("只删除服务器工作稿？当前课程正文和本地输入会保留。")) working.discard.mutate(); }}>删除服务器工作稿</button>
      {editing && candidate && <button type="button" className="secondary" disabled={!scope || review.isPending || busy || applyBlocked} onClick={() => { setConfirmed(false); setReviewed(null); review.mutate(); }}>核对并应用到正文</button>}
    </div>
    {!!working.backups.length && <details className="working-backups"><summary>保留的本地副本 · {working.backups.length}</summary>{working.backups.map(entry => <section key={entry.id}><p>{entry.value.updated_at} · 原基线：课程 r{entry.value.draftVersion.edition} / 正文 r{entry.value.draftVersion.content}</p><WorkingContentView content={entry.value.draft} curriculum={edition.curriculum} catalog={catalog} /><div className="working-actions"><button type="button" disabled={busy || working.needsRead} onClick={() => working.restoreBackup(entry)}>恢复此本地副本</button><button type="button" className="text-link" disabled={busy} onClick={() => { if (window.confirm("确认删除这一份保留的本地副本？")) working.removeBackup(entry.id); }}>删除此本地副本</button></div></section>)}</details>}
    {review.error && <ErrorBox error={review.error} />}
    {reviewed && reviewed.reviewKey === reviewKey && <section className="working-apply-review" aria-label="工作稿应用核对"><h4>当前服务器正文</h4><p>目标课程 r{reviewed.row.revision} / 正文 r{serverLesson?.content_revision ?? 0} · {reviewed.row.status}</p>
      {serverLesson ? <WorkingContentView content={toWriteContent(serverLesson)} curriculum={reviewed.row.curriculum} catalog={catalog} /> : <p>本节尚无已保存正文。</p>}
      {reviewed.fingerprint !== fingerprint && <p role="alert">核对后工作稿又有修改，请重新核对当前服务器正文。</p>}
      <label className="working-ack"><input type="checkbox" checked={confirmed} disabled={busy || review.isPending || !!review.error || reviewed.fingerprint !== fingerprint} onChange={event => setConfirmed(event.target.checked)} />我已核对当前服务器正文，确认以本工作稿替换本节正文</label>
      <button type="button" className="primary" disabled={!canConfirm} onClick={() => { if (candidate && canConfirm) onApply({ snapshot: structuredClone(candidate), target: reviewed.row, cleanupRevision: working.matchedRevision(candidate) }); }}>确认应用工作稿</button>
    </section>}
  </section>;
}
