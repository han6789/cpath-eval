import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import { api, statusLabel } from "../api";
import { Badge, Chart, Empty, ErrorBox, Loading, PageTitle, Panel } from "../components";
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

// 掌握度只给学生三档结论，不展示后验分布和统计区间。
function level(state: State) {
  if (!state.observations) return { label: "未开始", tone: "neutral" };
  return state.mastery >= 0.6
    ? { label: "已掌握", tone: "mint" }
    : { label: "需巩固", tone: "amber" };
}

export default function Report() {
  const [filter, setFilter] = useState("");
  const [showAll, setShowAll] = useState(false);
  const report = useQuery({
    queryKey: ["report"],
    queryFn: () => api<ReportData>("/learning/report"),
  });
  const problems = useQuery({
    queryKey: ["problems"],
    queryFn: () => api<{ id: string; title: string }[]>("/problems"),
  });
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
      xAxis: { type: "category", data: scored.map((_, i) => `第${i + 1}次`) },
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
  if (report.isLoading) return <Loading />;
  if (report.error) return <ErrorBox error={report.error} />;
  const data = report.data!;
  const names = new Map(
    (Array.isArray(problems.data) ? problems.data : []).map((p) => [p.id, p.title]),
  );
  const observed = data.states.filter((s) => s.observations > 0);
  const visible = showAll || !observed.length ? data.states : observed;
  const rows = visible
    .filter((s) => !filter || s.name.includes(filter) || s.chapter.includes(filter))
    .sort((a, b) => (b.observations > 0 ? 1 : 0) - (a.observations > 0 ? 1 : 0));
  return (
    <>
      <PageTitle
        eyebrow="学习记录"
        title="我的学习记录"
        description="提交记录、题目反馈和已掌握的知识点都汇总在这里。"
      />
      <div className="stats-grid">
        <div className="stat-card">
          <div><span>已完成练习</span></div>
          <strong>{data.trend.length}</strong>
          <small>次正式提交</small>
        </div>
        <div className="stat-card">
          <div><span>全部通过</span></div>
          <strong>{data.trend.filter((t) => t.status === "accepted").length}</strong>
          <small>次评测</small>
        </div>
        <div className="stat-card">
          <div><span>已掌握知识点</span></div>
          <strong>{observed.filter((s) => s.mastery >= 0.6).length}</strong>
          <small>有评测证据</small>
        </div>
        <div className="stat-card">
          <div><span>客观题正确率</span></div>
          <strong>
            {data.objective_summary?.accuracy == null
              ? "—"
              : `${Math.round(data.objective_summary.accuracy * 100)}%`}
          </strong>
          <small>{data.objective_summary?.attempt_count ?? 0} 次作答</small>
        </div>
      </div>
      {!data.trend.length && (
        <Panel title="从第一次练习开始">
          <p>目前还没有正式提交。阅读进度会保存在课程里；完成练习并得到评测后，这里会出现成绩和知识点记录。</p>
          <div className="tags">
            <Link className="primary" to="/courses">进入课程</Link>
            <Link className="secondary" to="/practice">做一道练习</Link>
          </div>
        </Panel>
      )}
      {!!scored.length && (
        <Panel title="成绩趋势">
          <Chart option={trendOption!} />
        </Panel>
      )}
      <Panel title="知识点状态">
        {data.states.length ? (
          <>
            <div className="filter-bar">
              <input
                aria-label="搜索知识点"
                placeholder="搜索知识点…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={showAll}
                  onChange={(e) => setShowAll(e.target.checked)}
                />
                显示还没开始的知识点
              </label>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>知识点</th>
                    <th>章节</th>
                    <th>状态</th>
                    <th>练习次数</th>
                    <th>查看</th>
                  </tr>
                </thead>
                <tbody>
                  {!rows.length && (
                    <tr><td colSpan={5}>没有匹配的知识点。</td></tr>
                  )}
                  {rows.map((s) => {
                    const lv = level(s);
                    return (
                      <tr key={s.knowledge_id}>
                        <td>{s.name}</td>
                        <td>{s.chapter}</td>
                        <td><Badge tone={lv.tone}>{lv.label}</Badge></td>
                        <td>{s.observations}</td>
                        <td>
                          <Link className="text-link" to={`/graph?center=${s.knowledge_id}`}>
                            相关题目 →
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="fine">状态依据真实评测结果更新；没有练习过的知识点不会显示为已掌握。</p>
          </>
        ) : (
          <Empty>
            <p>还没有知识点掌握记录。完成一道练习后，这里会显示你掌握的内容。</p>
            <Link className="primary" to="/practice">去练习</Link>
          </Empty>
        )}
      </Panel>
      {data.objective_summary?.attempt_count ? (
        <Panel title="客观题记录">
          <p className="fine">客观题单独记录，不影响编程练习的掌握度。</p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th>时间</th><th>题目</th><th>结果</th><th>知识点</th></tr>
              </thead>
              <tbody>
                {(data.objective_attempts || []).slice().reverse().slice(0, 10).map((attempt) => (
                  <tr key={attempt.id}>
                    <td>{new Date(attempt.created_at).toLocaleString("zh-CN")}</td>
                    <td>{attempt.title}</td>
                    <td>
                      <Badge tone={attempt.correct ? "mint" : "amber"}>
                        {attempt.correct ? "正确" : "需复习"}
                      </Badge>
                    </td>
                    <td>{attempt.knowledge_points.map((point) => point.name).join("、") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
      <Panel title="提交历史">
        {data.trend.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th>时间</th><th>题目</th><th>状态</th><th>分数</th></tr>
              </thead>
              <tbody>
                {[...data.trend].reverse().map((t) => (
                  <tr key={t.id}>
                    <td>{new Date(t.at).toLocaleString("zh-CN")}</td>
                    <td>
                      <Link to={`/practice/${t.problem_id}?submission=${t.id}`}>
                        {names.get(t.problem_id) || "查看题目"} →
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
