// CPathEval adapter: the native label selector queries the current authorized course.
// No global label history is persisted across teachers, students or courses.
import { createContext, useContext } from 'react'
import { AsyncSelect } from '../ui/AsyncSelect'
import Button from '../ui/Button'
import { RefreshCw } from 'lucide-react'
import { useSettingsStore } from '../../stores/settings'

export const GraphLabelsContext = createContext<{
  labels: string[]; search: (q: string) => Promise<string[]>; refresh: () => void;
}>({ labels: [], search: async () => [], refresh: () => {} })
export default function GraphLabels() {
  const { labels, search, refresh } = useContext(GraphLabelsContext)
  const label = useSettingsStore.use.queryLabel()
  return <div className="flex items-center gap-1">
    <AsyncSelect<string>
      value={label} onChange={value => useSettingsStore.getState().setQueryLabel(value || '*')}
      fetcher={async q => ['*', ...(q ? await search(q) : labels)]}
      renderOption={item => item === '*' ? '全图' : item}
      getOptionValue={item => item} getDisplayValue={item => item === '*' ? '全图' : item}
      ariaLabel="检索全图实体" placeholder="检索全图实体" searchPlaceholder="输入实体名称…" noResultsMessage="没有匹配实体"
      className="bg-background/80 w-48" />
    <Button size="icon" variant="ghost" tooltip="恢复并刷新当前图谱" onClick={refresh}><RefreshCw /></Button>
  </div>
}
