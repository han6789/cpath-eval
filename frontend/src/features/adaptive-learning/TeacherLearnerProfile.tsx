import { Link } from "react-router-dom";
import { teacherHref } from "../../app/navigation";
import { Badge, Empty, ErrorBox, Loading } from "../../components";
import AbilityEvidence from "./AbilityEvidence";
import FollowUpEvidence from "./FollowUpEvidence";
import RemediationEvidence from "./RemediationEvidence";
import { followUpTaskHref } from "../teaching-tasks/api";
import { MODE_LABEL, useTeacherLearnerPlan, type AdaptiveUnit } from "./api";
import "./adaptive-learning.css";

const statusLabel: Record<AdaptiveUnit["status"], string> = {
  completed: "本轮已完成", current: "当前学习点", available: "可继续学习",
  locked: "前置学习待完成", needs_content: "课程内容待补齐",
};
const taskStatus = (task: AdaptiveUnit["tasks"][number], roundPassed?: boolean) =>
  roundPassed ? "本轮已通过" : task.status === "passed" ? "历史曾通过" : task.status === "retry" ? "需要订正" : "尚未作答";
const latestLabel = { unattempted: "尚无结果", retry: "未通过", passed: "通过" };

export default function TeacherLearnerProfile({ courseId, studentId, classId, editionId }: {
  courseId?: string; studentId: string; classId?: string; editionId?: string;
}) {
  const query = useTeacherLearnerPlan(courseId, studentId, classId, editionId);
  const context = new URLSearchParams({ student: studentId });
  if (classId) context.set("class", classId);
  if (!courseId) return <Empty>选择一门课程，查看该学生在本课的知识点画像。</Empty>;
  if (query.isLoading) return <Loading />;
  if (query.error) return <section aria-label="学生知识点画像"><ErrorBox error={query.error} /><div className="analytics-detail-links">
    <button className="secondary" onClick={() => void query.refetch()}>重新读取学生画像</button>
    {editionId && <Link className="text-link" to={teacherHref("overview", { courseId }, context)}>使用当前课程版本 →</Link>}
  </div></section>;
  const plan = query.data;
  if (!plan) return null;
  const scope = { courseId: plan.course_id, editionId: plan.edition_id || undefined };
  return <section className="adaptive-teacher-overview" aria-label="学生知识点画像">
    <header><h3>{plan.subject.display_name}的本课知识点画像</h3><p>{MODE_LABEL[plan.mode]} · {plan.round_label} · 本轮完成 {plan.summary.completed} / {plan.summary.total} 个知识点</p></header>
    <p className="fine">本轮进度、阅读记录与独立作答证据分别展示；画像用于教学支持，不作为成绩或掌握认证。</p>
    <p className="fine">{plan.evidence_note}</p>
    {!plan.edition_id || !plan.units.length ? <Empty>课程尚无可用的正式发布知识点，暂不能展示个人画像。</Empty> : <div className="adaptive-interventions">
      {plan.units.map(unit => {
        const mapContext = new URLSearchParams(context);
        mapContext.set("map_node", unit.id);
        mapContext.set("center", unit.id);
        if (unit.section_id) mapContext.append("map_open", unit.section_id);
        return <article key={unit.id} aria-label={`${unit.title}的知识点画像`}>
          <header><h4>{unit.title}</h4><Badge>{statusLabel[unit.status]}</Badge></header>
          <p>{unit.reason}</p>
          <p className="fine">{unit.reading_complete ? "已确认阅读" : "尚未确认阅读"} · 本轮检查 {unit.passed_checks} / {unit.required_checks}{unit.level_label ? ` · 建议节奏：${unit.level_label}` : ""}</p>
          {unit.level_reason && <p>{unit.level_reason}</p>}
          <AbilityEvidence ability={unit.ability} title={unit.title} />
          <FollowUpEvidence followUp={unit.follow_up} title={unit.title} />
          <RemediationEvidence unit={unit} plan={plan} teacher={{ studentId, classId }} />
          {unit.follow_up?.trigger && ["needs_correction", "awaiting_independent_check"].includes(unit.follow_up.state)
            && ["objective", "programming"].includes(unit.follow_up.trigger.kind)
            && <Link className="text-link" to={followUpTaskHref(plan.course_id, plan.edition_id, studentId, unit.id, unit.follow_up.trigger, classId)}>安排定向跟进 →</Link>}
          {unit.execution_support && <p>该知识点有代码执行问题需要订正；它与知识理解证据分别记录。</p>}
          {!!unit.tasks.length && <details><summary>查看本知识点的公开检查记录</summary><ul>{unit.tasks.map(task => <li key={`${task.kind}:${task.id}`}>{task.title} · 难度 {task.difficulty} · {taskStatus(task, task.round_passed)} · 最近检查{latestLabel[task.latest_check_status || task.latest_status]}{task.recommended ? " · 当前建议检查" : ""}</li>)}</ul></details>}
          <nav><Link className="text-link" to={teacherHref("graph", scope, mapContext)}>在知识地图定位 →</Link><Link className="text-link" to={teacherHref("problems", scope, context)}>查看本课题目 →</Link></nav>
        </article>;
      })}
    </div>}
    {!!plan.notices.length && <p className="fine">{plan.notices.join(" ")}</p>}
    <small>画像读取时间：{new Date(plan.generated_at).toLocaleString("zh-CN")}</small>
  </section>;
}
