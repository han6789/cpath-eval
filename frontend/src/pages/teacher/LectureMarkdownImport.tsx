import { useEffect, useId, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ApiError, post } from "../../api";
import { ErrorBox } from "../../components";
import KnowledgePicker from "../../components/KnowledgePicker";
import AnswerMarkdown from "../../components/tutor/AnswerMarkdown";
import { outlineFromNodes } from "../../catalogSearch";
import type { CourseEdition } from "../../curriculumTypes";
import { readMarkdownImportApply, readMarkdownImportPreview, type MarkdownImportPreview, type MarkdownImportRequest } from "../../lectureMarkdownImportTypes";
import "./lectureMarkdownImport.css";

type Props = {
  edition: CourseEdition; actor: string | null; applyBlocked: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onWrite: (stage: string, run: () => Promise<CourseEdition>) => Promise<unknown>;
  onImported: (sectionId: string) => void; onCreateKnowledge: () => void;
};
const SOURCE = "教师提供的 Markdown 讲义", REASON = "教师核对并导入 Markdown 讲义";

export default function LectureMarkdownImport({ edition, actor, applyBlocked, onDirtyChange, onWrite, onImported, onCreateKnowledge }: Props) {
  const panelId = useId(), input = useRef<HTMLTextAreaElement>(null), mounted = useRef(true), applying = useRef(false);
  const [open, setOpen] = useState(false), [markdown, setMarkdown] = useState("");
  const [source, setSource] = useState(SOURCE), [reason, setReason] = useState(REASON);
  const [mappings, setMappings] = useState<Record<number, string>>({}), [knowledge, setKnowledge] = useState<Record<number, string[]>>({});
  const [choosing, setChoosing] = useState<number | null>(null), [acknowledged, setAcknowledged] = useState(false);
  const [result, setResult] = useState<{ key: string; markdown: string; data: MarkdownImportPreview } | null>(null);
  const [notice, setNotice] = useState("");
  const payload: MarkdownImportRequest = { revision: edition.revision, markdown, source_note: source, reason,
    chapter_mappings: Object.entries(mappings).filter(([, id]) => id).map(([line, target_chapter_id]) => ({ line: Number(line), target_chapter_id })),
    section_knowledge: Object.entries(knowledge).filter(([, ids]) => ids.length).map(([line, knowledge_ids]) => ({ line: Number(line), knowledge_ids })),
  };
  const scope = JSON.stringify([actor, edition.course_id, edition.id]), key = JSON.stringify([scope, payload]);
  const inputKey = JSON.stringify([scope, { ...payload, revision: 0 }]);
  const current = useRef({ scope, key, inputKey, blocked: applyBlocked, edition }); current.current = { scope, key, inputKey, blocked: applyBlocked, edition };
  const dirty = !!markdown || source !== SOURCE || reason !== REASON || Object.keys(mappings).length > 0 || Object.keys(knowledge).length > 0;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  useEffect(() => { setAcknowledged(false); }, [key]);
  const validInput = Array.from(markdown).length <= 200000 && !!source.trim() && Array.from(source).length <= 120 && !!reason.trim() && Array.from(reason).length <= 1000;
  const preview = useMutation({ retry: false, networkMode: "always", mutationFn: async () => {
    const requestKey = key, requestScope = scope, baseline = edition;
    const data = readMarkdownImportPreview(await post<unknown>(`/teacher/course-editions/${baseline.id}/markdown-import/preview`, payload), baseline, payload);
    if (mounted.current && current.current.scope === requestScope && current.current.key === requestKey) { setResult({ key: requestKey, markdown: payload.markdown, data }); setNotice(""); }
  } });
  const fresh = result?.key === key;
  const apply = useMutation({ retry: false, networkMode: "always", mutationFn: async (_requestKey: string) => {
    if (applying.current || !actor || current.current.blocked || !result || result.key !== current.current.key || !result.data.can_apply || !acknowledged) throw new Error("请保存当前编辑并重新核对导入预览。");
    applying.current = true;
    const requestInputKey = inputKey, requestScope = scope, baseline = edition, candidate = result.data, request = { ...payload, fingerprint: result.data.fingerprint };
    let firstSection: string | undefined;
    try {
      await onWrite("导入 Markdown 讲义", async () => {
        const response = await post<unknown>(`/teacher/course-editions/${baseline.id}/markdown-import/apply`, request);
        try {
          const checked = readMarkdownImportApply(response, baseline, candidate); firstSection = checked.sectionIds[0]; return checked.edition;
        } catch { throw new ApiError("导入响应无法核对，写入结果待确认；请保留讲义并核对服务器版本。", 200, true); }
      });
      if (!mounted.current || current.current.scope !== requestScope) return;
      if (current.current.inputKey === requestInputKey) {
        setMarkdown(""); setMappings({}); setKnowledge({}); setResult(null); setAcknowledged(false); setChoosing(null);
        setSource(SOURCE); setReason(REASON); setNotice("讲义已追加到课程草稿，请预览并审核后发布。");
      } else setNotice("上一份已核对讲义已导入；保留了你随后修改的原文，请重新预览后再操作。");
      if (firstSection) onImported(firstSection);
    } finally { applying.current = false; }
  } });
  const pending = preview.isPending || apply.isPending;
  const knowledgeNodes = edition.curriculum.nodes.filter(n => n.kind === "KnowledgePoint"), chapters = edition.curriculum.nodes.filter(n => n.kind === "Chapter");
  const locate = (line: number) => {
    const textarea = input.current; if (!textarea) return;
    const parts = markdown.split(/\r\n|\r|\n/), start = parts.slice(0, line - 1).reduce((offset, part) => offset + part.length + 1, 0);
    textarea.focus(); textarea.setSelectionRange(start, start + (parts[line - 1]?.length ?? 0));
  };
  const resetPreview = () => { setAcknowledged(false); setNotice(""); preview.reset(); apply.reset(); };
  return <section className="lecture-import" data-open={open ? "yes" : "no"} aria-label="Markdown 长讲义导入">
    <div className="lecture-import-heading"><div><strong>导入 Markdown 长讲义</strong><p className="fine">按 # 章、## 节拆分；### 及更深标题和代码围栏保留在节内。先预览，再一次性追加到本版草稿。</p></div>
      <button type="button" className="secondary" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}>{open ? "收起讲义导入" : "打开讲义导入"}</button></div>
    {notice && <p className="notice" role="status">{notice}</p>}
    <div id={panelId} hidden={!open}>
      <p className="fine">最多 200,000 字符、100 节；每节至多 18 块，每块 6,000 字符，整版不超过 1 MiB。前言和空节需要补齐标题或正文。同名章可明确映射，同父同名节请修改源标题。关闭面板会保留输入。</p>
      <label>Markdown 讲义原文<textarea ref={input} aria-label="Markdown 讲义原文" spellCheck={false} value={markdown} disabled={apply.isPending} onChange={event => { setMarkdown(event.target.value); setMappings({}); setKnowledge({}); setChoosing(null); setResult(null); resetPreview(); }} placeholder={"# 第一章\n## 第一节\n讲义正文……"} /></label>
      <p className={Array.from(markdown).length > 200000 ? "error" : "fine"}>{Array.from(markdown).length.toLocaleString()} / 200,000 字符</p>
      <div className="lecture-import-fields"><label>讲义来源说明<input aria-label="讲义来源说明" value={source} maxLength={120} disabled={apply.isPending} onChange={event => { setSource(event.target.value); resetPreview(); }} /></label>
        <label>导入理由<textarea aria-label="导入理由" value={reason} maxLength={1000} disabled={apply.isPending} onChange={event => { setReason(event.target.value); resetPreview(); }} /></label></div>
      <button type="button" className="secondary" disabled={pending || !actor || edition.status !== "draft" || !validInput} onClick={() => preview.mutate()}>预览讲义结构</button>
      {preview.isPending && <p role="status">正在生成只读预览……</p>}
      {preview.error && <ErrorBox error={preview.error} />}
      {apply.error && apply.variables === key && <ErrorBox error={apply.error} />}
      {applyBlocked && <p className="notice">请先保存当前正文、节点和目录编辑，并处理恢复副本或待核对写入结果，再应用导入。</p>}
      {result && <div className="lecture-import-result" aria-label="讲义导入预览">
        {!fresh && <p className="notice" role="status">输入、选择或草稿修订已改变，以下预览已失效；请重新预览后应用。</p>}
        <p><strong>{result.data.counts.chapters} 章 · {result.data.counts.sections} 节 · {result.data.counts.blocks} 块</strong>，新增 {result.data.counts.new_nodes} 个目录节点；现有正文和资源继续保留。</p>
        {!!result.data.issues.length && <div role="alert"><strong>请处理以下问题后重新预览：</strong><ul>{result.data.issues.map((issue, index) => <li key={`${issue.code}:${issue.line}:${index}`}><button type="button" className="lecture-import-line" onClick={() => locate(issue.line)}>第 {issue.line}{issue.end_line !== issue.line ? `–${issue.end_line}` : ""} 行</button>：{issue.message}</li>)}</ul></div>}
        {result.data.chapters.map(chapter => <section className="lecture-import-chapter" key={chapter.line}><h3>{chapter.title || "（空章标题）"} <small>第 {chapter.line}–{chapter.end_line} 行</small></h3>
          <label>第 {chapter.line} 行章的导入方式<select aria-label={`第 ${chapter.line} 行章的导入方式`} value={mappings[chapter.line] || ""} disabled={apply.isPending || result.markdown !== markdown} onChange={event => { setMappings(value => ({ ...value, [chapter.line]: event.target.value })); resetPreview(); }}><option value="">新增章：{chapter.title}</option>{chapters.map(node => <option value={node.id} key={node.id}>追加到已有章：{node.name}</option>)}</select></label>
          {chapter.sections.map(section => <div className="lecture-import-section" key={section.line}><h4>{section.title || "（空节标题）"} <small>第 {section.line}–{section.end_line} 行</small></h4>
            <p className="fine">关联本版知识点（每节须明确选择 1–10 个）：{(knowledge[section.line] ?? section.knowledge_ids).map(id => knowledgeNodes.find(n => n.id === id)?.name ?? id).join("、") || "尚未选择"}</p>
            {knowledgeNodes.length ? <button type="button" className="secondary" disabled={apply.isPending || result.markdown !== markdown} onClick={() => setChoosing(choosing === section.line ? null : section.line)}>为第 {section.line} 行小节选择知识点</button> : <><p className="notice">本版没有知识点。请先保存当前编辑，再在目录中选择已有小节并创建知识点、保存，然后返回导入面板重新预览。</p><button type="button" className="secondary" disabled={apply.isPending || applyBlocked} onClick={onCreateKnowledge}>先创建知识点</button></>}
            {choosing === section.line && <KnowledgePicker role="teacher" courses={[{ id: edition.course_id, title: "当前课程" }]} initialCourseId={edition.course_id} allowCourseChange={false} outline={outlineFromNodes(edition.curriculum.nodes)} draftScope={{ edition_id: edition.id, expected_revision: edition.revision }} disabled={apply.isPending} maxSelection={10} selection={(knowledge[section.line] ?? section.knowledge_ids).map(id => ({ id, name: knowledgeNodes.find(n => n.id === id)?.name }))} searchLabel={`搜索第 ${section.line} 行小节的知识点`} onChange={items => { const ids = items.map(item => item.id); if (ids.length <= 10 && ids.every(id => knowledgeNodes.some(n => n.id === id))) { setKnowledge(value => ({ ...value, [section.line]: ids })); resetPreview(); } }} />}
            <details><summary>查看本节安全预览（{section.blocks.length} 块）</summary><p className="fine">教师讲义 · 来源说明：{result.data.source_note}。代码仅展示。</p>{section.blocks.map(block => <div key={block.id} className="lecture-import-block"><AnswerMarkdown text={block.body.text} /></div>)}</details>
          </div>)}
        </section>)}
        <label className="lecture-import-confirm"><input type="checkbox" checked={acknowledged} disabled={!fresh || !result.data.can_apply || pending || applyBlocked} onChange={event => setAcknowledged(event.target.checked)} />我已核对标题、知识点、来源和将新增的内容</label>
        <button type="button" className="primary" disabled={!fresh || !result.data.can_apply || !acknowledged || pending || applyBlocked || !actor || edition.status !== "draft"} onClick={() => apply.mutate(key)}>确认追加到课程草稿</button>
      </div>}
    </div>
  </section>;
}
