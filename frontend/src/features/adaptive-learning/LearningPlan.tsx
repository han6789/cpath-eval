import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, BookOpen, Check, CheckCircle2, ChevronRight, Code2, Flag, Layers3, Lightbulb, ListChecks, LockKeyhole, RefreshCw, Route, Sparkles } from "lucide-react";
import { api, ApiError, token } from "../../api";
import { Empty, ErrorBox, Loading } from "../../components";
import type { CourseSummary } from "../../studentLearningTypes";
import type { User } from "../../types";
import { LEVEL_LABEL, MODE_LABEL, planHref, saveAdaptivePlan, useAdaptiveLearner, useAdaptivePlan } from "./api";
import type { AdaptivePlan, AdaptiveTask, AdaptiveUnit, LearningMode, PlanWrite } from "./api";
import AbilityEvidence from "./AbilityEvidence";
import FollowUpEvidence from "./FollowUpEvidence";
import RemediationEvidence from "./RemediationEvidence";
import "./adaptive-learning.css";

const modeDescription = {
  checkpoint: "一次专注一个知识点。学完、检查，再解锁下一关。",
  spiral: "先建立全貌，再练习巩固，最后在应用中提升。",
};
const statusLabel = { completed: "本轮已完成", current: "正在学习", available: "可以开始", locked: "等待解锁", needs_content: "等待教师补充" };
const taskStatus = { unattempted: "去检查", retry: "再试一次", passed: "已通过 · 可复习" };
export const requestedMode = (value: string | null): LearningMode | undefined => value === "checkpoint" || value === "spiral" ? value : undefined;
type PlanChanges = { mode?: LearningMode; action?: "save" | "advance"; preferred_level?: "auto" | "support" };
type PlanScope = { actorId?: string; authToken: string | null; scope: object };
type PlanSave = PlanScope & { changes: PlanChanges; courseId: string; value: PlanWrite };

function ModeChoice({ selected, disabled, onChange }: { selected: LearningMode; disabled?: boolean; onChange: (mode: LearningMode) => void }) {
  return <div className="learning-mode-options" aria-label="选择学习方式">
    {(["checkpoint", "spiral"] as const).map(mode => {
      const Icon = mode === "checkpoint" ? Flag : Layers3;
      return <button key={mode} type="button" className={`learning-mode-option${selected === mode ? " selected" : ""}`} aria-pressed={selected === mode} disabled={disabled} onClick={() => onChange(mode)}>
        <span className="learning-mode-icon"><Icon size={22} /></span>
        <span><strong>{MODE_LABEL[mode]}</strong><small>{modeDescription[mode]}</small></span>
        {selected === mode && <CheckCircle2 size={19} className="learning-selected" />}
      </button>;
    })}
  </div>;
}

function Task({ task, locked }: { task: AdaptiveTask; locked: boolean }) {
  const Icon = task.kind === "programming" ? Code2 : ListChecks;
  const executionNeeded = task.kind === "programming" && task.latest_outcome === "compile_error";
  const reviewNeeded = !executionNeeded && task.status === "passed" && (task.latest_check_status ?? task.latest_status) === "retry";
  const actionLabel = executionNeeded ? "订正编译问题" : reviewNeeded ? "复习核对" : task.round_passed === false && task.status === "passed" ? "完成本轮检查" : taskStatus[task.status];
  return <li className={`learning-check ${executionNeeded || reviewNeeded ? "retry" : task.status}`}><Icon size={17} /><div><strong>{task.title}</strong><small>{task.kind === "programming" ? "编程实践" : "理解检查"} · 难度 {task.difficulty}/5{reviewNeeded && " · 曾通过，最近作答需核对"}{executionNeeded && " · 最近编译未通过，先订正代码"}</small>{task.selection_reason && <small className="learning-selection-reason">{task.selection_reason}</small>}{task.round_passed === false && task.status === "passed" && <small>历史已通过；本轮还需新的作答</small>}</div>
    {locked ? <span className="learning-muted">先完成前一关</span> : <Link to={task.href}>{actionLabel}<ChevronRight size={14} /></Link>}
  </li>;
}

