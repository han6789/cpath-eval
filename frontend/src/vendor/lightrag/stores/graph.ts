// CPathEval adapter for upstream graph selection and inspection. No graph writes.
import { create } from 'zustand'
import { createSelectors } from '../lib/utils'
import Graph from 'graphology'
import type MiniSearch from 'minisearch'

export type RawNodeType = { id: string; labels: string[]; properties: Record<string, any>;
  size: number; x: number; y: number; color: string; degree: number }
export type RawEdgeType = { id: string; source: string; target: string; type?: string;
  properties: Record<string, any>; dynamicId: string }
export class RawGraph {
  nodes: RawNodeType[] = []
  edges: RawEdgeType[] = []
  getNode = (id: string) => this.nodes.find(n => n.id === id)
  getEdge = (id: string, dynamic = true) => this.edges.find(e => (dynamic ? e.dynamicId : e.id) === id)
}
type State = {
  selectedNode: string | null; focusedNode: string | null; selectedEdge: string | null; focusedEdge: string | null;
  rawGraph: RawGraph | null; sigmaGraph: Graph | null; sigmaInstance: any;
  searchEngine: MiniSearch | null; moveToSelectedNode: boolean; isFetching: boolean;
  typeColorMap: Map<string, string>; graphDataVersion: number;
  expandNode: (id: string) => void;
  setSigmaInstance: (value: any) => void;
  setSelectedNode: (value: string | null, move?: boolean) => void;
  setFocusedNode: (value: string | null) => void;
  setSelectedEdge: (value: string | null) => void;
  setFocusedEdge: (value: string | null) => void;
  setMoveToSelectedNode: (value: boolean) => void;
  setSearchEngine: (value: MiniSearch | null) => void;
  resetSearchEngine: () => void; clearSelection: () => void; reset: () => void;
  triggerNodeExpand: (id: string) => void; triggerNodePrune: (id: string) => void;
}
const empty = { selectedNode: null, focusedNode: null, selectedEdge: null, focusedEdge: null,
  rawGraph: null, sigmaGraph: null, sigmaInstance: null, searchEngine: null,
  moveToSelectedNode: false, isFetching: false, typeColorMap: new Map<string, string>() }
export const useGraphStore = createSelectors(create<State>()((set, get) => ({ ...empty,
  graphDataVersion: 0, expandNode: () => {},
  setSigmaInstance: sigmaInstance => set({ sigmaInstance }),
  setSelectedNode: (selectedNode, moveToSelectedNode = false) => set({ selectedNode, selectedEdge: null, moveToSelectedNode }),
  setFocusedNode: focusedNode => set({ focusedNode }),
  setSelectedEdge: selectedEdge => set({ selectedEdge, selectedNode: null }),
  setFocusedEdge: focusedEdge => set({ focusedEdge }),
  setMoveToSelectedNode: moveToSelectedNode => set({ moveToSelectedNode }),
  setSearchEngine: searchEngine => set({ searchEngine }),
  resetSearchEngine: () => set({ searchEngine: null }),
  clearSelection: () => set({ selectedNode: null, selectedEdge: null, focusedNode: null, focusedEdge: null }),
  reset: () => set({ ...empty, typeColorMap: new Map(), expandNode: () => {} }),
  triggerNodeExpand: id => get().expandNode(id),
  triggerNodePrune: id => {
    const { sigmaGraph, rawGraph } = get()
    if (!sigmaGraph?.hasNode(id) || !rawGraph) return
    // Prune the current canvas only, never the persisted knowledge graph.
    const next = sigmaGraph.copy(); next.dropNode(id)
    const raw = new RawGraph()
    raw.nodes = rawGraph.nodes.filter(n => n.id !== id)
    raw.edges = rawGraph.edges.filter(e => e.source !== id && e.target !== id)
    set({ sigmaGraph: next, rawGraph: raw, selectedNode: null, focusedNode: null,
      selectedEdge: null, focusedEdge: null, searchEngine: null, graphDataVersion: get().graphDataVersion + 1 })
  },
})))
