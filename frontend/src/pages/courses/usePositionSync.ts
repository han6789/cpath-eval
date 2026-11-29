import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api";
import { getLearningSummary, putLearningPosition } from "../../studentLearning";
import type { User } from "../../types";
import type {
  CourseLearningSummary,
  LearningPositionWrite,
} from "../../studentLearningTypes";

export type SyncStatus =
  | "idle"
  | "no-summary"
  | "saving"
  | "synced"
  | "unsynced"
  | "conflict"
  | "unknown";

export type ConflictInfo = { local: string[]; server: string[] };

// I4 §6.2/§6.3：学习摘要与位置写入的统一状态。
// - 写入只消费服务器返回（progress_revision/last_write_id/position/section），
//   摘要未成功读取（revision=null）时不发起猜测写入。
// - 写请求串行且取最新；迟到响应按 epoch 丢弃；未知结果先 GET 核对，
//   409 先读取并由用户选择，不自动套新 revision 重发。
export function usePositionSync({
  courseId,
  editionId,
  sectionId,
  contentRevision,
  enabled,
}: {
  courseId: string;
  editionId: string | null;
  sectionId: string;
  contentRevision: number | null;
  enabled: boolean;
}) {
  const client = useQueryClient();
  const identity = client.getQueryData<User>(["me"])?.id;
  const summaryQuery = useQuery({
    queryKey: ["course-learning", identity, courseId, editionId],
    queryFn: ({ signal }) => getLearningSummary(courseId, editionId, { signal }),
    enabled,
    retry: false,
    staleTime: 30000,
    refetchOnWindowFocus: true,
  });
  const summary = summaryQuery.data ?? null;

  const [serverRev, setServerRev] = useState<number | null>(null);
  const [lastWriteId, setLastWriteId] = useState<string | null>(null);
  const [readSet, setReadSet] = useState<string[]>([]);
  const readSetRef = useRef<string[]>([]);
  const setReads = useCallback((next: string[]) => {
    readSetRef.current = next;
    setReadSet(next);
  }, []);
  const [serverPosition, setServerPosition] = useState<CourseLearningSummary["position"]>(null);
  const [status, setStatus] = useState<SyncStatus>("idle");
  const [conflict, setConflict] = useState<ConflictInfo | null>(null);
  const [reconcileNotice, setReconcileNotice] = useState<string | null>(null);

  // 迟到响应隔离：切节/换版后旧写入结果一律丢弃。
  const epoch = useRef(0);
  const inflight = useRef(false);
  const queued = useRef<LearningPositionWrite | null>(null);
  const writeSeq = useRef(0);
  const revAtWrite = useRef<number | null>(null);
  const localConfirmed = useRef<string[]>([]);
  const localWrite = useRef<LearningPositionWrite | null>(null);
  const preserveLocal = useRef(false);
  const recovering = useRef(false);
  const latestRevision = useRef<number | null>(null);
  const cursorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCursorWrite = useRef(0);

  // 切节 / 摘要可用性变化：以服务器状态为准恢复；核对提示只在显式切换时清空。
  useEffect(() => {
    epoch.current += 1;
    inflight.current = false;
    queued.current = null;
    setReconcileNotice(null);
    setConflict(null);
    setStatus("idle");
    localWrite.current = null;
    localConfirmed.current = [];
    preserveLocal.current = false;
    recovering.current = false;
    latestRevision.current = null;
    if (cursorTimer.current) clearTimeout(cursorTimer.current);
  }, [courseId, editionId, sectionId, contentRevision, enabled]);

  useEffect(() => {
    if (!enabled || preserveLocal.current) return;
    if (summary) {
      // A GET started before the successful PUT may notify observers later.
      if (latestRevision.current !== null && summary.progress_revision < latestRevision.current) return;
      latestRevision.current = summary.progress_revision;
      setServerRev(summary.progress_revision);
      setLastWriteId(summary.last_write_id);
      setServerPosition(summary.position);
      const sec = summary.sections.find((s) => s.section_id === sectionId);
      setReads(sec?.read_block_ids ?? []);
      setStatus(sec?.read_block_ids.length ? "synced" : "idle");
    } else {
      setServerRev(null);
      setLastWriteId(null);
      setServerPosition(null);
      setReads([]);
      setStatus("no-summary");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary, enabled, courseId, editionId, sectionId, contentRevision]);

  const buildPayload = useCallback(
    (blockId: string, offsetRatio: number, reads: string[], revision = serverRev): LearningPositionWrite | null => {
      if (revision === null || editionId === null || contentRevision === null) return null;
      writeSeq.current += 1;
      return {
        version: "course-position-write.v1",
        edition_id: editionId,
        revision,
        write_id: `w-${Date.now().toString(36)}-${writeSeq.current}`.slice(0, 80),
        section_id: sectionId,
        content_revision: contentRevision,
        block_id: blockId,
        offset_ratio: Math.min(1, Math.max(0, offsetRatio)),
        read_block_ids: Array.from(new Set(reads)).slice(0, 18),
      };
    },
    [contentRevision, editionId, sectionId, serverRev],
  );

  const write = useCallback(
    (payload: LearningPositionWrite) => {
      localWrite.current = { ...payload, read_block_ids: [...payload.read_block_ids] };
      localConfirmed.current = [...payload.read_block_ids];
      preserveLocal.current = true;
      if (inflight.current) {
        queued.current = payload;
        return;
      }
      inflight.current = true;
      setStatus("saving");
      setReconcileNotice(null);
      const myEpoch = epoch.current;
      revAtWrite.current = payload.revision;
      let ok = false;
      putLearningPosition(courseId, payload)
        .then((result) => {
          ok = true;
          if (myEpoch !== epoch.current) return;
          latestRevision.current = result.progress_revision;
          if (localWrite.current?.write_id === payload.write_id) {
            localWrite.current = null;
            preserveLocal.current = false;
          }
          setServerRev(result.progress_revision);
          setLastWriteId(result.last_write_id);
          setServerPosition(result.position);
          // A later local check may be waiting for this acknowledged revision.
          // Keep its marks visible while the serialized request is pending.
          setReads(queued.current ? [...new Set([...result.section.read_block_ids, ...localConfirmed.current])] : result.section.read_block_ids);
          setStatus(queued.current ? "saving" : "synced");
          setConflict(null);
        })
        .catch((e: unknown) => {
          if (myEpoch !== epoch.current) return;
          if (e instanceof ApiError && e.outcomeUnknown) {
            setStatus("unknown");
          } else if (e instanceof ApiError && e.status === 409) {
            setConflict({ local: payload.read_block_ids, server: [] });
            setStatus("conflict");
          } else {
            setStatus("unsynced");
          }
        })
        .finally(() => {
          if (myEpoch !== epoch.current) return;
          inflight.current = false;
          const next = queued.current;
          queued.current = null;
          // 仅成功后串行衔接最新排队写；失败/冲突时丢弃排队写，由用户决定下一步。
          if (next && ok && latestRevision.current !== null) write({ ...next, revision: latestRevision.current });
          else if (ok) {
            void client.invalidateQueries({ queryKey: ["course-learning"], predicate: query =>
              query.queryKey[1] === identity && query.queryKey[2] === courseId });
            void client.invalidateQueries({ queryKey: ["adaptive-plan"], predicate: query => query.queryKey[1] === identity && query.queryKey[2] === courseId });
          }
        });
    },
    [client, courseId, identity],
  );

  const markRead = useCallback(
    (blockId: string) => {
      if (serverRev === null) {
        setStatus("no-summary");
        return;
      }
      const current = readSetRef.current;
      const merged = current.includes(blockId) ? current : [...current, blockId].slice(-18);
      setReads(merged);
      const payload = buildPayload(blockId, 0, merged);
      if (payload) write(payload);
    },
    [buildPayload, serverRev, write, setReads],
  );

  // 游标：防抖 1s、最多每 5s 一次；同一次停留取最新位置。
  const saveCursor = useCallback(
    (blockId: string, offsetRatio: number) => {
      if (serverRev === null || preserveLocal.current || recovering.current) return;
      if (cursorTimer.current) clearTimeout(cursorTimer.current);
      cursorTimer.current = setTimeout(() => {
        cursorTimer.current = null;
        if (preserveLocal.current || recovering.current) return;
        if (Date.now() - lastCursorWrite.current < 5000) return;
        lastCursorWrite.current = Date.now();
        const payload = buildPayload(blockId, offsetRatio, readSetRef.current);
        if (payload) write(payload);
      }, 1000);
    },
    [buildPayload, serverRev, write, setReads],
  );

  // 未知结果：先 GET 核对，不自动重发。
  const reconcile = useCallback(async (): Promise<"adopted" | "not-applied" | "changed" | "failed"> => {
    const myEpoch = epoch.current;
    try {
      const { data, isError } = await summaryQuery.refetch();
      if (myEpoch !== epoch.current || isError || !data || data.course_id !== courseId || data.edition_id !== editionId) return "failed";
      latestRevision.current = data.progress_revision;
      setServerRev(data.progress_revision);
      setLastWriteId(data.last_write_id);
      setServerPosition(data.position);
      const sec = data.sections.find((s) => s.section_id === sectionId);
      const serverReads = sec?.read_block_ids ?? [];
      const local = localConfirmed.current;
      const adopted = local.every((id) => serverReads.includes(id));
      if (adopted) {
        localWrite.current = null;
        preserveLocal.current = false;
        setReads(serverReads);
        setStatus("synced");
        setConflict(null);
        setReconcileNotice("服务器已保存本次修改，可继续操作。");
        return "adopted";
      }
      if (data.progress_revision === revAtWrite.current) {
        setStatus("unsynced");
        setReconcileNotice("服务器未应用本次修改，可以重试保存。");
        return "not-applied";
      }
      setConflict({ local, server: serverReads });
      setStatus("conflict");
      setReconcileNotice(null);
      return "changed";
    } catch {
      return "failed";
    }
  }, [courseId, editionId, sectionId, summaryQuery]);

  // 冲突/未知后：采用服务器进度（放弃本地未同步勾选）。
  const adoptServer = useCallback(async () => {
    const myEpoch = epoch.current;
    const { data, isError } = await summaryQuery.refetch();
    if (myEpoch !== epoch.current) return;
    if (isError || !data || data.course_id !== courseId || data.edition_id !== editionId) {
      setReconcileNotice("读取服务器进度失败，本地勾选仍保留，请重试。");
      return;
    }
    latestRevision.current = data.progress_revision;
    setServerRev(data.progress_revision);
    setLastWriteId(data.last_write_id);
    setServerPosition(data.position);
    const sec = data.sections.find((s) => s.section_id === sectionId);
    localWrite.current = null;
    preserveLocal.current = false;
    setReads(sec?.read_block_ids ?? []);
    setStatus("synced");
    setConflict(null);
    setReconcileNotice("已采用服务器进度。");
    client.invalidateQueries({ queryKey: ["course-learning"] });
  }, [client, courseId, editionId, sectionId, summaryQuery]);

  // 冲突后：先读取服务器 revision，再串行保存本地勾选（用户显式选择）。
  const saveMine = useCallback(async () => {
    const pending = localWrite.current;
    if (!enabled || !pending || recovering.current || inflight.current) return;
    const myEpoch = epoch.current;
    recovering.current = true;
    preserveLocal.current = true;
    if (cursorTimer.current) clearTimeout(cursorTimer.current);
    try {
      const { data, isError } = await summaryQuery.refetch();
      if (myEpoch !== epoch.current) return;
      // React Query can retain old data when refetch fails. Never write from it.
      if (isError || !data) {
        setReconcileNotice("读取服务器进度失败，本地勾选和阅读位置已保留，请重试。");
        return;
      }
      const section = data.sections.find((row) => row.section_id === sectionId);
      if (data.course_id !== courseId || data.edition_id !== editionId ||
          section?.availability !== "available" || section.content_revision !== contentRevision) {
        setReconcileNotice("课程或小节内容已变化，本地修改已保留，请重新核对当前版本。");
        return;
      }
      // Both the CAS revision and local cursor are explicit inputs, independent
      // of asynchronous React state updates or the refetched server cursor.
      const payload = buildPayload(pending.block_id, pending.offset_ratio,
        pending.read_block_ids, data.progress_revision);
      setServerRev(data.progress_revision);
      setLastWriteId(data.last_write_id);
      if (payload) write(payload);
    } catch {
      if (myEpoch === epoch.current)
        setReconcileNotice("读取服务器进度失败，本地勾选和阅读位置已保留，请重试。");
    } finally {
      if (myEpoch === epoch.current) recovering.current = false;
    }
  }, [buildPayload, contentRevision, courseId, editionId, enabled, sectionId, summaryQuery, write]);

  // 未知结果后经核对仍未保存：用核对后的 revision 重试（用户显式触发）。
  const retrySave = useCallback(() => {
    const pending = localWrite.current;
    if (!pending) return;
    const payload = buildPayload(pending.block_id, pending.offset_ratio, pending.read_block_ids);
    if (payload) write(payload);
  }, [buildPayload, write]);

  useEffect(
    () => () => {
      epoch.current += 1;
      if (cursorTimer.current) clearTimeout(cursorTimer.current);
    },
    [],
  );

  return {
    summary,
    summaryError: summaryQuery.error,
    refetchSummary: summaryQuery.refetch,
    view: {
      progressRevision: serverRev,
      lastWriteId,
      readBlockIds: readSet,
      serverPosition,
      status,
      conflict,
      reconcileNotice,
    },
    markRead,
    saveCursor,
    reconcile,
    adoptServer,
    saveMine,
    retrySave,
  };
}
