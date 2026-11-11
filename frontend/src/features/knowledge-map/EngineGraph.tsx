import { lazy, Suspense, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
const NativeEngineGraph = lazy(() => import("./NativeEngineGraph"));
import { api, post } from "../../api";
import { ErrorBox, Loading, Panel } from "../../components";

import type { GraphNode, GraphEdge } from "./nativeGraphModel";
type Snapshot = { state: string; message: string; nodes: GraphNode[]; edges: GraphEdge[]; truncated: boolean;
  total_nodes: number; total_edges: number; sources: { chunk_id: string; document_name: string; page: number | null; locator: string; excerpt: string; parse_method: string }[];
  job: { id: string; status: string; error: string } | null };
type Capabilities = { vision_configured: boolean; vision_model: string; pdf_renderer: boolean; budget: {
  limit_cny: number; charged_estimate_cny: number; reserved_cny: number; remaining_estimate_cny: number;
  calls: { id: string; kind: string; model: string; status: string; charged_estimate_cny: number }[];
} };

export default function EngineGraph({ course, teacher, highlight = "", initialScope = "student" }: { course: string; teacher: boolean; highlight?: string; initialScope?: "student" | "staff" }) {
  const cache = useQueryClient();
  const [chosenScope, setScope] = useState(teacher ? initialScope : "student"), [picked, setPicked] = useState(highlight), [ack, setAck] = useState(false), [search, setSearch] = useState(highlight.slice(0, 200)), [queryText, setQueryText] = useState(highlight.slice(0, 200));
  const scope = teacher ? chosenScope : "student";
  useEffect(() => { setScope(teacher ? initialScope : "student"); }, [teacher, initialScope]);
  useEffect(() => { setPicked(highlight); setSearch(highlight.slice(0, 200)); }, [highlight]);
  useEffect(() => { const timer = setTimeout(() => setQueryText(search), 300); return () => clearTimeout(timer); }, [search]);
  const [graphDepth, setGraphDepth] = useState(1), [graphLimit, setGraphLimit] = useState(1000);
  const query = useQuery<Snapshot>({ queryKey: ["engine-graph", course, scope, queryText, graphDepth, graphLimit], enabled: !!course, retry: false,
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === course && previousQuery?.queryKey[2] === scope ? previous : undefined,
    queryFn: ({ signal }) => api<Snapshot>(`/courses/${encodeURIComponent(course)}/engine-graph?${new URLSearchParams({ scope, q: queryText, depth: String(graphDepth), max_nodes: String(graphLimit) })}`, { signal }),
    refetchInterval: q => q.state.data?.job && ["queued", "running"].includes(q.state.data.job.status) ? 2500 : false });
  const caps = useQuery({ queryKey: ["engine-capabilities", course], enabled: teacher && !!course, retry: false,
    queryFn: () => api<Capabilities>(`/teacher/courses/${encodeURIComponent(course)}/engine-capabilities`) });
  const build = useMutation({ retry: false,
    mutationFn: () => post(`/teacher/courses/${encodeURIComponent(course)}/engine-graph`, { scope, acknowledge_retry: ack }),
    onSuccess: () => { cache.invalidateQueries({ queryKey: ["engine-graph", course] }); cache.invalidateQueries({ queryKey: ["engine-capabilities", course] }); } });
  const data = query.data, selected = data?.nodes.find(n => n.id === picked) || data?.edges.find(e => e.id === picked);
  const refs = new Set(selected?.chunk_ids || []);
  const active = !!data?.job && ["queued", "running"].includes(data.job.status);
  return <Panel title="引擎实体关系图 · LightRAG 官方查看器">
    <p>LightRAG 官方图谱视图 · 选择实体探索关联，点击节点或关系核对教材证据。模型抽取内容待教师核对。</p>
    {teacher && <label>资料范围<select aria-label="引擎图谱资料范围" value={scope} onChange={e => { setScope(e.target.value === "staff" ? "staff" : "student"); setPicked(""); }}><option value="student">学生可见资料</option><option value="staff">教师可检索资料</option></select></label>}
    {caps.data && <details className="native-engine-budget"><summary>预算与索引管理</summary><div className="notice">本轮预算 ¥{caps.data.budget.limit_cny.toFixed(2)} · 已计估算 ¥{caps.data.budget.charged_estimate_cny.toFixed(4)} · 在途预留 ¥{caps.data.budget.reserved_cny.toFixed(4)} · 可用估算 ¥{caps.data.budget.remaining_estimate_cny.toFixed(4)}。统计引擎、学伴回答和视觉解析，按配置费率估算，不是供应商账单；目录/正文等既有任务仍使用各自预算。</div></details>}
    {query.isLoading && <Loading />}{query.error && <ErrorBox error={query.error} />}
    {data && <p role="status">{data.message} {data.job && `任务：${data.job.status}`} {data.job?.error}</p>}
    {teacher && <div className="inline-actions"><button className="primary" disabled={active || build.isPending || data?.state === "waiting" || data?.state === "ready" || data?.state === "empty" || (!!caps.data && caps.data.budget.remaining_estimate_cny <= 0)} onClick={() => build.mutate()}>{active ? "正在后台构建图谱…" : "构建实体关系图（计入预算）"}</button>
      {data?.job?.status === "failed" && <label><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />已核对费用，明确同意重新尝试</label>}
      <button className="secondary" onClick={() => { query.refetch(); if (teacher) caps.refetch(); }}>刷新图谱与费用</button></div>}
    {build.error && <ErrorBox error={build.error} />}{caps.error && <ErrorBox error={caps.error} />}
    {data?.state === "ready" && <><p>全图 {data.total_nodes} 个可追溯实体、{data.total_edges} 条关系 · 当前显示 {data.nodes.length} 个实体、{data.edges.length} 条关系{data.truncated ? "（已截断，可检索全图实体或调整节点上限）" : ""}。</p>
      <Suspense fallback={<Loading />}><NativeEngineGraph key={`${course}:${scope}`} data={data} highlight={highlight}
        select={setPicked} onQuery={(q, depth, max) => { setSearch(q.slice(0, 200)); setGraphDepth(depth); setGraphLimit(max); }}
        searchLabels={async q => {
          const result = await api<Snapshot>(`/courses/${encodeURIComponent(course)}/engine-graph?${new URLSearchParams({ scope, q: q.slice(0, 200), max_nodes: "1000" })}`);
          return result.nodes.filter(n => n.name.toLowerCase().includes(q.toLowerCase())).map(n => n.name);
        }} refresh={() => { query.refetch(); }} /></Suspense>
      {selected && <section aria-label="引擎实体关系证据"><h3>{"name" in selected ? selected.name : `${selected.source} — ${selected.target}`}</h3><p>{selected.description}</p>
        {data.sources.filter(s => refs.has(s.chunk_id)).map(s => <blockquote key={s.chunk_id}><strong>{s.document_name} · {s.locator}</strong>{s.parse_method === "vision" && <p>AI视觉识别/图示描述，须核对原件。</p>}<p>{s.excerpt}</p></blockquote>)}</section>}</>}
    {caps.data && <details><summary>模型能力与最近调用记录</summary><p>视觉模型：{caps.data.vision_configured ? caps.data.vision_model : "未配置"}；扫描PDF渲染：{caps.data.pdf_renderer ? "已安装" : "缺少pypdfium2"}。</p>
      {caps.data.budget.calls.map(c => <p key={c.id}>{c.kind} · {c.model} · {c.status} · 计入估算 ¥{c.charged_estimate_cny.toFixed(5)}</p>)}</details>}
  </Panel>;
}
