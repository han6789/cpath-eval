import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Code2, FileText, FlaskConical, Rocket } from "lucide-react";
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

// 判分只比对输出，不比对代码写法。行尾空格与末尾换行是最常见的误判来源，
// 所以这里把不可见字符显形，让教师在发布前自己核对，而不是等学生提交后申诉。
function revealWhitespace(text: string): string {
  return text
    .replace(/ /g, "␣")
    .replace(/\t/g, "⇥")
    .replace(/\r/g, "␍")
    .replace(/\n/g, "⏎\n");
}

function shapeOf(text: string): string {
  if (!text) return "空";
  const lines = text.replace(/\n$/, "").split("\n").length;
  return `${lines} 行 · ${text.length} 字符 · ${text.endsWith("\n") ? "末尾有换行" : "末尾无换行"}`;
}

const STEP_IDS = ["statement", "tests", "solution", "release"] as const;
type StepId = (typeof STEP_IDS)[number];
const STEP_META: Record<StepId, { label: string; icon: typeof FileText }> = {
  statement: { label: "题面与知识", icon: FileText },
  tests: { label: "测试数据", icon: FlaskConical },
  solution: { label: "标准解与验证", icon: Code2 },
  release: { label: "发布", icon: Rocket },
};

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
  const [showWhitespace, setShowWhitespace] = useState(false);
  const [activeStep, setActiveStep] = useState<StepId>("statement");
  const shellRef = useRef<HTMLDivElement | null>(null);
  const revealedRef = useRef(false);

  // 从草稿列表点“编辑”后页面仍停在列表上，教师会以为没打开。首次载入即滚到编辑器。
  useEffect(() => {
    if (revealedRef.current || !form) return;
    revealedRef.current = true;
    shellRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [form]);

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

  // 步骤导航跟随滚动高亮；没有 IntersectionObserver 的环境退化为只保留点击跳转。
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const nodes = STEP_IDS.map((id) => document.getElementById(`authoring-${id}`)).filter(
      (n): n is HTMLElement => !!n,
    );
    if (!nodes.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActiveStep(visible.target.id.replace("authoring-", "") as StepId);
      },
      { rootMargin: "-140px 0px -55% 0px", threshold: 0 },
    );
    nodes.forEach((n) => observer.observe(n));
    return () => observer.disconnect();
  }, [draft?.id, form === null]);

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

  const publicTests = form.tests.filter((t) => !t.hidden);
  const hiddenTests = form.tests.filter((t) => t.hidden);

  // 与后端 ProblemInput 的硬性校验一一对应，教师不必靠 422 猜缺什么。
  const requirements = [
    { id: "title", step: "statement" as StepId, label: "标题", ok: !!form.title.trim() },
    { id: "description", step: "statement" as StepId, label: "题面", ok: !!form.description.trim() },
    { id: "input", step: "statement" as StepId, label: "输入说明", ok: !!form.input_description.trim() },
    { id: "output", step: "statement" as StepId, label: "输出说明", ok: !!form.output_description.trim() },
    { id: "knowledge", step: "statement" as StepId, label: "至少 1 个知识标签", ok: form.knowledge_ids.length > 0 },
    { id: "count", step: "tests" as StepId, label: "用例 3–30 条", ok: form.tests.length >= 3 && form.tests.length <= 30 },
    { id: "public", step: "tests" as StepId, label: "至少 1 条公开样例", ok: publicTests.length > 0 },
    { id: "hidden", step: "tests" as StepId, label: "至少 1 条隐藏用例", ok: hiddenTests.length > 0 },
    { id: "reference", step: "solution" as StepId, label: "标准答案代码", ok: !!form.reference_code.trim() },
  ];
  const missing = requirements.filter((r) => !r.ok);
  const stepState = (id: StepId): "done" | "todo" | "ready" => {
    if (id === "release")
      return draft.status === "published" ? "done" : draft.status === "validated" ? "ready" : "todo";
    return requirements.some((r) => r.step === id && !r.ok) ? "todo" : "done";
  };
  const stepDetail = (id: StepId): string => {
    if (id === "statement")
      return form.title.trim() ? `${form.knowledge_ids.length} 个知识标签` : "标题与题面待填";
    if (id === "tests")
      return `${form.tests.length} 条 · 公开 ${publicTests.length} · 隐藏 ${hiddenTests.length}`;
    if (id === "solution")
      return validation ? `验证报告：${VALIDATION_STATUS_LABELS[validation.status]}` : form.reference_code.trim() ? "标准解已填，待验证" : "标准解待填";
    return draft.status === "published" ? "已发布为正式题" : draft.status === "validated" ? "验证通过，可发布" : `${missing.length} 项待补齐`;
  };
  const jump = (id: StepId) => {
    setActiveStep(id);
    document.getElementById(`authoring-${id}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const renderTestRow = (t: TestForm) => {
    const globalIndex = form.tests.findIndex((x) => x.id === t.id);
    const result = resultsById.get(t.id);
    return (
      <li key={t.id} className="authoring-test" data-visibility={t.hidden ? "hidden" : "public"}>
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
            <small className="authoring-shape">{shapeOf(t.stdin)}</small>
            {showWhitespace && <pre className="authoring-whitespace mono">{revealWhitespace(t.stdin) || "（空）"}</pre>}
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
            <small className="authoring-shape">{shapeOf(t.expected_output)}</small>
            {showWhitespace && <pre className="authoring-whitespace mono">{revealWhitespace(t.expected_output) || "（空）"}</pre>}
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

  return (
    <Panel
      title={`题目草稿：${draft.title || "（未命名）"}`}
      action={
        <button type="button" className="secondary" onClick={onClose}>
          返回草稿列表
        </button>
      }
    >
      <div className="authoring-shell" ref={shellRef}>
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

        {form.tests.length === 0 && draft.status !== "published" && (
          <div className="authoring-alert" role="status">
            <AlertTriangle size={16} aria-hidden="true" />
            <div>
              <strong>这份草稿还没有测试数据，无法验证也无法发布。</strong>
              <p className="fine">学生提交后按用例输出判分，所以必须先填输入与期望输出。</p>
            </div>
            <button type="button" className="primary" disabled={locked} onClick={() => jump("tests")}>
              去填测试数据
            </button>
          </div>
        )}

        <nav className="authoring-rail" aria-label="草稿编写步骤">
          {STEP_IDS.map((id, index) => {
            const Icon = STEP_META[id].icon;
            const state = stepState(id);
            return (
              <button
                key={id}
                type="button"
                className="authoring-step"
                data-step={id}
                data-state={state}
                aria-current={activeStep === id ? "step" : undefined}
                onClick={() => jump(id)}
              >
                <span className="authoring-step-mark" aria-hidden="true">
                  {state === "done" ? <Check size={13} /> : state === "todo" ? <AlertTriangle size={13} /> : <Icon size={13} />}
                </span>
                <span className="authoring-step-text">
                  <strong>{index + 1} · {STEP_META[id].label}</strong>
                  <small>{stepDetail(id)}</small>
                </span>
              </button>
            );
          })}
        </nav>

        <section className="authoring-block" id="authoring-statement" data-step="statement">
          <header className="authoring-block-head">
            <h3><FileText size={16} aria-hidden="true" />题面与约束</h3>
            <p className="fine">学生看到的内容。输出说明要写清格式，判分只比对输出文本。</p>
          </header>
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
          </div>
          <h4>知识标签（须为本课程已发布的知识点）</h4>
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
        </section>

        <section className="authoring-block" id="authoring-tests" data-step="tests">
          <header className="authoring-block-head">
            <h3><FlaskConical size={16} aria-hidden="true" />测试数据</h3>
            <p className="fine">
              学生提交后，这里每一条用例都会真实运行并比对输出。公开样例学生可见，隐藏用例只用于判分。
            </p>
          </header>
          <div className="authoring-req" role="status">
            {[
              { label: `用例 ${form.tests.length} / 3–30`, ok: form.tests.length >= 3 && form.tests.length <= 30 },
              { label: `公开样例 ${publicTests.length} / ≥1`, ok: publicTests.length > 0 },
              { label: `隐藏用例 ${hiddenTests.length} / ≥1`, ok: hiddenTests.length > 0 },
            ].map((r) => (
              <span key={r.label} className="authoring-req-chip" data-ok={r.ok ? "yes" : "no"}>
                {r.ok ? <Check size={12} aria-hidden="true" /> : <AlertTriangle size={12} aria-hidden="true" />}
                {r.label}
              </span>
            ))}
            <label className="authoring-req-toggle">
              <input
                type="checkbox"
                aria-label="显示空白字符"
                checked={showWhitespace}
                onChange={(e) => setShowWhitespace(e.target.checked)}
              />
              显示空白字符
            </label>
          </div>
          <div className="authoring-testhead">
            <p className="fine muted">
              判分不比对代码写法：只要全部用例输出一致就算通过。行尾空格与末尾换行不一致会被判为答案错误。
            </p>
            <div className="tags">
              <button type="button" className="primary" disabled={locked || form.tests.length >= 30} onClick={() => addTest(false)}>
                添加公开样例
              </button>
              <button type="button" className="secondary" disabled={locked || form.tests.length >= 30} onClick={() => addTest(true)}>
                添加隐藏用例
              </button>
            </div>
          </div>
          {form.tests.length === 0 && (
            <div className="authoring-empty-tests">
              <FlaskConical size={22} aria-hidden="true" />
              <div>
                <strong>还没有测试数据</strong>
                <p className="fine">
                  没有用例就无法验证和发布。先点“添加公开样例”，填入输入 stdin 与期望输出；
                  再添加至少一条隐藏用例用于正式判分。
                </p>
              </div>
            </div>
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
          <TestCaseImport draft={draft} disabled={locked || dirty} onSaved={row => { adopt(row); setNotice("测试用例已追加并保存，请重新执行标准解验证。"); }} />
        </section>

        <section className="authoring-block" id="authoring-solution" data-step="solution">
          <header className="authoring-block-head">
            <h3><Code2 size={16} aria-hidden="true" />标准解与验证</h3>
            <p className="fine">
              标准答案只用于发布前自检：用它逐条运行上面的测试数据，全部通过才能发布。它不进入学生端，也不参与学生判分。
            </p>
          </header>
          <label className="authoring-solution-code">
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
          <h4>标准解验证（真实 Judge0）</h4>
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
        </section>

        <section className="authoring-block" id="authoring-release" data-step="release">
          <header className="authoring-block-head">
            <h3><Rocket size={16} aria-hidden="true" />发布</h3>
            <p className="fine">下面是后端在验证与发布时会校验的项。全部满足并通过验证后，才能发布为正式题。</p>
          </header>
          <ul className="authoring-checklist" aria-label="发布就绪清单">
            {requirements.map((r) => (
              <li key={r.id} data-ok={r.ok ? "yes" : "no"}>
                {r.ok ? <Check size={13} aria-hidden="true" /> : <AlertTriangle size={13} aria-hidden="true" />}
                <span>{r.label}</span>
                {!r.ok && (
                  <button type="button" className="text-link" onClick={() => jump(r.step)}>
                    去补齐
                  </button>
                )}
              </li>
            ))}
          </ul>
          {draft.status === "validated" && (
            <div className="notice authoring-publish">
              <span>后端已确认本草稿验证通过（validated），可以发布为正式题。</span>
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
        </section>

        <div className="authoring-actionbar">
          <p className="authoring-actionbar-state" role="status">
            {missing.length
              ? `还差 ${missing.length} 项：${missing.slice(0, 3).map((r) => r.label).join("、")}${missing.length > 3 ? " 等" : ""}`
              : draft.status === "validated"
                ? "校验项已齐备且验证通过，可以发布。"
                : "校验项已齐备，可以发起标准解验证。"}
          </p>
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
              title={dirty ? "请先保存修改，再发起验证" : missing.length ? `后端将校验：${missing.map((r) => r.label).join("、")}` : undefined}
              onClick={startValidation}
            >
              {validating ? "发起中…" : validationId ? "重新验证" : "发起验证"}
            </button>
            {draft.status === "validated" && (
              <button
                type="button"
                className="primary"
                disabled={locked || dirty}
                title={dirty ? "存在未保存修改；保存会使当前验证失效，需重新验证后再发布" : undefined}
                onClick={publish}
              >
                {publishing ? "发布中…" : "发布为正式题"}
              </button>
            )}
            {dirty && (
              <small className="muted">
                有未保存修改；验证与发布针对已保存的修订 r{baseRevision.current ?? draft.revision}。
              </small>
            )}
          </div>
        </div>
      </div>
    </Panel>
  );
}