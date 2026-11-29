import { Link } from "react-router-dom";
import { ArrowRight, Route } from "lucide-react";
import { LEVEL_LABEL, MODE_LABEL, planHref, useAdaptivePlan } from "./api";
import "./adaptive-learning.css";

export default function LearningContext({ courseId, editionId, sectionId }: { courseId?: string; editionId?: string | null; sectionId?: string }) {
  const query = useAdaptivePlan(courseId, editionId);
  if (!courseId) return null;
  const plan = !query.isError && query.data?.course_id === courseId
    && (!editionId || query.data.edition_id === editionId) ? query.data : undefined;
  const action = plan?.next_action;
  const unit = sectionId ? plan?.units.find(item => item.section_id === sectionId && item.status === "current") || plan?.units.find(item => item.section_id === sectionId)
    : plan?.units.find(item => item.id === action?.unit_id) || plan?.units.find(item => item.id === plan.current_unit_id);
  const level = unit?.level || plan?.level;
  return <section className="learning-context" aria-label="我的学习路线"><Route size={23} /><div><strong>{plan ? `${MODE_LABEL[plan.mode]} · ${level ? LEVEL_LABEL[level] : "按知识点调整"}` : query.isError ? "学习路线暂不可用" : "试试适合自己的学习路线"}</strong><p>{plan ? unit?.status === "locked" ? "这节课可以自由浏览；闯关进度需要先完成前面的检查。" : sectionId ? unit?.level_reason || unit?.reason || plan.reason : action?.reason || plan.reason : query.isError ? "可以继续阅读课程，稍后进入学习路线重新读取进度。" : "逐个知识点闯关，或先看全貌再逐轮深入。"}</p></div>{action?.href && !["advance", "complete", "content_issue"].includes(action.kind) && <Link className="primary" to={action.href}>{action.title}<ArrowRight size={14} /></Link>}<Link className="secondary" to={planHref(courseId, editionId)}>{plan ? "查看我的路线" : query.isError ? "重新查看路线" : "选择学习方式"}<ArrowRight size={14} /></Link></section>;
}
