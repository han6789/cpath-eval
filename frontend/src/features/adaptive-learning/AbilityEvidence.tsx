import type { LearnerAbility } from "./api";

const stateLabel = { unobserved: "等待独立检查", review_due: "该安排一次复习", developing: "继续巩固", consolidating: "逐步积累证据" };
const band = (value: number) => value < .35 ? "较低" : value < .65 ? "中等" : "较高";
const date = (value: string) => new Date(value).toLocaleDateString("zh-CN");

/** Model uncertainty stays separate from course completion and assessment scores. */
export default function AbilityEvidence({ ability, title }: { ability?: LearnerAbility; title: string }) {
  if (!ability) return null;
  const observed = ability.state !== "unobserved" && ability.interval !== null;
  const historical = ability.evidence_window === "historical_only";
  return <section className={`learning-ability ${ability.review_due ? "review-due" : ""}`} aria-label={`${title}的学习证据`}>
    <div className="learning-ability-heading"><strong>{historical ? "近期无独立检查，先回顾一下" : stateLabel[ability.state]}</strong><span>{ability.confidence === "limited" ? "证据有限" : "已有多项观察"}</span></div>
    <p>{observed ? `${ability.independent_observations} 次独立观察 · ${ability.distinct_items} 道不同检查` : historical ? `历史做过 ${ability.historical_distinct_items ?? 0} 道不同检查；近期证据不足，先安排复习。` : "尚无足够独立作答，不显示能力分数。"}</p>
    {historical && ability.last_activity_at && <p>上次作答 · {date(ability.last_activity_at)}</p>}
    {observed && ability.interval && <p>参考题预计表现范围：{band(ability.interval[0])} — {band(ability.interval[1])}{ability.interval[1] - ability.interval[0] > .4 ? "（范围较宽）" : ""}</p>}
    {ability.review_due_at && <p className="learning-review-date">{ability.review_due ? "已到复习时间" : "下次复习"} · {date(ability.review_due_at)}</p>}
    {ability.schedule_reason && <p>{ability.schedule_reason}</p>}
    <details><summary>这些建议怎样产生</summary><p>{ability.note}</p><p>参考题为难度 2 的自由作答题。范围表示 90% 模型区间，模型尚未用本课程的真实学习结果校准；它用于安排练习，不能当作成绩或掌握认证。</p><p>同题即时重复不会不断增加独立证据；一道题涉及多个知识点时，证据按关联知识点分摊，不把整份证据重复计入每一点。阅读、聊天和自测不加入能力推断。</p></details>
  </section>;
}
