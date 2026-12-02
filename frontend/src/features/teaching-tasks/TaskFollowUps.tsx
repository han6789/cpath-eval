import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, ErrorBox, Loading } from "../../components";
import { isUncertainWrite } from "../../writeOutcome";
import { useAdaptiveLearner, type EvidenceReference } from "../adaptive-learning/api";
import { readTaskFollowUps, reviewTaskFollowUp, type FollowUpReviewWrite, type TaskFollowUp, type TaskFollowUpPage, type TaskProgress, type TeachingTask } from "./api";

const states: Record<TaskFollowUp["state"], string> = {
  needs_correction: "等待订正", awaiting_independent_check: "已订正·等待独立复评",
  awaiting_teacher_feedback: "独立复评已通过·等待教师反馈", closed: "已结案", needs_review: "已停止·需教师复核",
};
const date = (at: string) => new Date(at).toLocaleString("zh-CN");
function Reference({ label, evidence }: { label: string; evidence: EvidenceReference | null }) {
  return evidence && <p className="fine">{label}：{evidence.kind === "objective" ? "客观题作答" : "正式编程评测"} · 公开记录 {evidence.id} · {date(evidence.at)}</p>;
}

function Review({ taskId, item, readSequence, readable, onReviewed }: {
  taskId: string; item: TaskFollowUp; readSequence: number; readable: boolean; onReviewed: (item: TaskFollowUp) => void;
}) {
  const [feedback, setFeedback] = useState("");
  const [confirmedRevision, setConfirmedRevision] = useState<number | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<FollowUpReviewWrite>();
  const [failedReadSequence, setFailedReadSequence] = useState(0);
  const mutation = useMutation({ networkMode: "always", retry: false,
    mutationFn: (value: FollowUpReviewWrite) => reviewTaskFollowUp(taskId, item.id, value),
    onSuccess: result => { setUnconfirmed(undefined); setFeedback(""); setConfirmedRevision(null); onReviewed(result); },
    onError: (error, value) => {
      setFailedReadSequence(readSequence);
      if (isUncertainWrite(error)) setUnconfirmed(value);
    },
  });
  const confirmed = confirmedRevision === item.revision;
  const reconciled = readSequence > failedReadSequence;
  // Kept separate from ordinary activity completion: only can_review permits a new decision.
  if (!item.can_review && !unconfirmed) return null;
  return <form className="task-follow-up-review" onSubmit={event => {
    event.preventDefault();
    if (!readable || mutation.isPending || (unconfirmed ? !reconciled : !item.can_review || !confirmed || !feedback.trim())) return;
    mutation.mutate(unconfirmed || { request_id: crypto.randomUUID(), expected_revision: item.revision, feedback: feedback.trim() });
  }}>
    <label>教师反馈<textarea maxLength={6000} required value={feedback} disabled={!readable || mutation.isPending || !!unconfirmed} onChange={event => setFeedback(event.target.value)} /></label>
    <label className="task-choice"><input type="checkbox" checked={confirmed} disabled={!readable || mutation.isPending || !!unconfirmed} onChange={event => setConfirmedRevision(event.target.checked ? item.revision : null)} />我已核对独立复评依据，提交反馈并结案</label>
    {unconfirmed && <p className="notice">反馈写入结果待确认，原反馈和请求标识已锁定。请先重新读取跟进状态，再使用原请求确认反馈。</p>}
    {mutation.error && <ErrorBox error={mutation.error} />}
    <button disabled={!readable || mutation.isPending || (unconfirmed ? !reconciled : !confirmed || !feedback.trim())}>{unconfirmed ? "使用原请求确认反馈" : "提交反馈并结案"}</button>
  </form>;
}

