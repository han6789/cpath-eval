import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import cytoscape from "cytoscape";
import { api, post } from "../../api";
import { ErrorBox, Loading, Panel } from "../../components";

type GraphNode = { id: string; name: string; kind: string; description: string; chunk_ids: string[] };
type GraphEdge = { id: string; source: string; target: string; description: string; keywords: string; chunk_ids: string[] };
type Snapshot = { state: string; message: string; nodes: GraphNode[]; edges: GraphEdge[]; truncated: boolean;
  total_nodes: number; total_edges: number; sources: { chunk_id: string; document_name: string; page: number | null; locator: string; excerpt: string; parse_method: string }[];
  job: { id: string; status: string; error: string } | null };
type Capabilities = { vision_configured: boolean; vision_model: string; pdf_renderer: boolean; budget: {
  limit_cny: number; charged_estimate_cny: number; reserved_cny: number; remaining_estimate_cny: number;
  calls: { id: string; kind: string; model: string; status: string; charged_estimate_cny: number }[];
} };

function Canvas({ data, select, highlight }: { data: Snapshot; select: (id: string) => void; highlight: string }) {
  const element = useRef<HTMLDivElement>(null);
  const graph = useRef<cytoscape.Core | null>(null);
  const selected = useRef(select); selected.current = select;
  useEffect(() => {
    if (!element.current) return;
    const cy = cytoscape({ container: element.current, minZoom: .1, maxZoom: 3,
      elements: [...data.nodes.map(n => ({ data: { id: `node:${n.id}`, record: n.id, label: n.name } })),
        ...data.edges.map(e => ({ data: { ...e, id: `edge:${e.id}`, record: e.id, source: `node:${e.source}`, target: `node:${e.target}` } }))],
      style: [
        { selector: "node", style: { label: "data(label)", "background-color": "#67a99c", "font-size": 12, "text-wrap": "wrap", "text-max-width": "120px", width: 38, height: 38 } },
        { selector: "edge", style: { "line-color": "#b8cbc4", width: 1.5, "curve-style": "bezier" } },
        { selector: ":selected", style: { "background-color": "#f0b15d", "line-color": "#d19338", "border-width": 3, "border-color": "#a06d2e" } },
      ], layout: { name: "cose", animate: false, randomize: false, nodeRepulsion: () => 12000 } });
    cy.on("tap", "node,edge", e => selected.current(String(e.target.data("record"))));
    graph.current = cy;
    const resize = new ResizeObserver(() => cy.resize()); resize.observe(element.current);
    return () => { resize.disconnect(); cy.destroy(); graph.current = null; };
  }, [data]);
  useEffect(() => {
    const cy = graph.current;
    if (cy && highlight) {
      const item = cy.getElementById(`node:${highlight}`).length ? cy.getElementById(`node:${highlight}`) : cy.getElementById(`edge:${highlight}`);
      if (item.length) { item.select(); cy.center(item); }
    }
  }, [data, highlight]);
  return <div ref={element} style={{ height: 550, minWidth: 0, border: "1px solid #e4e7eb", borderRadius: 12 }} aria-label="LightRAG实体关系图画布" />;
}

