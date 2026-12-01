import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Focus, Minus, Plus, Search } from "lucide-react";
import { api, ApiError } from "../../api";
import { Empty, ErrorBox, Loading } from "../../components";
import { downloadMaterial } from "../../CourseSources";
import { teacherHref } from "../../app/navigation";
import { materialHref } from "../../pages/teacher/materialWorkbench";
import { ancestors, findKnowledge, kindLabel, layoutMap } from "./model";
import type { KnowledgeMapData, MapNode } from "./model";
import MapCanvas from "./MapCanvas";
import EngineGraph from "./EngineGraph";
import type { MapCanvasHandle } from "./MapCanvas";
import { useAdaptiveLearner } from "../adaptive-learning/api";
import KnowledgePointEvidence from "./KnowledgePointEvidence";
import "./knowledge-map.css";

const viewParams = ["map_open", "map_q", "map_chapter", "map_node", "center"];
export default function CourseKnowledgeMap({ teacher = false, initialCourseId = "", onCourseChange }: {
  teacher?: boolean; initialCourseId?: string; onCourseChange?: (id: string) => void;
}) {
  const [params, setParams] = useSearchParams();
  const identity = useAdaptiveLearner()?.id || "session";
  const courses = useQuery({ queryKey: ["knowledge-map-courses", teacher, identity],
    queryFn: () => api<{ id: string; title: string; published_id?: string | null }[]>(teacher ? "/teacher/curriculum/courses" : "/courses") });
  const preferred = courses.data?.find(item => item.published_id) || courses.data?.[0];
  const course = initialCourseId || params.get("course") || preferred?.id || "";
  const expectedEdition = params.get("edition") || "";
  const query = useQuery({ queryKey: ["course-knowledge-map", identity, course, expectedEdition], enabled: !!course,
    staleTime: 0, refetchOnWindowFocus: true, retry: false,
    // 固定版本号时 URL 会补上 edition，键变化不应让画布闪空。
    placeholderData: (previous) => previous?.course_id === course &&
      (!expectedEdition || previous.edition_id === expectedEdition) ? previous : undefined,
    queryFn: async () => {
      const value = await api<KnowledgeMapData>(`/courses/${encodeURIComponent(course)}/knowledge-map${expectedEdition ? `?expected_edition_id=${encodeURIComponent(expectedEdition)}` : ""}`);
      if (value.course_id !== course || (expectedEdition && value.edition_id !== expectedEdition))
        throw new ApiError("知识地图返回的课程或版本与当前选择不一致，请重新读取。", 200);
      return value;
    } });
  const data = query.error ? undefined : query.data;
  const search = params.get("map_q") || "", chapter = params.get("map_chapter") || "";
  const selected = params.get("map_node") || params.get("center") || "";
  const focusTarget = params.get("center") || "";
  const student = params.get("student") || "", classId = params.get("class") || null;
  const openKey = JSON.stringify(params.getAll("map_open"));
  const expanded = useMemo(() => new Set<string>(JSON.parse(openKey)), [openKey]);
  const canvas = useRef<MapCanvasHandle>(null);
  const [focusId, setFocus] = useState("");
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const model = useMemo(() => data ? layoutMap(data, expanded, chapter) : null, [data, expanded, chapter]);
  const selectedNode = data?.nodes.find(n => n.id === selected);
  const chapters = data?.nodes.filter(n => n.kind === "Chapter") || [];
  const matches = data ? findKnowledge(data, search, chapter) : [];
  const path = data && selectedNode ? ancestors(data.nodes, selectedNode.id) : [];
  const nodeById = new Map(data?.nodes.map(n => [n.id, n]));
  const childNodes = data?.nodes.filter(n => n.parent_id === selectedNode?.id) || [];
  const update = (values: Record<string, string | string[] | null>) => setParams(previous => {
    const next = new URLSearchParams(previous);
    for (const [key, value] of Object.entries(values)) {
      next.delete(key);
      if (Array.isArray(value)) value.forEach(id => next.append(key, id));
      else if (value) next.set(key, value);
    }
    return next;
  }, { replace: true });
  useEffect(() => {
    if (query.isSuccess && !query.isFetching && !query.isPlaceholderData &&
      !query.error && data?.edition_id && !expectedEdition) update({ edition: data.edition_id });
    // Successful snapshots are pinned to their actual publication.
  }, [data?.edition_id, expectedEdition, query.isSuccess, query.isFetching, query.isPlaceholderData, query.error]);
  useEffect(() => { setFocus(""); setDownloadError(null); }, [course, data?.edition_id]);
  useEffect(() => {
    if (!data || !focusTarget) return;
    const path = ancestors(data.nodes, focusTarget);
    if (!path.length) return;
    const required = path.slice(1, -1).map(node => node.id);
    const next = new Set([...expanded, ...required]);
    if (next.size !== expanded.size) update({ map_open: [...next] });
    setFocus(focusTarget);
  }, [focusTarget, data?.course_id, data?.edition_id]);
  function choose(id: string, locate = false) {
    if (!data) return;
    const next = new Set(expanded);
    ancestors(data.nodes, id).slice(0, -1).forEach(n => next.add(n.id));
    setFocus(locate ? id : "");
    update({ map_node: id, center: null, map_open: [...next] });
  }
  function toggle(node: MapNode) {
    const next = new Set(expanded);
    if (next.has(node.id)) next.delete(node.id); else next.add(node.id);
    setFocus(node.id); update({ map_open: [...next], map_node: node.id, center: null });
  }
  const changeCourse = (id: string) => {
    setFocus("");
    setParams(previous => {
      const next = new URLSearchParams(previous);
      [...viewParams, "edition", "student", "class"].forEach(key => next.delete(key)); next.set("course", id); return next;
    });
    if (teacher && onCourseChange) onCourseChange(id);
  };
  const sectionHref = (id: string) => teacher
    ? teacherHref("curriculum", { courseId: course, editionId: data?.edition_id || undefined }, new URLSearchParams({ editor: "lessons", section: id }))
    : `/courses/${encodeURIComponent(course)}/sections/${encodeURIComponent(id)}?edition=${encodeURIComponent(data?.edition_id || "")}`;
  function outline(parent: string): React.ReactNode {
    if (!data) return null;
    return <ul>{data.nodes.filter(n => n.parent_id === parent && (!chapter || n.chapter_id === chapter))
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)).map(node => {
        const hasChildren = data.nodes.some(n => n.parent_id === node.id);
        return <li key={node.id}><div className="km-tree-row">
          {hasChildren ? <button className="km-tree-toggle" aria-expanded={expanded.has(node.id)}
            aria-label={`${expanded.has(node.id) ? "收起" : "展开"}${kindLabel[node.kind]}：${node.name}`} onClick={() => toggle(node)}>
            {expanded.has(node.id) ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button> : <span className="km-tree-toggle">·</span>}
          <button aria-current={selected === node.id} onClick={() => choose(node.id, true)} aria-label={`查看${kindLabel[node.kind]}：${node.name}`}>{node.name}</button>
        </div>{expanded.has(node.id) && outline(node.id)}</li>;
      })}</ul>;
  }
  return <section className="km-page" aria-label="课程知识地图">
    <nav className="tabs" aria-label="知识图谱视图"><button className={params.get("map_view") !== "engine" ? "active" : ""} onClick={() => update({ map_view: null })}>课程目录地图</button><button className={params.get("map_view") === "engine" ? "active" : ""} onClick={() => update({ map_view: "engine" })}>引擎实体关系图</button></nav>
    {params.get("map_view") === "engine" ? <EngineGraph key={course} course={course} teacher={teacher} initialScope={params.get("engine_scope") === "staff" ? "staff" : "student"} highlight={params.get("engine_node") || ""} /> : <>
    {!teacher && <header className="km-heading"><div><span className="km-eyebrow">把知识连起来</span><h1>课程知识地图</h1><p>从章节走到知识点，找到每个想法的位置。</p></div>
      {data?.status === "published" && <span className="km-edition">第 {data.number} 版 · 已发布</span>}</header>}
    <div className="km-toolbar">
      <label>当前课程<select aria-label="知识地图课程" value={course} onChange={e => changeCourse(e.target.value)}>
        {!courses.data?.length && <option value="">暂无可访问课程</option>}{courses.data?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
      <label>章节范围<select aria-label="地图章节筛选" value={chapter} onChange={e => { setFocus(""); update({ map_chapter: e.target.value, map_node: null, center: null, map_q: null }); }}>
        <option value="">全部章节</option>{chapters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label className="km-search">查找知识点<span className="km-search-icon"><Search size={16} /></span><input aria-label="搜索课程知识点" placeholder="输入名称或关键词…" value={search} onChange={e => update({ map_q: e.target.value })} /></label>
    </div>
    {data && <div className="km-counts" aria-label="课程结构数量"><span><strong>{data.counts.chapters}</strong> 章</span><span><strong>{data.counts.sections}</strong> 个小节</span><span><strong>{data.counts.knowledge_points}</strong> 个知识点</span>{teacher && data.status === "published" && <span>第 {data.number} 版 · 已发布</span>}<span className="km-visible">当前展开 {model?.nodes.length || 0} 个节点</span></div>}
    {search.trim() && data && <div className="km-results" aria-label="知识点搜索结果"><p>在{chapter ? "本章" : "全课"}找到 {matches.length} 个知识点 · 点击定位并展开所属小节</p>
      {matches.length ? matches.map(n => <button className="km-result" key={n.id} onClick={() => choose(n.id, true)}><span>{n.name}</span><small>{nodeById.get(n.chapter_id || "")?.name}</small></button>) : <Empty>没有匹配的知识点，试试其他关键词或切换章节。</Empty>}</div>}
    {(courses.error || query.error) && <ErrorBox error={courses.error || query.error} />}
    {query.error && "status" in query.error && query.error.status === 409 && <button className="secondary" onClick={() => { setFocus(""); update({ edition: null, map_open: null, map_node: null, map_chapter: null, center: null }); }}>打开当前发布版</button>}
    {(courses.isLoading || query.isLoading) && <Loading />}
    {!course && !courses.isLoading && !courses.error && <Empty>你还没有可访问的课程。</Empty>}
    {data?.status === "unpublished" && <div className="km-node-empty"><Empty>{data.message}</Empty>{!teacher && <p><Link className="text-link" to="/courses">返回课程列表 →</Link></p>}</div>}
    {data?.status === "published" && model && <>
      <div className="km-layout"><div className="km-stage"><div className="km-stage-top">{path.length ? path.map((node, i) => <span key={node.id}><button onClick={() => choose(node.id, true)}>{node.name}</button>{i < path.length - 1 && <ChevronRight size={12} />}</span>) : <span>课程 <ChevronRight size={12} />章节 <ChevronRight size={12} />小节 <ChevronRight size={12} />知识点</span>}</div>
        <div className="km-controls" aria-label="地图视图控制"><button aria-label="放大地图" title="放大" onClick={() => canvas.current?.zoomBy(1.25)}><Plus size={17} /></button><button aria-label="缩小地图" title="缩小" onClick={() => canvas.current?.zoomBy(.8)}><Minus size={17} /></button><button aria-label="适配全部已展开节点" title="适配全图" onClick={() => canvas.current?.fit()}><Focus size={17} /></button><button className="km-reset" onClick={() => { setFocus(""); update({ map_open: null, map_node: null, center: null }); }}>收起到章节</button></div>
        <MapCanvas key={`${teacher}:${course}:${data.edition_id}`} ref={canvas} model={model} selected={selected} focusId={focusId} storageKey={`knowledge-map:${identity}:${teacher}:${course}:${data.edition_id}`} onSelect={id => choose(id)} />
        <div className="km-legend">{(["Course", "Chapter", "Section", "KnowledgePoint"] as const).map(k => <span key={k}><i className={`km-swatch ${k.toLowerCase()}`} />{kindLabel[k]}</span>)}<span>连接线表示目录归属 · 拖动画布平移</span></div>
      </div><aside className="km-detail" aria-label="地图节点详情">
        {selectedNode ? <><div className="km-breadcrumb">{path.map(n => n.name).join(" / ")}</div><span className="km-kind">{kindLabel[selectedNode.kind]}</span><h2>{selectedNode.name}</h2><p>{selectedNode.description || "本发布版尚未填写简介。"}</p>
          {childNodes.length > 0 && selectedNode.kind !== "Course" && <button className="km-open" onClick={() => toggle(selectedNode)}>{expanded.has(selectedNode.id) ? "收起" : "展开"}{kindLabel[selectedNode.kind]} · {childNodes.length} 项</button>}
          {selectedNode.chapter_id && <><h3>所属章节</h3><p>{nodeById.get(selectedNode.chapter_id)?.name}</p></>}
          {!!selectedNode.section_ids.length && <><h3>关联小节</h3>{selectedNode.section_ids.map(id => <Link className="km-child" key={id} to={sectionHref(id)}>{nodeById.get(id)?.name} →</Link>)}</>}
          {!!childNodes.length && <><h3>{selectedNode.kind === "Chapter" ? "本章小节" : "下一层知识"}</h3>{childNodes.map(n => <button className="km-child" key={n.id} onClick={() => choose(n.id, true)}>{n.name} →</button>)}</>}
          {selectedNode.kind === "KnowledgePoint" && <><h3>知识关系</h3>
            {(data.relations ?? []).filter(r => r.source === selectedNode.id || r.target === selectedNode.id).map((r, index) => {
              const other = nodeById.get(r.source === selectedNode.id ? r.target : r.source);
              if (!other) return null;
              const label = r.kind === "SIMILAR_TO" ? "相关" : r.target === selectedNode.id ? "先修" : "后续";
              return <button className="km-child" key={`${r.source}-${r.target}-${index}`} onClick={() => choose(other.id, true)}>{label}：{other.name}{r.reason && <small> · {r.reason}</small>}</button>;
            })}
            {!(data.relations ?? []).some(r => r.source === selectedNode.id || r.target === selectedNode.id) && <p>本发布版暂无关联关系。</p>}
          </>}
          {selectedNode.kind === "KnowledgePoint" && data.edition_id && <KnowledgePointEvidence
            key={`${identity}:${course}:${data.edition_id}:${student}:${classId || ""}`}
            teacher={teacher} course={course} edition={data.edition_id} node={selectedNode.id} student={student} classId={classId} />}
          {selectedNode.source && <><h3>资料来源</h3><p>{selectedNode.source.locator || "未提供位置"}</p>{selectedNode.source.quote && <blockquote>{selectedNode.source.quote}</blockquote>}{selectedNode.source.kind === "restricted" && <p>原始资料未向当前学习视图公开。</p>}
            {teacher && selectedNode.source.kind === "document" && selectedNode.source.reference_id && <Link className="km-child" to={materialHref(course, data.edition_id || undefined, "library", selectedNode.source.reference_id)}>查看资料原文 →</Link>}
            {selectedNode.source.kind === "document" && selectedNode.source.reference_id && <button className="km-child" onClick={() => { setDownloadError(null); void downloadMaterial(selectedNode.source!.reference_id!, "课程原资料.pdf").catch(setDownloadError); }}>下载原始资料 →</button>}</>}
          {downloadError != null && <ErrorBox error={downloadError} />}
        </> : <><span className="km-kind">认识这门课程</span><h2>{data.title}</h2><p>点击章节查看简介，再展开到小节和知识点。搜索也能直接带你找到目标。</p><p>地图按正式发布的目录组织，不会用线条推测先修关系或学习掌握情况。</p></>}
      </aside></div>
      {selected && !selectedNode && <p className="notice">所选节点不在当前课程发布版中，请重新选择。</p>}
      <details className="km-outline"><summary>文字目录 · 支持键盘展开与定位</summary>{outline(data.course_id)}</details>
    </>}
    </>}
  </section>;
}
