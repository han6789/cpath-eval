import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put, downloadBlob } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import type { BookAnalysis, BookNode } from "./bookAnalysisTypes";
import {
  planStatus,
  type CourseOutline,
  type CoursePlan,
  type PlanSection,
} from "./coursePlanTypes";
import "./coursePlanning.css";
import { teacherHref } from "../../app/navigation";
import { clearAuthoringDraft, readAuthoringDraft, storeAuthoringDraft, useAuthoringLeaveProtection } from "./authoringDrafts";

const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const newId = () => "plan-" + crypto.randomUUID();
const lines = (value: string) => value.split("\n");
const clean = (outline: CourseOutline) => {
  const next = copy(outline);
  next.objectives = next.objectives.filter((x) => x.trim());
  next.chapters.forEach((c) =>
    c.sections.forEach((s) => {
      s.objectives = s.objectives.filter((x) => x.trim());
    }),
  );
  return next;
};
function reorder<T>(items: T[], i: number, delta: number) {
  const target = i + delta;
  if (target >= 0 && target < items.length)
    [items[i], items[target]] = [items[target], items[i]];
}

export default function CoursePlanningWorkspace({
  course,
}: {
  course: string;
}) {
  const [params, setParams] = useSearchParams();
  const cache = useQueryClient();
  const [analysis, setAnalysis] = useState(params.get("analysis") || "");
  const [model, setModel] = useState("");
  const [requestId, setRequestId] = useState(crypto.randomUUID());
  const [dirty, setDirty] = useState(false);
  useAuthoringLeaveProtection(dirty);
  const [uncertain, setUncertain] = useState(false);
  const id = params.get("plan") || "";
  const jobs = useQuery({
    queryKey: ["planning-knowledge", course],
    queryFn: () =>
      api<BookAnalysis[]>(`/teacher/courses/${course}/book-analyses?limit=100`),
  });
  const reviewed = jobs.data?.filter((j) => j.status === "reviewed") || [];
  const analysisId = analysis || reviewed[0]?.id || "";
  const history = useQuery({
    queryKey: ["course-plans", course],
    queryFn: () =>
      api<{ id: string; title: string; status: string; analysis_id: string }[]>(
        `/teacher/courses/${course}/course-plans`,
      ),
    refetchInterval: q => q.state.data?.some(p => ["queued", "running"].includes(p.status)) ? 3000 : false,
  });
  const select = (value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set("plan", value);
    else next.delete("plan");
    setParams(next);
  };
  const job = useQuery({
    queryKey: ["course-plan", id],
    enabled: !!id,
    queryFn: () => api<CoursePlan>(`/teacher/course-plans/${id}`),
    refetchInterval: (q) =>
      ["queued", "running"].includes(q.state.data?.status || "") ? 1200 : false,
  });
  const row = job.data;
  const generating = ["queued", "running"].includes(row?.status || "");
  const generate = useMutation({
    retry: false,
    mutationFn: () =>
      post<CoursePlan>(
        `/teacher/book-analyses/${row?.analysis_id || analysisId}/course-plans`,
        {
          request_id: requestId,
          ...(model.trim() || row?.model
            ? { model: model.trim() || row?.model }
            : {}),
          ...(row
            ? { parent_plan_id: row.id, parent_revision: row.revision }
            : {}),
          acknowledge_uncertain: uncertain,
        },
      ),
    onSuccess: (next) => {
      cache.setQueryData(["course-plan", next.id], next);
      select(next.id);
      setRequestId(crypto.randomUUID());
      setDirty(false);
      cache.invalidateQueries({ queryKey: ["course-plans", course] });
    },
  });
  return (
    <div className="course-planning">
      <Panel title="AI 自动课程规划">
        <p className="muted">
          直接使用已审核知识体系，组织教学章、节和学习目标。生成新提案始终保留原目录和教师修改。
        </p>
        <div className="plan-start">
          <label>
            审核知识工作区
            <select
              aria-label="审核知识工作区"
              value={row?.analysis_id || analysisId}
              disabled={!!row || dirty || generate.isPending}
              onChange={(e) => setAnalysis(e.target.value)}
            >
              {!reviewed.length && (
                <option value="">尚无审核通过的知识工作区</option>
              )}
              {reviewed.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.documents.map((d) => d.filename).join("、")} ·{" "}
                  {j.node_counts.KnowledgePoint || 0}个知识点 /{" "}
                  {j.relation_count}条关系
                </option>
              ))}
            </select>
          </label>
          <details><summary>高级选项 · 生成模型</summary><label>
            任务模型（留空沿用配置）
            <input
              aria-label="规划模型"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              disabled={generate.isPending}
              placeholder="如 deepseek-flash"
            />
          </label></details>
          <button
            disabled={
              (!analysisId && !row) || dirty || generating || generate.isPending
            }
            onClick={() => generate.mutate()}
          >
            {generate.isPending
              ? "正在创建任务…"
              : row
                ? "重新生成独立提案"
                : "生成课程目录"}
          </button>
        </div>
        <p className="fine">
          同一知识工作区的规划调用累计预算
          ¥3；输入¥3/百万Token、输出¥12/百万Token为保守估算费率，并非提供商账单。模型参数随任务固定。单节最多10个知识点以兼容现有正文接口；不固定章数或节数。
        </p>
        <label className="plan-check">
          <input
            type="checkbox"
            checked={uncertain}
            onChange={(e) => setUncertain(e.target.checked)}
          />
          如已有未知结果调用，我已核对账本并确认新提案可能重复计费
        </label>
        <div className="plan-history">
          <label>
            已保存提案
            <select
              aria-label="已保存提案"
              value={id}
              disabled={dirty || generate.isPending}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">选择或创建新提案</option>
              {history.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ·{" "}
                  {planStatus[p.id === row?.id ? row.status : p.status] ||
                    p.status}{" "}
                  · {p.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <button
            className="secondary"
            disabled={dirty}
            onClick={() => {
              history.refetch();
              job.refetch();
            }}
          >
            核对服务器状态
          </button>
        </div>
        {!reviewed.length && !jobs.isLoading && (
          <Empty>
            请先完成全文分析和教师知识审核。无需重新上传教材或抽取知识。
          </Empty>
        )}
        {(jobs.error || history.error || job.error || generate.error) && (
          <ErrorBox
            error={jobs.error || history.error || job.error || generate.error}
          />
        )}
      </Panel>
      {job.isLoading && id && <Loading />}
      {row && (
        <>
          <div className="plan-summary">
            <Badge>{planStatus[row.status]}</Badge>
            <span>模型 {row.model}</span>
            <span>教师保存 {row.teacher_edits} 次</span>
            <span>
              累计 {row.usage.call_count} 次请求 · 估算及预留 ¥
              {row.usage.cumulative_estimate_cny.toFixed(6)}
            </span>
          </div>
          {generating && (
            <Panel title="后台生成中">
              <p>
                正在根据全部审核知识组织目录。任务已持久化，可以刷新页面查看进度。
              </p>
            </Panel>
          )}
          {row.error_code && (
            <Panel title="生成未完成">
              <p role="alert">
                {row.error_code}
                。原提案和费用记录已保留；核对来源、模型及预算后可创建独立提案。
              </p>
            </Panel>
          )}
          {row.outline && (
            <PlanEditor
              key={row.id}
              row={row}
              onDirty={setDirty}
              onUpdated={(next) => {
                cache.setQueryData(["course-plan", next.id], next);
                cache.invalidateQueries({ queryKey: ["course-plans", course] });
              }}
            />
          )}
          <details className="plan-ledger">
            <summary>真实调用用量与费用记录（{row.usage.call_count}）</summary>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>提案</th>
                    <th>状态</th>
                    <th>输入 / 输出Token</th>
                    <th>估算 / 预留</th>
                  </tr>
                </thead>
                <tbody>
                  {row.usage.calls.map((c) => (
                    <tr key={c.plan_id}>
                      <td>
                        {c.plan_id.slice(0, 8)} · {c.model}
                      </td>
                      <td>
                        {c.status} {c.error_code}
                      </td>
                      <td>
                        {c.input_tokens ?? "未知"} / {c.output_tokens ?? "未知"}
                      </td>
                      <td>
                        ¥{(c.estimate_cny ?? c.reserved_cny).toFixed(6)}{" "}
                        {c.usage_status !== "reported" && "（未知用量预留）"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}

export function PlanEditor({
  row,
  onDirty,
  onUpdated,
  wholeCourse = false,
}: {
  row: CoursePlan;
  onDirty: (dirty: boolean) => void;
  onUpdated: (row: CoursePlan) => void;
  wholeCourse?: boolean;
}) {
  const [draft, setDraft] = useState(copy(row.outline!));
  const [revision, setRevision] = useState(row.revision);
  const [saved, setSaved] = useState(JSON.stringify(row.outline));
  const draftKey = `cpatheval-course-plan:${row.course_id}:${row.id}`;
  const [recoverable, setRecoverable] = useState(() => row.status !== "confirmed" || wholeCourse ? readAuthoringDraft<{ revision: number; outline: CourseOutline }>(draftKey) : null);
  const [storageFailed, setStorageFailed] = useState(false);
  const [selected, setSelected] = useState(
    draft.chapters[0]?.sections[0]?.id || "",
  );
  const [filter, setFilter] = useState("");
  const [reason, setReason] = useState("");
  const [warnings, setWarnings] = useState(false);
  const [unassigned, setUnassigned] = useState(false);
  const [preview, setPreview] = useState<{
    filename: string;
    locator: string;
    content: string;
  } | null>(null);
  const changed = JSON.stringify(draft) !== saved;
  useEffect(() => {
    onDirty(changed);
    if (changed) setStorageFailed(!storeAuthoringDraft(draftKey, { revision, outline: draft }));
  }, [changed, onDirty, draftKey, revision, draft]);
  const adopt = (next: CoursePlan) => {
    clearAuthoringDraft(draftKey);
    setRecoverable(null);
    setDraft(copy(next.outline!));
    setSaved(JSON.stringify(next.outline));
    setRevision(next.revision);
    onUpdated(next);
    onDirty(false);
  };
  const save = useMutation({
    retry: false,
    mutationFn: () =>
      put<CoursePlan>(`/teacher/course-plans/${row.id}${wholeCourse ? "/whole-course-outline" : ""}`, {
        revision,
        outline: clean(draft),
      }),
    onSuccess: adopt,
  });
  const confirm = useMutation({
    retry: false,
    mutationFn: () =>
      post<CoursePlan>(`/teacher/course-plans/${row.id}/confirm`, {
        revision,
        reason,
        acknowledge_warnings: warnings,
        acknowledge_unassigned: unassigned,
      }),
    onSuccess: adopt,
  });
  const load = useMutation({
    retry: false,
    mutationFn: () => api<CoursePlan>(`/teacher/course-plans/${row.id}`),
    onSuccess: onUpdated,
  });
  const source = useMutation({
    retry: false,
    mutationFn: (cid: string) =>
      api<{ filename: string; locator: string; content: string }>(
        `/teacher/course-plans/${row.id}/chunks/${cid}`,
      ),
    onSuccess: setPreview,
  });
  const download = useMutation({
    retry: false,
    mutationFn: async () => {
      const data = await api<unknown>(`/teacher/course-plans/${row.id}/export`);
      downloadBlob(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
        `course-plan-${row.id}.json`,
      );
    },
  });
  const busy = save.isPending || confirm.isPending;
  const locked = (row.status === "confirmed" && !wholeCourse) || busy;
  const sections = draft.chapters.flatMap((c) => c.sections);
  const section = sections.find((s) => s.id === selected);
  const chapter = draft.chapters.find((c) =>
    c.sections.some((s) => s.id === selected),
  );
  const points = new Map(row.knowledge.map((k) => [k.id, k]));
  const edit = (fn: (next: CourseOutline) => void) => {
    if (!locked)
      setDraft((old) => {
        const next = copy(old);
        fn(next);
        return next;
      });
  };
  const editSection = (fn: (next: PlanSection) => void) =>
    edit((next) => {
      const s = next.chapters
        .flatMap((c) => c.sections)
        .find((s) => s.id === selected);
      if (s) fn(s);
    });
  const move = (kid: string, target: string) =>
    edit((next) => {
      next.chapters.forEach((c) =>
        c.sections.forEach((s) => {
          s.knowledge_ids = s.knowledge_ids.filter((k) => k !== kid);
        }),
      );
      const old = next.unassigned.find((u) => u.knowledge_id === kid);
      next.unassigned = next.unassigned.filter((u) => u.knowledge_id !== kid);
      const destination = next.chapters
        .flatMap((c) => c.sections)
        .find((s) => s.id === target);
      if (destination) destination.knowledge_ids.push(kid);
      else
        next.unassigned.push({ knowledge_id: kid, reason: old?.reason || "" });
    });
  const evidence = (n: BookNode) => (
    <details className="plan-evidence">
      <summary>教材证据 · {n.sources.length}条</summary>
      {n.sources.map((s, i) => (
        <div key={`${s.chunk_id}:${i}`}>
          <small>
            {s.filename} · {s.locator}
            {s.page ? ` · 第${s.page}页` : ""}
          </small>
          <blockquote>{s.quote}</blockquote>
          <button
            className="text-link"
            onClick={() => source.mutate(s.chunk_id)}
          >
            预览原文
          </button>
        </div>
      ))}
    </details>
  );
  const selectDestination = (kid: string) => (
    <select
      aria-label={`移动知识 ${points.get(kid)?.name || kid}`}
      value={sections.find((s) => s.knowledge_ids.includes(kid))?.id || ""}
      disabled={locked}
      onChange={(e) => move(kid, e.target.value)}
    >
      <option value="">暂不分配（须说明原因）</option>
      {sections.map((s) => (
        <option
          key={s.id}
          value={s.id}
          disabled={
            s.knowledge_ids.length >= 10 && !s.knowledge_ids.includes(kid)
          }
        >
          {s.title}
        </option>
      ))}
    </select>
  );
  return (
    <>
      {recoverable && <div className="notice" role="status">
        检测到本标签页未保存的目录修改。{recoverable.revision === row.revision ? "恢复后仍需保存到服务器。" : "服务器目录已变化，不能直接覆盖；请先核对服务器版本。"}
        <button className="secondary" disabled={(row.status === "confirmed" && !wholeCourse) || recoverable.revision !== row.revision} onClick={() => {
          if (recoverable.outline?.version === "course-outline.v1" && Array.isArray(recoverable.outline.chapters)) setDraft(copy(recoverable.outline));
          setRecoverable(null);
        }}>恢复本地目录</button>
        <button className="text-link" onClick={() => { clearAuthoringDraft(draftKey); setRecoverable(null); }}>使用服务器目录</button>
      </div>}
      {storageFailed && <p role="alert">本地草稿暂时无法保存，请先保存目录再离开。</p>}
      <Panel
        title="课程目录 · 教师编辑"
        action={
          <div className="plan-actions">
            <span>
              {changed ? "有未保存修改" : "已与服务器保存版本一致"} · r
              {revision}
            </span>
            <button disabled={locked || !changed} onClick={() => save.mutate()}>
              {save.isPending ? "保存中…" : "保存目录"}
            </button>
            <button
              className="secondary"
              disabled={load.isPending}
              onClick={() => load.mutate()}
            >
              核对服务器版本
            </button>
          </div>
        }
      >
        {(save.error ||
          confirm.error ||
          load.error ||
          source.error ||
          download.error) && (
          <ErrorBox
            error={
              save.error ||
              confirm.error ||
              load.error ||
              source.error ||
              download.error
            }
          />
        )}
        {row.revision !== revision && (
          <div className="plan-conflict" role="alert">
            服务器已有 r{row.revision}
            ，本地编辑仍保留。请核对后明确选择是否采用服务器内容。
            <button
              onClick={() => {
                save.reset();
                confirm.reset();
                adopt(row);
              }}
            >
              采用服务器版本并替换本地编辑
            </button>
          </div>
        )}
        <fieldset disabled={locked}>
          <label>
            课程名称
            <input
              aria-label="规划课程名称"
              value={draft.title}
              onChange={(e) =>
                edit((n) => {
                  n.title = e.target.value;
                })
              }
            />
          </label>
          <label>
            课程学习目标（每行一项）
            <textarea
              aria-label="课程学习目标"
              value={draft.objectives.join("\n")}
              onChange={(e) =>
                edit((n) => {
                  n.objectives = lines(e.target.value);
                })
              }
            />
          </label>
        </fieldset>
        <div className="plan-editor">
          <nav className="plan-outline" aria-label="可编辑课程目录">
            {draft.chapters.map((c, ci) => (
              <div key={c.id} className="plan-chapter">
                <strong>
                  {ci + 1}. {c.title}
                </strong>
                <div className="plan-tiny-actions">
                  <button
                    disabled={locked || ci === 0}
                    aria-label={`上移章 ${c.title}`}
                    onClick={() => edit((n) => reorder(n.chapters, ci, -1))}
                  >
                    ↑
                  </button>
                  <button
                    disabled={locked || ci === draft.chapters.length - 1}
                    aria-label={`下移章 ${c.title}`}
                    onClick={() => edit((n) => reorder(n.chapters, ci, 1))}
                  >
                    ↓
                  </button>
                  <button
                    disabled={locked || ci === draft.chapters.length - 1}
                    onClick={() =>
                      edit((n) => {
                        n.chapters[ci].sections.push(
                          ...n.chapters[ci + 1].sections,
                        );
                        n.chapters[ci].rationale +=
                          "\n" + n.chapters[ci + 1].rationale;
                        n.chapters.splice(ci + 1, 1);
                      })
                    }
                  >
                    合并下一章
                  </button>
                  {!c.sections.length && (
                    <button
                      disabled={locked}
                      onClick={() =>
                        edit((n) => {
                          n.chapters.splice(ci, 1);
                        })
                      }
                    >
                      删除空章
                    </button>
                  )}
                </div>
                {c.sections.map((s, si) => (
                  <button
                    key={s.id}
                    className={`plan-section-choice ${selected === s.id ? "active" : ""}`}
                    onClick={() => setSelected(s.id)}
                  >
                    {ci + 1}.{si + 1} {s.title}
                    <small>{s.knowledge_ids.length}个知识点</small>
                  </button>
                ))}
                <button
                  className="text-link"
                  disabled={locked}
                  onClick={() => {
                    const id = newId();
                    edit((n) => {
                      n.chapters[ci].sections.push({
                        id,
                        title: "新增小节",
                        objectives: [],
                        knowledge_ids: [],
                      });
                    });
                    setSelected(id);
                  }}
                >
                  ＋ 添加小节
                </button>
              </div>
            ))}
            <button
              className="secondary"
              disabled={locked}
              onClick={() =>
                edit((n) => {
                  n.chapters.push({
                    id: newId(),
                    title: "新增章节",
                    rationale: "",
                    sections: [],
                  });
                })
              }
            >
              ＋ 添加章节
            </button>
          </nav>
          <div className="plan-section-editor">
            {section && chapter ? (
              <>
                <fieldset disabled={locked}>
                  <label>
                    章节标题
                    <input
                      aria-label="章节标题"
                      value={chapter.title}
                      onChange={(e) =>
                        edit((n) => {
                          n.chapters.find((c) => c.id === chapter.id)!.title =
                            e.target.value;
                        })
                      }
                    />
                  </label>
                  <label>
                    章节教学安排说明
                    <textarea
                      aria-label="章节安排说明"
                      value={chapter.rationale}
                      onChange={(e) =>
                        edit((n) => {
                          n.chapters.find(
                            (c) => c.id === chapter.id,
                          )!.rationale = e.target.value;
                        })
                      }
                    />
                  </label>
                  <label>
                    小节标题
                    <input
                      aria-label="小节标题"
                      value={section.title}
                      onChange={(e) =>
                        editSection((s) => {
                          s.title = e.target.value;
                        })
                      }
                    />
                  </label>
                  <label>
                    小节学习目标（每行一项）
                    <textarea
                      aria-label="小节学习目标"
                      value={section.objectives.join("\n")}
                      onChange={(e) =>
                        editSection((s) => {
                          s.objectives = lines(e.target.value);
                        })
                      }
                    />
                  </label>
                </fieldset>
                <div className="plan-actions">
                  <button
                    className="secondary"
                    disabled={locked || chapter.sections.indexOf(section) === 0}
                    onClick={() =>
                      edit((n) =>
                        reorder(
                          n.chapters.find((c) => c.id === chapter.id)!.sections,
                          chapter.sections.indexOf(section),
                          -1,
                        ),
                      )
                    }
                  >
                    上移小节
                  </button>
                  <button
                    className="secondary"
                    disabled={
                      locked ||
                      chapter.sections.indexOf(section) ===
                        chapter.sections.length - 1
                    }
                    onClick={() =>
                      edit((n) =>
                        reorder(
                          n.chapters.find((c) => c.id === chapter.id)!.sections,
                          chapter.sections.indexOf(section),
                          1,
                        ),
                      )
                    }
                  >
                    下移小节
                  </button>
                  <button
                    className="secondary"
                    disabled={locked || chapter.sections.indexOf(section) === 0}
                    onClick={() =>
                      edit((n) => {
                        const ci = n.chapters.findIndex(
                          (c) => c.id === chapter.id,
                        );
                        const original = n.chapters[ci];
                        const split = original.sections.splice(
                          original.sections.findIndex(
                            (s) => s.id === section.id,
                          ),
                        );
                        n.chapters.splice(ci + 1, 0, {
                          id: newId(),
                          title: "拆分章节 · " + section.title,
                          rationale: original.rationale,
                          sections: split,
                        });
                      })
                    }
                  >
                    从本节起拆为新章
                  </button>
                  {!section.knowledge_ids.length && (
                    <button
                      disabled={locked}
                      onClick={() => {
                        edit((n) => {
                          const c = n.chapters.find(
                            (c) => c.id === chapter.id,
                          )!;
                          c.sections = c.sections.filter(
                            (s) => s.id !== section.id,
                          );
                        });
                        setSelected("");
                      }}
                    >
                      删除空小节
                    </button>
                  )}
                </div>
                <label>
                  移动小节到其他章
                  <select
                    aria-label="移动小节到章节"
                    value={chapter.id}
                    disabled={locked}
                    onChange={(e) =>
                      edit((n) => {
                        const origin = n.chapters.find(
                          (c) => c.id === chapter.id,
                        )!;
                        const moving = origin.sections.find(
                          (s) => s.id === section.id,
                        )!;
                        origin.sections = origin.sections.filter(
                          (s) => s.id !== section.id,
                        );
                        n.chapters
                          .find((c) => c.id === e.target.value)!
                          .sections.push(moving);
                      })
                    }
                  >
                    {draft.chapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                <h3>本节关联知识与教材来源</h3>
                {section.knowledge_ids.map((kid, i) => {
                  const n = points.get(kid);
                  return (
                    <article key={kid} className="plan-knowledge">
                      <strong>
                        {i + 1}. {n?.name || kid}
                      </strong>
                      <p>{n?.description}</p>
                      <div className="plan-tiny-actions">
                        <button
                          disabled={locked || i === 0}
                          aria-label={`上移知识 ${n?.name}`}
                          onClick={() =>
                            editSection((s) => reorder(s.knowledge_ids, i, -1))
                          }
                        >
                          ↑
                        </button>
                        <button
                          disabled={
                            locked || i === section.knowledge_ids.length - 1
                          }
                          aria-label={`下移知识 ${n?.name}`}
                          onClick={() =>
                            editSection((s) => reorder(s.knowledge_ids, i, 1))
                          }
                        >
                          ↓
                        </button>
                      </div>
                      {selectDestination(kid)}
                      {n && evidence(n)}
                    </article>
                  );
                })}
              </>
            ) : (
              <Empty>从左侧选择小节，或添加小节后分配审核知识。</Empty>
            )}
          </div>
        </div>
        <details className="plan-bank">
          <summary>全部审核知识与分配位置 · {row.knowledge.length}个</summary>
          <label>
            搜索知识
            <input
              aria-label="搜索规划知识"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
          {row.knowledge
            .filter((n) =>
              (n.name + n.description)
                .toLowerCase()
                .includes(filter.toLowerCase()),
            )
            .map((n) => (
              <div key={n.id} className="plan-bank-row">
                <strong>{n.name}</strong>
                {selectDestination(n.id)}
                {evidence(n)}
              </div>
            ))}
        </details>
        {!!draft.unassigned.length && (
          <div className="plan-unassigned">
            <h3>暂未分配的知识点</h3>
            {draft.unassigned.map((u) => (
              <label key={u.knowledge_id}>
                {points.get(u.knowledge_id)?.name}
                <input
                  aria-label={`未分配原因 ${points.get(u.knowledge_id)?.name}`}
                  disabled={locked}
                  value={u.reason}
                  placeholder="必须说明未分配原因"
                  onChange={(e) =>
                    edit((n) => {
                      n.unassigned.find(
                        (x) => x.knowledge_id === u.knowledge_id,
                      )!.reason = e.target.value;
                    })
                  }
                />
              </label>
            ))}
          </div>
        )}
      </Panel>
      {preview && (
        <Panel
          title={`教材原文 · ${preview.filename} · ${preview.locator}`}
          action={
            <button className="text-link" onClick={() => setPreview(null)}>
              关闭原文预览
            </button>
          }
        >
          <pre className="plan-preview">{preview.content}</pre>
        </Panel>
      )}
      <Panel title="目录检查与确认">
        {changed && (
          <p role="status">
            请保存目录以更新服务器校验；确认和重新生成前必须先保存修改。
          </p>
        )}
        {row.diagnostics && (
          <>
            <p>
              {row.diagnostics.chapter_count}章 ·{" "}
              {row.diagnostics.section_count}节 · 知识分配{" "}
              {row.diagnostics.assigned_knowledge}/
              {row.diagnostics.total_knowledge}（
              {(row.diagnostics.coverage * 100).toFixed(1)}%） · 明确未分配{" "}
              {row.diagnostics.unassigned_knowledge}
            </p>
            <p className="fine">
              只使用已审核必要先修检查顺序。普通关联不构成先修。章节负载提示是供教师核对的启发式检查。
            </p>
            {row.diagnostics.errors.map((x, i) => (
              <p role="alert" className="error" key={i}>
                {x.message}
              </p>
            ))}
            {row.diagnostics.warnings.map((x, i) => (
              <p className="plan-warning" key={i}>
                {x.message}
              </p>
            ))}
          </>
        )}
        <details>
          <summary>审核关系依据 · {row.relations.length}条</summary>
          {row.relations.map((e) => (
            <p key={e.id}>
              <strong>
                {e.kind === "PREREQUISITE_OF" ? "必要先修" : "普通关联"}
              </strong>
              ：{points.get(e.source_id)?.name} →{" "}
              {points.get(e.target_id)?.name} · {e.reason}
            </p>
          ))}
        </details>
      {wholeCourse ? <p className="fine">目录与正文将在整课草稿中一次审核。修改已有正文的目录会保留旧稿，复用未受影响的小节；受影响的小节需重新生成或补写。</p> : row.status === "confirmed" ? (
          <>
            <p>目录已确认并冻结：{row.confirmation_note}</p>
            <button
              disabled={download.isPending}
              onClick={() => download.mutate()}
            >
              导出已确认课程规划
            </button>
            <a className="secondary" href={teacherHref("curriculum", { courseId: row.course_id }, new URLSearchParams({ body_plan: row.id }))}>进入批量教学正文 →</a>
            <p className="fine">
              导出含全部知识证据与兼容现有课程结构的目录；本阶段不会自动发布或生成正文。
            </p>
          </>
        ) : (
          <>
            <label>
              目录确认说明
              <textarea
                aria-label="目录确认说明"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={busy}
              />
            </label>
            <label className="plan-check">
              <input
                type="checkbox"
                checked={warnings}
                onChange={(e) => setWarnings(e.target.checked)}
              />
              已核对章节划分和教学负载提示
            </label>
            <label className="plan-check">
              <input
                type="checkbox"
                checked={unassigned}
                onChange={(e) => setUnassigned(e.target.checked)}
              />
              如有未分配知识，已核对并接受逐项原因
            </label>
            <button
              disabled={
                busy ||
                changed ||
                !reason.trim() ||
                !!row.diagnostics?.errors.length
              }
              onClick={() => confirm.mutate()}
            >
              确认课程目录
            </button>
          </>
        )}
      </Panel>
    </>
  );
}