export default function EngineGraph({ course, teacher, highlight = "", initialScope = "student" }: { course: string; teacher: boolean; highlight?: string; initialScope?: "student" | "staff" }) {
  const cache = useQueryClient();
  const [scope, setScope] = useState(teacher ? initialScope : "student"), [picked, setPicked] = useState(highlight), [ack, setAck] = useState(false), [search, setSearch] = useState(highlight.slice(0, 200)), [queryText, setQueryText] = useState(highlight.slice(0, 200));
  useEffect(() => { setScope(teacher ? initialScope : "student"); }, [teacher, initialScope]);
  useEffect(() => { setPicked(highlight); setSearch(highlight.slice(0, 200)); }, [highlight]);
  useEffect(() => { const timer = setTimeout(() => setQueryText(search), 300); return () => clearTimeout(timer); }, [search]);
  const query = useQuery({ queryKey: ["engine-graph", course, scope, queryText], enabled: !!course, retry: false,
    queryFn: ({ signal }) => api<Snapshot>(`/courses/${encodeURIComponent(course)}/engine-graph?${new URLSearchParams({ scope, q: queryText })}`, { signal }),
    refetchInterval: q => q.state.data?.job && ["queued", "running"].includes(q.state.data.job.status) ? 2500 : false });
  const caps = useQuery({ queryKey: ["engine-capabilities", course], enabled: teacher && !!course, retry: false,
    queryFn: () => api<Capabilities>(`/teacher/courses/${encodeURIComponent(course)}/engine-capabilities`) });
  const build = useMutation({ retry: false,
    mutationFn: () => post(`/teacher/courses/${encodeURIComponent(course)}/engine-graph`, { scope, acknowledge_retry: ack }),
    onSuccess: () => { cache.invalidateQueries({ queryKey: ["engine-graph", course] }); cache.invalidateQueries({ queryKey: ["engine-capabilities", course] }); } });
  const data = query.data, selected = data?.nodes.find(n => n.id === picked) || data?.edges.find(e => e.id === picked);
  const refs = new Set(selected?.chunk_ids || []);
  const active = !!data?.job && ["queued", "running"].includes(data.job.status);
  return <Panel title="引擎实体关系图 · RAG-Anything / LightRAG">
    <p>查看模型从教材抽取的实体、关系和对应原文。它是派生检索索引，不代表教师已审核的课程事实；问答使用图谱与向量混合检索，最终引用仍核对SQL原文。</p>
    {teacher && <label>资料范围<select aria-label="引擎图谱资料范围" value={scope} onChange={e => { setScope(e.target.value === "staff" ? "staff" : "student"); setPicked(""); }}><option value="student">学生可见资料</option><option value="staff">教师可检索资料</option></select></label>}
    {caps.data && <div className="notice">本轮预算 ¥{caps.data.budget.limit_cny.toFixed(2)} · 已计估算 ¥{caps.data.budget.charged_estimate_cny.toFixed(4)} · 在途预留 ¥{caps.data.budget.reserved_cny.toFixed(4)} · 可用估算 ¥{caps.data.budget.remaining_estimate_cny.toFixed(4)}。统计引擎、学伴回答和视觉解析，按配置费率估算，不是供应商账单；目录/正文等既有任务仍使用各自预算。</div>}
    {query.isLoading && <Loading />}{query.error && <ErrorBox error={query.error} />}
    {data && <p role="status">{data.message} {data.job && `任务：${data.job.status}`} {data.job?.error}</p>}
    {teacher && <div className="inline-actions"><button className="primary" disabled={active || build.isPending || data?.state === "waiting" || data?.state === "ready" || data?.state === "empty" || (!!caps.data && caps.data.budget.remaining_estimate_cny <= 0)} onClick={() => build.mutate()}>{active ? "正在后台构建图谱…" : "构建实体关系图（计入预算）"}</button>
      {data?.job?.status === "failed" && <label><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />已核对费用，明确同意重新尝试</label>}
      <button className="secondary" onClick={() => { query.refetch(); if (teacher) caps.refetch(); }}>刷新图谱与费用</button></div>}
    {build.error && <ErrorBox error={build.error} />}{caps.error && <ErrorBox error={caps.error} />}
    {data?.state === "ready" && <label>搜索全图实体<input aria-label="搜索引擎实体" value={search} onChange={e => setSearch(e.target.value)} maxLength={200} /></label>}
    {!!data?.nodes.length && <><p>全图 {data.total_nodes} 个可追溯实体、{data.total_edges} 条关系 · 当前显示 {data.nodes.length} 个实体、{data.edges.length} 条关系{data.truncated ? "（已截断，可搜索全图实体查看邻域）" : ""}。拖动节点查看关系，点击节点或连线查看证据。</p>
      {search && <div className="tags">{data.nodes.filter(n => n.name.toLowerCase().includes(search.toLowerCase())).slice(0, 30).map(n => <button key={n.id} onClick={() => setPicked(n.id)}>{n.name}</button>)}</div>}
      <Canvas data={data} select={setPicked} highlight={picked} />
      {selected && <section aria-label="引擎实体关系证据"><h3>{"name" in selected ? selected.name : `${selected.source} — ${selected.target}`}</h3><p>{selected.description}</p>
        {data.sources.filter(s => refs.has(s.chunk_id)).map(s => <blockquote key={s.chunk_id}><strong>{s.document_name} · {s.locator}</strong>{s.parse_method === "vision" && <p>AI视觉识别/图示描述，须核对原件。</p>}<p>{s.excerpt}</p></blockquote>)}</section>}</>}
    {caps.data && <details><summary>模型能力与最近调用记录</summary><p>视觉模型：{caps.data.vision_configured ? caps.data.vision_model : "未配置"}；扫描PDF渲染：{caps.data.pdf_renderer ? "已安装" : "缺少pypdfium2"}。</p>
      {caps.data.budget.calls.map(c => <p key={c.id}>{c.kind} · {c.model} · {c.status} · 计入估算 ¥{c.charged_estimate_cny.toFixed(5)}</p>)}</details>}
  </Panel>;
}
