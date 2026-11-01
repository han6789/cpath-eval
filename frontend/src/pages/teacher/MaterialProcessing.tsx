import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, post } from "../../api";
import { Badge, ErrorBox, Loading, Panel } from "../../components";
import { downloadMaterial } from "../../CourseSources";
import CourseSources from "../../CourseSources";
import type { CourseDocument, CourseRetrieval } from "../../types";

export function MaterialDetails({ doc }: { doc: CourseDocument }) {
  const [open, setOpen] = useState(false);
  const chunks = useQuery({ queryKey: ["extraction-chunks", doc.id], enabled: open,
    queryFn: () => api<{ chunks: { id: string; locator: string; content: string }[] }>(`/teacher/materials/${doc.id}/curriculum-chunks`) });
  const download = useMutation({ mutationFn: () => downloadMaterial(doc.id, doc.filename) });
  return <details className="processing-detail" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>查看处理过程与原文</summary>
    <ol className="processing-steps">{[
      ["上传", doc.processing?.upload || "complete"], ["解析", doc.processing?.parse || "complete"],
      ["分块", doc.processing?.chunk || (doc.chunk_count ? "complete" : "empty")],
      ["向量化", doc.processing?.embedding || (doc.status === "indexed" ? "complete" : "pending")],
      ["检索索引", doc.processing?.index || (doc.status === "indexed" ? "complete" : "pending")],
    ].map(([label, state]) => <li key={label}><Badge tone={state === "complete" ? "mint" : "amber"}>{state === "complete" ? "✓" : "○"} {label}</Badge><span>{state === "complete" ? "已完成" : state === "empty" ? "没有文本" : "等待处理"}</span></li>)}</ol>
    {doc.processing && <p className="fine">已保存 {doc.chunk_count} 个文本块，{doc.processing.vector_count} 个向量；检索使用当前配置的模型空间。</p>}
    {doc.error && <p className="notice">上次处理未完成：{doc.error}。可使用“建立 / 检查索引”重试。</p>}
    <button className="secondary" disabled={download.isPending} onClick={() => download.mutate()}>下载原件</button>
    {download.error && <ErrorBox error={download.error} />}
    {chunks.isLoading ? <Loading /> : chunks.error ? <ErrorBox error={chunks.error} /> :
      <div className="material-chunk-preview">{chunks.data?.chunks.map(c => <details key={c.id}><summary>{c.locator}</summary><p>{c.content}</p></details>)}</div>}
  </details>;
}

export default function RetrievalCheck({ course }: { course: string }) {
  const [query, setQuery] = useState("");
  const preview = useMutation({ retry: false, mutationFn: () => post<CourseRetrieval>(`/teacher/courses/${course}/retrieval-preview`, { query: query.trim() }) });
  return <Panel title="检查资料检索">
      <p className="fine">输入一个教学问题，检查已公开资料的真实召回结果。本操作会调用 Embedding 服务；知识关系需在“选择原文并抽取”中生成候选，再由教师审核。</p>
    <form className="retrieval-check" onSubmit={e => { e.preventDefault(); preview.mutate(); }}>
      <input aria-label="资料检索问题" value={query} maxLength={2000} onChange={e => setQuery(e.target.value)} placeholder="例如：while 循环如何结束？" />
      <button className="secondary" disabled={!query.trim() || !course || preview.isPending}>{preview.isPending ? "正在检索…" : "检索资料"}</button>
    </form>
    {preview.error && <ErrorBox error={preview.error} />}
    {preview.data && <CourseSources retrieval={preview.data} />}
  </Panel>;
}
