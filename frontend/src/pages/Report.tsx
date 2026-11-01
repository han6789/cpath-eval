import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import { api, statusLabel } from "../api";
import {
  Badge,
  Chart,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
import type { State } from "../types";
type ReportData = {
  states: State[];
  trend: {
    id: string;
    at: string;
    score: number | null;
    status: string;
    problem_id: string;
  }[];
  errors: Record<string, number>;
  data_note: string;
  objective_summary?: {
    attempt_count: number;
    correct_count: number;
    accuracy: number | null;
    average_score: number | null;
    by_type: Record<string, { attempt_count: number; correct_count: number; accuracy: number | null; average_score: number | null }>;
  };
  objective_attempts?: {
    id: string;
    question_id: string;
    kind: string;
    title: string;
    score: number;
    points: number;
    correct: boolean;
    created_at: string;
    knowledge_points: { id: string; name: string }[];
  }[];
};
export default function Report() {
  const [filter, setFilter] = useState(""),
    [observedOnly, setObservedOnly] = useState(true),
    [selected, setSelected] = useState("");
  const history = useQuery({
    queryKey: ["knowledge-history", selected],
    queryFn: () =>
      api<{
        name: string;
        submissions: {
          id: string;
          problem_id: string;
          status: string;
          score: number | null;
          created_at: string;
          mastery_counted: boolean;
        }[];
        project_reviews: {
          id: string;
          project_id: string;
          score: number;
          review: string;
        }[];
      }>(`/learning/knowledge/${selected}/history`),
    enabled: !!selected,
  });
  const report = useQuery({
    queryKey: ["report"],
    queryFn: () => api<ReportData>("/learning/report"),
  });
  // 图表 option 按数据记忆化，筛选输入等无关重渲染不会触发图表重绘。
  const scored = useMemo(
    () => report.data?.trend.filter((t) => t.score !== null) ?? [],
    [report.data],
  );
  const trendOption = useMemo<EChartsOption | null>(() => {
    if (!scored.length) return null;
    return {
      color: ["#0f766e"],
      tooltip: { trigger: "axis" },
      grid: { left: 40, right: 20, top: 30, bottom: 40 },
      xAxis: {
        type: "category",
        data: scored.map((s, i) => `第${i + 1}次`),
      },
      yAxis: { type: "value", min: 0, max: 100 },
      series: [
        {
          type: "line",
          smooth: false,
          data: scored.map((s) => s.score),
          symbolSize: 8,
          areaStyle: { opacity: 0.08 },
        },
      ],
    };
  }, [scored]);
  const errorsOption = useMemo<EChartsOption | null>(() => {
    if (!report.data || !Object.keys(report.data.errors).length) return null;
    return {
      color: ["#e9b776", "#8bb9a7"],
      tooltip: {},
      xAxis: {
        type: "category",
        data: Object.keys(report.data.errors).map((s) =>
          s === "compile" ? "编译相关" : "边界或逻辑",
        ),
      },
      yAxis: { type: "value", minInterval: 1 },
      series: [
        {
          type: "bar",
          data: Object.values(report.data.errors),
          barWidth: 40,
        },
      ],
    };
  }, [report.data]);
  if (report.isLoading) return <Loading />;
  if (report.error) return <ErrorBox error={report.error} />;
  const data = report.data!,
    rows = data.states.filter(
      (s) =>
        (!filter || s.name.includes(filter) || s.chapter.includes(filter)) &&
        (!observedOnly || s.observations > 0),
    );
  return (
    <>
      <PageTitle
        eyebrow="EVIDENCE OF YOUR GROWTH"
        title="学习报告"
        description="通过提交历史理解进步，区分已经观测的证据和仍然未知的部分。"
      />
      <div className="notice">{data.data_note}</div>
      {!data.trend.length && <Panel title="从第一次真实练习开始">
        <p>目前没有正式提交记录。阅读位置会保存在课程中；完成练习并得到有效评测后，这里才会出现分数、趋势与知识证据。</p>
        <div className="tags"><Link className="primary" to="/courses">进入课程学习</Link><Link className="secondary" to="/practice">选择编程练习</Link></div>
      </Panel>}
      {!!data.trend.length && <div className="two-columns">
        <Panel title="客观评分趋势">
          {trendOption ? (
            <Chart option={trendOption} />
          ) : (
            <Empty>暂无有效评测分数。服务错误不会计入趋势。</Empty>
          )}
        </Panel>
        <Panel title="常见错误候选">
          {errorsOption ? (
            <Chart option={errorsOption} />
          ) : (
            <Empty>尚无错误诊断记录。</Empty>
          )}
        </Panel>
      </div>}
      {data.objective_summary?.attempt_count ? <Panel title="客观题学习记录">
        <div className="report-objective-summary">
          <div><span>作答次数</span><strong>{data.objective_summary.attempt_count}</strong></div>
          <div><span>正确率</span><strong>{data.objective_summary.accuracy == null ? "—" : `${Math.round(data.objective_summary.accuracy * 100)}%`}</strong></div>
          <div><span>平均得分</span><strong>{data.objective_summary.average_score == null ? "—" : `${Math.round(data.objective_summary.average_score)}分`}</strong></div>
        </div>
        <p className="fine">客观题成绩独立记录，不计入编程掌握度或动态学习路径。</p>
        <div className="table-scroll"><table><thead><tr><th>时间</th><th>题型</th><th>题目</th><th>结果</th><th>关联知识点</th></tr></thead><tbody>
          {(data.objective_attempts || []).slice().reverse().slice(0, 12).map((attempt) => <tr key={attempt.id}><td>{new Date(attempt.created_at).toLocaleString("zh-CN")}</td><td>{({ single_choice: "单选", multiple_choice: "多选", true_false: "判断", fill_blank: "填空" } as Record<string, string>)[attempt.kind] || attempt.kind}</td><td>{attempt.title}</td><td><Badge tone={attempt.correct ? "mint" : "amber"}>{attempt.correct ? "正确" : "需复习"} · {attempt.score}/{attempt.points}</Badge></td><td>{attempt.knowledge_points.map((point) => point.name).join("、") || "—"}</td></tr>)}
        </tbody></table></div>
      </Panel> : null}
      <Panel title="知识点掌握明细">
        <div className="filter-bar">
          <input
            aria-label="筛选报告知识点"
            placeholder="搜索知识点或章节…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={observedOnly}
              onChange={(e) => setObservedOnly(e.target.checked)}
            />
            只看有提交证据的知识点
          </label>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>知识点</th>
                <th>章节</th>
                <th>掌握度推断</th>
                <th>近似置信区间</th>
                <th>观测次数</th>
                <th>来源</th>
                <th>历史证据</th>
              </tr>
            </thead>
            <tbody>
              {!rows.length && <tr><td colSpan={7}>当前筛选下没有学习证据。未观测知识点不会显示为成绩；可取消“只看有提交证据的知识点”查看待学内容。</td></tr>}
              {rows.map((s) => (
                <tr key={s.knowledge_id}>
                  <td>
                    <Link to={`/graph?center=${s.knowledge_id}`}>{s.name}</Link>
                  </td>
                  <td>{s.chapter}</td>
                  <td>
                    {s.observations ? (
                      <Badge tone={s.mastery >= 0.6 ? "mint" : "amber"}>
                        {Math.round(s.mastery * 100)}%
                      </Badge>
                    ) : (
                      "未观测"
                    )}
                  </td>
                  <td>
                    {s.observations
                      ? s.confidence_interval
                          .map((n) => `${Math.round(n * 100)}%`)
                          .join(" ~ ")
                      : "—"}
                  </td>
                  <td>{s.observations}</td>
                  <td>{s.observations ? "提交证据" : "未观测先验"}</td>
                  <td>
                    <button
                      className="text-link"
                      onClick={() => setSelected(s.knowledge_id)}
                    >
                      查看历史
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="fine">
          区间使用 Beta 后验的正态近似，尚未经过教学效度校准，不能作为考试成绩。
        </p>
      </Panel>
      {selected && (
        <Panel title={`${history.data?.name || selected} · 历史证据`}>
          {history.isLoading ? (
            <Loading />
          ) : history.error ? (
            <ErrorBox error={history.error} />
          ) : (
            <>
              {history.data?.submissions.length ? (
                history.data.submissions.map((s) => (
                  <div className="history-evidence" key={s.id}>
                    <Link
                      className="text-link"
                      to={`/practice/${s.problem_id}?submission=${s.id}`}
                    >
                      {new Date(s.created_at).toLocaleString("zh-CN")} ·{" "}
                      {statusLabel[s.status]} · {s.score ?? "未评分"}
                    </Link>
                    <p className="fine">
                      {s.mastery_counted
                        ? "本次计入掌握度更新"
                        : "本次未重复计入掌握度"}
                    </p>
                  </div>
                ))
              ) : (
                <Empty>该知识点暂无自动评测记录。</Empty>
              )}
              {history.data?.project_reviews.map((w) => (
                <div className="history-evidence" key={w.id}>
                  <Link to={`/projects/${w.project_id}`}>
                    项目审核 {w.score}分
                  </Link>
                  <p>{w.review}</p>
                </div>
              ))}
            </>
          )}
        </Panel>
      )}
      <Panel title="提交历史">
        {data.trend.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>题目</th>
                  <th>状态</th>
                  <th>分数</th>
                </tr>
              </thead>
              <tbody>
                {[...data.trend].reverse().map((t) => (
                  <tr key={t.id}>
                    <td>{new Date(t.at).toLocaleString("zh-CN")}</td>
                    <td>
                      <Link to={`/practice/${t.problem_id}?submission=${t.id}`}>
                        {t.problem_id} →
                      </Link>
                    </td>
                    <td>{statusLabel[t.status]}</td>
                    <td>{t.score ?? "未评分"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>提交练习后会在这里记录每次尝试。</Empty>
        )}
      </Panel>
    </>
  );
}
