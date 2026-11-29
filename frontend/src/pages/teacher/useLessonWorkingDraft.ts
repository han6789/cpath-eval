import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, put } from "../../api";
import {
  checkedWorkingDraft, localLessonKey, makeLocalDraft, readLessonBackupStore, sameWorkingScope, snapshotOfLocal, workingFingerprint,
  type LessonDraftBackup, type LessonWorkingDraft, type WorkingScope, type WorkingSnapshot,
} from "../../lessonWorkingDraftTypes";

type ScopeToken = { identity: string };
function initialState(token: ScopeToken, scope: WorkingScope | null) {
  const stored = scope ? readLessonBackupStore(scope) : { entries: [], error: "" };
  return { token, blocked: false, needsRead: false, acknowledged: null as number | null, notice: "", backupError: stored.error,
    backups: stored.entries, lastAttempt: null as WorkingSnapshot | null };
}
export default function useLessonWorkingDraft({ scope, active, candidate, onRestore, onSaved }: {
  scope: WorkingScope | null; active: boolean; candidate: WorkingSnapshot | null;
  onRestore: (snapshot: WorkingSnapshot, revision: number | null) => void;
  onSaved?: (snapshot: WorkingSnapshot, revision: number) => void;
}) {
  const cache = useQueryClient(), identity = JSON.stringify(scope);
  const mounted = useRef(true), tokenRef = useRef<ScopeToken>({ identity });
  if (tokenRef.current.identity !== identity) tokenRef.current = { identity };
  const token = tokenRef.current;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && tokenRef.current === token;
  const [storedState, setState] = useState(() => initialState(token, scope));
  const state = storedState.token === token ? storedState : initialState(token, scope);
  const update = (patch: Partial<typeof state>) => { if (current()) setState(previous => ({ ...(previous.token === token ? previous : initialState(token, scope)), ...patch })); };
  const queryKey = ["lesson-working-draft", scope?.author_id, scope?.course_id, scope?.edition_id, scope?.section_id];
  const path = `/teacher/course-editions/${encodeURIComponent(scope?.edition_id || "")}/sections/${encodeURIComponent(scope?.section_id || "")}/lesson-working-draft`;
  // Explicit reads/writes must fail offline instead of waiting for reconnect and resuming later.
  const query = useQuery({ queryKey, enabled: !!scope && active, retry: false, networkMode: "always", staleTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }) => checkedWorkingDraft(await api<unknown>(path, { signal, cache: "no-store" }), scope!),
  });
  const remote = scope && query.data && sameWorkingScope(query.data.scope, scope) ? query.data : undefined;
  const differs = !!candidate && !!remote?.draft && workingFingerprint(candidate) !== workingFingerprint(remote.draft);
  const needsChoice = state.blocked || (differs && state.acknowledged !== remote?.revision);
  const accept = (next: LessonWorkingDraft) => { if (current()) cache.setQueryData(queryKey, next); };
  const save = useMutation({ retry: false, networkMode: "always", mutationFn: async () => {
    if (!scope || !remote || !candidate || query.isFetching || query.error || needsChoice) throw new Error("请先读取并明确选择要保留的工作稿。");
    const snapshot = structuredClone(candidate);
    update({ lastAttempt: snapshot });
    try {
      const next = checkedWorkingDraft(await put<unknown>(path, { revision: remote.revision, write_id: crypto.randomUUID(), ...snapshot }), scope);
      if (current()) { accept(next); update({ acknowledged: next.revision, notice: "工作稿已存服务器，尚未写入课程正文。" }); onSaved?.(snapshot, next.revision); }
      return { next, snapshot };
    } catch (error) { update({ blocked: true, needsRead: true }); throw error; }
  } });
  const discard = useMutation({ retry: false, networkMode: "always", mutationFn: async () => {
    if (!scope || !remote || query.isFetching || query.error || state.blocked) throw new Error("请先重新读取并核对工作稿。");
    try {
      const next = checkedWorkingDraft(await api<unknown>(path, { method: "DELETE", body: JSON.stringify({ revision: remote.revision, write_id: crypto.randomUUID() }) }), scope);
      accept(next); update({ notice: "服务器工作稿已删除；课程正文和此设备输入均保留。", acknowledged: next.revision });
      return next;
    } catch (error) { update({ blocked: true, needsRead: true }); throw error; }
  } });
  useEffect(() => { setState(initialState(token, scope)); save.reset(); discard.reset(); }, [identity]);
  const preserve = (selected: WorkingSnapshot): boolean => {
    if (!scope) return false;
    const stored = readLessonBackupStore(scope);
    if (stored.error) { update({ backupError: stored.error }); return false; }
    const values = [...stored.entries];
    for (const snapshot of [candidate, remote?.draft]) {
      if (!snapshot || workingFingerprint(snapshot) === workingFingerprint(selected)
        || values.some(entry => workingFingerprint(snapshotOfLocal(entry.value)) === workingFingerprint(snapshot))) continue;
      if (values.length >= 20) { update({ backupError: "已保留 20 份本地副本。请先查看并明确删除不再需要的副本，再恢复另一份工作稿。" }); return false; }
      values.push({ id: crypto.randomUUID(), value: makeLocalDraft(scope, snapshot, remote?.draft === snapshot ? remote.revision : null, true) });
    }
    try { sessionStorage.setItem(`${localLessonKey(scope)}:backups`, JSON.stringify(values)); update({ backups: values, backupError: "" }); return true; }
    catch { update({ backupError: "未能保留未选中的本地或服务器副本，已停止替换。请先保存或复制当前输入。" }); return false; }
  };
  const choose = (snapshot: WorkingSnapshot, sourceRevision: number | null) => {
    if (state.needsRead || !preserve(snapshot)) return;
    update({ blocked: false, acknowledged: remote?.revision ?? null, notice: "已载入所选工作稿。请核对后明确应用到正文；不会自动覆盖课程正文。" });
    save.reset(); discard.reset(); onRestore(structuredClone(snapshot), sourceRevision);
  };
  const removeBackup = (id: string) => {
    if (!scope) return;
    const stored = readLessonBackupStore(scope);
    if (stored.error) { update({ backupError: stored.error }); return; }
    const values = stored.entries.filter(entry => entry.id !== id);
    try { sessionStorage.setItem(`${localLessonKey(scope)}:backups`, JSON.stringify(values)); update({ backups: values, backupError: "" }); }
    catch { update({ backupError: "本地副本删除失败，请保留本页后重试。" }); }
  };
  const cleanupApplied = async (revision: number | null) => {
    if (!scope || revision === null || !current()) return;
    try {
      const next = checkedWorkingDraft(await api<unknown>(path, { method: "DELETE", body: JSON.stringify({ revision, write_id: crypto.randomUUID() }) }), scope);
      accept(next); update({ notice: "正文已应用；对应的服务器工作稿已清理。" });
    } catch { update({ blocked: true, needsRead: true, notice: "正文已应用。服务器工作稿可能已有更新或清理结果待核对，已保留；请重新读取工作稿。" }); }
  };
  const refresh = async () => {
    if (!scope || !active || !current()) return;
    const result = await query.refetch();
    if (current() && !result.error && result.data && scope) {
      checkedWorkingDraft(result.data, scope); update({ needsRead: false, notice: state.blocked ? "已重新读取服务器状态，请比较并明确选择要保留的工作稿。" : "已重新读取服务器工作稿。" });
    }
    return result;
  };
  const confirmEmpty = () => {
    if (!remote || remote.draft !== null || state.needsRead || query.error || query.isFetching) return;
    update({ blocked: false, acknowledged: remote.revision, notice: "已确认服务器暂无工作稿，可继续保存此设备输入。" }); save.reset(); discard.reset();
  };
  return { identity, query, remote, save, discard, needsChoice, ...state, refresh, confirmEmpty,
    chooseLocal: () => { if (candidate && remote && !query.error && !query.isFetching) choose(candidate, remote.revision); },
    chooseCloud: () => { if (remote?.draft && !query.error && !query.isFetching) choose(remote.draft, remote.revision); },
    restoreBackup: (entry: LessonDraftBackup) => choose(snapshotOfLocal(entry.value), entry.value.server_revision),
    removeBackup, cleanupApplied,
    matchedRevision: (snapshot: WorkingSnapshot) => remote?.draft && workingFingerprint(remote.draft) === workingFingerprint(snapshot) ? remote.revision : null,
  };
}
export type LessonWorkingController = ReturnType<typeof useLessonWorkingDraft>;
