import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../../api";
import { ErrorBox, Loading, Panel } from "../../components";
import type { CourseDocument } from "../../types";
import type { CourseEdition } from "../../curriculumTypes";

type Chunks = { document_revision: string; chunks: { id: string; chapter: string; locator: string; content: string }[] };
type EditionSummary = { id: string; number: number; status: string; revision: number; origin: string };

const statusLabels: Record<string, string> = {
  draft: "草稿",
  in_review: "待审核",
  approved: "审核通过",
  rejected: "已驳回",
  published: "已发布",
};

const errStatus = (error: unknown) => (error as { status?: number } | null)?.status;
// 网络断开（status=0）与网关超时（504）无法判断请求是否已在服务端生效；其余状态码按明确失败处理。
const uncertain = (error: unknown) => errStatus(error) === 0 || errStatus(error) === 504;

export default function CourseExtraction({ course, documents, onOpen }: { course: string; documents: CourseDocument[]; onOpen?: (id: string, course: string) => void }) {
  const cache = useQueryClient();
  const [documentId, setDocumentId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [intent, setIntent] = useState("concepts");
  const document = documents.find(d => d.id === documentId);
  const chunks = useQuery({ queryKey: ["extraction-chunks", documentId], enabled: !!document,
    queryFn: () => api<Chunks>(`/teacher/materials/${documentId}/curriculum-chunks`) });
  const courses = useQuery({ queryKey: ["curriculum-courses"], queryFn: () => api<{ id: string; published_id: string | null }[]>("/teacher/curriculum/courses") });
  const extract = useMutation({ retry: false, mutationFn: () => post<CourseEdition>(`/teacher/materials/${documentId}/extract-curriculum`, {
    document_revision: chunks.data?.document_revision, expected_edition_id: courses.data?.find(c => c.id === course)?.published_id ?? null,
    chunk_ids: selected, intent,
  }), onSuccess: () => cache.invalidateQueries({ queryKey: ["course-editions"] }) });
  // 结果不确定时按上下文核对既有抽取版本：文档＋内容 hash＋intent＋选块集合全部一致才算匹配。
  const lookup = useMutation({ retry: false, mutationFn: async (): Promise<EditionSummary[]> => {
    if (!document || !chunks.data) return [];
    const editions = await api<EditionSummary[]>(`/teacher/courses/${course}/editions`);
    const wanted = [...selected].sort().join(",");
    const matches: EditionSummary[] = [];
    for (const row of editions.filter(e => e.origin === "extraction_candidate")) {
      const detail = await api<CourseEdition>(`/teacher/course-editions/${row.id}`);
      const trace = detail.curriculum.extraction;
      if (trace && trace.document_id === documentId && trace.document_revision === chunks.data.document_revision
        && trace.intent === intent && [...trace.chunk_ids].sort().join(",") === wanted)
        matches.push({ ...row, status: detail.status });
    }
    return matches;
  } });
  const selectedChars = chunks.data ? chunks.data.chunks.filter(c => selected.includes(c.id)).reduce((n, c) => n + c.content.length, 0) : 0;
  const overLimit = selectedChars > 8000;
  const switchDocument = (id: string) => { setDocumentId(id); setSelected([]); extract.reset(); lookup.reset(); };
  return <Panel title="AI 课程候选抽取 · 一章试点">
    <p className="fine">复用已导入的 PDF、PPTX、DOCX、TXT/MD 原文。每次主动选择最多 8 个片段、8000 字符，发送给当前 DeepSeek，可能产生按量费用。抽取只生成教师草稿，不自动发布先修或题目。</p>
    <label>抽取资料<select aria-label="抽取资料" value={document?.id || ""} disabled={extract.isPending} onChange={e => switchDocument(e.target.value)}>
      <option value="">请选择已解析资料</option>{documents.map(d => <option key={d.id} value={d.id}>{d.filename}</option>)}
    </select></label>
    <label>抽取重点<select aria-label="抽取重点" value={intent} disabled={extract.isPending} onChange={e => setIntent(e.target.value)}>
      <option value="concepts">知识点与明确关系</option><option value="outline">大纲章节目次</option><option value="prerequisites">原文明确的必要先修</option>
    </select></label>
    <p className="fine">大纲模式仍要求输出带原文依据的知识点；纯章节目次的输出会被拒绝，不会生成草稿。没有明确原文依据时关系可以为空，由教师人工补充。</p>
    {chunks.isLoading && <Loading />}{chunks.error && <ErrorBox error={chunks.error} />}{courses.error && <ErrorBox error={courses.error} />}
    {document && chunks.data && <div>{chunks.data.chunks.map(c => <details key={c.id}>
      <summary><input type="checkbox" aria-label={`选择片段 ${c.locator} ${c.id}`} disabled={extract.isPending || (!selected.includes(c.id) && selected.length >= 8)} checked={selected.includes(c.id)} onChange={e => setSelected(e.target.checked ? [...selected, c.id] : selected.filter(id => id !== c.id))} /> {c.locator} · {c.chapter || "章节未知"}</summary>
      <pre>{c.content}</pre></details>)}
      <p className="fine">已选 {selected.length} 块 / {selectedChars} 字符；单次最多 8 块、8000 字符，超出会被服务端拒绝，不会自动截断。{overLimit ? " 已超过 8000 字符上限，请先取消部分选块。" : " 完整文档不会默认全部发送。"}</p>
    </div>}
    <button className="primary" disabled={!document || !selected.length || !courses.data || !chunks.data || overLimit || extract.isPending} onClick={() => { lookup.reset(); extract.mutate(); }}>{extract.isPending ? "正在抽取并校验原文…" : "生成课程候选草稿"}</button>
    {extract.error && (uncertain(extract.error) ? <div className="notice" role="status">
      <p><strong>结果待确认：</strong>网络中断或网关超时，无法确认本次抽取是否已保存。资料、内容版本、选块与抽取重点均已保留。</p>
      <p className="fine">请先核对课程已有版本：只有与本次选块一致且无歧义时才打开；未找到不代表请求未成功。是否重试由你决定，页面不会自动重试或轮询。</p>
      <button className="secondary" disabled={lookup.isPending} onClick={() => lookup.mutate()}>{lookup.isPending ? "正在核对已有版本…" : "核对课程已有版本"}</button>
      {lookup.data && (lookup.data.length === 1
        ? <p>发现 1 个与本次选块一致的已有版本：第 {lookup.data[0].number} 版 · {statusLabels[lookup.data[0].status] ?? lookup.data[0].status}。{onOpen && <button className="secondary" onClick={() => onOpen(lookup.data[0].id, course)}>打开该版本</button>}</p>
        : <p className="fine">{lookup.data.length > 1 ? `发现 ${lookup.data.length} 个一致版本，请在课程编排的版本历史中人工核对。` : "未找到与本次选块完全一致的已有版本；这不代表请求未成功，可稍后重试或再次核对。"}</p>)}
      {lookup.error && <ErrorBox error={lookup.error} />}
    </div> : <ErrorBox error={extract.error} />)}
    {extract.data && document && (extract.data.status === "draft" ? <div className="notice" role="status">
      <p>候选已保存为第 {extract.data.number} 版草稿，尚未写入正式图谱。请核对原文、处理同名项和必要先修，再审核发布。</p>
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
