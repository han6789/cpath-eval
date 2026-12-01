import type { LearningFollowUp } from "./api";

const labels = {
  needs_correction: "作答需订正",
  awaiting_independent_check: "已订正 · 待独立复评",
  independently_checked: "已通过一次独立检查",
};

export default function FollowUpEvidence({ followUp, title }: { followUp?: LearningFollowUp; title: string }) {
  if (!followUp || followUp.state === "none") return null;
  return <section className="learning-ability" aria-label={`${title}的订正与复评`}>
    <strong>{labels[followUp.state]}</strong><p>{followUp.reason}</p>
    {followUp.state === "awaiting_independent_check" && <small>本轮完成记录保留，可以继续学习。新题的独立作答或间隔至少 24 小时的合规复查用于后续核对。</small>}
    {followUp.state === "independently_checked" && <small>本次检查用于解除这项跟进；知识掌握仍需结合证据范围判断。</small>}
  </section>;
}