function TaskGroups({ tasks, labelPrefix }: { tasks: AdaptiveTask[]; labelPrefix: string }) {
  return <div className="learning-task-groups">{(["objective", "programming"] as const).map(kind => {
    const group = tasks.filter(task => task.kind === kind);
    if (!group.length) return null;
    return <section className="learning-task-group" key={kind} aria-label={`${labelPrefix}${kind === "objective" ? "理解检查" : "编程实践"}`}>
      <h3>{kind === "objective" ? "理解检查" : "编程实践"}<span>{group.length} 项</span></h3>
      <ul className="learning-checks">{group.map(task => <Task key={`${task.kind}:${task.id}`} task={task} locked={false} />)}</ul>
    </section>;
  })}</div>;
}

function UnitContent({ unit, plan }: { unit: AdaptiveUnit; plan: AdaptivePlan }) {
  const locked = unit.status === "locked";
  const recommended = unit.tasks.filter(task => task.recommended);
  const others = unit.tasks.filter(task => !task.recommended);
  const readingRound = plan.mode === "spiral" && plan.round === 1;
  const names = unit.prerequisite_ids.map(id => plan.units.find(u => u.id === id)?.title).filter(Boolean);
  return <div className="learning-unit-body">
      {unit.execution_support && <p className="learning-content-gap">先订正代码执行问题。编译错误不作为该知识点的独立能力观察。</p>}
      {unit.level && <p className="learning-unit-level"><span className={`learning-level ${unit.level}`}>{unit.level_label || LEVEL_LABEL[unit.level]}</span> {unit.level_reason}</p>}
      <AbilityEvidence ability={unit.ability} title={unit.title} />
      <FollowUpEvidence followUp={unit.follow_up} title={unit.title} />
      <RemediationEvidence unit={unit} plan={plan} />
      {names.length > 0 && <p className="learning-prerequisites">先修知识：{names.join("、")}</p>}
      {unit.status === "needs_content" && <div className="learning-content-gap" role="status"><strong>本关需要教师补充内容或检查题</strong><p>{unit.reason}</p><small>可以复习已有课程内容；补充完成前，本关不会自动记为通过。</small></div>}
      <div className="learning-unit-actions">{!locked && unit.href && <Link className="secondary" to={unit.href}><BookOpen size={15} />{unit.status === "needs_content" ? "复习已有课程内容" : unit.reading_complete ? "回顾讲解" : "学习这个知识点"}<ArrowRight size={14} /></Link>}
        <span className="learning-evidence">{unit.evidence.distinct_checks} 项真实检查 · {unit.evidence.correct} 次答对 · {unit.evidence.accepted} 道编程题通过</span></div>
      {locked ? <p className="learning-locked-notice"><LockKeyhole size={16} /><span>先完成前一关</span></p> : <>
        {readingRound && <p className="learning-reading-note">本轮先建立知识全貌，以确认阅读为主；下方检查可用于复习。</p>}
        {recommended.length > 0 && <><div className="learning-recommended-label">{readingRound ? "可选练习" : "推荐先做"}</div><TaskGroups tasks={recommended} labelPrefix="推荐" /></>}
        {others.length > 0 && <details className="learning-more-tasks"><summary>更多练习<span>{others.length} 项</span></summary><TaskGroups tasks={others} labelPrefix="更多" /></details>}
        {!unit.tasks.length && <p className="learning-empty-check">本知识点暂无适合本轮的检查题，请先学习讲解并等待教师补充。不会自动记为通过。</p>}
      </>}
    </div>;
}

