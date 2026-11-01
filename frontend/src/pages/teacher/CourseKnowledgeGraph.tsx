import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import cytoscape from "cytoscape";
import { api } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import type { CourseStructure } from "../../studentLearningTypes";
import type { CurriculumSource } from "../../curriculumTypes";
import { teacherHref } from "../../app/navigation";
import { materialHref } from "./materialWorkbench";
import "./materialsWorkspace.css";

const labels: Record<string, string> = { PREREQUISITE_OF: "必要先修", SIMILAR_TO: "相关知识", INDICATES_GAP_IN: "困难关联候选" };

function Source({ source, course, edition }: { source: CurriculumSource; course?: string; edition?: string }) {
  return <div className="graph-source">
    <Badge>{source.kind === "document" ? "原文定位" : source.kind === "manual" ? "教师说明" : source.kind === "restricted" ? "来源受限" : "既有资源"}</Badge>
    <p>{source.locator || "未提供位置"}</p>
    {source.quote && <blockquote>{source.quote}</blockquote>}
    {source.reference_id && <small>来源标识：{source.reference_id} · 版本：{source.revision || "未提供"}</small>}
    {course && source.kind === "document" && source.reference_id && <p><Link className="text-link" to={materialHref(course, edition, "library", source.reference_id)}>查看资料原文 →</Link></p>}
  </div>;
}

