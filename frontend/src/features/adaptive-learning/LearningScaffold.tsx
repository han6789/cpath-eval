import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, BookOpen, ChevronDown, ChevronUp, ListChecks } from "lucide-react";
import type { StudentLessonBlock } from "../../studentLearningTypes";
import { useAdaptivePlan } from "./api";
import type { AdaptiveTask } from "./api";
import "./adaptive-learning.css";

const stepGuide: Record<StudentLessonBlock["type"], { title: string; hint: string }> = {
  objective: { title: "先明确学习目标", hint: "先看教师列出的目标，想一想这一节要解决什么问题。" },
  explanation: { title: "理解这一段讲解", hint: "一次读这一段。找出关键概念，再试着用自己的话解释。" },
  code: { title: "读懂一个代码例子", hint: "先找输入和变量，再按代码顺序观察它们怎样变化，最后核对教师说明。" },
  pitfall: { title: "核对一个常见错误", hint: "先比较错误与更正写法，再看看反例在哪一步产生了不同结果。" },
  check: { title: "停下来想一想", hint: "先独立思考教师的问题；不确定时可以回顾前面的讲解。" },
  visualization: { title: "一步步观察变化", hint: "暂停在每一步，观察变量、位置或流程的变化，再继续演示。" },
};

function chooseTask(tasks: AdaptiveTask[], level: "support" | "challenge") {
  return tasks.filter(task => (task.status !== "passed" || task.latest_status === "retry" || task.round_passed === false)
    && (level === "support" ? task.difficulty <= 2 : task.difficulty >= 3))
    .sort((a, b) => Number(b.recommended) - Number(a.recommended)
      || Number(b.latest_status === "retry") - Number(a.latest_status === "retry")
      || (level === "support" ? a.difficulty - b.difficulty : b.difficulty - a.difficulty))[0];
}

/** Navigation over the teacher's existing blocks; never marks reading or submits evidence. */
export default function LearningScaffold({ courseId, editionId, sectionId, blocks }: {
  courseId?: string; editionId?: string | null; sectionId?: string; blocks: StudentLessonBlock[];
}) {
  const query = useAdaptivePlan(courseId, editionId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(true);
  const plan = query.data;
  if (!plan || query.isError || !plan.edition_id || plan.course_id !== courseId
    || editionId && plan.edition_id !== editionId) return null;
  const units = plan.units.filter(unit => unit.section_id === sectionId && unit.status !== "locked" && unit.status !== "needs_content");
  const local = units.find(unit => unit.id === plan.next_action?.unit_id) || units.find(unit => unit.level === "support") || units[0];
  if (!local) return null;
  const level = local?.level || plan.level;
  if (level === "standard") return null;
  const tasks = local?.tasks || [];
  const suggested = plan.next_action && units.some(unit => unit.id === plan.next_action!.unit_id)
    && ["practice", "review"].includes(plan.next_action.kind) ? plan.next_action : null;
  if (level === "challenge") {
    const task = chooseTask(tasks, "challenge");
    return suggested?.href || task ? <p className="learning-challenge-shortcut"><ListChecks size={16} /><span>{local?.level_reason || "准备好进一步检验理解了吗？"}</span><Link to={suggested?.href || task!.href}>{suggested?.title || "可直接尝试进阶检查"}<ArrowRight size={14} /></Link></p> : null;
  }
  if (!blocks.length) return null;
  const selectedIndex = Math.max(0, blocks.findIndex(block => block.id === selectedId));
  const current = blocks[selectedIndex];
  const guide = stepGuide[current.type];
  const check = chooseTask(tasks, "support");
  const goTo = (index: number) => {
    const block = blocks[index];
    if (!block) return;
    setSelectedId(block.id);
    document.getElementById(`block-${block.id}`)?.scrollIntoView?.({ block: "start", behavior: "auto" });
  };
  return <section className={`learning-scaffold${expanded ? "" : " compact"}`} aria-label="分步阅读支持">
    <header><span><BookOpen size={17} /><strong>把这一节分成小步</strong></span><button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? "收起提示" : "展开提示"}{expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</button></header>
    <p className="learning-scaffold-current" role="status">第 {selectedIndex + 1} / {blocks.length} 步 · {guide.title}</p>
    {expanded && <>
      <p className="learning-scaffold-hint">{guide.hint}</p>
      <label className="learning-scaffold-select">选择阅读小步<select aria-label="选择分步阅读内容" value={current.id} onChange={event => goTo(blocks.findIndex(block => block.id === event.target.value))}>{blocks.map((block, index) => <option key={block.id} value={block.id}>{index + 1}. {stepGuide[block.type].title}</option>)}</select></label>
      <div className="learning-scaffold-controls"><button className="secondary" type="button" aria-controls={`block-${current.id}`} onClick={() => goTo(selectedIndex)}><BookOpen size={15} />先看这一段</button><button className="secondary" type="button" disabled={selectedIndex === 0} onClick={() => goTo(selectedIndex - 1)}><ArrowLeft size={15} />回顾上一步</button><button className="primary" type="button" disabled={selectedIndex === blocks.length - 1} onClick={() => goTo(selectedIndex + 1)}>下一步<ArrowRight size={15} /></button>{(suggested?.href || check) && <Link className="text-link" to={suggested?.href || check!.href}>{suggested?.title || "去基础检查"}<ArrowRight size={14} /></Link>}</div>
      <small>沿用教师已有正文，你仍可自由阅读；步骤切换不会确认已阅。</small>
    </>}
  </section>;
}
