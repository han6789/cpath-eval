import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { ApiError } from "../../api";
import {
  getProblemDraft,
  getProblemValidation,
  publishProblemDraft,
  updateProblemDraft,
  validateProblemDraft,
} from "../../problemAuthoring";
import { searchKnowledge } from "../../catalogSearch";
import {
  CASE_STATUS_LABELS,
  DRAFT_STATUS_LABELS,
  VALIDATION_STATUS_LABELS,
  WEIGHT_KEYS,
  WEIGHT_LABELS,
  newDraftTestId,
  newRequestId,
  type DraftContent,
  type ProblemDraft,
  type ValidationCaseResult,
} from "../../problemAuthoringTypes";
import KnowledgePicker from "../../components/KnowledgePicker";
import TestCaseImport from "./TestCaseImport";
import "./problemAuthoring.css";

type TestForm = Omit<DraftContent["tests"][number], "weight"> & { weight: string };
type FormState = Omit<DraftContent, "time_limit" | "memory_limit" | "weights" | "tests"> & {
  time_limit: string;
  memory_limit: string;
  weights: Record<string, string>;
  tests: TestForm[];
};

function fromContent(content: DraftContent): FormState {
  return {
    ...content,
    time_limit: String(content.time_limit),
    memory_limit: String(content.memory_limit),
    weights: Object.fromEntries(
      WEIGHT_KEYS.map((k) => [k, String(content.weights[k] ?? 0)]),
    ),
    tests: content.tests.map((t) => ({ ...t, weight: String(t.weight) })),
  };
}

function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => a.localeCompare(b)),
        )
      : v,
  );
}

function toContent(form: FormState, fallback: DraftContent): DraftContent {
  const num = (raw: string, fb: number) => {
    const parsed = Number(raw);
    return raw.trim() !== "" && Number.isFinite(parsed) ? parsed : fb;
  };
  return {
    ...form,
    time_limit: num(form.time_limit, fallback.time_limit),
    memory_limit: Math.round(num(form.memory_limit, fallback.memory_limit)),
    weights: Object.fromEntries(
      WEIGHT_KEYS.map((k) => [k, num(form.weights[k] ?? "", fallback.weights[k] ?? 0)]),
    ),
    tests: form.tests.map((t) => {
      const { weight: rawWeight, ...rest } = t;
      return { ...rest, weight: num(rawWeight, 0) };
    }),
  };
}