function Unit({ unit, index, plan, featured, primaryAction }: { unit: AdaptiveUnit; index: number; plan: AdaptivePlan; featured?: boolean; primaryAction?: ReactNode }) {
  const locked = unit.status === "locked";
  return <details id={`learning-unit-${unit.id}`} className={`learning-unit ${unit.status}${featured ? " learning-current-workspace" : ""}`} open={featured || unit.status === "current" || unit.status === "needs_content" || unit.ability?.review_due}>
    <summary><span className="learning-unit-number">{unit.status === "completed" ? <Check size={19} /> : locked ? <LockKeyhole size={17} /> : String(index + 1).padStart(2, "0")}</span>
      <span className="learning-unit-title">{featured && <span className="learning-current-label">{plan.next_action?.kind === "review" ? "回顾这一关" : "当前这一关"}</span>}<strong>{unit.title}</strong><small>{unit.reason}</small><small className="learning-unit-check-count">{unit.required_checks > 0 ? `本关需通过 ${unit.required_checks} 项检查` : "检查要求待教师补充"}<span>已通过 {unit.passed_checks} 项</span></small></span><span className="learning-unit-status">{statusLabel[unit.status]}</span><ChevronRight size={17} className="learning-unit-chevron" /></summary>
    {primaryAction && <div className="learning-current-action">{primaryAction}</div>}
    <UnitContent unit={unit} plan={plan} />
  </details>;
}

