import { useMemo, useState } from "react";
import { Empty } from "../../components";
import type { CurriculumNode } from "../../curriculumTypes";
import type { StudentRelation } from "../../studentLearningTypes";

export type KnowledgeStatusInfo = { mastery: number | null; observations: number };

const MAX_NODES = 60;
const KIND_LABELS: Record<string, string> = {
  PREREQUISITE_OF: "必要先修",
  SIMILAR_TO: "相关",
  INDICATES_GAP_IN: "困难关联候选",
};

// 本节局部图：以当前 lesson.knowledge_ids 为中心，依据当前 structure 完整关系取
// 直接前驱；“展开相关/后续”才加入同快照 SIMILAR_TO 邻居与 PREREQUISITE_OF 直接后继。
// 实际执行 60 节点上限并明确提示截断；完整先修以文字清单保留（契约 §4）。
export default function LessonGraph({
  nodes,
  relations,
  centerIds,
  states,
  passEvidence,
  parentLabel,
}: {
  nodes: CurriculumNode[];
  relations: StudentRelation[];
  centerIds: string[];
  states: Map<string, KnowledgeStatusInfo>;
  passEvidence: ReadonlyMap<string, boolean>;
  parentLabel: (nodeId: string) => string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const evidenceText = (id: string) => {
    if (!passEvidence.size) return "";
    return passEvidence.get(id) ? " · 已有通过证据" : " · 尚缺通过证据";
  };

  const statusText = (id: string) => {
    const state = states.get(id);
    // 无观测显示“未观测”，不把 Beta 先验 0.5 显示成 50 分（契约 §4）。
    if (!state || state.observations === 0) return "未观测";
    return `掌握度 ${Math.round((state.mastery ?? 0) * 100)}% · ${state.observations} 次观测${evidenceText(id)}`;
  };

  const { center, prereqs, successors, similar, truncated } = useMemo(() => {
    const center = centerIds.filter((id) => nodeById.has(id));
    const prereqs = relations
      .filter((r) => r.kind === "PREREQUISITE_OF" && center.includes(r.target) && nodeById.has(r.source))
      .map((r) => r.source);
    const successors = relations
      .filter((r) => r.kind === "PREREQUISITE_OF" && center.includes(r.source) && nodeById.has(r.target))
      .map((r) => r.target);
    const similar = relations
      .filter((r) => r.kind === "SIMILAR_TO")
      .flatMap((r) =>
        center.includes(r.source) && nodeById.has(r.target)
          ? [r.target]
          : center.includes(r.target) && nodeById.has(r.source)
            ? [r.source]
            : [],
      )
      .filter((id) => !center.includes(id) && !prereqs.includes(id));
    // 60 节点上限：优先本节，再按 ID 补直接前驱，展开的后续/相关仅在前两项未满时加入。
    const ordered: string[] = [];
    const push = (ids: string[]) => {
      for (const id of Array.from(new Set(ids))) {
        if (ordered.length >= MAX_NODES) return;
        if (!ordered.includes(id)) ordered.push(id);
      }
    };
    push(center);
    push(prereqs.sort());
    if (expanded) {
      push(successors.sort());
      push(similar.sort());
    }
    return {
      center: ordered.filter((id) => center.includes(id)),
      prereqs: ordered.filter((id) => prereqs.includes(id)),
      successors: expanded ? ordered.filter((id) => successors.includes(id)) : [],
      similar: expanded ? ordered.filter((id) => similar.includes(id)) : [],
      truncated:
        center.length + prereqs.length + (expanded ? successors.length + similar.length : 0) >
        MAX_NODES,
    };
  }, [centerIds, nodeById, relations, expanded]);

  const columns = [
    { key: "prereq", ids: prereqs },
    { key: "center", ids: center },
    { key: "next", ids: [...successors, ...similar] },
  ].filter((col) => col.ids.length);

  const rows = Math.max(...columns.map((c) => c.ids.length), 1);
  const width = 560;
  const rowHeight = 54;
  const height = Math.min(rows * rowHeight + 20, 380);
  const colX = [90, 280, 470];

  const edges = useMemo(() => {
    const list: { from: string; to: string; kind: string; reason: string }[] = [];
    for (const r of relations) {
      if (r.kind === "PREREQUISITE_OF" && prereqs.includes(r.source) && center.includes(r.target))
        list.push({ from: r.source, to: r.target, kind: r.kind, reason: r.reason });
      if (
        expanded &&
        r.kind === "PREREQUISITE_OF" &&
        center.includes(r.source) &&
        successors.includes(r.target)
      )
        list.push({ from: r.source, to: r.target, kind: r.kind, reason: r.reason });
      if (expanded && r.kind === "SIMILAR_TO") {
        if (similar.includes(r.source) && center.includes(r.target))
          list.push({ from: r.source, to: r.target, kind: r.kind, reason: r.reason });
        if (center.includes(r.source) && similar.includes(r.target))
          list.push({ from: r.source, to: r.target, kind: r.kind, reason: r.reason });
      }
    }
    return list;
  }, [relations, prereqs, center, successors, similar, expanded]);

  const pos = (id: string): { x: number; y: number } | null => {
    for (let c = 0; c < columns.length; c++) {
      const index = columns[c].ids.indexOf(id);
      if (index >= 0)
        return {
          x: colX[c] ?? 470,
          y:
            24 +
            (index * Math.min(rows * rowHeight, height - 24)) /
              Math.max(columns[c].ids.length, 1),
        };
    }
    return null;
  };

  if (!center.length)
    return <Empty>本节正文未关联知识点，暂无可展示的局部图。</Empty>;
  const selectedNode = selected ? nodeById.get(selected) : null;

  return (
    <div className="lesson-graph">
      <div className="lesson-graph-toolbar">
        <button
          type="button"
          className="secondary"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "收起相关 / 后续" : "展开相关 / 后续"}
        </button>
        {truncated && (
          <small className="muted">
            超过 60 节点上限，仅显示部分节点；完整先修关系见下方文字清单，不把截断图当作全部先修。
          </small>
        )}
      </div>
      <svg
        className="lesson-graph-canvas"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="本节局部知识图谱（先修指向后续）"
      >
        <defs>
          <marker id="lesson-graph-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 Z" fill="#7c8c85" />
          </marker>
        </defs>
        {edges.map((e) => {
          const a = pos(e.from);
          const b = pos(e.to);
          if (!a || !b) return null;
          return (
            <g key={`${e.kind}:${e.from}->${e.to}`}>
              <line
                x1={a.x + 60}
                y1={a.y}
                x2={b.x - 64}
                y2={b.y}
                stroke="#7c8c85"
                strokeWidth={1.2}
                markerEnd="url(#lesson-graph-arrow)"
              />
              <text
                x={(a.x + b.x) / 2}
                y={(a.y + b.y) / 2 - 4}
                textAnchor="middle"
                className="lesson-graph-edge-label"
              >
                {KIND_LABELS[e.kind] ?? e.kind}
              </text>
            </g>
          );
        })}
        {columns.map((col, c) =>
          col.ids.map((id, i) => {
            const node = nodeById.get(id)!;
            const y =
              24 +
              (i * Math.min(rows * rowHeight, height - 24)) / Math.max(col.ids.length, 1);
            const isCenter = center.includes(id);
            return (
              <g
                key={id}
                transform={`translate(${(colX[c] ?? 470) - 60}, ${y - 16})`}
                className="lesson-graph-node"
                onClick={() => setSelected(id)}
                onKeyDown={(e) => e.key === "Enter" && setSelected(id)}
                tabIndex={0}
                role="button"
                aria-label={`查看知识点 ${node.name}`}
              >
                <rect
                  width={120}
                  height={32}
                  rx={8}
                  fill={isCenter ? "#0f766e" : "#ffffff"}
                  stroke={isCenter ? "#0f766e" : "#e5ebe7"}
                />
                <text
                  x={60}
                  y={14}
                  textAnchor="middle"
                  className={isCenter ? "lesson-graph-node-name center" : "lesson-graph-node-name"}
                >
                  {node.name.length > 8 ? `${node.name.slice(0, 8)}…` : node.name}
                </text>
                <text x={60} y={27} textAnchor="middle" className="lesson-graph-node-status">
                  {statusText(id).length > 16 ? statusText(id).slice(0, 16) + "…" : statusText(id)}
                </text>
              </g>
            );
          }),
        )}
      </svg>
      {selectedNode && (
        <div className="lesson-graph-detail" role="status">
          <h4>{selectedNode.name}</h4>
          <p className="fine">
            {parentLabel(selectedNode.id) || "未归属章节"} · {statusText(selectedNode.id)}
          </p>
          <p className="fine">
            {selectedNode.source.kind === "restricted"
              ? "受限来源（教师审核来源，不向学生公开原件）"
              : `来源：${selectedNode.source.locator}`}
          </p>
          <ul>
            {relations
              .filter((r) => r.source === selectedNode.id || r.target === selectedNode.id)
              .map((r) => (
                <li key={`${r.kind}:${r.source}->${r.target}`}>
                  {KIND_LABELS[r.kind] ?? r.kind}：
                  {r.source === selectedNode.id
                    ? `本知识 → ${nodeById.get(r.target)?.name ?? r.target}`
                    : `${nodeById.get(r.source)?.name ?? r.source} → 本知识`}
                  {r.reason ? `（${r.reason}）` : ""}
                </li>
              ))}
            {!relations.some((r) => r.source === selectedNode.id || r.target === selectedNode.id) && (
              <li>该知识在当前课程快照中没有已发布关系。</li>
            )}
          </ul>
        </div>
      )}
      <details className="lesson-graph-list">
        <summary>文字知识清单（含全部先修关系）</summary>
        <ul>
          {center.map((id) => {
            const node = nodeById.get(id);
            const prereqNames = relations
              .filter((r) => r.kind === "PREREQUISITE_OF" && r.target === id)
              .map((r) => nodeById.get(r.source)?.name ?? r.source);
            return (
              <li key={id}>
                <strong>{node?.name ?? id}</strong>
                <span className="fine">
                  {" "}
                  · {statusText(id)} · {parentLabel(id)}
                </span>
                {prereqNames.length > 0 && (
                  <span className="fine"> · 先修：{prereqNames.join("、")}</span>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    </div>
  );
}