export default function ProblemDraftEditor({
  draftId,
  courses,
  onClose,
}: {
  draftId: string;
  courses: { id: string; title: string }[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const draftQuery = useQuery({
    queryKey: ["problem-draft", draftId],
    queryFn: () => getProblemDraft(draftId),
    retry: false,
  });
  const draft = draftQuery.data ?? null;

  const [form, setForm] = useState<FormState | null>(null);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const baseRevision = useRef<number | null>(null);
  const validateRequestId = useRef<string>("");

  const [saving, setSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [validationId, setValidationId] = useState<string | null>(null);
  const [publishResult, setPublishResult] = useState<{
    problem_id: string;
    student_visible: boolean;
  } | null>(null);
  const [confirmToggleId, setConfirmToggleId] = useState<string | null>(null);

  const adopt = (d: ProblemDraft) => {
    setForm(fromContent(d.content));
    baseRevision.current = d.revision;
    setDirty(false);
    validateRequestId.current = "";
    setValidationId(d.last_validation_id);
    queryClient.setQueryData(["problem-draft", draftId], d);
  };

  useEffect(() => {
    if (!draft) return;
    if (!dirtyRef.current) adopt(draft);
    if (!validationId && draft.last_validation_id) setValidationId(draft.last_validation_id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const patch = (updater: (f: FormState) => FormState) => {
    setForm((f) => (f ? updater(f) : f));
    setDirty(true);
    setNotice(null);
  };

  const knowledgeIds = useMemo(() => form?.knowledge_ids ?? [], [form]);
  const knowledgeNamesQuery = useQuery({
    queryKey: ["problem-draft-knowledge", draftId, knowledgeIds.join("|")],
    queryFn: async ({ signal }) => {
      if (!knowledgeIds.length) return new Map<string, string>();
      const page = await searchKnowledge(
        {
          page: 1,
          page_size: 100,
          ids: knowledgeIds,
          course_id: draft?.course_id,
        },
        { signal },
      );
      return new Map(page.items.map((i) => [i.id, i.name] as const));
    },
    enabled: knowledgeIds.length > 0,
    retry: false,
  });
  const knowledgeNames = knowledgeNamesQuery.data ?? new Map<string, string>();

  const validationQuery = useQuery({
    queryKey: ["problem-validation", draftId, validationId],
    queryFn: ({ signal }) => getProblemValidation(draftId, validationId!, { signal }),
    enabled: !!validationId,
    retry: false,
    // 契约：queued/running 最多每 2 秒读一次，终态停止。
    refetchInterval: (query) =>
      query.state.data && ["queued", "running"].includes(query.state.data.status)
        ? 2000
        : false,
  });
  const validation = validationQuery.data ?? null;

  useEffect(() => {
    if (
      validation &&
      !["queued", "running"].includes(validation.status) &&
      validation.draft_id === draftId
    ) {
      queryClient.invalidateQueries({ queryKey: ["problem-draft", draftId] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validation?.id, validation?.status]);

  const resultsById = useMemo(() => {
    const map = new Map<string, ValidationCaseResult>();
    validation?.results.forEach((r) => map.set(r.case_id, r));
    return map;
  }, [validation]);

  const handleWriteError = (e: unknown) => {
    setNotice(null);
    if (e instanceof ApiError && e.outcomeUnknown) {
      setPending(true);
    } else if (e instanceof ApiError && e.status === 409) {
      setConflict(true);
      setActionError(e.message);
    } else {
      setActionError(e instanceof Error ? e.message : String(e));
    }
  };

  const save = async () => {
    if (!draft || !form) return;
    setSaving(true);
    setActionError(null);
    setPending(false);
    setConflict(false);
    setNotice(null);
    try {
      const updated = await updateProblemDraft(
        draft.id,
        baseRevision.current ?? draft.revision,
        toContent(form, draft.content),
      );
      adopt(updated);
      queryClient.invalidateQueries({ queryKey: ["problem-drafts-list"] });
    } catch (e) {
      handleWriteError(e);
    } finally {
      setSaving(false);
    }
  };

  const reconcile = async () => {
    setActionError(null);
    const { data } = await draftQuery.refetch();
    if (!data || !form) return;
    if (stableStringify(data.content) === stableStringify(toContent(form, data.content))) {
      adopt(data);
      setPending(false);
      setConflict(false);
      setNotice("服务器已保存本次修改，可继续操作。");
    } else if (baseRevision.current === data.revision) {
      setPending(false);
      setNotice("服务器未应用本次修改，可以重试保存。");
    } else {
      setPending(false);
      setConflict(true);
      setActionError("服务器已存在更新的草稿版本，请重新读取后再编辑。");
    }
  };

  const reread = async () => {
    setPending(false);
    setConflict(false);
    setActionError(null);
    setNotice(null);
    const { data } = await draftQuery.refetch();
    if (data) {
      adopt(data);
      setNotice("已读取服务器当前版本。");
    }
  };

  const startValidation = async () => {
    if (!draft || !form) return;
    if (!validateRequestId.current) validateRequestId.current = newRequestId();
    setValidating(true);
    setActionError(null);
    setPending(false);
    setConflict(false);
    setNotice(null);
    try {
      const v = await validateProblemDraft(
        draft.id,
        baseRevision.current ?? draft.revision,
        validateRequestId.current,
      );
      setValidationId(v.id);
      queryClient.setQueryData(["problem-validation", draftId, v.id], v);
      await queryClient.invalidateQueries({ queryKey: ["problem-draft", draftId] });
    } catch (e) {
      handleWriteError(e);
    } finally {
      setValidating(false);
    }
  };

  const publish = async () => {
    if (!draft) return;
    const validationToUse = draft.last_validation_id ?? validationId;
    if (!validationToUse) return;
    setPublishing(true);
    setActionError(null);
    setPending(false);
    try {
      const result = await publishProblemDraft(
        draft.id,
        baseRevision.current ?? draft.revision,
        validationToUse,
      );
      setPublishResult({
        problem_id: result.problem_id,
        student_visible: result.student_visible,
      });
      adopt(result.draft);
      queryClient.invalidateQueries({ queryKey: ["problem-drafts-list"] });
    } catch (e) {
      handleWriteError(e);
    } finally {
      setPublishing(false);
    }
  };

  const addTest = (hidden: boolean) =>
    patch((f) => ({
      ...f,
      tests: [
        ...f.tests,
        {
          id: newDraftTestId(),
          stdin: "",
          expected_output: "",
          hidden,
          weight: "10",
          knowledge_ids: [],
          explanation: "",
        },
      ],
    }));
  const removeTest = (id: string) =>
    patch((f) => ({ ...f, tests: f.tests.filter((t) => t.id !== id) }));
  const moveTest = (id: string, delta: number) =>
    patch((f) => {
      const index = f.tests.findIndex((t) => t.id === id);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= f.tests.length) return f;
      const tests = [...f.tests];
      [tests[index], tests[target]] = [tests[target], tests[index]];
      return { ...f, tests };
    });
  const updateTest = (id: string, changes: Partial<TestForm>) =>
    patch((f) => ({
      ...f,
      tests: f.tests.map((t) => (t.id === id ? { ...t, ...changes } : t)),
    }));
  const toggleHidden = (id: string) =>
    patch((f) => ({
      ...f,
      tests: f.tests.map((t) => (t.id === id ? { ...t, hidden: !t.hidden } : t)),
    }));
  const toggleTestKnowledge = (id: string, knowledgeId: string) =>
    patch((f) => ({
      ...f,
      tests: f.tests.map((t) =>
        t.id === id
          ? {
              ...t,
              knowledge_ids: t.knowledge_ids.includes(knowledgeId)
                ? t.knowledge_ids.filter((k) => k !== knowledgeId)
                : [...t.knowledge_ids, knowledgeId],
            }
          : t,
      ),
    }));

  if (draftQuery.isLoading) return <Loading />;
  if (draftQuery.error)
    return (
      <Panel title="题目草稿">
        <ErrorBox error={draftQuery.error} />
        <button type="button" className="secondary" onClick={onClose}>
          返回草稿列表
        </button>
      </Panel>
    );
  if (!draft || !form) return null;

  const courseTitle = courses.find((c) => c.id === draft.course_id)?.title;
  const locked = draft.status === "validating" || draft.status === "published" ||
    saving || validating || publishing || pending || conflict || draftQuery.isFetching ||
    (!!validation && ["queued", "running"].includes(validation.status));
  const canValidate =
    !locked && !dirty && draft.status !== "validating" && draft.status !== "published";

  const renderTestRow = (t: TestForm) => {
    const globalIndex = form.tests.findIndex((x) => x.id === t.id);
    const result = resultsById.get(t.id);
    return (
      <li key={t.id} className="authoring-test">
        <div className="authoring-test-head">
          <strong>#{globalIndex + 1}</strong>
          <small className="muted">{t.id}</small>
          {result && (
            <Badge tone={result.passed ? "mint" : "amber"}>
              {validation && ["service_error", "stale"].includes(validation.status) &&
                ["Queued", "Processing"].includes(result.status)
                ? "结果未确认" : CASE_STATUS_LABELS[result.status] ?? result.status}
            </Badge>
          )}
          <div className="tags">
            <button
              type="button"
              className="text-link"
              disabled={locked || globalIndex === 0}
              aria-label={`上移用例 ${globalIndex + 1}`}
              onClick={() => moveTest(t.id, -1)}
            >
              上移
            </button>
            <button
              type="button"
              className="text-link"
              disabled={locked || globalIndex === form.tests.length - 1}
              aria-label={`下移用例 ${globalIndex + 1}`}
              onClick={() => moveTest(t.id, 1)}
            >
              下移
            </button>
            <button
              type="button"
              className="text-link"
              disabled={locked}
              aria-label={`将用例 ${globalIndex + 1} 设为${t.hidden ? "公开样例" : "隐藏用例"}`}
              onClick={() => setConfirmToggleId(t.id)}
            >
              {t.hidden ? "设为公开" : "设为隐藏"}
            </button>
            <button
              type="button"
              className="text-link"
              disabled={locked}
              aria-label={`删除用例 ${globalIndex + 1}`}
              onClick={() => removeTest(t.id)}
            >
              删除
            </button>
          </div>
        </div>
        {confirmToggleId === t.id && (
          <div className="notice" role="status">
            {`确认将该用例切换为${
              t.hidden
                ? "公开样例（学生可见，说明将并入公开题面）"
                : "隐藏用例（仅评测使用，不进入学生端）"
            }？`}
            <button
              type="button"
              className="secondary"
              onClick={() => {
                toggleHidden(t.id);
                setConfirmToggleId(null);
              }}
            >
              确认切换
            </button>
            <button type="button" className="text-link" onClick={() => setConfirmToggleId(null)}>
              取消
            </button>
          </div>
        )}
        {result && (
          <p className="fine">
            {result.time !== null ? `耗时 ${result.time}s` : null}
            {result.memory !== null ? ` · 内存 ${result.memory}KB` : null}
            {result.truncated ? " · 输出已截断" : ""}
          </p>
        )}
        <div className="authoring-test-grid">
          <label>
            输入 stdin
            <textarea
              aria-label="用例输入"
              maxLength={20000}
              rows={3}
              className="mono"
              disabled={locked}
              value={t.stdin}
              onChange={(e) => updateTest(t.id, { stdin: e.target.value })}
            />
          </label>
          <label>
            期望输出
            <textarea
              aria-label="期望输出"
              maxLength={20000}
              rows={3}
              className="mono"
              disabled={locked}
              value={t.expected_output}
              onChange={(e) => updateTest(t.id, { expected_output: e.target.value })}
            />
          </label>
          <label>
            权重（0 &lt; w ≤ 100）
            <input
              type="number"
              aria-label="用例权重"
              min={0}
              max={100}
              disabled={locked}
              value={t.weight}
              onChange={(e) => updateTest(t.id, { weight: e.target.value })}
            />
          </label>
          <label>
            用例说明（教师私有；公开样例说明发布时并入题面）
            <textarea
              aria-label="用例说明"
              maxLength={1000}
              rows={2}
              disabled={locked}
              value={t.explanation}
              onChange={(e) => updateTest(t.id, { explanation: e.target.value })}
            />
          </label>
        </div>
        {form.knowledge_ids.length > 0 && (
          <fieldset className="authoring-test-knowledge">
            <legend>用例知识标签（须为题目标签子集）</legend>
            {form.knowledge_ids.map((kid) => (
              <label key={kid}>
                <input
                  type="checkbox"
                  aria-label={`用例知识 ${knowledgeNames.get(kid) ?? kid}`}
                  disabled={locked}
                  checked={t.knowledge_ids.includes(kid)}
                  onChange={() => toggleTestKnowledge(t.id, kid)}
                />
                {knowledgeNames.get(kid) ?? kid}
              </label>
            ))}
          </fieldset>
        )}
        {result && (result.compile_output || result.stdout || result.stderr) && (
          <details>
            <summary>运行输出</summary>
            {result.compile_output && <pre className="mono">{result.compile_output}</pre>}
            {result.stdout && <pre className="mono">stdout: {result.stdout}</pre>}
            {result.stderr && <pre className="mono">stderr: {result.stderr}</pre>}
          </details>
        )}
      </li>
    );
  };

  const publicTests = form.tests.filter((t) => !t.hidden);
  const hiddenTests = form.tests.filter((t) => t.hidden);

  return (
    <Panel
      title={`题目草稿：${draft.title || "（未命名）"}`}
      action={
        <button type="button" className="secondary" onClick={onClose}>
          返回草稿列表
        </button>
      }
    >
      <div className="authoring-statusbar">
        <Badge
          tone={
            draft.status === "validated"
              ? "mint"
              : draft.status === "draft"
                ? undefined
                : "amber"
          }
        >
          {DRAFT_STATUS_LABELS[draft.status]}
        </Badge>
        <small className="muted">
          {`课程 ${courseTitle ?? draft.course_id} · 修订 r${draft.revision}${
            draft.base_problem_id ? ` · 复制自正式题 ${draft.base_problem_id}` : ""
          }${draft.published_problem_id ? ` · 正式题 ${draft.published_problem_id}` : ""}`}
        </small>
        {dirty && <Badge tone="amber">有未保存修改</Badge>}
      </div>
      {actionError && <ErrorBox error={actionError} />}
      {pending && (
        <div className="notice" role="status">
          结果待确认：服务器处理结果未知，请先核对服务器状态再继续操作。
          <button type="button" className="secondary" onClick={reconcile}>
            核对服务器状态
          </button>
        </div>
      )}
      {conflict && (
        <div className="notice" role="status">
          操作冲突：请核对草稿版本、状态和运行配置，再决定是否重新验证。
          <button type="button" className="secondary" onClick={reread}>
            重新读取服务器版本
          </button>
        </div>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {draft.status === "validating" && (
        <p className="notice">验证进行中，暂不能保存或重新发起验证；等待验证报告。</p>
      )}
      {draft.status === "published" && (
        <p className="notice">草稿已发布为正式题，内容只读；如需修改请复制新草稿。</p>
      )}

      <h3>题面与约束</h3>
      <div className="authoring-form">
        <label>
          标题
          <input
            aria-label="题目标题"
            maxLength={200}
            disabled={locked}
            value={form.title}
            onChange={(e) => patch((f) => ({ ...f, title: e.target.value }))}
          />
        </label>
        <label>
          难度
          <select
            aria-label="难度"
            disabled={locked}
            value={form.difficulty}
            onChange={(e) => patch((f) => ({ ...f, difficulty: Number(e.target.value) }))}
          >
            {[1, 2, 3, 4, 5].map((d) => (
              <option key={d} value={d}>
                难度 {d}
              </option>
            ))}
          </select>
        </label>
        <label>
          时间限制（秒，0 &lt; x ≤ 10）
          <input
            type="number"
            step="0.5"
            min={0}
            aria-label="时间限制（秒）"
            disabled={locked}
            value={form.time_limit}
            onChange={(e) => patch((f) => ({ ...f, time_limit: e.target.value }))}
          />
        </label>
        <label>
          内存限制（KB，16000..256000）
          <input
            type="number"
            step="1000"
            aria-label="内存限制（KB）"
            disabled={locked}
            value={form.memory_limit}
            onChange={(e) => patch((f) => ({ ...f, memory_limit: e.target.value }))}
          />
        </label>
        <label className="span2">
          题面
          <textarea
            aria-label="题面"
            maxLength={10000}
            rows={6}
            disabled={locked}
            value={form.description}
            onChange={(e) => patch((f) => ({ ...f, description: e.target.value }))}
          />
        </label>
        <label>
          输入说明
          <textarea
            aria-label="输入说明"
            maxLength={2000}
            rows={2}
            disabled={locked}
            value={form.input_description}
            onChange={(e) => patch((f) => ({ ...f, input_description: e.target.value }))}
          />
        </label>
        <label>
          输出说明
          <textarea
            aria-label="输出说明"
            maxLength={2000}
            rows={2}
            disabled={locked}
            value={form.output_description}
            onChange={(e) => patch((f) => ({ ...f, output_description: e.target.value }))}
          />
        </label>
        <label className="span2">
          数据约束（发布时并入公开题面）
          <textarea
            aria-label="数据约束"
            maxLength={2000}
            rows={2}
            disabled={locked}
            value={form.constraints_text}
            onChange={(e) => patch((f) => ({ ...f, constraints_text: e.target.value }))}
          />
        </label>
        <label className="span2">
          公开初始代码（学生可见）
          <textarea
            aria-label="公开初始代码"
            maxLength={30000}
            rows={6}
            className="mono"
            disabled={locked}
            value={form.starter_code}
            onChange={(e) => patch((f) => ({ ...f, starter_code: e.target.value }))}
          />
        </label>
        <label className="span2">
          标准答案代码（教师私有，仅用于验证与发布，不进入学生端）
          <textarea
            aria-label="标准答案代码"
            maxLength={30000}
            rows={8}
            className="mono"
            disabled={locked}
            value={form.reference_code}
            onChange={(e) => patch((f) => ({ ...f, reference_code: e.target.value }))}
          />
        </label>
        <fieldset className="authoring-weights">
          <legend>评分权重（非负且合计为 1）</legend>
          {WEIGHT_KEYS.map((k) => (
            <label key={k}>
              {WEIGHT_LABELS[k]}
              <input
                type="number"
                step="0.05"
                min={0}
                max={1}
                aria-label={`权重 ${WEIGHT_LABELS[k]}`}
                disabled={locked}
                value={form.weights[k] ?? "0"}
                onChange={(e) =>
                  patch((f) => ({ ...f, weights: { ...f.weights, [k]: e.target.value } }))
                }
              />
            </label>
          ))}
        </fieldset>
      </div>

      <h3>知识标签（须为本课程已发布的知识点）</h3>
      <KnowledgePicker
        compact
        role="teacher"
        requirePersisted
        maxSelection={30}
        courses={[{ id: draft.course_id, title: courseTitle ?? draft.course_id }]}
        initialCourseId={draft.course_id}
        allowCourseChange={false}
        disabled={locked}
        selection={form.knowledge_ids.map((id) => ({ id }))}
        onChange={(next) =>
          patch((f) => ({ ...f, knowledge_ids: next.map((s) => s.id) }))
        }
        searchLabel="搜索本课程知识点"
      />

      <TestCaseImport draft={draft} disabled={locked || dirty} onSaved={row => { adopt(row); setNotice("测试用例已追加并保存，请重新执行标准解验证。"); }} />
      <div className="authoring-testhead">
        <h3>
          测试用例（{form.tests.length}；验证/发布要求 3..30 且至少 1 公开 + 1 隐藏）
        </h3>
        <div className="tags">
          <button type="button" className="secondary" disabled={locked || form.tests.length >= 30} onClick={() => addTest(false)}>
            添加公开样例
          </button>
          <button type="button" className="secondary" disabled={locked || form.tests.length >= 30} onClick={() => addTest(true)}>
            添加隐藏用例
          </button>
        </div>
      </div>
      {form.tests.length === 0 && (
        <Empty>还没有测试用例。草稿可先保存，验证与发布前需补齐。</Empty>
      )}
      <h4>公开样例（学生可见）</h4>
      {publicTests.length === 0 ? (
        <p className="fine muted">暂无公开样例。</p>
      ) : (
        <ul className="authoring-tests" aria-label="公开样例">
          {publicTests.map(renderTestRow)}
        </ul>
      )}
      <h4>隐藏测试（仅评测使用，不进入学生端）</h4>
      {hiddenTests.length === 0 ? (
        <p className="fine muted">暂无隐藏测试。</p>
      ) : (
        <ul className="authoring-tests" aria-label="隐藏测试">
          {hiddenTests.map(renderTestRow)}
        </ul>
      )}

      <h3>标准解验证（真实 Judge0）</h3>
      {validation ? (
        <div className="authoring-validation">
          <p>
            <Badge
              tone={
                validation.status === "passed"
                  ? "mint"
                  : ["queued", "running"].includes(validation.status)
                    ? undefined
                    : "amber"
              }
            >
              {VALIDATION_STATUS_LABELS[validation.status]}
            </Badge>{" "}
            <small className="muted">
              {`报告 ${validation.id} · 评测通道 ${
                validation.judge_mode === "test_mock"
                  ? "test_mock（测试标记，非真实评测）"
                  : validation.judge_mode
              }`}
            </small>
          </p>
          {["queued", "running"].includes(validation.status) && (
            <p className="picker-state" role="status">
              {`验证中… 已完成 ${validation.progress.completed} / ${validation.progress.total} 个用例`}
            </p>
          )}
          {validation.status === "stale" && (
            <p className="notice">该报告对应的内容已修改，结果仅作历史参考，请重新验证。</p>
          )}
          {validation.error_code && (
            <p className="fine">{`错误码：${validation.error_code}`}</p>
          )}
          {["service_error", "stale"].includes(validation.status) && (
            <p className="notice">本次验证已终止。未完成用例的执行结果未确认，不表示仍在排队；不会自动重发验证。</p>
          )}
        </div>
      ) : (
        <p className="fine muted">
          尚未发起验证。验证会用标准答案逐例运行全部测试（真实 Judge0），全部通过才能发布。
        </p>
      )}

      {draft.status === "validated" && (
        <div className="notice authoring-publish">
          <span>后端已确认本草稿验证通过（validated），可以发布为正式题。</span>
          <button
            type="button"
            className="primary"
            disabled={locked || dirty}
            title={dirty ? "存在未保存修改；保存会使当前验证失效，需重新验证后再发布" : undefined}
            onClick={publish}
          >
            {publishing ? "发布中…" : "发布为正式题"}
          </button>
        </div>
      )}
      {publishResult && (
        <div className="notice" role="status">
          {`已发布为正式题 ${publishResult.problem_id}。${
            publishResult.student_visible
              ? "当前规则下学生可见。"
              : "尚未进入当前课程版学生绑定，学生暂不可见；请在课程编排中关联并发布课程。"
          }`}
        </div>
      )}

      <div className="authoring-actions">
        <button
          type="button"
          className="primary"
          disabled={saving || locked}
          onClick={save}
        >
          {saving ? "保存中…" : "保存草稿"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={!canValidate || validating}
          title={dirty ? "请先保存修改，再发起验证" : undefined}
          onClick={startValidation}
        >
          {validating ? "发起中…" : validationId ? "重新验证" : "发起验证"}
        </button>
        {dirty && (
          <small className="muted">
            有未保存修改；验证与发布针对已保存的修订 r{baseRevision.current ?? draft.revision}。
          </small>
        )}
      </div>
    </Panel>
  );
}
