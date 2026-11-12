import { useState } from "react";
import { teacherHref } from "../../app/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, downloadBlob, post, put } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import type { CourseDocument } from "../../types";
import {
  bookStatus,
  bookError,
  type BookAnalysis,
  type BookBatch,
  type BookCall,
  type BookNode,
  type BookPage,
  type BookRelation,
  type BookSource,
} from "./bookAnalysisTypes";
import "./bookAnalysis.css";

const percent = (n: number) => `${(n * 100).toFixed(1)}%`;
const money = (n: number) => `¥${n.toFixed(4)}`;
const kinds: Record<string, string> = {
  Chapter: "章",
  Section: "节",
  KnowledgePoint: "知识点",
};

function Sources({
  sources,
  onOpen,
}: {
  sources: BookSource[];
  onOpen: (id: string) => void;
}) {
  return (
    <details className="book-sources">
      <summary>{sources.length} 条原文证据</summary>
      {sources.map((s, i) => (
        <div key={`${s.chunk_id}:${i}`}>
          <p>
            {s.filename} · {s.locator}
            {s.page ? ` · 第${s.page}页` : ""}
          </p>
          <blockquote>{s.quote}</blockquote>
          {s.citation_adjustment && (
            <small>
              已按本批原件精确回定位，模型原始引文与定位保留在调用检查点。
            </small>
          )}
          <small>
            块 {s.chunk_id} · 原件版本 {s.revision.slice(0, 12)}
          </small>
          <button className="text-link" onClick={() => onOpen(s.chunk_id)}>
            预览原文
          </button>
        </div>
      ))}
    </details>
  );
}

