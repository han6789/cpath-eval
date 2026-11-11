// Read-only replacement for the upstream server/mutation hook.
import { useGraphStore } from '../stores/graph'
export type NodeType = { x: number; y: number; label: string; size: number; color: string; highlighted?: boolean }
export type EdgeType = { label: string; originalWeight?: number; size?: number; color?: string; hidden?: boolean }
const getNode = (id: string) => useGraphStore.getState().rawGraph?.getNode(id) ?? null
const getEdge = (id: string, dynamic = true) => useGraphStore.getState().rawGraph?.getEdge(id, dynamic) ?? null
export default function useLightragGraph() { return { getNode, getEdge } }
