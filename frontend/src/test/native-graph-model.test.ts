/** test_mock: authorized API projections; no WebGL, model or paid request. */
import { afterEach, expect, it } from 'vitest'
import { nativeGraphModel, type GraphData } from '../features/knowledge-map/nativeGraphModel'
import { useGraphStore } from '../vendor/lightrag/stores/graph'

const data: GraphData = {
  nodes: ['__proto__', 'while', 'edge:relation-1'].map(id => ({ id, name: id, kind: '__proto__', description: 'test_mock evidence', chunk_ids: ['public'] })),
  edges: [
    { id: 'relation-1', source: '__proto__', target: 'while', keywords: '关联', description: 'test_mock relation', chunk_ids: ['public'] },
    { id: 'parallel', source: '__proto__', target: 'while', keywords: '同一对节点另一关系', description: '', chunk_ids: ['public'] },
    { id: 'missing', source: 'while', target: 'not-authorized', keywords: '', description: '', chunk_ids: ['hidden'] },
  ],
}
afterEach(() => useGraphStore.getState().reset())
it('maps native node colors, degree sizes and source provenance without inventing nodes', () => {
  const { graph, raw, colors } = nativeGraphModel(data)
  expect(graph.order).toBe(3); expect(graph.size).toBe(2)
  expect(graph.hasNode('node:not-authorized')).toBe(false)
  expect(raw.getNode('node:__proto__')?.properties.source_id).toBe('public')
  expect(raw.getNode('node:__proto__')?.degree).toBe(2)
  expect(graph.getNodeAttribute('node:__proto__', 'color')).toMatch(/^#[0-9a-f]{6}$/i)
  expect(colors.has('__proto__')).toBe(true)
  expect(raw.getEdge('edge:relation-1')?.id).toBe('relation-1')
  expect(graph.hasNode('node:edge:relation-1')).toBe(true)
})
it('pruning is local and resetting drops previous course graph and selection', () => {
  const model = nativeGraphModel(data)
  useGraphStore.setState({ rawGraph: model.raw, sigmaGraph: model.graph, selectedNode: 'node:while' })
  useGraphStore.getState().triggerNodePrune('node:while')
  expect(useGraphStore.getState().sigmaGraph?.hasNode('node:while')).toBe(false)
  expect(useGraphStore.getState().rawGraph?.getNode('node:while')).toBeUndefined()
  expect(model.graph.hasNode('node:while')).toBe(true)
  expect(data.nodes).toHaveLength(3)
  useGraphStore.getState().reset()
  expect(useGraphStore.getState().rawGraph).toBeNull()
  expect(useGraphStore.getState().selectedNode).toBeNull()
})
