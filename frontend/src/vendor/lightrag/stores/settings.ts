// CPathEval adapter: graph-only settings for the upstream LightRAG viewer.
import { create } from 'zustand'
import { createSelectors } from '../lib/utils'

const base = {
  theme: 'light', showPropertyPanel: true, showNodeSearchBar: true, showLegend: true,
  showNodeLabel: true, enableNodeDrag: true, showEdgeLabel: false,
  enableHideUnselectedEdges: true, enableEdgeEvents: true,
  minEdgeSize: 1, maxEdgeSize: 5, graphQueryMaxDepth: 1, graphMaxNodes: 1000,
  backendMaxGraphNodes: 1000, graphLayoutMaxIterations: 15, queryLabel: '*',
}
export const useSettingsStore = createSelectors(create<typeof base & {
  setShowLegend: (value: boolean) => void;
  setQueryLabel: (value: string) => void;
  setGraphMaxNodes: (value: number, refresh?: boolean) => void;
}>()((set) => ({ ...base,
  setShowLegend: showLegend => set({ showLegend }),
  setQueryLabel: queryLabel => set({ queryLabel }),
  setGraphMaxNodes: graphMaxNodes => set({ graphMaxNodes }),
})))
