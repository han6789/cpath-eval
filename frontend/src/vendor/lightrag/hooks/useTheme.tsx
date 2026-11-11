// Keep the embedded viewer theme local; do not modify the host document.
import { useSettingsStore } from '../stores/settings'
export default function useTheme() { return { theme: useSettingsStore.use.theme() } }
