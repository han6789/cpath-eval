import { useEffect } from "react";
import { readAuthoringDraft, storeAuthoringDraft } from "./authoringDrafts";

type Position = { workspace: string; section: string; scrolls: Record<string, number> };
const key = (course: string, edition: string) => `cpatheval-authoring-position:${course}:${edition}`;
export function readAuthoringPosition(course: string, edition: string): Position | null {
  const saved = readAuthoringDraft<Position>(key(course, edition));
  return saved && ["lessons", "structure", "resources"].includes(saved.workspace) && typeof saved.section === "string"
    ? { ...saved, scrolls: saved.scrolls && typeof saved.scrolls === "object" ? saved.scrolls : {} } : null;
}

/** Only location is remembered; no revision, content or write permission is restored. */
export function useAuthoringPosition(course: string, edition: string, workspace: string, section: string, enabled: boolean) {
  useEffect(() => {
    if (!enabled || !edition || !["lessons", "structure", "resources"].includes(workspace)) return;
    const storageKey = key(course, edition), scrollKey = `${workspace}:${section}`;
    const saved = readAuthoringPosition(course, edition);
    const top = saved?.scrolls[scrollKey];
    let ready = false;
    let timer = 0;
    const persist = () => {
      if (!ready) return;
      const previous = readAuthoringPosition(course, edition);
      storeAuthoringDraft(storageKey, { workspace, section, scrolls: { ...previous?.scrolls, [scrollKey]: window.scrollY } });
    };
    const frame = requestAnimationFrame(() => {
      if (typeof top === "number" && Number.isFinite(top) && top > 0) window.scrollTo(0, top);
      ready = true; persist();
    });
    const onScroll = () => {
      if (!timer) timer = window.setTimeout(() => { timer = 0; persist(); }, 100);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { persist(); cancelAnimationFrame(frame); window.clearTimeout(timer); window.removeEventListener("scroll", onScroll); };
  }, [course, edition, workspace, section, enabled]);
}
