/** test_mock: native renderer boundary only; actual graph/store and course adapter. No WebGL or provider. */
import { afterEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useContext } from 'react'
import NativeEngineGraph from '../features/knowledge-map/NativeEngineGraph'
import { useGraphStore } from '../vendor/lightrag/stores/graph'
import { useSettingsStore } from '../vendor/lightrag/stores/settings'
import { GraphLabelsContext } from '../vendor/lightrag/components/graph/GraphLabels'

vi.mock('../vendor/lightrag/features/GraphViewer', () => ({ default: function TestRenderer() {
  const graph = useGraphStore.use.sigmaGraph()
  const { refresh } = useContext(GraphLabelsContext)
  return <><p>{graph?.nodes().join(',')}</p><button onClick={() => useGraphStore.getState().setSelectedNode('node:while')}>test_mock select</button>
    <button onClick={refresh}>test_mock refresh</button></>
} }))
const data = { nodes: [{ id: 'while', name: 'while', kind: 'concept', description: '', chunk_ids: ['source'] }], edges: [] }
afterEach(() => useGraphStore.getState().reset())
it('maps native selection to SQL IDs and keeps query settings when snapshots refresh', async () => {
  const select = vi.fn(), onQuery = vi.fn(), refresh = vi.fn()
  const props = { data, select, onQuery, refresh, searchLabels: async () => [], highlight: '' }
  const view = render(<NativeEngineGraph {...props} />)
  expect(await screen.findByText('node:while')).toBeInTheDocument()
  fireEvent.click(screen.getByText('test_mock select'))
  await waitFor(() => expect(select).toHaveBeenLastCalledWith('while'))
  act(() => useSettingsStore.setState({ queryLabel: 'while', graphQueryMaxDepth: 2, graphMaxNodes: 500 }))
  await waitFor(() => expect(onQuery).toHaveBeenLastCalledWith('while', 2, 500))
  view.rerender(<NativeEngineGraph {...props} data={{ ...data }} />)
  expect(useSettingsStore.getState().queryLabel).toBe('while')
  act(() => useGraphStore.getState().triggerNodePrune('node:while'))
  expect(useGraphStore.getState().sigmaGraph?.order).toBe(0)
  fireEvent.click(screen.getByText('test_mock refresh'))
  expect(useGraphStore.getState().sigmaGraph?.hasNode('node:while')).toBe(true)
  expect(refresh).toHaveBeenCalledOnce()
  view.unmount()
  expect(useGraphStore.getState().rawGraph).toBeNull()
})
it('changing the course/scope key clears prior graph and selected source', async () => {
  const props = { data, select: vi.fn(), onQuery: vi.fn(), refresh: vi.fn(), searchLabels: async () => [], highlight: 'while' }
  const view = render(<NativeEngineGraph key="staff" {...props} />)
  expect(await screen.findByText('node:while')).toBeInTheDocument()
  view.rerender(<NativeEngineGraph key="student" {...props} highlight="" data={{ nodes: [], edges: [] }} />)
  expect(screen.queryByText('node:while')).not.toBeInTheDocument()
  expect(useGraphStore.getState().rawGraph?.nodes).toHaveLength(0)
  expect(useGraphStore.getState().selectedNode).toBeNull()
  expect(useSettingsStore.getState().queryLabel).toBe('*')
})
