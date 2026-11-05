import { useEffect } from "react";

export const authoringDraftKey = (course: string, edition: string, section = "structure") => `cpatheval-authoring:${course}:${edition}:${section}`;
export function readAuthoringDraft<T>(key: string): T | null {
  try { const raw = sessionStorage.getItem(key); return raw ? JSON.parse(raw) as T : null; } catch { return null; }
}
export function storeAuthoringDraft(key: string, value: unknown): boolean {
  try { sessionStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
export function clearAuthoringDraft(key: string) {
  try { sessionStorage.removeItem(key); } catch { /* In-memory input is still available. */ }
}
export function clearAuthoringEditionDrafts(course: string, edition: string) {
  const prefix = `cpatheval-authoring:${course}:${edition}:`;
  try { Object.keys(sessionStorage).filter(key => key.startsWith(prefix)).forEach(clearAuthoringDraft); } catch { /* No storage access. */ }
}

/** Native leave warning; session drafts also retain input across browser back/refresh. */
export function useAuthoringLeaveProtection(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const click = (e: MouseEvent) => {
      const anchor = (e.target as Element)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || anchor.target === "_blank" || anchor.download) return;
      const next = new URL(anchor.href), here = new URL(location.href);
      if (next.pathname === here.pathname && next.search === here.search) return;
       const tool = (url: URL) => url.searchParams.get("tool") || (url.searchParams.has("body_plan") ? "body" : url.searchParams.has("analysis") || url.searchParams.has("plan") ? "extract" : "edit");
       if (next.pathname === here.pathname && next.searchParams.get("edition") === here.searchParams.get("edition") && tool(next) === tool(here)) return;
      if (!window.confirm("存在未保存的课程编辑。离开前建议先保存；仍要离开当前工作台吗？")) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => { window.removeEventListener("beforeunload", unload); document.removeEventListener("click", click, true); };
  }, [active]);
}
