import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import cytoscape from "cytoscape";
import type { Core } from "cytoscape";
import { kindLabel, NODE_HEIGHT, NODE_WIDTH } from "./model";
import type { layoutMap } from "./model";

type Layout = ReturnType<typeof layoutMap>;
export type MapCanvasHandle = { zoomBy: (factor: number) => void; fit: () => void };
type Props = { model: Layout; selected: string; focusId: string; storageKey: string; onSelect: (id: string) => void };

function shortName(name: string) {
  let weight = 0, result = "";
  for (const char of name) {
    weight += char.charCodeAt(0) > 255 ? 2 : 1;
    if (weight > 44) return result + "…";
    result += char;
  }
  return result;
}

export default forwardRef<MapCanvasHandle, Props>(function MapCanvas({ model, selected, focusId, storageKey, onSelect }, ref) {
  const container = useRef<HTMLDivElement>(null), graph = useRef<Core | null>(null);
  const onSelectRef = useRef(onSelect); onSelectRef.current = onSelect;
  useImperativeHandle(ref, () => ({
    zoomBy: factor => {
      const cy = graph.current;
      if (cy) cy.zoom({ level: Math.max(cy.minZoom(), Math.min(cy.maxZoom(), cy.zoom() * factor)),
        renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
    },
    fit: () => graph.current?.fit(undefined, 42),
  }), []);
  useEffect(() => {
    if (!container.current) return;
    const cy = cytoscape({ container: container.current, elements: [],
      autoungrabify: true, boxSelectionEnabled: false, minZoom: .03, maxZoom: 2.5,
      style: [
        { selector: "node", style: { shape: "round-rectangle", width: NODE_WIDTH, height: NODE_HEIGHT,
          label: "data(label)", "font-size": 16, "font-family": '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif', color: "#203d34",
          "line-height": 1.4, "text-valign": "center", "text-halign": "center", "text-wrap": "wrap", "text-max-width": "198px",
          "background-color": "#fff", "border-width": 1.5, "border-color": "#cbdcc6" } },
        { selector: '[kind = "Course"]', style: { "background-color": "#203d34", color: "#fbfcf7", "border-color": "#203d34", "font-weight": 650 } },
        { selector: '[kind = "Chapter"]', style: { "background-color": "#d8edaa", "border-color": "#adc987", "font-weight": 650 } },
        { selector: '[kind = "Section"]', style: { "background-color": "#d9edf1", "border-color": "#a5cedb" } },
        { selector: "edge", style: { width: 1.7, "line-color": "#a8c19d", "curve-style": "taxi", "taxi-direction": "rightward",
          "taxi-turn": "50%", "target-arrow-shape": "triangle", "target-arrow-color": "#88a47b", "arrow-scale": .7 } },
        { selector: "node:selected", style: { "border-width": 3, "border-color": "#e0785e" } },
      ], layout: { name: "preset" },
    });
    graph.current = cy;
    cy.on("tap", "node", e => onSelectRef.current(e.target.id()));
    const observer = new ResizeObserver(() => cy.resize()); observer.observe(container.current);
    return () => { observer.disconnect(); cy.destroy(); graph.current = null; };
  }, []);
  useEffect(() => {
    const cy = graph.current;
    if (!cy) return;
    const signature = model.nodes.map(n => n.id).sort().join("|");
    const saveViewport = () => {
      try { sessionStorage.setItem(storageKey, JSON.stringify({ signature, zoom: cy.zoom(), pan: cy.pan() })); } catch { /* Storage may be disabled. */ }
    };
    cy.batch(() => {
      cy.elements().remove();
      cy.add([
        ...model.nodes.map(n => ({ data: { id: n.id, kind: n.kind,
          label: `${shortName(n.name)}\n${kindLabel[n.kind]}${n.childCount ? ` · ${n.childCount} 项` : ""}` },
          position: { x: n.x, y: n.y } })),
        ...model.edges.map(e => ({ data: { id: `contains:${e.target}`, source: e.source, target: e.target } })),
      ]);
    });
    let restored = false;
    try {
      const stored = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (stored?.signature === signature && Number.isFinite(stored.zoom) && Number.isFinite(stored.pan?.x) && Number.isFinite(stored.pan?.y)) {
        cy.viewport({ zoom: stored.zoom, pan: stored.pan }); restored = true;
      }
    } catch { /* Invalid saved view falls back to fit. */ }
    if (!restored) cy.fit(undefined, 42);
    cy.on("pan zoom", saveViewport); saveViewport();
    return () => { cy.off("pan zoom", saveViewport); };
  }, [model, storageKey]);
  useEffect(() => {
    const cy = graph.current;
    if (!cy) return;
    cy.nodes().unselect(); if (selected) cy.getElementById(selected).select();
  }, [model, selected]);
  useEffect(() => {
    const cy = graph.current, node = graph.current?.getElementById(focusId);
    if (cy && node?.length) {
      const visibleFamily = node.union(node.outgoers("node")).union(node.incomers("node"));
      cy.fit(visibleFamily, 65);
      // Focus should remain readable. Full-map fit is still explicitly available.
      if (cy.zoom() < .85) { cy.zoom(.85); cy.center(node); }
    }
  }, [model, focusId]);
  return <div ref={container} className="km-canvas" role="img"
    aria-label={`课程知识地图，当前显示${model.nodes.length}个节点，使用下方文字目录可键盘操作`}
    data-visible-nodes={model.nodes.length} />;
});