export function LearningPlanBody({ plan, courseTitle, onRefresh, readError }: { plan: AdaptivePlan; courseTitle: string; onRefresh: () => Promise<unknown>; readError?: unknown }) {
  const client = useQueryClient();
  const me = useAdaptiveLearner();
  const identity = JSON.stringify([me?.id, plan.course_id, plan.edition_id]);
  const scopeRef = useRef({ identity }), mounted = useRef(true);
  if (scopeRef.current.identity !== identity) scopeRef.current = { identity };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const isCurrent = (attempt: PlanScope) => mounted.current && scopeRef.current === attempt.scope
    && !!attempt.actorId && client.getQueryData<User>(["me"])?.id === attempt.actorId && token() === attempt.authToken;
  const matchesPlan = (key: readonly unknown[], attempt: PlanSave) => key[1] === attempt.actorId && key[2] === attempt.courseId
    && (key[3] === attempt.value.edition_id || key[3] === null);
  const [params] = useSearchParams();
  const [choice, setChoice] = useState<LearningMode | null>(requestedMode(params.get("mode")) ?? null);
  const [inspectedUnitId, setInspectedUnitId] = useState<string | null>(null);
  const spiralInspectionRef = useRef<HTMLElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<unknown>(null);
  const selected = choice ?? plan.mode;
  const save = useMutation({
    // A confirmed action fails now when offline; it must never be replayed on reconnect.
    networkMode: "always", retry: false,
    onMutate: (attempt: PlanSave) => client.cancelQueries({ queryKey: ["adaptive-plan"], predicate: query => matchesPlan(query.queryKey, attempt) }),
    mutationFn: (attempt: PlanSave) => {
      if (!isCurrent(attempt)) throw new Error("账户或课程已变化，请重新读取当前学习规划后再操作。");
      if (!attempt.value.edition_id) throw new Error("课程尚未发布，请等待教师发布后再保存学习规划。");
      if (attempt.value.action === "advance" && attempt.value.revision === 0) throw new Error("请先保存学习方式，再进入下一轮。");
      return saveAdaptivePlan(attempt.courseId, attempt.value);
    },
    onSuccess: (data, attempt) => {
      if (!isCurrent(attempt)) return;
      client.setQueriesData<AdaptivePlan>({ queryKey: ["adaptive-plan"], predicate: query => matchesPlan(query.queryKey, attempt) }, previous =>
        previous && (previous.edition_id !== data.edition_id || previous.revision >= data.revision) ? previous : data);
      void client.invalidateQueries({ queryKey: ["adaptive-overview"] });
      if (attempt.changes.mode) setChoice(null);
    },
  });
  const submit = (changes: PlanChanges) => save.mutate({
    changes, actorId: me?.id, authToken: token(), scope: scopeRef.current, courseId: plan.course_id,
    value: { edition_id: plan.edition_id || "", revision: plan.revision, mode: changes.mode ?? plan.mode,
      preferred_level: changes.preferred_level ?? plan.preferred_level, action: changes.action ?? "save" },
  });
  const needsReconcile = save.error instanceof ApiError && (save.error.status === 409 || save.error.outcomeUnknown);
  const readFailure = refreshError ?? readError;
  const writingDisabled = !me?.id || save.isPending || needsReconcile || refreshing || readFailure != null;
  const refresh = async () => {
    const attempt = { actorId: me?.id, authToken: token(), scope: scopeRef.current };
    setRefreshing(true);
    setRefreshError(null);
    try { await onRefresh(); if (isCurrent(attempt)) save.reset(); }
    catch (error) { if (isCurrent(attempt)) setRefreshError(error); }
    finally { if (isCurrent(attempt)) setRefreshing(false); }
  };
  const current = plan.units.find(unit => unit.id === plan.current_unit_id && unit.status !== "locked" && unit.status !== "needs_content");
  const needsTask = (task: AdaptiveTask) => task.status !== "passed" || task.latest_status === "retry" || task.round_passed === false;
  const nextTask = current?.tasks.find(task => task.recommended && needsTask(task)) || current?.tasks.find(needsTask);
  const nextHref = plan.mode === "spiral" && plan.round === 1 ? current?.href : current?.reading_complete ? nextTask?.href || current?.href : current?.href || nextTask?.href;
  const finished = plan.summary.total > 0 && plan.summary.completed === plan.summary.total;
  const fullyFinished = finished && (plan.mode === "checkpoint" || plan.round === 3);
  const completionTitle = plan.mode === "checkpoint" ? "本课程闯关已完成" : plan.round === 3 ? "迭代学习已完成" : "本轮学习已完成";
  const action = plan.next_action;
  const actionHref = action ? action.href : nextHref;
  const actionTitle = action ? action.title : plan.mode === "spiral" && plan.round === 1 ? "开始本节概览" : current?.reading_complete && nextTask ? "完成本关检查" : "继续学习";
  const observed = plan.units.filter(unit => unit.ability && unit.ability.state !== "unobserved").length;
  const due = plan.units.filter(unit => unit.ability?.review_due).length;
  const focusUnit = action?.kind === "review" ? plan.units.find(unit => unit.id === action.unit_id && unit.status !== "locked") ?? current : current;
  const inspected = plan.units.find(unit => unit.id === inspectedUnitId) ?? focusUnit ?? plan.units.find(unit => unit.status !== "locked") ?? plan.units[0];
  const actionLink = actionHref && (action ? !["advance", "complete", "content_issue"].includes(action.kind) : !finished && current)
    ? <Link className="primary" to={actionHref}>{actionTitle}<ArrowRight size={16} /></Link> : null;
  const advanceControl = plan.mode === "spiral" && plan.round < 3 ? <div className="learning-round-advance"><button className="primary" disabled={!plan.can_advance || writingDisabled || plan.revision === 0} onClick={() => submit({ action: "advance" })}>{save.isPending ? "正在核对…" : `进入第 ${plan.round + 1} 轮`}<ArrowRight size={16} /></button>{plan.revision === 0 ? <p className="learning-save-first" role="status">请先在上方保存学习方式，再进入下一轮。</p> : !plan.can_advance && <small>完成本轮要求后，再进入下一轮。</small>}</div> : null;
  const nextPanel = <section className="learning-next-card"><span className="learning-next-icon">{fullyFinished && action?.kind !== "review" ? <CheckCircle2 size={26} /> : <Route size={26} />}</span><div><span className="learning-eyebrow">{MODE_LABEL[plan.mode]} · {plan.mode === "spiral" ? plan.round_label : "逐点理解，逐关前进"}</span><h2>{action?.kind === "review" ? "回顾一下，保持理解" : finished ? completionTitle : current ? current.title : "从清楚的下一步开始"}</h2><p>{action?.reason || (finished ? fullyFinished ? "你已经完成本课程的学习流程要求，随时可以回顾讲解与练习。" : "你已经完成本轮要求，准备好后可以进入下一轮。" : current?.reason || "课程暂未具备可开始的知识点，下面会显示需要补充的内容。")}</p>{actionLink}</div></section>;
  if (!plan.edition_id) return <section className="learning-plan-page learning-plan-unavailable learning-awaiting-publication">
    <BookOpen size={32} /><span className="learning-eyebrow">等待课程就绪</span><h1>课程待发布</h1><p>{courseTitle}尚未有可用的正式版本。教师发布课程后，就可以选择学习方式并开始规划。</p>
    {readFailure != null && <ErrorBox error={readFailure} />}
    <div><Link className="primary" to={`/courses/${encodeURIComponent(plan.course_id)}`}>返回课程<ArrowRight size={15} /></Link><button className="secondary" disabled={refreshing} onClick={() => void refresh()}><RefreshCw size={15} />{refreshing ? "正在读取…" : "重新读取发布状态"}</button></div>
  </section>;
  return <div className={`learning-plan-page learning-plan-${plan.mode}`} data-learning-mode={plan.mode}>
    <nav className="lesson-breadcrumb" aria-label="课程位置"><Link to="/courses">我的课程</Link><span>/</span><Link to={`/courses/${plan.course_id}`}>{courseTitle}</Link><span>/</span><strong>学习规划</strong></nav>
    <header className="learning-page-heading"><div><span className="learning-eyebrow">{MODE_LABEL[plan.mode]} · 当前{plan.revision > 0 ? "已保存" : "待保存"}</span><h1>{plan.mode === "checkpoint" ? "一关一关，把理解走扎实。" : "一轮一轮，让知识连起来。"}</h1><p>{plan.mode === "checkpoint" ? "先专注眼前这一关，读懂、动手，再向前一步。" : "先看全貌，再巩固与应用；每轮都回到这门课的完整知识范围。"}</p></div><button className="secondary" type="button" disabled={save.isPending || refreshing} onClick={() => void refresh()}><RefreshCw size={15} />{refreshing ? "正在更新…" : "更新进度"}</button></header>
    <ModeChoice selected={selected} disabled={writingDisabled} onChange={setChoice} />
    {(selected !== plan.mode || plan.revision === 0) && <div className="learning-mode-confirm" role="status"><p>{selected !== plan.mode ? <>尚未切换，当前仍显示{MODE_LABEL[plan.mode]}。保存后从新方式的第一轮开始，已有阅读和作答记录会保留。</> : "选择你的学习方式，保存后可以在不同设备继续。"}</p><button className="primary" disabled={writingDisabled} onClick={() => submit({ mode: selected })}>{save.isPending ? "正在保存…" : `使用${MODE_LABEL[selected]}`}<ArrowRight size={15} /></button></div>}
    {readFailure != null && <ErrorBox error={readFailure} />}
    {save.error && <div className="learning-write-error"><ErrorBox error={save.error} />{needsReconcile && <button className="secondary" disabled={refreshing} onClick={() => void refresh()}>{refreshing ? "正在读取…" : "读取服务器进度后再操作"}</button>}</div>}
    <div className="learning-plan-columns"><section className="learning-mode-workspace">
      {plan.mode === "checkpoint" ? <>
        {focusUnit && !finished ? <Unit unit={focusUnit} index={plan.units.indexOf(focusUnit)} plan={plan} featured primaryAction={<>{action?.reason && action.reason !== focusUnit.reason && <p>{action.reason}</p>}{actionLink}</>} /> : nextPanel}
        <div className="learning-list-heading"><div><h2>你的闯关路线</h2><p>按课程顺序排列；真实先修要求在每关内说明。</p></div><span>{plan.summary.completed} / {plan.summary.total} 已完成</span></div>
        {!plan.units.length ? <Empty>本版课程还没有可规划的知识点，请联系教师完善课程。</Empty> : <div className="learning-units learning-checkpoint-route">{plan.units.map((unit, i) => unit.id === focusUnit?.id && !finished ? <a className="learning-route-current" key={unit.id} href={`#learning-unit-${unit.id}`}><span>{String(i + 1).padStart(2, "0")}</span><strong>当前 · {unit.title}</strong><span>返回当前关<ArrowRight size={14} /></span></a> : <Unit key={unit.id} unit={unit} index={i} plan={plan} />)}</div>}
      </> : <div className={`learning-spiral-workbench round-${plan.round}`}>
        <ol className="learning-rounds" aria-label="迭代学习轮次">{["快速概览", "练习巩固", "进阶应用"].map((name, i) => <li key={name} className={plan.round === i + 1 ? "current" : plan.round > i + 1 ? "done" : ""} aria-current={plan.round === i + 1 ? "step" : undefined}><span>{plan.round > i + 1 ? <Check size={14} /> : i + 1}</span><div><strong>{name}</strong><small>{["先建立知识全貌", "用检查发现薄弱处", "在更复杂的题目中运用"][i]}</small></div></li>)}</ol>
        <section className="learning-round-workspace" aria-label="本轮学习工作面">
          <header className="learning-round-heading"><div><span className="learning-eyebrow">第 {plan.round} 轮 / 共 3 轮</span><h2>{finished ? completionTitle : plan.round_label}</h2><p>{plan.round === 1 ? "把课程先走一遍，认清每个知识点的位置。" : plan.round === 2 ? "用新作答检验理解，把不确定的地方补扎实。" : "带着更完整的理解，尝试进阶应用。"}</p></div><span className="learning-round-number" aria-hidden="true">0{plan.round}</span></header>
          <div className="learning-round-next"><div>{action?.reason && <p>{action.reason}</p>}{actionLink}</div>{advanceControl}</div>
          {inspected ? <section ref={spiralInspectionRef} className="learning-spiral-unit" aria-label="当前查看的知识点"><header><div><span className="learning-current-label">{inspected.id === focusUnit?.id ? "本轮下一步" : "当前查看"}</span><h3>{inspected.title}</h3></div><span className={`learning-unit-status ${inspected.status}`}>{statusLabel[inspected.status]}</span></header><p className="learning-spiral-unit-reason">{inspected.reason}</p><UnitContent unit={inspected} plan={plan} /></section> : <Empty>本版课程还没有可规划的知识点，请联系教师完善课程。</Empty>}
        </section>
        <section className="learning-course-coverage" aria-labelledby="learning-coverage-title"><div className="learning-list-heading"><div><h2 id="learning-coverage-title">全课覆盖</h2><p>切换知识点查看本轮要求；这里的排列表示课程顺序，不表示先修关系。</p></div><span>{plan.summary.completed} / {plan.summary.total} 已完成</span></div><div className="learning-coverage-grid">{plan.units.map((unit, i) => <button key={unit.id} type="button" className={`learning-coverage-unit ${unit.status}${unit.id === inspected?.id ? " selected" : ""}`} aria-pressed={unit.id === inspected?.id} onClick={() => { setInspectedUnitId(unit.id); spiralInspectionRef.current?.scrollIntoView?.({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }}><span className="learning-coverage-index">{String(i + 1).padStart(2, "0")}{unit.status === "completed" && <Check size={16} />}</span><strong>{unit.title}</strong><span>{statusLabel[unit.status]}</span><small>{plan.round === 1 ? unit.reading_complete ? "已确认阅读" : "待确认阅读" : `本轮检查 ${unit.passed_checks} / ${unit.required_checks}`}</small></button>)}</div></section>
      </div>}
    </section><aside className="learning-plan-aside">
      <section className="learning-model-summary"><h2>教师安排与自主学习</h2><p>教师练习任务沿用这条路线和真实作答记录，任务完成会自动回传。</p><Link to={`/tasks?course=${encodeURIComponent(plan.course_id)}`}>查看教学任务与待办</Link></section>
      {plan.model && <section className="learning-model-summary"><h2>你的知识证据覆盖</h2><p><strong>{observed} / {plan.summary.total}</strong> 个知识点有独立作答观察</p><p>{due ? `${due} 个知识点到了复习时间` : "暂时没有到期复习"}</p><details><summary>模型与证据口径</summary><p>{plan.model.note}</p><p>{plan.model.evidence_policy}</p><small>{plan.model.version} · 尚未校准</small></details></section>}
      <section className="learning-insight-card"><span className="learning-card-icon"><Sparkles size={20} /></span><h2>这次，按你的节奏来</h2><span className={`learning-level ${plan.level}`}>{plan.level_label || LEVEL_LABEL[plan.level]}</span><p>{plan.reason}</p><div className="learning-level-actions"><button className={plan.preferred_level === "support" ? "selected" : ""} disabled={writingDisabled} aria-pressed={plan.preferred_level === "support"} onClick={() => submit({ preferred_level: "support" })}>我想先打好基础</button><button className={plan.preferred_level !== "support" ? "selected" : ""} disabled={writingDisabled} aria-pressed={plan.preferred_level !== "support"} onClick={() => submit({ preferred_level: "auto" })}>根据表现自动调整</button></div><small>{plan.evidence_note || "难度安排参考真实作答，阅读与聊天不计入能力检查。"}</small></section>
      <section className="learning-progress-card"><h2>一步一步，看见进步</h2><div className="learning-progress-number"><strong>{plan.summary.completed}</strong><span>/ {plan.summary.total} 个知识点</span></div><progress aria-label="本轮知识点完成进度" value={plan.summary.completed} max={plan.summary.total || 1} /><dl><div><dt>可以开始</dt><dd>{plan.summary.available}</dd></div><div><dt>待补充内容</dt><dd>{plan.summary.needs_content}</dd></div></dl><p>这里是学习流程进度，不是考试成绩或能力认证。</p></section>
      {plan.learning_contract && <section className="learning-model-summary" aria-label="课程目标评价"><h2>课程目标尚未评价</h2><p>{plan.learning_contract.note}</p></section>}
      <section className="learning-tip-card"><Lightbulb size={20} /><h2>卡住也没关系</h2><p>先回顾讲解，再尝试一道基础检查。AI 学伴可以帮你理解当前课程的概念和公开反馈。</p><Link to={`/chat?course=${encodeURIComponent(plan.course_id)}&edition=${encodeURIComponent(plan.edition_id)}`}>请学伴帮我理解<ArrowRight size={14} /></Link><Link to={`/courses/${plan.course_id}/chapters?edition=${plan.edition_id}`}>自由浏览课程目录<ArrowRight size={14} /></Link></section>
      {plan.notices.length > 0 && <section className="learning-notices" aria-label="规划说明"><h2>本次规划说明</h2><ul>{plan.notices.map((notice, i) => <li key={i}>{notice}</li>)}</ul></section>}
    </aside></div>
  </div>;
}

export default function LearningPlan() {
  const { courseId } = useParams();
  const [params] = useSearchParams();
  const me = useAdaptiveLearner();
  const courses = useQuery({ queryKey: ["planning-courses"], queryFn: ({ signal }) => api<CourseSummary[]>("/courses", { signal }), retry: false });
  const plan = useAdaptivePlan(courseId, params.get("edition"));
  if (!courseId) return <div className="learning-plan-page"><header className="learning-page-heading"><div><span className="learning-eyebrow">LEARN YOUR WAY</span><h1>选一门课，开始你的学习路线</h1><p>闯关学习，把每个知识点学扎实；迭代学习，先看全貌，再逐轮深入。</p></div></header>{courses.isLoading ? <Loading /> : courses.error ? <ErrorBox error={courses.error} /> : !courses.data?.length ? <Empty>暂无课程，请联系教师加入教学班。</Empty> : <div className="learning-course-picker">{courses.data.map(course => <article key={course.id}><BookOpen size={25} /><h2>{course.title}</h2><p>{course.description || "从当前发布内容开始，学习规划会随真实检查结果调整。"}</p><div><Link className="primary" to={planHref(course.id, null, requestedMode(params.get("mode")))}>规划这门课<ArrowRight size={15} /></Link><Link className="text-link" to={`/courses/${course.id}`}>查看课程</Link></div></article>)}</div>}</div>;
  if (plan.isLoading) return <Loading />;
  if (plan.error && !plan.data) return <section className="learning-plan-page learning-plan-unavailable"><Route size={30} /><h1>暂时无法生成学习路线</h1><ErrorBox error={plan.error} /><p>规划需要当前正式课程中的知识点与检查题。你仍可以返回课程查看已发布内容。</p><div><button className="primary" onClick={() => void plan.refetch()}>重新读取</button><Link className="secondary" to={`/courses/${courseId}`}>返回课程</Link><Link className="text-link" to={`/courses/${courseId}/plan`}>使用当前课程版本</Link></div></section>;
  if (!plan.data) return null;
  return <LearningPlanBody key={`${me?.id}:${plan.data.course_id}:${plan.data.edition_id}`} plan={plan.data} courseTitle={courses.data?.find(course => course.id === courseId)?.title || "当前课程"} readError={plan.error} onRefresh={async () => { const response = await plan.refetch(); if (response.error) throw response.error; return response.data; }} />;
}