function FollowUpDetails({ task, progress, teacher, expanded }: { task: TeachingTask; progress: TaskProgress; teacher: boolean; expanded: boolean }) {
  const me = useAdaptiveLearner();
  const client = useQueryClient();
  const [readSequence, setReadSequence] = useState(0);
  const allowed = !!me && (teacher ? me.role === "teacher" || me.role === "admin" : me.role === "student" && me.id === progress.student_id);
  const key = ["task-follow-ups", me?.id, teacher, task.course_id, task.edition_id, task.id, progress.student_id];
  const query = useQuery({ queryKey: key, enabled: expanded && allowed,
    queryFn: ({ signal }) => readTaskFollowUps(task.course_id, task.id, progress.student_id, teacher, signal),
    retry: false, networkMode: "always", refetchOnReconnect: false, staleTime: 0, refetchOnWindowFocus: true,
    refetchInterval: () => expanded && !document.hidden ? 15000 : false,
  });
  if (!allowed) return <p role="status">当前账号没有查看该生定向跟进的权限。</p>;
  const active = task.status === "active" && progress.status !== "withdrawn";
  return <section aria-label={`${progress.display_name}的定向跟进`} data-follow-up-task={task.id}>
    <button className="secondary" disabled={query.isFetching} onClick={async () => {
      const result = await query.refetch();
      if (!result.error) setReadSequence(value => value + 1);
    }}>重新读取跟进状态</button>
    {query.isLoading && <Loading />}{query.error && <ErrorBox error={query.error} />}
    <div hidden={!!query.error}>{query.data?.items.map(item => {
      const knowledge = progress.knowledge.find(point => point.knowledge_id === item.knowledge_id);
      const action = item.next_action;
      return <article className="task-follow-up" key={item.id} aria-label={`${knowledge?.name || "知识点"}的定向跟进`}>
        <header><h4>{knowledge?.name || "知识点"}</h4><Badge>{states[item.state]}</Badge></header>
        <p>{item.reason}</p>
        <Reference label="固定错误依据" evidence={item.trigger} />
        <Reference label="订正依据" evidence={item.correction} />
        <Reference label="独立复评依据" evidence={item.resolved_by} />
        {item.review ? <section aria-label="教师反馈"><h5>教师反馈</h5><p className="teaching-task-instruction">{item.review.feedback}</p>
          <p className="fine">反馈时间：{date(item.review.reviewed_at)} · 独立复评核对时间：{date(item.review.checked_at)} · 模型 {item.review.model}</p>
          <Reference label="结案时错误依据" evidence={item.review.trigger} /><Reference label="结案时订正依据" evidence={item.review.correction} /><Reference label="结案时独立复评依据" evidence={item.review.resolved_by} />
        </section> : <>
          <p className="notice">{action.reason}</p>{action.available_at && <p className="fine">可再次核对时间：{date(action.available_at)}</p>}
          {!teacher && active && item.state !== "needs_review" && action.href && ["correction", "independent_check"].includes(action.kind) && <Link className="text-link" to={action.href}>{action.kind === "correction" ? "完成订正" : "进行独立复评"}</Link>}
          {!active && <p className="fine">任务已停止或入班关系已变化，尚未结案的跟进停止执行，请教师复核。</p>}
        </>}
        {teacher && <Review taskId={task.id} item={{ ...item, can_review: active && item.can_review }} readSequence={readSequence} readable={!query.error && !query.isFetching} onReviewed={reviewed => {
          client.setQueryData<TaskFollowUpPage>(key, before => before && ({ ...before, items: before.items.map(row => row.id === reviewed.id ? reviewed : row) }));
          void client.invalidateQueries({ queryKey: ["teaching-tasks", me.id, teacher, task.course_id] });
        }} />}
      </article>;
    })}</div>
  </section>;
}

function FollowUps({ task, progress, teacher }: { task: TeachingTask; progress: TaskProgress; teacher: boolean }) {
  const [expanded, setExpanded] = useState(!teacher);
  const [loaded, setLoaded] = useState(!teacher);
  return <div className="task-follow-ups"><p>定向跟进：{progress.follow_up_summary?.closed || 0} / {progress.follow_up_summary?.total || 0} 项已结案</p>
    {teacher && <button className="text-link" aria-expanded={expanded} onClick={() => { setLoaded(true); setExpanded(value => !value); }}>{expanded ? "收起订正与独立复评" : `查看${progress.display_name}的订正与独立复评`}</button>}
    {loaded && <div hidden={!expanded}><FollowUpDetails task={task} progress={progress} teacher={teacher} expanded={expanded} /></div>}
  </div>;
}

export default function TaskFollowUps(props: { task: TeachingTask; progress: TaskProgress; teacher: boolean }) {
  const me = useAdaptiveLearner();
  return <FollowUps key={`${me?.id}:${props.teacher}:${props.task.course_id}:${props.task.edition_id}:${props.task.id}:${props.progress.student_id}`} {...props} />;
}
