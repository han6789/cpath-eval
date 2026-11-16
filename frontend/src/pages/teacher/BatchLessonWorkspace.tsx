import { useEffect, useState, type ComponentProps } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put, downloadBlob } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { newStableId } from "../../lessonTypes";
import type { AttributedText, LessonWriteBlock } from "../../lessonTypes";
import LessonContentPreview from "./LessonContentPreview";
import KnowledgeVisualization from "../../components/KnowledgeVisualization";
import {
  bodyStatus,
  type BodyWorkspace,
  type BodyDetail,
  type BodyBundle,
  type BodyImportResult,
} from "./bodyTypes";
import "./batchLessons.css";

const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
type Preview = Omit<
  ComponentProps<typeof LessonContentPreview>,
  "catalog" | "variant"
>;
type PreviewResponse = Pick<
  Preview,
  "title" | "blocks" | "citations" | "nodes"
> & {
  knowledge_ids: Preview["knowledgeIds"];
  relation_refs: Preview["relationRefs"];
  resource_links: Preview["resourceLinks"];
  resource_gaps: Preview["resourceGaps"];
};
const fields = (block: LessonWriteBlock) =>
  Object.entries(block)
    .filter(
      ([, value]) => value && typeof value === "object" && "origin" in value,
    )
    .map(([name, value]) => [name, value as AttributedText] as const);
const labels: Record<string, string> = {
  objective: "学习目标",
  explanation: "知识讲解",
  code: "代码示例",
  pitfall: "易错点",
  check: "理解检查",
  body: "正文",
  mistake: "常见错误",
  correction: "更正说明",
  counterexample: "反例说明",
  prompt: "检查问题",
  caption: "演示说明",
  visualization: "知识可视化",
};

