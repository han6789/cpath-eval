import { MultiUndirectedGraph } from 'graphology'
import { RawGraph } from '../../vendor/lightrag/stores/graph'
import { resolveNodeColor } from '../../vendor/lightrag/utils/graphColor'

export type GraphNode = { id: string; name: string; kind: string; description: string; chunk_ids: string[] }
export type GraphEdge = { id: string; source: string; target: string; description: string; keywords: string; chunk_ids: string[] }
export type GraphData = { nodes: GraphNode[]; edges: GraphEdge[] }

// Adapt only the authorized SQL-backed projection; never read the raw graph directory in the browser.
export function nativeGraphModel(data: GraphData) {
  const graph = new MultiUndirectedGraph()
  const raw = new RawGraph()
  let colors = new Map<string, string>()
  const validEdges = data.edges.filter(e => data.nodes.some(n => n.id === e.source) && data.nodes.some(n => n.id === e.target))
  const degrees = new Map(data.nodes.map(n => [n.id, 0]))
  validEdges.forEach(e => { degrees.set(e.source, (degrees.get(e.source) || 0) + 1); degrees.set(e.target, (degrees.get(e.target) || 0) + 1) })
  const maxDegree = Math.max(1, ...degrees.values())
  data.nodes.forEach((node, index) => {
    const resolved = resolveNodeColor(node.kind, colors); colors = resolved.map
    const degree = degrees.get(node.id) || 0
    const angle = index * Math.PI * (3 - Math.sqrt(5)), radius = Math.sqrt(index + 1)
    const attrs = { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius,
      size: 5 + 15 * Math.sqrt(degree / maxDegree), color: resolved.color }
    const key = `node:${node.id}`
    graph.addNode(key, { ...attrs, label: node.name, borderColor: '#EEEEEE', borderSize: .2 })
    raw.nodes.push({ id: key, labels: [node.name], ...attrs, degree,
      properties: { entity_id: node.name, entity_type: node.kind, description: node.description, source_id: node.chunk_ids.join('<SEP>'), cpatheval_id: node.id } })
  })
  validEdges.forEach(edge => {
    // Separate graph node/edge key spaces and preserve parallel relations and self loops.
    const key = `edge:${edge.id}`
    graph.addUndirectedEdgeWithKey(key, `node:${edge.source}`, `node:${edge.target}`, {
      label: edge.keywords, originalWeight: 1, size: 1, type: 'curvedNoArrow',
    })
    raw.edges.push({ id: edge.id, dynamicId: key, source: `node:${edge.source}`, target: `node:${edge.target}`,
      properties: { description: edge.description, keywords: edge.keywords, source_id: edge.chunk_ids.join('<SEP>') } })
  })
  return { graph, raw, colors }
}