// 只读取已有发布快照；AI 候选仍在课程编排中处理，不写全局图谱。
export default function CourseKnowledgeGraph({ initialCourseId = "", onCourseChange }: {
  initialCourseId?: string; onCourseChange?: (id: string) => void;
}) {
  const [selectedCourse, setCourse] = useState(initialCourseId);
  const [focus, setFocus] = useState("");
  const [selected, setSelected] = useState("");
  const [params] = useSearchParams();
  const container = useRef<HTMLDivElement>(null);
  const courses = useQuery({ queryKey: ["curriculum-courses"], queryFn: () => api<{ id: string; title: string }[]>("/teacher/curriculum/courses") });
  const course = selectedCourse || courses.data?.[0]?.id || "";
  const structure = useQuery({ queryKey: ["course-structure", course], enabled: !!course,
    queryFn: () => api<CourseStructure>(`/courses/${course}/structure`) });
  const snapshot = structure.error ? undefined : structure.data;
  const points = snapshot?.nodes.filter(n => n.kind === "KnowledgePoint") ?? [];
  const neighborhood = new Set([focus, ...(snapshot?.relations.filter(r => r.source === focus || r.target === focus).flatMap(r => [r.source, r.target]) ?? [])]);
  const visible = (focus ? points.filter(n => neighborhood.has(n.id)) : points).slice(0, 60);
  const ids = new Set(visible.map(n => n.id));
  const relations = snapshot?.relations.filter(r => ids.has(r.source) && ids.has(r.target)) ?? [];
  const node = points.find(n => n.id === selected);
  const ancestors = [];
  const visited = new Set<string>();
  let parent = snapshot?.nodes.find(n => n.id === node?.parent_id);
  while (parent && !visited.has(parent.id)) {
    ancestors.unshift(parent); visited.add(parent.id);
    parent = snapshot?.nodes.find(n => n.id === parent?.parent_id);
  }
  const section = ancestors.find(n => n.kind === "Section");
  const evidence = selected ? relations.filter(r => r.source === selected || r.target === selected) : relations;
  const edition = snapshot?.edition_id || undefined;
  useEffect(() => {
    if (!container.current || !snapshot || !visible.length) return;
    const graph = cytoscape({ container: container.current,
      elements: [...visible.map(n => ({ data: { id: n.id, label: n.name } })),
        ...relations.map((r, i) => ({ data: { id: `relation-${i}`, source: r.source, target: r.target, label: labels[r.kind] || r.kind } }))],
      style: [
        { selector: "node", style: { label: "data(label)", "background-color": "#b8dfd1", "font-size": 12, "text-wrap": "wrap", "text-max-width": "110px", width: 34, height: 34, color: "#253d36", "text-valign": "bottom", "text-margin-y": 8 } },
        { selector: "edge", style: { label: "data(label)", "font-size": 10, width: 2, "line-color": "#8da69c", "target-arrow-color": "#8da69c", "target-arrow-shape": "triangle", "curve-style": "bezier", "text-background-color": "#fff", "text-background-opacity": 1 } },
      ],
      layout: focus
        ? { name: "breadthfirst", directed: true, padding: 45, spacingFactor: 1.4 }
        : { name: "grid", cols: Math.ceil(Math.sqrt(visible.length)), padding: 35, avoidOverlap: true, nodeDimensionsIncludeLabels: true, spacingFactor: 1.15 },
      minZoom: 0.2, maxZoom: 3,
    });
    graph.on("tap", "node", e => setSelected(e.target.id()));
    const resize = new ResizeObserver(() => { graph.resize(); graph.fit(undefined, 45); });
    resize.observe(container.current);
    return () => { resize.disconnect(); graph.destroy(); };
    // 原始快照与选择变化才重新布局，不因点击来源面板重建。
  }, [snapshot, focus]);
  return <>
    <div className="material-workflow graph-workflow" aria-label="知识构建步骤"><Link to={materialHref(course, params.get("edition") || undefined)}>教学资料</Link><Link to={materialHref(course, params.get("edition") || undefined, "review")}>待审核候选与历史记录</Link><strong>当前已发布图谱</strong><Link to={teacherHref("curriculum", { courseId: course, editionId: edition })}>返回课程编排 →</Link></div>
    <div className="teacher-graph-layout">
    <Panel title="课程知识图谱 · 已审核发布">
      <p className="muted">文字解析保留原文；Embedding 用于检索；知识关系由 AI 提出候选、教师审核后发布。本图展示当前课程发布快照，箭头表示带依据的关系。</p>
      {params.get("edition") && edition && params.get("edition") !== edition && <p className="notice">此处展示当前发布版 {snapshot?.number}；所选草稿或历史版的候选请到“待审核候选与历史记录”查看。</p>}
      <div className="filter-bar">
        <label>课程<select aria-label="图谱课程" value={course} onChange={e => { setCourse(e.target.value); onCourseChange?.(e.target.value); setFocus(""); setSelected(""); }}>
          {courses.data?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select></label>
        <label>局部中心<select aria-label="图谱局部中心" value={focus} onChange={e => { setFocus(e.target.value); setSelected(e.target.value); }}>
          <option value="">全课程（最多 60 个知识点）</option>
          {points.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select></label>
      </div>
      {(courses.error || structure.error) && <ErrorBox error={courses.error || structure.error} />}
      {structure.isLoading ? <Loading /> : !points.length ? <Empty>本课程还没有可展示的已发布知识点。请先完成候选审核与课程发布。</Empty> : <>
        <p><Badge>{snapshot?.status === "published" ? `发布版 ${snapshot.number}` : "旧目录兼容视图"}</Badge> {visible.length} 个显示节点 · {relations.length} 条显示关系</p>
        {!focus && points.length > 60 && <p className="notice">完整课程共 {points.length} 个知识点，当前仅显示前 60 个；请选择局部中心查看相邻知识。</p>}
        <div ref={container} className="course-graph-canvas" aria-label="课程知识关系图" />
        <p className="fine">可缩放、拖动图谱，点击节点查看来源；使用“局部中心”聚焦相关知识，也可通过右侧选择器查看每个知识点。</p>
      </>}
    </Panel>
    <Panel title="知识点与来源">
        <label>查看知识来源<select aria-label="查看知识来源" value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">点击图中节点或选择知识点</option>{visible.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select></label>
        {node ? <section><h3>{node.name}</h3><p className="fine">所属章节：{ancestors.map(n => n.name).join(" / ") || "尚未归属章节"}</p><p>{node.description}</p><Source source={node.source} course={course} edition={edition} />
          {section && <p><Link className="primary" to={teacherHref("curriculum", { courseId: course, editionId: edition }, new URLSearchParams({ editor: "lessons", section: section.id }))}>进入所属小节编辑 →</Link></p>}
          <p className="fine">已发布内容只读；修改时请在课程编排中创建新草稿。</p>
        </section> : <Empty>点击图中节点，查看所属章节、原文及关系依据；也可以使用上方选择器。</Empty>}
    </Panel>
    </div>
    <Panel title="关系依据与原文来源">
      {selected && <p className="fine">当前只列出“{node?.name}”的 {evidence.length} 条关系。<button className="text-link" onClick={() => setSelected("")}>显示全部关系</button></p>}
      {structure.isLoading ? <Loading /> : structure.error ? <ErrorBox error={structure.error} /> : !evidence.length ? <Empty>当前范围没有已发布关系；不会用向量相似度自动补成必要先修。</Empty> : evidence.map((r, i) => <details key={`${r.source}:${r.target}:${r.kind}`}>
        <summary>{points.find(n => n.id === r.source)?.name} → {points.find(n => n.id === r.target)?.name} · {labels[r.kind]}</summary>
        <p>{r.reason}</p><Source source={r.provenance} course={course} edition={edition} />
        <small>关系 {i + 1}，来源说明不等于模型推测已获验证；以教师审核的当前发布版为准。</small>
      </details>)}
    </Panel>
  </>;
}
