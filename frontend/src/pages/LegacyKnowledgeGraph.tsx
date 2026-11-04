import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import cytoscape from "cytoscape";
import type { Core } from "cytoscape";
import { Focus, Minus, Plus, Search } from "lucide-react";
import { api } from "../api";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
import type { Knowledge, Problem, Project } from "../types";
import CourseStructure from "../CourseStructure";
type GraphData = {
  nodes: Knowledge[];
  edges: { id: string; source: string; target: string; kind: string }[];
};
type Detail = Knowledge & {
  prerequisites: Knowledge[];
  successors: Knowledge[];
  problems: Problem[];
  projects: Project[];
  resources: {
    id: string;
    title: string;
    content: string;
    source_type: string;
  }[];
};
export default function LegacyKnowledgeGraph() {
  const [params, setParams] = useSearchParams(),
    [search, setSearch] = useState(""),
    [chapter, setChapter] = useState(""),
    [type, setType] = useState(""),
    [relation, setRelation] = useState(""),
    [depth, setDepth] = useState("1"),
    [selected, setSelected] = useState(params.get("center") || "");
  const graphRef = useRef<HTMLDivElement>(null),
    cy = useRef<Core | null>(null),
    center = params.get("center") || "";
  const catalog = useQuery({
    queryKey: ["knowledge"],
    queryFn: () => api<Knowledge[]>("/knowledge"),
  });
  const graph = useQuery({
    queryKey: ["graph", search, chapter, type, center, relation, depth],
    queryFn: () =>
      api<GraphData>(
        "/graph?" +
          new URLSearchParams({
            q: search,
            chapter,
            knowledge_type: type,
            relation,
            depth,
            ...(center ? { center } : {}),
          }),
      ),
  });
  const detail = useQuery({
    queryKey: ["knowledge", selected],
    queryFn: () => api<Detail>(`/knowledge/${selected}`),
    enabled: !!selected,
  });
  useEffect(() => {
    if (center) setSelected(center);
  }, [center]);
  useEffect(() => {
    if (!graphRef.current || !graph.data) return;
    cy.current = cytoscape({
      container: graphRef.current,
      elements: [
        ...graph.data.nodes.map((n) => ({
          data: {
            id: n.id,
            label: n.name,
            color:
              n.mastery === null || n.mastery === undefined
                ? "#e6eae9"
                : n.mastery >= 0.6
                  ? "#8cd6ba"
                  : "#f2ca8c",
          },
        })),
        ...graph.data.edges.map((e) => ({ data: { ...e, label: "先修" } })),
      ],
      style: [
        {
          selector: "node",
          style: {
            label: "data(label)",
            "background-color": "data(color)",
            color: "#30483f",
            "font-size": 11,
            width: 39,
            height: 39,
            "text-valign": "bottom",
            "text-margin-y": 8,
            "border-width": 2,
            "border-color": "#ffffff",
          },
        },
        {
          selector: "edge",
          style: {
            width: 1.4,
            "line-color": "#c0d3cb",
            "target-arrow-color": "#9dbcb0",
            "target-arrow-shape": "triangle",
            "curve-style": "bezier",
          },
        },
        {
          selector: "node:selected",
          style: { "border-width": 3, "border-color": "#0f766e" },
        },
      ],
      layout: {
        name: "cose",
        animate: false,
        nodeRepulsion: () => 12000,
        idealEdgeLength: () => 95,
      },
      minZoom: 0.3,
      maxZoom: 3,
    });
    cy.current.on("tap", "node", (e) => setSelected(e.target.id()));
    // 搜索或筛选后节点很少时：适配视图避免稀疏布局漂移；唯一命中自动选中，
    // 让详情面板与画布一致，不再要求用户去点画布里的节点。
    if (graph.data.nodes.length === 1) {
      const only = graph.data.nodes[0].id;
      cy.current.getElementById(only).select();
      setSelected(only);
    } else if (graph.data.nodes.length <= 10) {
      cy.current.fit(undefined, 35);
    }
    return () => {
      cy.current?.destroy();
      cy.current = null;
    };
  }, [graph.data]);
  const showLocal = (id: string) => {
    setSelected(id);
    setParams({ center: id });
  };
  return (
    <>
      <PageTitle
        eyebrow="CONNECT THE CONCEPTS"
        title="知识复习（旧版）"
        description="保留已有知识复习工具；正式课程结构请打开课程知识地图。"
        action={<Link className="secondary" to="/graph">课程知识地图 →</Link>}
      />
      <CourseStructure />
      <div className="filter-bar">
        <div className="search-field">
          <Search size={16} />
          <input
            aria-label="搜索知识点"
            placeholder="搜索知识点名称…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setParams({});
            }}
          />
        </div>
        <select
          aria-label="章节筛选"
          value={chapter}
          onChange={(e) => {
            setChapter(e.target.value);
            setParams({});
          }}
        >
          <option value="">全部章节</option>
          {Array.from(new Set(catalog.data?.map((n) => n.chapter))).map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <select
          aria-label="知识类型"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setParams({});
          }}
        >
          <option value="">全部类型</option>
          <option>概念</option>
          <option>操作</option>
          <option>策略</option>
        </select>
        <select
          aria-label="关系筛选"
          value={relation}
          onChange={(e) => setRelation(e.target.value)}
        >
          <option value="">全部知识关系</option>
          <option value="PREREQUISITE_OF">先修关系</option>
          <option value="SIMILAR_TO">相似关系</option>
        </select>
        {center && (
          <>
            <select
              aria-label="展开深度"
              value={depth}
              onChange={(e) => setDepth(e.target.value)}
            >
              <option value="1">一跳邻域</option>
              <option value="2">两跳邻域</option>
            </select>
            <button className="secondary" onClick={() => setParams({})}>
              返回课程图
            </button>
          </>
        )}
      </div>
      {catalog.error && <ErrorBox error={catalog.error} />}
      <div className="graph-layout">
        <Panel className="graph-panel">
          <div className="graph-caption-top">
            <Badge tone="mint">
              局部视图 · {graph.data?.nodes.length ?? 0} 个节点
            </Badge>
            <span className="fine">点击节点查看关联证据与资源</span>
          </div>
          {graph.isLoading ? (
            <Loading />
          ) : graph.error ? (
            <ErrorBox error={graph.error} />
          ) : !graph.data?.nodes.length ? (
            <Empty>没有匹配节点，请调整条件。</Empty>
          ) : null}
          <div ref={graphRef} className="graph-canvas" />
          <div className="graph-controls">
            <button
              aria-label="放大"
              onClick={() => cy.current?.zoom((cy.current.zoom() || 1) * 1.2)}
            >
              <Plus size={17} />
            </button>
            <button
              aria-label="缩小"
              onClick={() => cy.current?.zoom((cy.current.zoom() || 1) / 1.2)}
            >
              <Minus size={17} />
            </button>
            <button
              aria-label="适应视图"
              onClick={() => cy.current?.fit(undefined, 35)}
            >
              <Focus size={17} />
            </button>
          </div>
          <div className="legend">
            <i className="dot teal" />
            有较充分证据
            <i className="dot amber" />
            建议复习
            <i className="dot gray" />
            未观测
          </div>
        </Panel>
        <Panel title="知识点详情" className="knowledge-detail">
          {detail.isLoading ? (
            <Loading />
          ) : detail.error ? (
            <ErrorBox error={detail.error} />
          ) : detail.data ? (
            <>
              <Badge tone="mint">{detail.data.chapter}</Badge>
              <h2>{detail.data.name}</h2>
              <p>{detail.data.description}</p>
              <p className="fine">
                来源：{detail.data.is_demo ? "通用 C 知识演示资料" : "教师编写"}
              </p>
              <button className="secondary" onClick={() => showLocal(selected)}>
                展开局部图谱
              </button>
              <h3>前置知识</h3>
              <div className="tags">
                {detail.data.prerequisites.length ? (
                  detail.data.prerequisites.map((n) => (
                    <button
                      className="badge"
                      key={n.id}
                      onClick={() => showLocal(n.id)}
                    >
                      {n.name}
                    </button>
                  ))
                ) : (
                  <span className="muted">无必要先修</span>
                )}
              </div>
              <h3>后续知识</h3>
              <div className="tags">
                {detail.data.successors.map((n) => (
                  <button
                    className="badge"
                    key={n.id}
                    onClick={() => showLocal(n.id)}
                  >
                    {n.name}
                  </button>
                ))}
              </div>
              <h3>相关练习</h3>
              {detail.data.problems.length ? (
                detail.data.problems.map((p) => (
                  <Link
                    className="resource-link"
                    key={p.id}
                    to={`/practice/${p.id}`}
                  >
                    {p.title} →
                  </Link>
                ))
              ) : (
                <p className="muted">暂无直接关联练习</p>
              )}
              <h3>实践项目</h3>
              {detail.data.projects.map((p) => (
                <Link
                  className="resource-link"
                  key={p.id}
                  to={`/projects/${p.id}`}
                >
                  {p.title} →
                </Link>
              ))}
              <h3>复习资料</h3>
              {detail.data.resources.map((r) => (
                <details key={r.id}>
                  <summary>{r.title}</summary>
                  <p>{r.content}</p>
                </details>
              ))}
            </>
          ) : (
            <Empty>选择一个知识节点，查看先修关系、练习和学习资料。</Empty>
          )}
        </Panel>
      </div>
    </>
  );
}
