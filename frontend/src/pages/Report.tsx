import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import { api, statusLabel } from "../api";
import { Badge, Chart, Empty, ErrorBox, Loading, PageTitle, Panel } from "../components";
import { planHref } from "../features/adaptive-learning/api";
import "./study-atelier.css";


type ReportData = {
  course_id?: string | null; edition_id?: string | null;
  trend: {
    id: string;
    at: string;
    score: number | null;
    status: string;
    problem_id: string;
    course_id?: string | null;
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
    course_id?: string | null; current_revision?: boolean;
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
  const [params] = useSearchParams();
  const course = params.get("course"), edition = course ? params.get("edition") : null;
  const query = new URLSearchParams();
  if (course) query.set("course_id", course);
  if (edition) query.set("expected_edition_id", edition);
  const report = useQuery({
    queryKey: ["report", course, edition],
    queryFn: () => api<ReportData>(`/learning/report${query.size ? `?${query}` : ""}`),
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
      color: ["#315b49"],
      animation: false,
      textStyle: { fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' },
      tooltip: { trigger: "axis", backgroundColor: "#fbf8ef", borderColor: "#c9c4b4", textStyle: { color: "#203b32" } },
      grid: { left: 42, right: 24, top: 28, bottom: 40 },
      xAxis: {
        type: "category",
        data: scored.map((_, i) => `第${i + 1}次`),
        axisLine: { lineStyle: { color: "#c9c4b4" } },
        axisTick: { show: false },
        axisLabel: { color: "#6b7062", fontSize: 11, margin: 14 },
      },
      yAxis: {
        type: "value", min: 0, max: 100,
        axisLabel: { color: "#6b7062", fontSize: 11 },
        splitLine: { lineStyle: { color: "#ded9ca", type: "dashed" } },
      },
      series: [
        {
          type: "line",
          smooth: false,
          data: scored.map((s) => s.score),
          symbolSize: 8,
          lineStyle: { width: 2 },
          itemStyle: { borderColor: "#fbf8ef", borderWidth: 2 },
          areaStyle: { opacity: 0.055 },
        },
      ],
    };
  }, [scored]);
  if (report.isLoading) return <Loading />;
  if (report.error) return <><ErrorBox error={report.error} />{course && <Link className="secondary" to={`/report?course=${encodeURIComponent(course)}`}>读取本课当前版本</Link>}</>;
  const data = report.data!;
  if (course && data.course_id !== course) return <ErrorBox error="学习记录返回的课程范围与当前选择不一致，请重新读取。" />;
  const submissionHref = (item: ReportData["trend"][number]) => {
    const query = new URLSearchParams({ submission: item.id });
    if (item.course_id || course) query.set("course", item.course_id || course!);
    if (edition && item.course_id === course) query.set("edition", edition);
    return `/practice/${encodeURIComponent(item.problem_id)}?${query}`;
  };
  const names = new Map(
    (Array.isArray(problems.data) ? problems.data : []).map((p) => [p.id, p.title]),
  );
  return (
    <div className="study-ledger">
      <PageTitle
        eyebrow="学习记录"
        title={course ? "本课程学习记录" : "我的学习记录"}
        description={course ? "当前课程范围内的真实提交与作答记录；历史修订单独标记。" : "全部可访问课程的真实提交、成绩与客观题作答记录。"}
        action={course ? <Link className="secondary" to="/report">查看全部课程记录</Link> : undefined}
      />
      {course && <p className="notice">当前只统计本课程。<Link className="text-link" to={planHref(course, data.edition_id)}>回到本课学习路线 →</Link></p>}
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
        <Panel title="从第一次练习开始" className="ledger-onboarding">
          <svg className="ledger-start-art" viewBox="0 0 200 140" fill="none" aria-hidden="true"><path d="M20 125h160M40 125V92h40v33m0-55h40v55m0-91h40v91" stroke="#406E41" strokeWidth="3" /><path d="M40 92h40v33H40z" fill="#BDD998" /><path d="M80 70h40v55H80z" fill="#A6CDD6" /><path d="M120 34h40v91h-40z" fill="#FFBD8D" /><path d="m30 64 52-28 31 7 40-25m-22-1 22 1-4 20" stroke="#406E41" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <p>目前还没有正式提交。阅读进度保存在课程里；完成正式提交后，这里会显示评测结果和成绩。</p>
          <div className="tags">
            <Link className="primary" to="/courses">进入课程</Link>
            <Link className="secondary" to="/practice">做一道练习</Link>
          </div>
        </Panel>
      )}
      {!!scored.length && (
        <Panel title="成绩趋势" className="ledger-trend">
          <Chart option={trendOption!} />
        </Panel>
      )}
      {data.objective_summary?.attempt_count ? (
        <Panel title="客观题记录" className="ledger-objective">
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
                    <td>{attempt.title}{attempt.current_revision === false && <Badge>历史题目修订</Badge>}</td>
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
      <Panel title="提交历史" className="ledger-history">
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
                      <Link to={submissionHref(t)}>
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
    </div>
  );
}
