import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../../api";
import { ErrorBox, Loading, Panel } from "../../components";
import type { CourseDocument } from "../../types";
import type { CourseEdition } from "../../curriculumTypes";

type Chunks = { document_revision: string; chunks: { id: string; chapter: string; locator: string; content: string }[] };
export default function CourseExtraction({ course, documents, onOpen }: { course: string; documents: CourseDocument[]; onOpen?: (id: string, course: string) => void }) {
  const cache = useQueryClient();
  const [documentId, setDocumentId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [intent, setIntent] = useState("concepts");
  const document = documents.find(d => d.id === documentId);
  const chunks = useQuery({ queryKey: ["extraction-chunks", documentId], enabled: !!document,
    queryFn: () => api<Chunks>(`/teacher/materials/${documentId}/curriculum-chunks`) });
  const courses = useQuery({ queryKey: ["curriculum-courses"], queryFn: () => api<{ id: string; published_id: string | null }[]>("/teacher/curriculum/courses") });
  const extract = useMutation({ mutationFn: () => post<CourseEdition>(`/teacher/materials/${documentId}/extract-curriculum`, {
    document_revision: chunks.data?.document_revision, expected_edition_id: courses.data?.find(c => c.id === course)?.published_id ?? null,
    chunk_ids: selected, intent,
  }), onSuccess: () => cache.invalidateQueries({ queryKey: ["course-editions"] }) });
  return <Panel title="AI 课程候选抽取 · 一章试点">
    <p className="fine">复用已导入的 PDF、PPTX、TXT/MD 原文。每次主动选择最多 8 个片段、8000 字符，发送给当前 DeepSeek，可能产生按量费用。抽取只生成教师草稿，不自动发布先修或题目。</p>
    <label>抽取资料<select aria-label="抽取资料" value={document?.id || ""} disabled={extract.isPending} onChange={e => { setDocumentId(e.target.value); setSelected([]); extract.reset(); }}>
      <option value="">请选择已解析资料</option>{documents.map(d => <option key={d.id} value={d.id}>{d.filename}</option>)}
    </select></label>
    <label>抽取重点<select aria-label="抽取重点" value={intent} disabled={extract.isPending} onChange={e => setIntent(e.target.value)}>
      <option value="concepts">知识点与明确关系</option><option value="outline">大纲章节目次</option><option value="prerequisites">原文明确的必要先修</option>
    </select></label>
    {chunks.isLoading && <Loading />}{chunks.error && <ErrorBox error={chunks.error} />}{courses.error && <ErrorBox error={courses.error} />}
    {document && chunks.data && <div>{chunks.data.chunks.map(c => <details key={c.id}>
      <summary><input type="checkbox" aria-label={`选择片段 ${c.locator} ${c.id}`} disabled={extract.isPending || (!selected.includes(c.id) && selected.length >= 8)} checked={selected.includes(c.id)} onChange={e => setSelected(e.target.checked ? [...selected, c.id] : selected.filter(id => id !== c.id))} /> {c.locator} · {c.chapter || "章节未知"}</summary>
      <pre>{c.content}</pre></details>)}
      <p className="fine">已选 {selected.length} 块 / {chunks.data.chunks.filter(c => selected.includes(c.id)).reduce((n, c) => n + c.content.length, 0)} 字符；完整文档不会默认全部发送。</p>
    </div>}
    <button className="primary" disabled={!document || !selected.length || !courses.data || !chunks.data || extract.isPending} onClick={() => extract.mutate()}>{extract.isPending ? "正在抽取并校验原文…" : "生成课程候选草稿"}</button>
    {extract.error && <ErrorBox error={extract.error} />}
    {extract.data && document && <div className="notice"><p>候选已保存为第 {extract.data.number} 版草稿，尚未写入正式图谱。请核对原文、处理同名项和必要先修，再审核发布。</p>
      {onOpen && <button className="secondary" onClick={() => onOpen(extract.data!.id, course)}>打开候选草稿</button>}
    </div>}
  </Panel>;
}
