import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import { api, statusLabel } from "../api";
import { Badge, Chart, Empty, ErrorBox, Loading, PageTitle, Panel } from "../components";


type ReportData = {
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

export default function Report() {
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
  return (
    <>
      <PageTitle
        eyebrow="学习记录"
        title="我的学习记录"
        description="查看真实提交、成绩与客观题作答记录。"
      />
      <div className="stats-grid">
        <div className="stat-card">
          <div><span>正式提交</span></div>
          <strong>{data.trend.length}</strong>
          <small>次正式提交</small>
        </div>
        <div className="stat-card">
          <div><span>全部通过</span></div>
          <strong>{data.trend.filter((t) => t.status === "accepted").length}</strong>
          <small>次评测</small>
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
          <p>目前还没有正式提交。阅读进度保存在课程里；完成正式提交后，这里会显示评测结果和成绩。</p>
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
      {data.objective_summary?.attempt_count ? (
        <Panel title="客观题记录">
          <p className="fine">客观题与编程题分别记录，成绩来自实际作答。</p>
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