export default function BookAnalysisWorkspace({
  course,
  documents,
  initialId = "",
  onSelect,
}: {
  course: string;
  documents: CourseDocument[];
  initialId?: string;
  onSelect: (id: string) => void;
}) {
  const cache = useQueryClient();
  const [selectedDocs, selectDocs] = useState<string[]>(documents.length === 1 && documents[0].chunk_count > 0 ? [documents[0].id] : []),
    [selectedId, selectId] = useState(initialId);
  const [model, setModel] = useState(""),
    [inputRate, setInputRate] = useState(3),
    [outputRate, setOutputRate] = useState(12);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [offset, setOffset] = useState(0),
    [search, setSearch] = useState("");
  const [tab, setTab] = useState<"nodes" | "relations" | "batches" | "calls">(
    "batches",
  );
  const [editing, setEditing] = useState<BookNode | null>(null),
    [draftName, setDraftName] = useState(""),
    [draftDescription, setDraftDescription] = useState("");
  const [draftParent, setDraftParent] = useState(""),
    [draftStatus, setDraftStatus] = useState("approved"),
    [note, setNote] = useState("");
  const [mergeId, setMergeId] = useState(""),
    [mergeSearch, setMergeSearch] = useState(""),
    [reviewNote, setReviewNote] = useState(""),
    [acknowledge, setAcknowledge] = useState(false);
  const [previewId, setPreviewId] = useState(""),
    [unknownAck, setUnknownAck] = useState(false);
  const [currentPromptAck, setCurrentPromptAck] = useState(false);
  const jobs = useQuery({
    queryKey: ["book-jobs", course],
    queryFn: () =>
      api<BookAnalysis[]>(`/teacher/courses/${course}/book-analyses`),
    retry: false,
  });
  const id = selectedId || jobs.data?.[0]?.id || "";
  const jobQuery = useQuery({
    queryKey: ["book-analysis", course, id],
    enabled: !!id,
    retry: false,
    queryFn: async () => {
      const job = await api<BookAnalysis>(`/teacher/book-analyses/${id}`);
      if (job.course_id !== course) throw new Error("工作区不属于当前课程");
      return job;
    },
    refetchInterval: (q) =>
      q.state.data &&
      (["queued", "running"].includes(q.state.data.status) ||
        (q.state.data.batch_counts.running || 0) > 0)
        ? 1500
        : false,
  });
  const job = jobQuery.error ? undefined : jobQuery.data;
  const page = useQuery({
    queryKey: ["book-items", id, tab, offset, search, job?.revision],
    enabled: !!job,
    retry: false,
    queryFn: () =>
      api<BookPage<BookNode | BookRelation | BookBatch | BookCall>>(
        `/teacher/book-analyses/${id}/items/${tab}?offset=${offset}&limit=25&q=${encodeURIComponent(search)}`,
      ),
  });
  const parents = useQuery({
    queryKey: ["book-parents", id, job?.revision],
    enabled: !!job && !!editing,
    retry: false,
    queryFn: async () => {
      const result: BookNode[] = [];
      for (const kind of ["Chapter", "Section"]) {
        let start = 0,
          total = 1;
        while (start < total) {
          const p = await api<BookPage<BookNode>>(
            `/teacher/book-analyses/${id}/items/nodes?node_kind=${kind}&offset=${start}&limit=200`,
          );
          result.push(...p.items);
          total = p.total;
          start += p.limit;
        }
      }
      return result.filter((n) => !["merged", "rejected"].includes(n.status));
    },
  });
  const preview = useQuery({
    queryKey: ["book-source", id, previewId],
    enabled: !!job && !!previewId,
    retry: false,
    queryFn: () =>
      api<{
        filename: string;
        locator: string;
        content: string;
        chunk_id: string;
      }>(`/teacher/book-analyses/${id}/chunks/${previewId}`),
  });
  const mergeTargets = useQuery({
    queryKey: [
      "book-merge-targets",
      id,
      editing?.id,
      mergeSearch,
      job?.revision,
    ],
    enabled: !!job && !!editing && !!mergeSearch.trim(),
    retry: false,
    queryFn: () =>
      api<BookPage<BookNode>>(
        `/teacher/book-analyses/${id}/items/nodes?node_kind=${editing!.kind}&q=${encodeURIComponent(mergeSearch)}&limit=25`,
      ),
  });
  const updated = (next: BookAnalysis) => {
    cache.setQueryData(["book-analysis", course, next.id], next);
    cache.invalidateQueries({ queryKey: ["book-jobs", course] });
  };
  const choose = (next: string) => {
    selectId(next);
    onSelect(next);
    setOffset(0);
    setEditing(null);
    setPreviewId("");
    setSearch("");
  };
  const create = useMutation({
    retry: false,
    mutationFn: () =>
      post<BookAnalysis>(`/teacher/courses/${course}/book-analyses`, {
        request_id: requestId,
        document_ids: selectedDocs,
        model: model.trim() || null,
        budget_cny: 3,
        pricing: {
          input_per_million_cny: inputRate,
          output_per_million_cny: outputRate,
          note: "教师确认的保守预算费率；按Token计算估算，非提供商实际账单",
        },
      }),
    onSuccess: (next) => {
      updated(next);
      choose(next.id);
      setRequestId(crypto.randomUUID());
    },
  });
  const action = useMutation({
    retry: false,
    mutationFn: ({
      path,
      body,
      method = "post",
    }: {
      path: string;
      body?: object;
      method?: "post" | "put";
    }) =>
      (method === "put" ? put : post)<BookAnalysis>(
        `/teacher/book-analyses/${id}/${path}`,
        { revision: job!.revision, ...body },
      ),
    onSuccess: (next) => {
      updated(next);
      setEditing(null);
      setNote("");
      setAcknowledge(false);
    },
  });
  const exportInput = useMutation({
    retry: false,
    mutationFn: async () => {
      const data = await api<unknown>(
        `/teacher/book-analyses/${id}/planning-input`,
      );
      downloadBlob(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
        `course-knowledge-${id}.json`,
      );
    },
  });
  const busy = action.isPending,
    canReview = job?.status === "awaiting_review";
  const allErrors =
    create.error ||
    jobs.error ||
    jobQuery.error ||
    action.error ||
    exportInput.error;
  return (
    <div className="book-workspace">
      <Panel title="全文分析 · 课程知识工作区">
        {job?.status === "reviewed" && <a className="primary" href={teacherHref("curriculum", { courseId: course }, new URLSearchParams({ tool: "draft", analysis: id }))}>下一步：编排课程内容 →</a>}
        <p className="muted">
          选择完整教材，后台逐块分析并汇总为同一个知识体系。先审核知识，再准备课程规划。
        </p>
        <details open={!job}>
          <summary>选择资料并建立全文任务</summary>
          {!documents.length && (
            <Empty>
              请先上传教材。全文分析使用已解析文本，无需先生成Embedding。
            </Empty>
          )}
          <div className="book-documents">
            {documents.map((d) => (
              <label key={d.id}>
                <input
                  type="checkbox"
                  checked={selectedDocs.includes(d.id)}
                  onChange={(e) => {
                    selectDocs((ids) =>
                      e.target.checked
                        ? [...ids, d.id]
                        : ids.filter((x) => x !== d.id),
                    );
                    setRequestId(crypto.randomUUID());
                  }}
                />
                <span>
                  {d.filename}
                  <small>
                    {d.chunk_count} 个分块 ·{" "}
                    {d.published ? "已发布资料" : "教师私有资料"}
                  </small>
                </span>
              </label>
            ))}
          </div>
          <details><summary>高级选项 · 模型与估算费率</summary><div className="book-options">
            <label>
              任务模型（留空使用当前配置）
              <input
                value={model}
                onChange={(e) => {
                  setModel(e.target.value);
                  setRequestId(crypto.randomUUID());
                }}
                placeholder="如 deepseek-flash"
              />
            </label>
            <label>
              输入费率（元/百万Token）
              <input
                type="number"
                min="0.001"
                step="0.1"
                value={inputRate}
                onChange={(e) => {
                  setInputRate(Number(e.target.value));
                  setRequestId(crypto.randomUUID());
                }}
              />
            </label>
            <label>
              输出费率（元/百万Token）
              <input
                type="number"
                min="0.001"
                step="0.1"
                value={outputRate}
                onChange={(e) => {
                  setOutputRate(Number(e.target.value));
                  setRequestId(crypto.randomUUID());
                }}
              />
            </label>
          </div></details>
          <p className="fine">
            已选 {selectedDocs.length} 份 ·{" "}
            {documents
              .filter((d) => selectedDocs.includes(d.id))
              .reduce((n, d) => n + d.chunk_count, 0)}{" "}
            块。每次请求自动满足8块/8000字符限制，整份任务逐批完成。预算上限
            ¥3，费用按所填费率估算；请先核对模型价格。超预算暂停。
          </p>
          <button
            className="primary"
            disabled={
              !selectedDocs.length ||
              create.isPending ||
              inputRate <= 0 ||
              outputRate <= 0
            }
            onClick={() => create.mutate()}
          >
            {create.isPending ? "正在建立任务…" : "开始全文分析"}
          </button>
          {create.error && (
            <p className="notice">
              若网络结果未知，请先重新读取任务列表核对。保持本次请求标识可安全回读同一任务。
            </p>
          )}
        </details>
        <div className="book-job-choice">
          <label>
            分析工作区
            <select
              value={id}
              onChange={(e) => choose(e.target.value)}
              aria-label="选择全文工作区"
            >
              <option value="">请选择</option>
              {jobs.data?.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.documents.map((d) => d.filename).join("、")} ·{" "}
                  {bookStatus(j.id === job?.id ? job.status : j.status)} ·{" "}
                  {j.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <button
            className="secondary"
            onClick={() => {
              jobs.refetch();
              jobQuery.refetch();
            }}
          >
            刷新任务状态
          </button>
        </div>
        {allErrors && <ErrorBox error={allErrors} />}
        {jobQuery.isLoading && <Loading />}
      </Panel>
      {job && (
        <>
          <section className="book-progress" aria-label="全文分析进度">
            <div className="book-progress-title">
              <div>
                <Badge tone={job.status === "reviewed" ? "mint" : "neutral"}>
                  {bookStatus(job.status)}
                </Badge>
                <h3>{job.documents.map((d) => d.filename).join("、")}</h3>
              </div>
              <div className="book-actions">
                {["queued", "running", "needs_retry"].includes(job.status) && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => action.mutate({ path: "pause" })}
                  >
                    暂停分析
                  </button>
                )}
                {job.status === "paused" && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => action.mutate({ path: "resume" })}
                  >
                    继续分析
                  </button>
                )}
              </div>
            </div>
            <progress
              max={job.total_chunks || 1}
              value={job.processed_chunks}
              aria-label="已分析分块"
            />
            <p>
              <strong>
                {job.processed_chunks} / {job.total_chunks}
              </strong>{" "}
              块已分析 · 待处理 {job.remaining_chunks} 块 · 分析覆盖{" "}
              {percent(job.coverage)} · 批次 {job.batch_counts.succeeded || 0} /{" "}
              {job.total_batches}
            </p>
            <div className="book-summary-line">
              <span>{job.document_count} 份教材</span>
              <span>
                {job.node_counts.Chapter || 0} 个章主题 ·{" "}
                {job.node_counts.Section || 0} 个节主题 ·{" "}
                {job.node_counts.KnowledgePoint || 0} 知识点
              </span>
              <span>{job.relation_count} 条关系</span>
              <span>
                自动归并 {job.auto_merged_nodes} 项 · 跨批复用{" "}
                {job.reused_known_nodes || 0} 项 · 教师合并{" "}
                {job.manual_merged_nodes} 项
              </span>
            </div>
            <p className="fine">
              有原文证据引用的分块 {job.evidence_chunks} / {job.total_chunks}（
              {percent(job.evidence_coverage)}
              ）。分析覆盖不等于每块都产生知识；封面、版权等无知识片段的原因保留在批次台账。
            </p>
            {job.pause_reason && <p className="notice">{job.pause_reason}</p>}
            {job.documents.flatMap((d) =>
              d.warnings.map((w, i) => (
                <p className="notice" key={`${d.id}:${i}`}>
                  {d.filename}：{w}
                </p>
              )),
            )}
            <div className="book-usage">
              <span>
                {job.model} · {job.call_count} 次调用
              </span>
              <span>
                输入 {job.input_tokens} / 输出 {job.output_tokens} Token
              </span>
              <span>
                初始预算估算 {money(job.initial_estimate_cny)} · 已消耗/预留{" "}
                {money(job.charged_estimate_cny)} / ¥{job.budget_cny.toFixed(2)}
              </span>
            </div>
            <p className="fine">
              {job.pricing.note}。
              {job.unknown_usage_calls
                ? `${job.unknown_usage_calls} 次调用的用量尚不完整，按保守预留计入预算。`
                : "用量来自提供商返回，金额按任务费率估算。"}
              输入费率 {job.pricing.input_per_million_cny}、输出费率{" "}
              {job.pricing.output_per_million_cny} 元/百万Token。
            </p>
          </section>
          <Panel title="分析台账与知识审核">
            <nav className="tabs" aria-label="全文工作区内容">
              {(
                [
                  ["batches", "分批进度"],
                  ["nodes", "章节与知识"],
                  ["relations", "先修与关系"],
                  ["calls", "API用量"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  className={tab === key ? "active" : ""}
                  onClick={() => {
                    setTab(key);
                    setOffset(0);
                    setSearch("");
                  }}
                >
                  {label}
                </button>
              ))}
            </nav>
            {tab === "nodes" && (
              <label className="book-search">
                查找知识或章节
                <input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setOffset(0);
                  }}
                />
              </label>
            )}
            {page.error && <ErrorBox error={page.error} />}
            {page.isLoading && <Loading />}
            {tab === "batches" && (
              <>
                <label className="book-ack">
                  <input
                    type="checkbox"
                    checked={unknownAck}
                    onChange={(e) => setUnknownAck(e.target.checked)}
                  />
                  重试结果未知的调用时，我已知原调用可能计费，重试仍受剩余预算限制
                </label>
                <label className="book-ack">
                  <input
                    type="checkbox"
                    checked={currentPromptAck}
                    onChange={(e) => setCurrentPromptAck(e.target.checked)}
                  />
                  使用当前分析指令重试后续批次，保留旧调用与结果记录
                </label>
                <div className="book-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>批次 / 原文</th>
                        <th>状态</th>
                        <th>处理记录</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(page.data?.items as BookBatch[] | undefined)?.map(
                        (b) => (
                          <tr key={b.id}>
                            <td>
                              第 {b.position + 1} 批 · {b.chunk_ids.length} 块
                              <details>
                                <summary>查看分块</summary>
                                {b.chunk_ids.map((c) => (
                                  <button
                                    className="text-link"
                                    key={c}
                                    onClick={() => setPreviewId(c)}
                                  >
                                    {c.slice(0, 12)}
                                  </button>
                                ))}
                              </details>
                            </td>
                            <td>{bookStatus(b.status)}</td>
                            <td>
                              {b.attempts} 次尝试{" "}
                              {b.error_code && (
                                <p role="status">{bookError(b.error_code)}</p>
                              )}
                              {b.result && (
                                <details>
                                  <summary>逐块覆盖与提示</summary>
                                  {b.result.coverage.map((c) => (
                                    <p key={c.chunk_id}>
                                      {c.chunk_id.slice(0, 8)} ·{" "}
                                      {c.status === "extracted"
                                        ? "已抽取"
                                        : "无独立引文候选"}
                                      ：{c.reason}
                                    </p>
                                  ))}
                                  {b.result.warnings.map((w, i) => (
                                    <p key={i}>{w}</p>
                                  ))}
                                </details>
                              )}
                            </td>
                            <td>
                              {["failed", "uncertain"].includes(b.status) && (
                                <button
                                  className="secondary"
                                  disabled={
                                    busy ||
                                    (b.status === "uncertain" && !unknownAck)
                                  }
                                  onClick={() =>
                                    action.mutate({
                                      path: `batches/${b.id}/retry`,
                                      body: {
                                        acknowledge_uncertain: unknownAck,
                                        ...(currentPromptAck
                                          ? { use_current_prompt: true }
                                          : {}),
                                      },
                                    })
                                  }
                                >
                                  重试此批
                                </button>
                              )}
                            </td>
                          </tr>
                        ),
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {tab === "nodes" && (
              <div className="book-node-list">
                {(page.data?.items as BookNode[] | undefined)?.map((n) => (
                  <article key={n.id}>
                    <div className="book-node-heading">
                      <span>
                        <Badge>{kinds[n.kind]}</Badge> <strong>{n.name}</strong>{" "}
                        <small>{bookStatus(n.status)}</small>
                      </span>
                      <button
                        className="text-link"
                        disabled={!canReview || busy || n.status === "merged"}
                        onClick={() => {
                          setEditing(n);
                          setDraftName(n.name);
                          setDraftDescription(n.description);
                          setDraftParent(n.parent_id || "");
                          setDraftStatus(
                            n.status === "rejected" ? "rejected" : "approved",
                          );
                          setMergeId("");
                          setNote(n.teacher_note);
                        }}
                      >
                        审核与修改
                      </button>
                    </div>
                    <p>{n.description}</p>
                    <p className="fine">
                      {n.kind !== "Chapter" &&
                        `章节归属：${n.parent_name || "待教师指定"} · `}
                      候选标识 {n.id}
                    </p>
                    {!!n.base_matches.length && (
                      <p className="fine">
                        与既有课程 {n.base_matches.length}{" "}
                        项同名；不会自动覆盖原课程内容。
                      </p>
                    )}
                    <Sources sources={n.sources} onOpen={setPreviewId} />
                  </article>
                ))}
              </div>
            )}
            {tab === "relations" && (
              <div className="book-node-list">
                {(page.data?.items as BookRelation[] | undefined)?.map((e) => (
                  <article key={e.id}>
                    <strong>
                      {e.kind === "PREREQUISITE_OF" ? "必要先修" : "相关知识"}
                    </strong>{" "}
                    <small>{bookStatus(e.status)}</small>
                    <p>
                      {e.source_name || e.source_id} →{" "}
                      {e.target_name || e.target_id}
                    </p>
                    <p>{e.reason}</p>
                    <Sources sources={e.sources} onOpen={setPreviewId} />
                    {canReview && e.status !== "merged" && (
                      <div className="book-actions">
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() =>
                            action.mutate({
                              path: `relations/${e.id}`,
                              method: "put",
                              body: { status: "approved", reason: e.reason },
                            })
                          }
                        >
                          保留关系
                        </button>
                        <button
                          className="text-link"
                          disabled={busy}
                          onClick={() =>
                            action.mutate({
                              path: `relations/${e.id}`,
                              method: "put",
                              body: {
                                status: "rejected",
                                reason: `教师审核舍弃：${e.reason}`,
                              },
                            })
                          }
                        >
                          舍弃关系
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
            {tab === "calls" && (
              <div className="book-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>模型 / 尝试</th>
                      <th>状态</th>
                      <th>输入 / 输出Token</th>
                      <th>费用估算</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(page.data?.items as BookCall[] | undefined)?.map((c) => (
                      <tr key={c.id}>
                        <td>
                          {c.model} · 第{c.attempt}次
                        </td>
                        <td>{bookStatus(c.status)}</td>
                        <td>
                          {c.input_tokens ?? "未知"} /{" "}
                          {c.output_tokens ?? "未知"}
                        </td>
                        <td>
                          {money(c.estimated_cny ?? c.reserved_cny)}{" "}
                          {c.usage_status !== "reported" && "（预留）"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {page.data && !page.data.items.length && (
              <Empty>当前没有记录。后台分析完成后可在这里核对候选。</Empty>
            )}
            {page.data && (
              <div className="book-pagination">
                <span>
                  第 {page.data.total ? offset + 1 : 0}–
                  {Math.min(offset + 25, page.data.total)} 项 / 共{" "}
                  {page.data.total} 项
                </span>
                <button
                  className="secondary"
                  disabled={offset === 0}
                  onClick={() => setOffset((n) => Math.max(0, n - 25))}
                >
                  上一页
                </button>
                <button
                  className="secondary"
                  disabled={offset + 25 >= page.data.total}
                  onClick={() => setOffset((n) => n + 25)}
                >
                  下一页
                </button>
              </div>
            )}
          </Panel>
          {editing && (
            <Panel title={`审核候选：${editing.name}`}>
              <div className="book-edit">
                <label>
                  名称
                  <input
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                  />
                </label>
                <label>
                  知识说明
                  <textarea
                    value={draftDescription}
                    onChange={(e) => setDraftDescription(e.target.value)}
                  />
                </label>
                <label>
                  章节归属
                  <select
                    value={draftParent}
                    disabled={editing.kind === "Chapter"}
                    onChange={(e) => setDraftParent(e.target.value)}
                  >
                    <option value="">未指定</option>
                    {parents.data
                      ?.filter(
                        (p) =>
                          p.id !== editing.id &&
                          (editing.kind !== "Section" || p.kind === "Chapter"),
                      )
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {kinds[p.kind]} · {p.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  处置
                  <select
                    value={draftStatus}
                    onChange={(e) => setDraftStatus(e.target.value)}
                  >
                    <option value="approved">保留</option>
                    <option value="rejected">舍弃</option>
                    <option value="pending">暂待核对</option>
                  </select>
                </label>
                <label>
                  审核说明
                  <textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="写下修改或处置理由"
                  />
                </label>
                <div className="book-actions">
                  <button
                    className="primary"
                    disabled={busy || !note.trim() || !draftName.trim()}
                    onClick={() =>
                      action.mutate({
                        path: `nodes/${editing.id}`,
                        method: "put",
                        body: {
                          name: draftName,
                          description: draftDescription,
                          parent_id: draftParent || null,
                          status: draftStatus,
                          teacher_note: note,
                        },
                      })
                    }
                  >
                    保存候选审核
                  </button>
                  <button
                    className="secondary"
                    onClick={() => setEditing(null)}
                  >
                    关闭编辑
                  </button>
                </div>
                <details>
                  <summary>与其他同类候选合并</summary>
                  <p className="fine">
                    合并保留目标的教师文本与状态，追加原文证据并重映射关系。
                  </p>
                  <p>当前候选标识：{editing.id}</p>
                  <label>
                    查找同类合并目标
                    <input
                      value={mergeSearch}
                      onChange={(e) => {
                        setMergeSearch(e.target.value);
                        setMergeId("");
                      }}
                    />
                  </label>
                  <label>
                    选择合并目标
                    <select
                      value={mergeId}
                      onChange={(e) => setMergeId(e.target.value)}
                    >
                      <option value="">请选择</option>
                      {mergeTargets.data?.items
                        .filter(
                          (n) =>
                            n.id !== editing.id &&
                            !["merged", "rejected"].includes(n.status),
                        )
                        .map((n) => (
                          <option value={n.id} key={n.id}>
                            {n.name} · {n.parent_name || kinds[n.kind]}
                          </option>
                        ))}
                    </select>
                  </label>
                  {mergeTargets.data && mergeTargets.data.total > 25 && (
                    <p className="fine">匹配项超过25项，请缩小名称查询范围。</p>
                  )}
                  {mergeTargets.error && (
                    <ErrorBox error={mergeTargets.error} />
                  )}
                  <button
                    className="secondary"
                    disabled={busy || !mergeId || !note.trim()}
                    onClick={() =>
                      action.mutate({
                        path: `nodes/${editing.id}/merge`,
                        body: { target_id: mergeId, reason: note },
                      })
                    }
                  >
                    确认合并此候选
                  </button>
                </details>
              </div>
            </Panel>
          )}
          {previewId && (
            <Panel title="教材原文预览">
              <button className="secondary" onClick={() => setPreviewId("")}>
                关闭原文预览
              </button>
              {preview.error && <ErrorBox error={preview.error} />}
              {preview.isLoading && <Loading />}
              {preview.data && (
                <>
                  <p>
                    {preview.data.filename} · {preview.data.locator}
                  </p>
                  <small>块标识 {preview.data.chunk_id}</small>
                  <pre className="book-original">{preview.data.content}</pre>
                </>
              )}
            </Panel>
          )}
          <Panel title="知识审核 → 课程规划准备">
            {job.status === "reviewed" ? (
              <>
                <p className="notice">
                  知识审核完成。接下来可用已审核知识生成课程目录，确认目录后再编写正文；不会自动发布。
                </p>
                <p>{job.review_note}</p>
                <button
                  className="primary"
                  disabled={exportInput.isPending}
                  onClick={() => exportInput.mutate()}
                >
                  导出已审核课程知识体系
                </button>
              </>
            ) : (
              <>
                <p className="fine">
                  所有批次完成后，核对章节归属、知识点与带依据的关系。确认后冻结本工作区，供下一阶段课程规划使用。既有发布课程保持原有版本。
                </p>
                <label>
                  整体验证说明
                  <textarea
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="说明教材覆盖、重复项处置与先修审核结果"
                  />
                </label>
                <label className="book-ack">
                  <input
                    type="checkbox"
                    checked={acknowledge}
                    onChange={(e) => setAcknowledge(e.target.checked)}
                  />
                  我已核对全部候选与原文，确认保留尚未逐项处置的候选；已舍弃与合并的决定保留
                </label>
                <button
                  className="primary"
                  disabled={
                    !canReview || busy || !acknowledge || !reviewNote.trim()
                  }
                  onClick={() =>
                    action.mutate({
                      path: "review",
                      body: { approve_pending: true, reason: reviewNote },
                    })
                  }
                >
                  审核通过知识体系
                </button>
              </>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