export default function BatchLessonWorkspace({
  course,
  onImported,
}: {
  course: string;
  onImported?: (editionId: string) => void;
}) {
  const [params, setParams] = useSearchParams();
  const cache = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const [focused, setFocused] = useState("");
  const [dirty, setDirty] = useState(false);
  const [requestId, setRequestId] = useState(crypto.randomUUID());
  const [note, setNote] = useState("");
  const [adoptEmpty, setAdoptEmpty] = useState(false);
  const [duplicateAck, setDuplicateAck] = useState(false);
  const [unknownAck, setUnknownAck] = useState(false);
  const [importResult, setImportResult] = useState<BodyImportResult | null>(null);
  const plans = useQuery({
    queryKey: ["body-confirmed-plans", course],
    queryFn: () =>
      api<{ id: string; title: string; status: string }[]>(
        `/teacher/courses/${course}/course-plans`,
      ),
  });
  const courseInfo = useQuery({
    queryKey: ["curriculum-courses"],
    queryFn: () =>
      api<{ id: string; title: string; published_id: string | null }[]>(
        "/teacher/curriculum/courses",
      ),
  });
  const confirmed = plans.data?.filter((p) => p.status === "confirmed") || [];
  const planId = params.get("body_plan") || confirmed[0]?.id || "";
  const publishedId =
    courseInfo.data?.find((item) => item.id === course)?.published_id ?? null;
  const query = useQuery({
    queryKey: ["body-workspace", planId],
    enabled: !!planId,
    queryFn: () =>
      api<BodyWorkspace | null>(`/teacher/course-plans/${planId}/body`),
    refetchInterval: q => q.state.data?.jobs.some(j => ["queued", "running"].includes(j.status)) ? 1800 : false,
  });
  const row = query.data;
  const update = (next: BodyWorkspace) =>
    cache.setQueryData(["body-workspace", planId], next);
  const create = useMutation({
    retry: false,
    mutationFn: () =>
      post<BodyWorkspace>(`/teacher/course-plans/${planId}/body`),
    onSuccess: update,
  });
  const queue = useMutation({
    retry: false,
    mutationFn: ({
      scope,
      target_ids = [],
      regenerate = false,
    }: {
      scope: "section" | "chapter" | "course";
      target_ids?: string[];
      regenerate?: boolean;
    }) =>
      post<BodyWorkspace>(`/teacher/course-bodies/${row!.id}/jobs`, {
        request_id: requestId,
        scope,
        target_ids,
        regenerate,
        acknowledge_uncertain: unknownAck,
      }),
    onSuccess: (next) => {
      update(next);
      setRequestId(crypto.randomUUID());
    },
  });
  const control = useMutation({
    retry: false,
    mutationFn: ({ job, action }: { job: string; action: string }) =>
      post<BodyWorkspace>(
        `/teacher/course-bodies/${row!.id}/jobs/${job}/${action}`,
        { revision: row!.revision, reason: "教师明确" + action },
      ),
    onSuccess: update,
  });
  const review = useMutation({
    retry: false,
    mutationFn: () =>
      post<BodyWorkspace>(`/teacher/course-bodies/${row!.id}/review`, {
        revision: row!.revision,
        reason: note,
        adopt_unedited: adoptEmpty,
        acknowledge_duplicates: duplicateAck,
      }),
    onSuccess: (next) => {
      update(next);
      cache.invalidateQueries({ queryKey: ["body-detail", row!.id] });
    },
  });
  const download = useMutation({
    retry: false,
    mutationFn: async () => {
      const data = await api<unknown>(
        `/teacher/course-bodies/${row!.id}/export`,
      );
      downloadBlob(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
        `course-body-${row!.id}.json`,
      );
    },
  });
  const importEdition = useMutation({
    retry: false,
    mutationFn: () =>
      post<BodyImportResult>(
        `/teacher/course-bodies/${row!.id}/import-edition`,
        {
          expected_edition_id: publishedId,
          reason: note.trim() || "导入已审核正文为正式课程版本",
        },
      ),
    onSuccess: (next) => setImportResult(next),
  });
  useEffect(() => {
    setImportResult(null);
    importEdition.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId]);
  const busy =
    create.isPending ||
    queue.isPending ||
    control.isPending ||
    review.isPending ||
    importEdition.isPending;
  const locked = row?.status === "reviewed";
  return (
    <div className="batch-lessons">
      <Panel title="批量教学正文 · 已确认课程规划">
        <p className="muted">
          使用确认目录和原文证据，按小节内容生成适合的教学讲义，不强制五类栏目齐备。先核对代表性小节，再生成剩余部分；新提案始终保留教师活动正文。
        </p>
        <label>
          已确认课程规划
          <select
            aria-label="正文课程规划"
            value={planId}
            disabled={dirty || busy}
            onChange={(e) => {
              const next = new URLSearchParams(params);
              next.set("body_plan", e.target.value);
              next.delete("body_section");
              setParams(next);
              setFocused("");
              setSelected([]);
            }}
          >
            <option value="">选择确认目录</option>
            {confirmed.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} · {p.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        {!confirmed.length && !plans.isLoading && (
          <Empty>请先完成并确认课程目录，无需重新上传或抽取教材。</Empty>
        )}
        {planId && query.data === null && (
          <button disabled={busy} onClick={() => create.mutate()}>
            建立正文工作区
          </button>
        )}
        {query.isLoading && <Loading />}
        {(plans.error ||
          courseInfo.error ||
          query.error ||
          create.error ||
          queue.error ||
          control.error ||
          review.error ||
          download.error ||
          importEdition.error) && (
          <ErrorBox
            error={
              plans.error ||
              courseInfo.error ||
              query.error ||
              create.error ||
              queue.error ||
              control.error ||
              review.error ||
              download.error ||
              importEdition.error
            }
          />
        )}
      </Panel>
      {row && (
        <>
          <div className="body-progress">
            <Badge>{bodyStatus[row.status]}</Badge>
            <strong>
              生成 {row.progress.generated}/{row.progress.total} 节
            </strong>
            <span>
              已采纳 {row.progress.active} · 代码检查就绪 {row.progress.verified}
            </span>
            <span>
              {row.usage.call_count}次模型调用 · {row.usage.input_tokens}/
              {row.usage.output_tokens}输入/输出Token · 估算及预留 ¥
              {row.usage.estimate_cny.toFixed(6)} / ¥3
            </span>
          </div>
          <Panel title="生成范围与后台任务">
            <div className="body-actions">
              <button
                disabled={busy || locked || dirty || !selected.length}
                onClick={() =>
                  queue.mutate({ scope: "section", target_ids: selected })
                }
              >
                生成所选小节（{selected.length}）
              </button>
              <button
                className="secondary"
                disabled={busy || locked || dirty}
                onClick={() => queue.mutate({ scope: "course" })}
              >
                生成整门课程的剩余小节
              </button>
              <button
                className="secondary"
                onClick={() => {
                  query.refetch();
                  cache.invalidateQueries({
                    queryKey: ["body-detail", row.id],
                  });
                }}
              >
                核对服务器进度
              </button>
            </div>
            <p className="fine">
              默认跳过已有成功提案或活动正文；失败节可单独选择重试。暂停后不领取新节，在途调用安全落盘。代码由Judge0运行，模型费用为保守Token估算，不是账单；工作区累计预算3元。
            </p>
            <label className="body-check">
              <input
                type="checkbox"
                checked={unknownAck}
                onChange={(e) => setUnknownAck(e.target.checked)}
              />
              如有未知调用，已核对并明确接受新尝试可能重复计费
            </label>
            <details>
              <summary>后台任务与失败记录 · {row.jobs.length}</summary>
              {row.jobs.map((j) => (
                <div className="body-job" key={j.id}>
                  <span>
                    {j.id.slice(0, 8)} · {bodyStatus[j.status]} · 跳过
                    {j.selection.skipped.length}节 ·{" "}
                    {Object.entries(j.counts)
                      .map(([s, n]) => `${bodyStatus[s] || s} ${n}`)
                      .join(" / ")}
                  </span>
                  {["queued", "running", "paused"].includes(j.status) && (
                    <button
                      className="secondary"
                      disabled={busy || locked}
                      onClick={() =>
                        control.mutate({
                          job: j.id,
                          action: j.status === "paused" ? "resume" : "pause",
                        })
                      }
                    >
                      {j.status === "paused" ? "继续任务" : "暂停任务"}
                    </button>
                  )}
                </div>
              ))}
            </details>
          </Panel>
          <div className="body-workbench">
            <nav className="body-outline" aria-label="正文小节目录">
              {row.chapters.map((chapter, ci) => (
                <div key={chapter.id}>
                  <div className="body-chapter">
                    <strong>
                      {ci + 1}. {chapter.title}
                    </strong>
                    <button
                      className="text-link"
                      disabled={busy || locked || dirty}
                      onClick={() =>
                        queue.mutate({
                          scope: "chapter",
                          target_ids: [chapter.id],
                        })
                      }
                    >
                      生成本章
                    </button>
                  </div>
                  {chapter.sections.map((s, si) => {
                    const state = row.sections.find(
                      (x) => x.section_id === s.id,
                    )!;
                    return (
                      <div className="body-section-choice" key={s.id}>
                        <label className="body-check">
                          <input
                            type="checkbox"
                            aria-label={`选择小节 ${s.title}`}
                            checked={selected.includes(s.id)}
                            disabled={locked}
                            onChange={(e) => {
                              setSelected((ids) =>
                                e.target.checked
                                  ? [...ids, s.id]
                                  : ids.filter((x) => x !== s.id),
                              );
                              setRequestId(crypto.randomUUID());
                            }}
                          />
                        </label>
                        <button
                          className={
                            (focused || params.get("body_section")) === s.id
                              ? "active"
                              : ""
                          }
                          disabled={dirty}
                          onClick={() => {
                            setFocused(s.id);
                            const next = new URLSearchParams(params);
                            next.set("body_section", s.id);
                            setParams(next, { replace: true });
                          }}
                        >
                          {ci + 1}.{si + 1} {s.title}
                          <small>
                            {bodyStatus[state.status] || state.status} ·{" "}
                            {state.has_code === false ? "无代码，无需执行" : state.code_verified ? "代码已验证" : "代码待验证"}
                            {state.teacher_edits
                              ? ` · 教师修改${state.teacher_edits}`
                              : ""}
                          </small>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="body-editor-area">
              {focused || params.get("body_section") ? (
                <BodySectionEditor
                  key={`${row.id}:${focused || params.get("body_section")}`}
                  row={row}
                  sectionId={focused || params.get("body_section")!}
                  onDirty={setDirty}
                  onChanged={() => {
                    query.refetch();
                  }}
                  onRegenerate={(sid) =>
                    queue.mutate({
                      scope: "section",
                      target_ids: [sid],
                      regenerate: true,
                    })
                  }
                />
              ) : (
                <Panel title="正文与学生视角预览">
                  <Empty>
                    从目录选择小节，查看生成提案、原文引用与代码验证，或编辑已采纳正文。
                  </Empty>
                </Panel>
              )}
            </div>
          </div>
          <Panel title="整门课程统一审核">
            <p>
              生成 {row.progress.generated}/{row.progress.total} · 已采纳{" "}
              {row.progress.active} · 代码检查就绪 {row.progress.verified}（无代码节无需执行）
              。知识与引用须逐项有效，代码修改后旧验证失效。
            </p>
            {!!row.duplicate_warnings.length && (
              <p role="alert">
                发现{row.duplicate_warnings.length}
                处跨节完全相同的长讲解或代码，请人工核对是否适当。该检查不能代替语义质量审核。
              </p>
            )}
            {locked ? (
              <>
                <p>{row.review_note}</p>
                <button
                  disabled={download.isPending}
                  onClick={() => download.mutate()}
                >
                  导出已审核整课正文
                </button>
                <p className="fine">正文已冻结；导出不代表课程已经正式发布。</p>
                <div className="body-import">
                  <h3>正式课程版本</h3>
                  <p className="fine">
                    导入会新建独立草稿版本，保留历史版本；仍需在“课程编排 · 小节内容 · 审核发布”中送审、审核并发布。
                  </p>
                  {importResult ? (
                    <>
                      <p role="status">
                        {importResult.already_imported
                          ? importResult.edition.status === "published"
                            ? `该正文已导入第 ${importResult.edition.number} 版并已发布，未重复创建。`
                            : `该正文已导入第 ${importResult.edition.number} 版，未重复创建。`
                          : `已创建第 ${importResult.edition.number} 版草稿。`}
                      </p>
                      <p className="fine">
                        {importResult.counts.chapters} 章 ·{" "}
                        {importResult.counts.sections} 节 ·{" "}
                        {importResult.counts.knowledge} 知识点 ·{" "}
                        {importResult.counts.blocks} 内容块 ·{" "}
                        {importResult.counts.citations} 条引用 · 教材：
                        {importResult.counts.documents.join("、")}
                      </p>
                      {importResult.already_imported &&
                        importResult.edition.status === "published" &&
                        !importResult.edition.current && (
                          <p className="fine">
                            该版本是历史发布版；当前课程可能已有后续版本，请在课程版本列表核对。
                          </p>
                        )}
                      <button
                        disabled={busy || !onImported}
                        onClick={() => onImported?.(importResult.edition.id)}
                      >
                        {importResult.edition.status === "published"
                          ? "查看已导入版本"
                          : "进入课程版本审核与发布"}
                      </button>
                    </>
                  ) : (
                    <button
                      disabled={busy || importEdition.isPending}
                      onClick={() => importEdition.mutate()}
                    >
                      导入为正式课程版本
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <label>
                  统一审核说明
                  <textarea
                    aria-label="正文统一审核说明"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
                <label className="body-check">
                  <input
                    type="checkbox"
                    checked={adoptEmpty}
                    onChange={(e) => setAdoptEmpty(e.target.checked)}
                  />
                  明确采纳空白小节的最新成功提案（保留已有活动正文和教师修改）
                </label>
                <label className="body-check">
                  <input
                    type="checkbox"
                    checked={duplicateAck}
                    onChange={(e) => setDuplicateAck(e.target.checked)}
                  />
                  已核对跨节重复提示及整体教学质量
                </label>
                <button
                  disabled={
                    busy ||
                    dirty ||
                    !note.trim() ||
                    row.progress.generated !== row.progress.total ||
                    row.progress.verified !== row.progress.total
                  }
                  onClick={() => review.mutate()}
                >
                  统一审核全部正文
                </button>
              </>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

function BodySectionEditor({
  row,
  sectionId,
  onDirty,
  onChanged,
  onRegenerate,
}: {
  row: BodyWorkspace;
  sectionId: string;
  onDirty: (dirty: boolean) => void;
  onChanged: () => void;
  onRegenerate: (sid: string) => void;
}) {
  const cache = useQueryClient();
  const detail = useQuery({
    queryKey: ["body-detail", row.id, sectionId],
    queryFn: () =>
      api<BodyDetail>(`/teacher/course-bodies/${row.id}/sections/${sectionId}`),
    refetchInterval: (q) =>
      q.state.data?.generations.some((g) =>
        ["queued", "running"].includes(g.status),
      )
        ? 1500
        : false,
  });
  const current = detail.data;
  if (detail.isLoading) return <Loading />;
  if (detail.error) return <ErrorBox error={detail.error} />;
  return current ? (
    <BodyEditor
      key={sectionId}
      row={row}
      item={current}
      onDirty={onDirty}
      onRegenerate={onRegenerate}
      onUpdated={(next) => {
        cache.setQueryData(["body-detail", row.id, sectionId], next);
        onChanged();
      }}
    />
  ) : null;
}

function BodyEditor({
  row,
  item,
  onDirty,
  onRegenerate,
  onUpdated,
}: {
  row: BodyWorkspace;
  item: BodyDetail;
  onDirty: (dirty: boolean) => void;
  onRegenerate: (sid: string) => void;
  onUpdated: (next: BodyDetail) => void;
}) {
  const [generationId, setGenerationId] = useState("");
  const [draft, setDraft] = useState<BodyBundle | null>(
    item.content
      ? {
          content: copy(item.content),
          coverage: copy(item.coverage),
          example_tests: copy(item.example_tests),
          code_checks: item.code_checks,
          warnings: [],
        }
      : null,
  );
  const [revision, setRevision] = useState(item.revision);
  const [saved, setSaved] = useState(
    item.content ? JSON.stringify([item.content, item.example_tests]) : "",
  );
  const [reason, setReason] = useState("");
  const [replace, setReplace] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const latest = [...item.generations].reverse().find((g) => g.candidate);
  const selected =
    item.generations.find((g) => g.id === generationId) ||
    (!item.content ? latest : undefined);
  const candidate = selected?.candidate;
  const shown = candidate || draft;
  const changed =
    !!draft && JSON.stringify([draft.content, draft.example_tests]) !== saved;
  useEffect(() => {
    if (!changed && item.revision !== revision) {
      setDraft(
        item.content
          ? {
              content: copy(item.content),
              coverage: copy(item.coverage),
              example_tests: copy(item.example_tests),
              code_checks: item.code_checks,
              warnings: [],
            }
          : null,
      );
      setSaved(
        item.content ? JSON.stringify([item.content, item.example_tests]) : "",
      );
      setRevision(item.revision);
      setGenerationId("");
    }
  }, [
    item.revision,
    item.content,
    item.coverage,
    item.example_tests,
    item.code_checks,
    revision,
    changed,
  ]);
  useEffect(() => {
    onDirty(changed);
    const warn = (e: BeforeUnloadEvent) => {
      if (changed) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed, onDirty]);
  const path = `/teacher/course-bodies/${row.id}/sections/${item.section_id}`;
  const adoptResult = (next: BodyDetail) => {
    setDraft(
      next.content
        ? {
            content: copy(next.content),
            coverage: copy(next.coverage),
            example_tests: copy(next.example_tests),
            code_checks: next.code_checks,
            warnings: [],
          }
        : null,
    );
    setSaved(
      next.content ? JSON.stringify([next.content, next.example_tests]) : "",
    );
    setRevision(next.revision);
    setGenerationId("");
    setPreview(null);
    onUpdated(next);
    onDirty(false);
  };
  const save = useMutation({
    retry: false,
    mutationFn: () =>
      put<BodyDetail>(path, {
        revision,
        reason,
        content: draft!.content,
        coverage: draft!.coverage,
        example_tests: draft!.example_tests,
      }),
    onSuccess: adoptResult,
  });
  const adopt = useMutation({
    retry: false,
    mutationFn: () =>
      post<BodyDetail>(path + "/adopt", {
        revision: item.revision,
        generation_id: selected!.id,
        reason,
        replace_existing: replace,
      }),
    onSuccess: adoptResult,
  });
  const load = useMutation({
    retry: false,
    mutationFn: () => api<BodyDetail>(path),
    onSuccess: onUpdated,
  });
  const code = useMutation({
    retry: false,
    mutationFn: () =>
      post<BodyDetail>(
        path +
          "/verify-code" +
          (selected ? `?generation_id=${selected.id}` : ""),
        { revision: item.revision, reason: reason || "教师核对代码示例" },
      ),
    onSuccess: (next) => {
      onUpdated(next);
      if (!selected && draft)
        setDraft({ ...draft, code_checks: next.code_checks });
    },
  });
  const view = useMutation({
    retry: false,
    mutationFn: () =>
      api<PreviewResponse>(
        path + "/preview" + (selected ? `?generation_id=${selected.id}` : ""),
      ),
    onSuccess: (data) =>
      setPreview({
        title: data.title,
        blocks: data.blocks,
        citations: data.citations,
        nodes: data.nodes,
        knowledgeIds: data.knowledge_ids,
        relationRefs: data.relation_refs,
        resourceLinks: data.resource_links,
        resourceGaps: data.resource_gaps,
      }),
  });
  const recover = useMutation({
    retry: false,
    mutationFn: (gid: string) =>
      post<BodyDetail>(
        `/teacher/course-bodies/${row.id}/generations/${gid}/recover-response`,
        {
          revision: row.revision,
          reason: reason || "教师明确复核保存响应，不重调模型",
        },
      ),
    onSuccess: onUpdated,
  });
  const busy =
    save.isPending || adopt.isPending || code.isPending || recover.isPending;
  const readonly = row.status === "reviewed" || !!selected || busy;
  const editText = (index: number, field: string, value: string) =>
    setDraft((old) => {
      if (!old) return old;
      const next = copy(old);
      const block = next.content.blocks[index] as unknown as Record<
        string,
        AttributedText
      >;
      block[field] = { ...block[field], text: value, origin: "teacher" };
      return next;
    });
  const removeBlock = (id: string) => setDraft(old => {
    if (!old || old.content.blocks.length <= 1 || Object.values(old.coverage).some(ids => ids.includes(id))) return old;
    const next = copy(old);
    next.content.blocks = next.content.blocks.filter(b => b.id !== id);
    next.example_tests = next.example_tests.filter(t => t.block_id !== id);
    next.code_checks = next.code_checks.filter(c => c.block_id !== id);
    return next;
  });
  const addLecture = () => setDraft(old => {
    if (!old || old.content.blocks.length >= 18) return old;
    const next = copy(old);
    next.content.blocks.push({ id: newStableId(), type: "explanation", body: {
      text: "", origin: "teacher", citation_ids: [], note: "",
    } });
    return next;
  });
  const allErrors =
    save.error ||
    adopt.error ||
    load.error ||
    code.error ||
    view.error ||
    recover.error;
  return (
    <>
      <Panel
        title={item.title}
        action={
          <Badge>
            {row.status === "reviewed"
              ? "已审核冻结"
              : selected
                ? "独立生成提案"
                : "教师活动正文"}
          </Badge>
        }
      >
        <div className="body-actions">
          <button
            className="secondary"
            disabled={changed || busy || row.status === "reviewed"}
            onClick={() => onRegenerate(item.section_id)}
          >
            重新生成独立提案
          </button>
          <button className="secondary" onClick={() => load.mutate()}>
            核对小节服务器版本
          </button>
        </div>
        <label>
          正文版本
          <select
            aria-label="正文版本"
            value={selected?.id || ""}
            disabled={changed || busy}
            onChange={(e) => {
              setGenerationId(e.target.value);
              setPreview(null);
            }}
          >
            <option value="">
              {item.content ? "当前活动正文" : "最新成功提案"}
            </option>
            {item.generations.map((g, i) => (
              <option key={g.id} value={g.id} disabled={!g.candidate}>
                提案{i + 1} · {bodyStatus[g.status]} ·{" "}
                {g.input_tokens ?? "未知"}/{g.output_tokens ?? "未知"}Token{" "}
                {g.error_code}
              </option>
            ))}
          </select>
        </label>
        {item.revision !== revision && (
          <div role="alert" className="body-conflict">
            服务器已有r{item.revision}，本地输入保留。
            <button
              onClick={() => {
                save.reset();
                adoptResult(item);
              }}
            >
              明确采用服务器正文并替换本地编辑
            </button>
          </div>
        )}
        {allErrors && <ErrorBox error={allErrors} />}
        {shown ? (
          <>
            <p className="fine">
              {selected
                ? "提案不会自动替换正文，请核对后明确采纳。"
                : `正文r${revision} · 教师保存${item.teacher_edits}次 · ${changed ? "有未保存修改" : "已与保存内容一致"}`}{" "}
              · {shown.content.knowledge_ids.length}个知识点 ·{" "}
              {shown.content.blocks.length}块 · {shown.content.citations.length}
              条原文引用
            </p>
            {!!shown.warnings.length && (
              <p role="alert">{shown.warnings.join("；")}</p>
            )}
            <label>
              教师操作说明
              <input
                aria-label="正文教师操作说明"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={busy || row.status === "reviewed"}
              />
            </label>
            {selected && row.status !== "reviewed" && (
              <div className="body-actions">
                <label className="body-check">
                  <input
                    type="checkbox"
                    checked={replace}
                    onChange={(e) => setReplace(e.target.checked)}
                  />
                  如已有正文，明确同意以此提案替换（修订变化仍阻止覆盖）
                </label>
                <button
                  disabled={
                    busy || !reason.trim() || (!!item.content && !replace)
                  }
                  onClick={() => adopt.mutate()}
                >
                  明确采纳此节提案
                </button>
              </div>
            )}
            <div className="body-actions">
              <button
                disabled={readonly || !changed || !reason.trim()}
                onClick={() => save.mutate()}
              >
                保存教师正文
              </button>
              <button
                className="secondary"
                disabled={busy || changed || row.status === "reviewed" || !shown.content.blocks.some(b => b.type === "code")}
                onClick={() => code.mutate()}
              >
                仅重验代码（Judge0）
              </button>
              <button
                className="secondary"
                disabled={changed || view.isPending}
                onClick={() => view.mutate()}
              >
                学生视角预览
              </button>
            </div>
            <details className="body-code-checks">
              <summary>真实代码验证记录 · {shown.code_checks.length}条</summary>
              {shown.code_checks.map((c, i) => (
                <div key={i}>
                  <strong>
                    {c.passed ? "通过" : "未通过"} · {c.mode} · {c.status}
                  </strong>
                  <pre>
                    {c.stdout ||
                      c.compile_output ||
                      c.stderr ||
                      c.message ||
                      ""}
                  </pre>
                </div>
              ))}
            </details>
            {shown.content.blocks.map((block, index) => (
              <details
                className="body-block"
                key={block.id}
                open
              >
                <summary>
                  {index + 1}. {labels[block.type]}
                </summary>
                {block.type === "visualization" && <KnowledgeVisualization title={block.title} spec={block.spec} />}
                {!readonly && <button type="button" className="text-link"
                  disabled={shown.content.blocks.length <= 1 || Object.values(shown.coverage).some(ids => ids.includes(block.id))}
                  title="知识覆盖所引用的段落须保留；其他段落可按教学需要移除"
                  onClick={() => removeBlock(block.id)}>
                  移除这段{block.type === "code" ? "及其示例用例" : ""}
                </button>}
                {fields(block).map(([field, text]) => (
                  <label key={field}>
                    {labels[field] || field} · {text.origin}
                    <textarea
                      aria-label={`${index + 1}-${field}`}
                      rows={block.type === "explanation" ? 12 : 5}
                      placeholder={block.type === "explanation" ? "直接编写讲义，支持 Markdown 标题、列表和强调。" : undefined}
                      disabled={readonly}
                      value={text.text}
                      onChange={(e) => editText(index, field, e.target.value)}
                    />
                  </label>
                ))}
                {block.type === "check" && (
                  <label>
                    教师参考答案（学生预览剥离）
                    <textarea
                      aria-label={`${index + 1}-teacher_notes`}
                      value={block.teacher_notes}
                      disabled={readonly}
                      onChange={(e) =>
                        setDraft((old) => {
                          if (!old) return old;
                          const next = copy(old);
                          const b = next.content.blocks[index];
                          if (b.type === "check")
                            b.teacher_notes = e.target.value;
                          return next;
                        })
                      }
                    />
                  </label>
                )}
                {block.type === "code" &&
                  shown.example_tests
                    .filter((t) => t.block_id === block.id)
                    .map((test) => (
                      <div key={test.block_id}>
                        <label>
                          示例stdin
                          <textarea
                            aria-label={`${index + 1}-stdin`}
                            value={test.stdin}
                            disabled={readonly}
                            onChange={(e) =>
                              setDraft((old) => {
                                if (!old) return old;
                                const next = copy(old);
                                next.example_tests.find(
                                  (t) => t.block_id === block.id,
                                )!.stdin = e.target.value;
                                return next;
                              })
                            }
                          />
                        </label>
                        <label>
                          预期输出（需教师核对）
                          <textarea
                            aria-label={`${index + 1}-expected_output`}
                            value={test.expected_output}
                            disabled={readonly}
                            onChange={(e) =>
                              setDraft((old) => {
                                if (!old) return old;
                                const next = copy(old);
                                next.example_tests.find(
                                  (t) => t.block_id === block.id,
                                )!.expected_output = e.target.value;
                                return next;
                              })
                            }
                          />
                        </label>
                      </div>
                    ))}
              </details>
            ))}
            {!readonly && <button type="button" className="secondary"
              disabled={shown.content.blocks.length >= 18} onClick={addLecture}>
              添加自由讲义段落
            </button>}
            <details>
              <summary>知识覆盖映射与原文引用</summary>
              <p className="fine">
                每个知识点均映射到真实讲解块；这不是语义完整率的自动证明。
              </p>
              {Object.entries(shown.coverage).map(([k, refs]) => (
                <p className="fine" key={k}>
                  {k} → {refs.join("、")}
                </p>
              ))}
              {shown.content.citations.map((c) => (
                <blockquote key={c.id}>
                  {c.source.locator} · {c.source.quote}
                  <small>
                    文档 {c.source.reference_id} · 块{c.source.chunk_id}
                  </small>
                </blockquote>
              ))}
            </details>
          </>
        ) : (
          <Empty>
            本节尚无成功提案，请选择生成或查看后台失败原因后单节重试。
          </Empty>
        )}
      </Panel>
      {preview && (
        <Panel title="学生视角预览 · 未发布">
          <p className="fine">
            服务器安全投影已剥离教师参考答案和生成上下文。此处预览不会使学生账号获得未发布课程。
          </p>
          <LessonContentPreview {...preview} catalog={[]} variant="server" />
        </Panel>
      )}
      <details>
        <summary>本节全部调用记录</summary>
        {item.generations.map((g) => (
          <p className="fine" key={g.id}>
            {g.id.slice(0, 8)} · {bodyStatus[g.status]} · Token{" "}
            {g.input_tokens ?? "未知"}/{g.output_tokens ?? "未知"} · 估算/预留 ¥
            {(g.estimate_cny ?? g.reserved_cny).toFixed(6)} · {g.error_code}
            {g.status === "failed" && g.has_saved_response && (
              <button
                className="text-link"
                disabled={busy || changed || row.status === "reviewed"}
                onClick={() => recover.mutate(g.id)}
              >
                复核保存响应（不重调模型）
              </button>
            )}
          </p>
        ))}
      </details>
    </>
  );
}
