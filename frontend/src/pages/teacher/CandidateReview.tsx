import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { post } from "../../api";
import { ErrorBox, Panel } from "../../components";
import type { CourseEdition } from "../../curriculumTypes";

export default function CandidateReview({ edition, onResolved }: { edition: CourseEdition; onResolved: (row: CourseEdition) => void }) {
  const trace = edition.curriculum.extraction!;
  const [nodes, setNodes] = useState<Record<string, string>>({});
  const [relations, setRelations] = useState<Record<string, string>>({});
  const pending = edition.status === "draft" && trace.nodes.some(n => n.resolution === "pending");
  const resolve = useMutation({ mutationFn: () => post<CourseEdition>(`/teacher/course-editions/${edition.id}/resolve-candidates`, {
    revision: edition.revision,
    nodes: trace.nodes.map(n => ({ node_id: n.node_id, action: nodes[n.node_id]?.startsWith("merge:") ? "merge" : nodes[n.node_id], target_id: nodes[n.node_id]?.startsWith("merge:") ? nodes[n.node_id].slice(6) : null })),
    relations: trace.relations.map(e => ({ relation_id: e.id, action: relations[e.id] })),
  }), onSuccess: onResolved });
  const complete = trace.nodes.every(n => nodes[n.node_id]) && trace.relations.every(e => relations[e.id]);
  const candidateIds = new Set(trace.nodes.map(n => n.node_id));
  return <Panel title="候选差异与原文核对">
    <p className="fine">模型：{trace.model} · 文档 {trace.document_id} · 内容版本 {trace.document_revision.slice(0, 12)}。置信度仅表示抽取判断；每个候选必须人工处理，合并不会覆盖既有节点说明。</p>
    {trace.warnings.map((w, i) => <p className="fine" key={i}>{w}</p>)}
    {trace.nodes.map(n => <div key={n.node_id}>
      <strong>{n.kind} · {n.name}</strong> <span className="fine">抽取置信度 {Math.round(n.confidence * 100)}%{n.matches.length ? ` · 发现 ${n.matches.length} 个同名候选` : " · 未匹配同名节点"}</span>
      <blockquote>{n.source.quote}</blockquote><p className="fine">{n.source.locator} · 字符 {n.source.char_start}–{n.source.char_end}</p>
      {pending ? <select aria-label={`处理节点 ${n.name}`} value={nodes[n.node_id] || ""} disabled={resolve.isPending} onChange={e => setNodes({ ...nodes, [n.node_id]: e.target.value })}>
        <option value="">请选择处理</option><option value="keep">保留为新节点（同名时仍须确认）</option><option value="drop">舍弃此候选</option>
        {edition.curriculum.nodes.filter(old => !candidateIds.has(old.id) && old.kind === n.kind).map(old => <option key={old.id} value={`merge:${old.id}`}>{n.matches.includes(old.id) ? "同名 · " : "合并到 · "}{old.name} ({old.id})</option>)}
      </select> : <p className="fine">处理：{n.resolution}{n.target_id ? ` → ${n.target_id}` : ""}</p>}
    </div>)}
    {trace.relations.map(e => <div key={e.id}><p>{trace.nodes.find(n => n.node_id === e.source)?.name} → {trace.nodes.find(n => n.node_id === e.target)?.name} · {e.kind === "PREREQUISITE_OF" ? "必要先修" : "相关知识"}</p><p>{e.reason}</p><blockquote>{e.provenance.quote}</blockquote><p className="fine">{e.provenance.locator} · 抽取置信度 {Math.round(e.confidence * 100)}%</p>
      {pending ? <select aria-label={`处理关系 ${e.id}`} value={relations[e.id] || ""} disabled={resolve.isPending} onChange={event => setRelations({ ...relations, [e.id]: event.target.value })}><option value="">请选择处理</option><option value="keep">保留，继续送审</option><option value="drop">舍弃，依据不足</option></select> : <p className="fine">处理：{e.resolution}</p>}
    </div>)}
    {pending && <button className="primary" disabled={!complete || resolve.isPending} onClick={() => resolve.mutate()}>保存候选处理，继续课程编排</button>}
    {resolve.error && <ErrorBox error={resolve.error} />}
    {!pending && <p className="fine">候选处理已保存；仍需原有送审、审核与发布流程。</p>}
  </Panel>;
}
