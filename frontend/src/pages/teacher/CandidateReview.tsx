import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { post } from "../../api";
import { ErrorBox, Panel } from "../../components";
import type { CourseEdition } from "../../curriculumTypes";

const errStatus = (error: unknown) => (error as { status?: number } | null)?.status;
const uncertain = (error: unknown) => errStatus(error) === 0 || errStatus(error) === 504;

// 按契约 §2.4 派生展示：SourceRef＋trace.resolution＋edition.status 组合，不新增持久化可信状态。
function derivedState(resolution: string, edition: CourseEdition) {
  if (edition.status === "published") return "所在版本已发布；此处处置仅作审阅依据。";
  if (resolution === "drop") return "已舍弃候选：保留审阅痕迹，不进入正式图谱。";
  if (resolution === "keep" || resolution === "merge") return "教师已保留/合并；尚未正式审核发布，学生不可见。";
  return "原文定位已通过抽取校验，待教师核对。";
}

export default function CandidateReview({ edition, onResolved }: { edition: CourseEdition; onResolved: (row: CourseEdition) => void }) {
  const trace = edition.curriculum.extraction!;
  const [nodes, setNodes] = useState<Record<string, string>>({});
  const [relations, setRelations] = useState<Record<string, string>>({});
  const pending = edition.status === "draft" && trace.nodes.some(n => n.resolution === "pending");
  const resolve = useMutation({ retry: false, mutationFn: () => post<CourseEdition>(`/teacher/course-editions/${edition.id}/resolve-candidates`, {
    revision: edition.revision,
    nodes: trace.nodes.map(n => ({ node_id: n.node_id, action: nodes[n.node_id]?.startsWith("merge:") ? "merge" : nodes[n.node_id], target_id: nodes[n.node_id]?.startsWith("merge:") ? nodes[n.node_id].slice(6) : null })),
    relations: trace.relations.map(e => ({ relation_id: e.id, action: relations[e.id] })),
  }), onSuccess: onResolved });
  const undecided = trace.nodes.filter(n => !nodes[n.node_id]).length + trace.relations.filter(e => !relations[e.id]).length;
  const complete = undecided === 0;
  const candidateIds = new Set(trace.nodes.map(n => n.node_id));
  return <Panel title="候选差异与原文核对">
    <p className="fine">模型：{trace.model} · 文档 {trace.document_id} · 内容版本 {trace.document_revision.slice(0, 12)}。置信度仅表示抽取判断；每个候选必须人工处理，合并不会覆盖既有节点说明。</p>
    {trace.warnings.map((w, i) => <p className="fine" key={i}>{w}</p>)}
    {trace.nodes.map(n => <div key={n.node_id}>
      <strong>{n.kind} · {n.name}</strong> <span className="fine">名称已校验出现在引文中 · 抽取置信度 {Math.round(n.confidence * 100)}%{n.matches.length ? ` · ${n.matches.length} 个同名候选仅为合并建议` : " · 未匹配同名节点"}</span>
      <p className="fine">来源状态：{derivedState(n.resolution, edition)}</p>
      <p className="fine">原文逐字引文（已通过抽取校验；{n.source.locator}{n.source.char_start != null && n.source.char_end != null ? `，字符 ${n.source.char_start}–${n.source.char_end}` : ""}）：</p>
      <blockquote>{n.source.quote}</blockquote>
      {pending ? <select aria-label={`处理节点 ${n.name}`} value={nodes[n.node_id] || ""} disabled={resolve.isPending} onChange={e => setNodes({ ...nodes, [n.node_id]: e.target.value })}>
        <option value="">请选择处理</option><option value="keep">保留为新节点（同名时仍须确认）</option><option value="drop">舍弃此候选</option>
        {edition.curriculum.nodes.filter(old => !candidateIds.has(old.id) && old.kind === n.kind).map(old => <option key={old.id} value={`merge:${old.id}`}>{n.matches.includes(old.id) ? "同名 · " : "合并到 · "}{old.name} ({old.id})</option>)}
      </select> : <p className="fine">处理：{n.resolution}{n.target_id ? ` → ${n.target_id}` : ""}</p>}
    </div>)}
    {trace.relations.map(e => <div key={e.id}>
      <p>{trace.nodes.find(n => n.node_id === e.source)?.name} → {trace.nodes.find(n => n.node_id === e.target)?.name} · {e.kind === "PREREQUISITE_OF" ? "必要先修" : "相关知识"}</p>
      <p className="fine">来源状态：{derivedState(e.resolution, edition)}</p>
      <p className="fine">模型说明（未经逐字校验，需人工核实）：{e.reason}</p>
      <p className="fine">原文逐字引文（已通过抽取校验；{e.provenance.locator}）：</p>
      <blockquote>{e.provenance.quote}</blockquote>
      <p className="fine">抽取置信度 {Math.round(e.confidence * 100)}%</p>
      {pending ? <select aria-label={`处理关系 ${e.id}`} value={relations[e.id] || ""} disabled={resolve.isPending} onChange={event => setRelations({ ...relations, [e.id]: event.target.value })}><option value="">请选择处理</option><option value="keep">保留，继续送审</option><option value="drop">舍弃，依据不足</option></select> : <p className="fine">处理：{e.resolution}</p>}
    </div>)}
    {pending && <p className="fine">{undecided ? `还有 ${undecided} 项未处理；必须一次提交本批全部节点与关系，失败不保存半批。` : "全部候选已决定，可整批保存。"}</p>}
    {pending && <button className="primary" disabled={!complete || resolve.isPending} onClick={() => resolve.mutate()}>保存候选处理，继续课程编排</button>}
    {resolve.error && (uncertain(resolve.error) ? <div className="notice" role="status">
      <p><strong>结果待确认：</strong>网络中断或网关超时，无法确认候选处置是否已保存；本页全部选择已保留。</p>
      <p className="fine">请在课程编排的“版本与历史”中重新载入该版本核对实际状态，再决定是否重试；页面不会自动重发。</p>
    </div> : errStatus(resolve.error) === 409 ? <div className="notice" role="status">
      <p>草稿已被修改或课程基线变化：{resolve.error.message}</p>
      <p className="fine">请重新载入版本核对差异后再手动重试；本页选择已保留，不会自动套用新修订号重发。</p>
    </div> : <ErrorBox error={resolve.error} />)}
    {!pending && <p className="fine">候选处理已保存；仍需原有送审、审核与发布流程。</p>}
  </Panel>;
}
