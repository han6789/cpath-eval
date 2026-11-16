import { useEffect, useRef, useState, type MutableRefObject } from "react";

export const AUTOSAVE_DELAY = 1800;

/** A failed write always needs explicit retry/recovery. All editors share one write slot. */
export default function useDraftAutosave({ scope, dirty, fingerprint, enabled, blocked, lock, save }: {
  scope: string; dirty: boolean; fingerprint: string; enabled: boolean; blocked: boolean;
  lock: MutableRefObject<boolean>; save: () => Promise<unknown>;
}) {
  const [failed, setFailed] = useState(false);
  const latest = useRef({ enabled, blocked, dirty, save });
  latest.current = { enabled, blocked, dirty, save };
  const mounted = useRef(true);
  const activeScope = useRef(scope); activeScope.current = scope;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setFailed(false); }, [scope]);
  useEffect(() => { if (!dirty) setFailed(false); }, [dirty]);
  useEffect(() => {
    if (!enabled || blocked || !dirty || failed) return;
    let cancelled = false;
    const run = async () => {
      const current = latest.current;
      if (cancelled || !current.enabled || current.blocked || !current.dirty) return;
      if (lock.current) { timer = window.setTimeout(run, 200); return; }
      lock.current = true;
      try { await current.save(); }
      catch { if (mounted.current && activeScope.current === scope) setFailed(true); }
      finally { lock.current = false; }
    };
    let timer = window.setTimeout(run, AUTOSAVE_DELAY);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [scope, dirty, fingerprint, enabled, blocked, failed, lock]);
  return { failed };
}
