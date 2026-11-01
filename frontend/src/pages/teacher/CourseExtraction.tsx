import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../../api";
import { isUncertainWrite as uncertain } from "../../writeOutcome";
import { ErrorBox, Loading, Panel } from "../../components";
import type { CourseDocument } from "../../types";
import type { CourseEdition } from "../../curriculumTypes";

type Chunks = { document_revision: string; chunks: { id: string; chapter: string; locator: string; content: string }[] };
type EditionSummary = { id: string; number: number; status: string; revision: number; origin: string };
type ExtractContext = { course: string; document: string; revision: string; baseline: string | null; chunks: string[]; intent: string };

const statusLabels: Record<string, string> = {
  draft: "草稿",
  in_review: "待审核",
  approved: "审核通过",
  rejected: "已驳回",
  published: "已发布",
};


export default function CourseExtraction({ course, documents, onOpen, initialDocumentId = "", onHistory }: { course: string; documents: CourseDocument[]; onOpen?: (id: string, course: string) => void; initialDocumentId?: string; onHistory?: () => void }) {
  const cache = useQueryClient();
  const [documentId, setDocumentId] = useState(initialDocumentId);
  const [selected, setSelected] = useState<string[]>([]);
  const [intent, setIntent] = useState("concepts");
  const [filter, setFilter] = useState("");
  const [submitted, setSubmitted] = useState<ExtractContext | null>(null);
  const document = documents.find(d => d.id === documentId);
  const chunks = useQuery({ queryKey: ["extraction-chunks", documentId], enabled: !!document,
    queryFn: () => api<Chunks>(`/teacher/materials/${documentId}/curriculum-chunks`) });
  const courses = useQuery({ queryKey: ["curriculum-courses"], queryFn: () => api<{ id: string; published_id: string | null }[]>("/teacher/curriculum/courses") });
  const extract = useMutation({ retry: false, mutationFn: () => {
    const context: ExtractContext = submitted || { course, document: documentId, revision: chunks.data!.document_revision,
      baseline: courses.data?.find(c => c.id === course)?.published_id ?? null, chunks: [...selected], intent };
    setSubmitted(context);
    return post<CourseEdition>(`/teacher/materials/${context.document}/extract-curriculum`, {
      document_revision: context.revision, expected_edition_id: context.baseline, chunk_ids: context.chunks, intent: context.intent,
    });
  }, onSuccess: () => cache.invalidateQueries({ queryKey: ["course-editions"] }) });
  // 结果不确定时核对课程、发布基线、文档 hash、intent 和选块；匹配项仍须人工确认。
  const lookup = useMutation({ retry: false, mutationFn: async (): Promise<EditionSummary[]> => {
    if (!submitted) return [];
    const context = submitted;
    const editions = await api<EditionSummary[]>(`/teacher/courses/${context.course}/editions`);
    const wanted = [...context.chunks].sort().join(",");
    const matches: EditionSummary[] = [];
    for (const row of editions.filter(e => e.origin === "extraction_candidate")) {
      const detail = await api<CourseEdition & { base_id: string | null }>(`/teacher/course-editions/${row.id}`);
      const trace = detail.curriculum.extraction;
      if (detail.course_id === context.course && detail.base_id === context.baseline
        && trace && trace.document_id === context.document && trace.document_revision === context.revision
        && trace.intent === context.intent && [...trace.chunk_ids].sort().join(",") === wanted)
        matches.push({ ...row, status: detail.status });
    }
    return matches;
  } });
  const selectedChars = chunks.data ? chunks.data.chunks.filter(c => selected.includes(c.id)).reduce((n, c) => n + c.content.length, 0) : 0;
  const overLimit = selectedChars > 8000;
  const contextLocked = extract.isPending || lookup.isPending || (extract.error != null && uncertain(extract.error));
  const switchDocument = (id: string) => { setDocumentId(id); setSelected([]); extract.reset(); lookup.reset(); setSubmitted(null); };
  return <Panel title="选择原文，生成知识候选">
    <p className="fine">复用已导入的 PDF、PPTX、DOCX、TXT/MD 原文。每次主动选择最多 8 个片段、8000 字符，发送给当前 DeepSeek，可能产生按量费用。抽取只生成教师草稿，不自动发布先修或题目。</p>
    <label>抽取资料<select aria-label="抽取资料" value={document?.id || ""} disabled={contextLocked} onChange={e => switchDocument(e.target.value)}>
      <option value="">请选择已解析资料</option>{documents.map(d => <option key={d.id} value={d.id}>{d.filename}</option>)}
    </select></label>
    <label>抽取重点<select aria-label="抽取重点" value={intent} disabled={contextLocked} onChange={e => {setIntent(e.target.value); setSubmitted(null); extract.reset(); lookup.reset();}}>
      <option value="concepts">知识点与明确关系</option><option value="outline">大纲章节目次</option><option value="prerequisites">原文明确的必要先修</option>
    </select></label>
    <p className="fine">大纲模式仍要求输出带原文依据的知识点；纯章节目次的输出会被拒绝，不会生成草稿。没有明确原文依据时关系可以为空，由教师人工补充。</p>
    {chunks.isLoading && <Loading />}{chunks.error && <ErrorBox error={chunks.error} />}{courses.error && <ErrorBox error={courses.error} />}
    {document && chunks.data && <div>
      <p className="fine">请同时选入“章标题”和目标小节原文，为目录归属提供依据；只选孤立正文可能被服务端拒绝。筛选只改变显示，不会清除已经勾选的片段。</p>
      <input aria-label="筛选教材片段" placeholder="搜索小节名称或原文，例如 4.2、while…" value={filter} onChange={e => setFilter(e.target.value)} />
      <div className="extraction-chunks">{chunks.data.chunks.filter(c => !filter || `${c.chapter} ${c.locator} ${c.content}`.toLowerCase().includes(filter.toLowerCase())).map(c => <details key={c.id}>
      <summary><input type="checkbox" aria-label={`选择片段 ${c.locator} ${c.id}`} disabled={contextLocked || (!selected.includes(c.id) && selected.length >= 8)} checked={selected.includes(c.id)} onChange={e => {setSelected(e.target.checked ? [...selected, c.id] : selected.filter(id => id !== c.id)); setSubmitted(null); extract.reset(); lookup.reset();}} /> {c.locator} · {c.chapter || "章节未知"}</summary>
      <pre>{c.content}</pre></details>)}</div>
      <p className="fine">已选 {selected.length} 块 / {selectedChars} 字符；单次最多 8 块、8000 字符，超出会被服务端拒绝，不会自动截断。{overLimit ? " 已超过 8000 字符上限，请先取消部分选块。" : " 完整文档不会默认全部发送。"}</p>
    </div>}
    <button className="primary" disabled={!document || !selected.length || !courses.data || !chunks.data || overLimit || extract.isPending || lookup.isPending} onClick={() => { lookup.reset(); extract.mutate(); }}>{extract.isPending ? "正在抽取并校验原文…" : "生成课程候选草稿"}</button>
    {extract.error && (uncertain(extract.error) ? <div className="notice" role="status">
      <p><strong>结果待确认：</strong>网络中断或网关超时，无法确认本次抽取是否已保存。资料、内容版本、选块与抽取重点均已保留。</p>
      <p className="fine">请先核对课程已有版本：只有与本次选块一致且无歧义时才打开；未找到不代表请求未成功。是否重试由你决定，页面不会自动重试或轮询。</p>
      <button className="secondary" disabled={lookup.isPending} onClick={() => { extract.reset(); lookup.reset(); setSubmitted(null); }}>保留选块，结束结果核对</button>
      <button className="secondary" disabled={lookup.isPending} onClick={() => lookup.mutate()}>{lookup.isPending ? "正在核对已有版本…" : "核对课程已有版本"}</button>
      {lookup.data && (lookup.data.length === 1
        ? <p>发现 1 个与本次选块一致的已有版本：第 {lookup.data[0].number} 版 · {statusLabels[lookup.data[0].status] ?? lookup.data[0].status}。{onOpen && <button className="secondary" onClick={() => onOpen(lookup.data[0].id, course)}>打开该版本</button>}</p>
        : <p className="fine">{lookup.data.length > 1 ? `发现 ${lookup.data.length} 个一致版本，请在课程编排的版本历史中人工核对。` : "未找到与本次选块完全一致的已有版本；这不代表请求未成功，可稍后重试或再次核对。"}</p>)}
      {lookup.error && <ErrorBox error={lookup.error} />}
    </div> : <ErrorBox error={extract.error} />)}
    {(extract.error as { status?: number } | null)?.status === 409 && <div className="notice"><p>本次未保存新候选。请先核对课程版本与历史候选，避免连续重复调用模型；页面不会自动重试。</p>{onHistory && <button className="secondary" onClick={onHistory}>查看已有知识审核记录</button>}</div>}
    {extract.data && document && (extract.data.status === "draft" ? <div className="notice" role="status">
      <p>候选已保存为第 {extract.data.number} 版草稿，尚未写入正式图谱。请核对原文、处理同名项和必要先修，再审核发布。</p>
      {extract.data.curriculum.extraction && <p>{extract.data.curriculum.extraction.nodes.length} 个节点候选 · {extract.data.curriculum.extraction.relations.length} 条关系候选，下一步逐项核对原文。</p>}
      {onOpen && <button className="secondary" onClick={() => onOpen(extract.data!.id, course)}>打开候选草稿</button>}
    </div> : extract.data.status === "rejected" ? <div className="notice" role="status">
      <p>同一抽取请求命中已有第 {extract.data.number} 版，当前状态：已驳回。抽取不会重开或覆盖该版本；请按课程编排中驳回后的指引，基于当前发布目录新建草稿，人工迁入仍需保留的内容并重新送审。</p>
      {onOpen && <button className="secondary" onClick={() => onOpen(extract.data!.id, course)}>查看被驳回版本</button>}
    </div> : <div className="notice" role="status">
      <p>同一抽取请求命中已有第 {extract.data.number} 版，当前状态：{statusLabels[extract.data.status] ?? extract.data.status}。重复抽取会复用该版本，不产生新草稿。</p>
      {onOpen && <button className="secondary" onClick={() => onOpen(extract.data!.id, course)}>打开该版本</button>}
    </div>)}
  </Panel>;
}
