import { Link } from "react-router-dom";
import { ApiError } from "../../api";
import { ErrorBox, Loading } from "../../components";
import { teacherHref } from "../../app/navigation";
import AbilityEvidence from "../adaptive-learning/AbilityEvidence";
import FollowUpEvidence from "../adaptive-learning/FollowUpEvidence";
import RemediationEvidence from "../adaptive-learning/RemediationEvidence";
import { followUpTaskHref } from "../teaching-tasks/api";
import { MODE_LABEL, planHref, useAdaptivePlan, useTeacherLearnerPlan } from "../adaptive-learning/api";
import type { AdaptivePlan, AdaptiveUnit, TeacherLearnerPlan } from "../adaptive-learning/api";
import "../adaptive-learning/adaptive-learning.css";

const statusLabel: Record<AdaptiveUnit["status"], string> = {
  completed: "本轮已完成", current: "正在学习", available: "可以开始",
  locked: "等待解锁", needs_content: "等待教师补充",
};
type Scope = { course: string; edition: string; node: string };
type TeacherScope = Scope & { student: string; classId: string | null };

function PointEvidence({ plan, node, student, detailHref, studentId, classId }: {
  plan: AdaptivePlan; node: string; student?: string; detailHref?: string; studentId?: string; classId?: string | null;
}) {
  const unit = plan.units.find(item => item.id === node);
  if (!unit) return <p role="status">当前发布版的学习规划中没有该知识点，暂不展示个人学习证据。</p>;
  return <section className="km-personal-evidence" aria-label="知识点个人学习证据">
    <h3>{student ? `${student}的学习证据` : "我的学习证据"}</h3>
    <p>{MODE_LABEL[plan.mode]} · {plan.round_label}</p>
    <p><strong>{statusLabel[unit.status]}</strong> · {unit.reason}</p>
    <p>本轮通过 {unit.passed_checks} / {unit.required_checks} 项检查</p>
    <AbilityEvidence ability={unit.ability} title={unit.title} />
    <FollowUpEvidence followUp={unit.follow_up} title={unit.title} />
    <RemediationEvidence unit={unit} plan={plan} teacher={studentId ? { studentId, classId } : undefined} />
    {studentId && unit.follow_up?.trigger && ["needs_correction", "awaiting_independent_check"].includes(unit.follow_up.state)
      && ["objective", "programming"].includes(unit.follow_up.trigger.kind)
      && <Link className="km-child" to={followUpTaskHref(plan.course_id, plan.edition_id, studentId, unit.id, unit.follow_up.trigger, classId)}>安排定向跟进 →</Link>}
    {unit.execution_support && <p>需要订正代码执行问题；编译错误不计入知识能力观察。</p>}
    {!!unit.prerequisite_ids.length && <><h3>学习路线中的先修要求</h3><ul>{unit.prerequisite_ids.map(id => {
      const prerequisite = plan.units.find(item => item.id === id);
      return <li key={id}>{prerequisite?.title || "本发布版尚未提供先修说明"}{prerequisite && ` · ${statusLabel[prerequisite.status]}`}</li>;
    })}</ul></>}
    <p>本轮进度与独立能力证据分别记录，路线完成不能确认课程目标达成。</p>
    {detailHref ? <Link className="km-child" to={detailHref}>查看该生个人学习详情 →</Link> : <>
      <Link className="km-child" to={`${planHref(plan.course_id, plan.edition_id)}#learning-unit-${encodeURIComponent(unit.id)}`}>查看我的学习路线 →</Link>
      {unit.status !== "locked" && unit.href && <Link className="km-child" to={unit.href}>{unit.status === "needs_content" ? "回顾已有讲解" : "学习这个知识点"} →</Link>}
    </>}
  </section>;
}

function StudentPointEvidence({ course, edition, node }: Scope) {
  const query = useAdaptivePlan(course, edition);
  const plan = query.error ? undefined : query.data;
  const mismatch = plan && (plan.course_id !== course || plan.edition_id !== edition);
  if (query.error || mismatch) return <ErrorBox error={query.error || new ApiError("学习证据与当前课程发布版不一致，请重新读取。", 200)} />;
  if (query.isLoading) return <Loading />;
  return plan ? <PointEvidence plan={plan} node={node} /> : <p role="status">暂时无法读取个人学习证据。</p>;
}

function TeacherPointEvidence({ course, edition, node, student, classId }: TeacherScope) {
  const query = useTeacherLearnerPlan(course, student, classId, edition);
  const plan: TeacherLearnerPlan | undefined = query.error ? undefined : query.data;
  const mismatch = plan && (plan.course_id !== course || plan.edition_id !== edition ||
    plan.subject?.id !== student || plan.class_id !== classId);
  if (query.error || mismatch) return <ErrorBox error={query.error || new ApiError("学习证据与当前学生、班级或课程发布版不一致，请重新读取。", 200)} />;
  if (query.isLoading) return <Loading />;
  const extra = new URLSearchParams({ student, map_node: node });
  if (classId) extra.set("class", classId);
  return plan ? <PointEvidence plan={plan} node={node} student={plan.subject.display_name} studentId={student} classId={classId}
    detailHref={teacherHref("overview", { courseId: course, editionId: edition }, extra)} />
    : <p role="status">暂时无法读取该生学习证据。</p>;
}

/** The published course map only joins the same learner projection used by the learning route. */
export default function KnowledgePointEvidence(props: Scope & { teacher: boolean; student: string; classId: string | null }) {
  if (!props.teacher) return <StudentPointEvidence {...props} />;
  if (!props.student) return <p className="notice">当前为课程公共结构。请从班级学情选择学生，再查看个人学习证据。</p>;
  return <TeacherPointEvidence {...props} />;
}
