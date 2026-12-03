import { Link } from "react-router-dom";
import { teacherHref } from "../../app/navigation";
import type { AdaptivePlan, AdaptiveUnit } from "./api";

const labels = {
  needs_correction: "有直接作答困难待订正",
  awaiting_independent_check: "已订正，待独立复评",
  execution_support: "代码执行问题待核对",
  recent_success: "近期有独立成功，可作反证",
  observed: "已有独立观察，需结合范围核对",
  historical_only: "只有历史记录，近期证据不足",
  unobserved: "尚无独立观察，不能判为薄弱",
};

/** Present the server's bounded graph projection without creating a second learning policy. */
export default function RemediationEvidence({ unit, plan, teacher }: {
  unit: AdaptiveUnit; plan: AdaptivePlan; teacher?: { studentId: string; classId?: string | null };
}) {
  const value = unit.remediation;
  if (!value) return null;
  const names = new Map(plan.units.map(item => [item.id, item.title]));
  return <section className="learning-ability learning-remediation" aria-label={`${unit.title}的先修检查候选`}>
    <strong>先修检查候选</strong><p>{value.reason}</p>
    <small>候选来自本版课程关系；下游作答困难不能证明先修薄弱，也不会改变先修能力或本轮进度。</small>
    {value.candidates.length ? <ul>{value.candidates.map(candidate => {
      const params = teacher ? new URLSearchParams({ student: teacher.studentId, knowledge: candidate.knowledge_id }) : null;
      if (params && teacher?.classId) params.set("class", teacher.classId);
      return <li key={candidate.knowledge_id}>
        <h5>{candidate.title} · {labels[candidate.evidence_state]}</h5>
        <p>{candidate.reason}</p>
        <small>回溯路径：{candidate.path.map(id => names.get(id) || "课程知识点").join(" ← ")}</small>
        {!!candidate.relation_reasons.length && <small>课程关系依据：{candidate.relation_reasons.join("；")}</small>}
        {teacher && params ? <Link className="text-link" to={teacherHref("tasks", { courseId: plan.course_id, editionId: plan.edition_id || undefined }, params)}>安排{candidate.title}的普通检查 →</Link>
          : <div className="learning-remediation-actions">
            {candidate.status !== "locked" && candidate.href && <Link className="text-link" to={candidate.href}>回顾{candidate.title}的讲解 →</Link>}
            {candidate.status !== "locked" && candidate.check && <Link className="text-link" to={candidate.check.href}>检查：{candidate.check.title} →</Link>}
            {candidate.status === "locked" && <small>本点先修要求尚未完成，请先按原学习路线推进。</small>}
            {candidate.status !== "locked" && !candidate.check && <small>当前没有可用的检查入口，可回顾讲解并请教师核对。</small>}
          </div>}
      </li>;
    })}</ul> : <p>本版课程没有可回溯的先修检查候选，请先订正当前作答并核对讲解。</p>}
    {!!value.common_patterns.length && <details><summary>课程整理的常见困难候选</summary>
      <p>以下为教师整理的课程关联，尚未观察为该生的错因。</p>
      <ul>{value.common_patterns.map(pattern => <li key={pattern.id}><strong>{pattern.title}</strong><p>{pattern.reason}</p></li>)}</ul>
    </details>}
    {value.truncated && <small>已按深度 {value.limits.max_depth}、最多 {value.limits.max_candidates} 个先修点及常见困难候选上限截断，请结合完整课程关系核对。</small>}
  </section>;
}
