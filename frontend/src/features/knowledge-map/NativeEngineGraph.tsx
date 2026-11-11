import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { GraphLabelsContext } from '../../vendor/lightrag/components/graph/GraphLabels'
import GraphViewer from '../../vendor/lightrag/features/GraphViewer'
import { useGraphStore } from '../../vendor/lightrag/stores/graph'
import { useSettingsStore } from '../../vendor/lightrag/stores/settings'
import zh from '../../vendor/lightrag/locales/zh.json'
import { nativeGraphModel, type GraphData } from './nativeGraphModel'
import './native-engine-graph.css'

const i18n = createInstance()
void i18n.init({ lng: 'zh', fallbackLng: 'zh', resources: { zh: { translation: zh } },
  initImmediate: false, interpolation: { escapeValue: false } })

class ViewerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? <div role="alert" style={{ padding: 24 }}>图谱画布无法初始化，请检查浏览器 WebGL/硬件加速设置后刷新。</div> : this.props.children
  }
}

export default function NativeEngineGraph({ data, highlight, select, onQuery, searchLabels, refresh }: {
  data: GraphData; highlight: string; select: (id: string) => void;
  onQuery: (query: string, depth: number, max: number) => void;
  searchLabels: (query: string) => Promise<string[]>; refresh: () => void;
}) {
  const [mounted, setMounted] = useState(false)
  const [refreshRevision, setRefreshRevision] = useState(0)
  const callbacks = useRef({ select, onQuery }); callbacks.current = { select, onQuery }
  const model = useMemo(() => nativeGraphModel(data), [data, refreshRevision])
  const selectedNode = useGraphStore.use.selectedNode(), selectedEdge = useGraphStore.use.selectedEdge()
  const label = useSettingsStore.use.queryLabel(), depth = useSettingsStore.use.graphQueryMaxDepth(), max = useSettingsStore.use.graphMaxNodes()
  useLayoutEffect(() => {
    useGraphStore.getState().reset()
    useSettingsStore.setState({ queryLabel: highlight || '*', graphQueryMaxDepth: 1, graphMaxNodes: 1000 })
    setMounted(true)
    return () => { useGraphStore.getState().reset() }
    // The parent keys the viewer by course/scope; settings and sensitive graph data reset on each mount.
  }, [])
  useLayoutEffect(() => {
    const previous = useGraphStore.getState().selectedNode
    const target = previous && model.graph.hasNode(previous) ? previous : `node:${useSettingsStore.getState().queryLabel}`
    useGraphStore.setState({ rawGraph: model.raw, sigmaGraph: model.graph, typeColorMap: model.colors,
      searchEngine: null, focusedNode: null, focusedEdge: null, selectedNode: null, selectedEdge: null,
      graphDataVersion: useGraphStore.getState().graphDataVersion + 1,
      expandNode: id => useSettingsStore.getState().setQueryLabel(model.raw.getNode(id)?.properties.cpatheval_id || '') })
    if (target && model.graph.hasNode(target)) useGraphStore.getState().setSelectedNode(target, true)
  }, [model])
  useEffect(() => {
    if (!highlight) return
    useSettingsStore.getState().setQueryLabel(highlight)
    if (model.graph.hasNode(`node:${highlight}`)) useGraphStore.getState().setSelectedNode(`node:${highlight}`, true)
    else if (model.raw.getEdge(highlight, false)) useGraphStore.getState().setSelectedEdge(`edge:${highlight}`)
  }, [highlight])
  useEffect(() => {
    if (mounted) callbacks.current.onQuery(label === '*' ? '' : label, depth, max)
  }, [mounted, label, depth, max])
  useEffect(() => {
    if (mounted) callbacks.current.select((selectedNode ? useGraphStore.getState().rawGraph?.getNode(selectedNode)?.properties.cpatheval_id : '') || (selectedEdge ? useGraphStore.getState().rawGraph?.getEdge(selectedEdge)?.id : '') || '')
  }, [mounted, selectedNode, selectedEdge])
  return <I18nextProvider i18n={i18n}>
    <GraphLabelsContext.Provider value={{ labels: data.nodes.map(n => n.name), search: searchLabels,
      refresh: () => { setRefreshRevision(value => value + 1); refresh() } }}>
      <div className="native-engine-graph" aria-label="LightRAG官方实体关系图查看器">
        {mounted && <ViewerBoundary><GraphViewer /></ViewerBoundary>}
      </div>
    </GraphLabelsContext.Provider>
  </I18nextProvider>
}
