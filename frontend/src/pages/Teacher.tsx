import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Download, GraduationCap, Users } from "lucide-react";
import { api, token } from "../api";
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
import ResourceManager from "./teacher/ResourceManager";
import GraphManager from "./teacher/GraphManager";
import ProjectReviews from "./teacher/ProjectReviews";
import CourseMaterials from "./teacher/CourseMaterials";
import CurriculumManager from "./teacher/CurriculumManager";
type Student = {
  id: string;
  display_name: string;
  observed_knowledge: number;
  mean_mastery: number | null;
  submissions: number;
  states: State[];
};
type Overview = {
  classes: { id: string; title: string }[];
  students: Student[];
  errors: Record<string, number>;
  submission_count: number;
  accepted_count: number;
  data_note: string;
};
export default function Teacher() {
  const [tab, setTab] = useState("overview"),
    [selected, setSelected] = useState("");
  const overview = useQuery({
    queryKey: ["teacher-overview"],
    queryFn: () => api<Overview>("/teacher/overview"),
  });
  const detail = useQuery({
    queryKey: ["teacher-student", selected],
    queryFn: () =>
      api<{
        states: State[];
        submissions: { id: string; status: string; score: number | null }[];
      }>(`/teacher/students/${selected}`),
    enabled: !!selected,
  });
  const download = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/v1/teacher/report.csv", {
        headers: { Authorization: `Bearer ${token()}` },
      });
      if (!response.ok) throw new Error("报告导出失败");
      const url = URL.createObjectURL(await response.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = "cpatheval-report.csv";
      a.click();
      URL.revokeObjectURL(url);
    },
  });
  const d = overview.data;
  const labels = Array.from(
    new Set(d?.students.flatMap((s) => s.states.map((k) => k.name))),
  );
  return (
    <>
      <PageTitle
        eyebrow="TEACH WITH EVIDENCE"
        title="教师管理工作台"
        description="查看所属班级的学习证据，管理资源并给出可追溯的教学反馈。"
        action={
          <button
            className="secondary"
            disabled={download.isPending}
            onClick={() => download.mutate()}
          >
            <Download size={16} />
            导出学习报告
          </button>
        }
      />
      {download.error && <ErrorBox error={download.error} />}
      <div className="tabs page-tabs">
        {[
          ["overview", "班级分析"],
          ["problems", "题目管理"],
          ["projects", "项目管理"],
          ["graph", "图谱管理"],
          ["curriculum", "课程编排"],
          ["reviews", "项目审核"],
          ["materials", "课程资料"],
        ].map(([id, label]) => (
          <button
            className={tab === id ? "active" : ""}
            key={id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "overview" ? (
        overview.isLoading ? (
          <Loading />
        ) : overview.error ? (
          <ErrorBox error={overview.error} />
        ) : (
          d && (
            <>
              <div className="notice">{d.data_note}</div>
              <div className="stats-grid">
                <div className="stat-card">
                  <div>
                    我的班级
                    <GraduationCap size={20} />
                  </div>
                  <strong>{d.classes.length}</strong>
                  <small>
                    {d.classes.map((c) => c.title).join("、") || "暂无所属班级"}
                  </small>
                </div>
                <div className="stat-card">
                  <div>
                    班级学生
                    <Users size={20} />
                  </div>
                  <strong>{d.students.length}</strong>
                  <small>仅所属班级</small>
                </div>
                <div className="stat-card">
                  <div>提交总数</div>
                  <strong>{d.submission_count}</strong>
                  <small>实际提交记录</small>
                </div>
                <div className="stat-card">
                  <div>功能测试全部通过</div>
                  <strong>{d.accepted_count}</strong>
                  <small>按提交统计，非考试成绩</small>
                </div>
              </div>
              <div className="two-columns">
                <Panel title="知识掌握热力图">
                  {labels.length ? (
                    <Chart
                      height={330}
                      option={{
                        tooltip: { position: "top" },
                        grid: { left: 90, right: 15, bottom: 95, top: 15 },
                        xAxis: {
                          type: "category",
                          data: labels,
                          axisLabel: { rotate: 50 },
                        },
                        yAxis: {
                          type: "category",
                          data: d.students.map((s) => s.display_name),
                        },
                        visualMap: {
                          min: 0,
                          max: 1,
                          calculable: true,
                          orient: "horizontal",
                          left: "center",
                          bottom: 0,
                          inRange: { color: ["#f4dcc0", "#f6f6ec", "#73b99d"] },
                        },
                        series: [
                          {
                            type: "heatmap",
                            data: d.students.flatMap((s, y) =>
                              s.states.map((k) => [
                                labels.indexOf(k.name),
                                y,
                                k.mastery,
                              ]),
                            ),
                          },
                        ],
                      }}
                    />
                  ) : (
                    <Empty>暂无实际提交，热力图将在评测后生成。</Empty>
                  )}
                </Panel>
                <Panel title="高频错误候选">
                  {Object.keys(d.errors).length ? (
                    <Chart
                      option={{
                        tooltip: {},
                        xAxis: {
                          type: "category",
                          data: Object.keys(d.errors).map((k) =>
                            k === "compile" ? "编译相关" : "边界/逻辑",
                          ),
                        },
                        yAxis: { type: "value", minInterval: 1 },
                        series: [
                          {
                            type: "bar",
                            data: Object.values(d.errors),
                            itemStyle: { color: "#0f766e" },
                            barWidth: 38,
                          },
                        ],
                      }}
                    />
                  ) : (
                    <Empty>目前没有错误诊断证据。</Empty>
                  )}
                </Panel>
              </div>
              <Panel title="学生学习情况">
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>学生</th>
                        <th>有效观测知识</th>
                        <th>平均掌握度推断</th>
                        <th>提交次数</th>
                        <th>详情</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.students.map((s) => (
                        <tr key={s.id}>
                          <td>{s.display_name}</td>
                          <td>{s.observed_knowledge}</td>
                          <td>
                            {s.mean_mastery !== null
                              ? `${Math.round(s.mean_mastery * 100)}%`
                              : "未观测"}
                          </td>
                          <td>{s.submissions}</td>
                          <td>
                            <button
                              className="text-link"
                              onClick={() => setSelected(s.id)}
                            >
                              查看证据 →
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
              {selected && (
                <Panel title="学生证据详情">
                  {detail.isLoading ? (
                    <Loading />
                  ) : detail.error ? (
                    <ErrorBox error={detail.error} />
                  ) : (
                    <>
                      <div className="tags">
                        {detail.data?.states
                          .filter((s) => s.observations)
                          .map((s) => (
                            <Badge key={s.knowledge_id}>
                              {s.name} {Math.round(s.mastery * 100)}% ·{" "}
                              {s.observations}次
                            </Badge>
                          ))}
                      </div>
                      <p>
                        {detail.data?.submissions.length
                          ? `实际提交 ${detail.data.submissions.length} 次`
                          : "该学生暂无实际提交。"}
                      </p>
                    </>
                  )}
                </Panel>
              )}
            </>
          )
        )
      ) : tab === "curriculum" ? (
        <CurriculumManager />
      ) : tab === "materials" ? (
        <CourseMaterials />
      ) : tab === "graph" ? (
        <GraphManager />
      ) : tab === "reviews" ? (
        <ProjectReviews />
      ) : (
        <ResourceManager kind={tab as "problems" | "projects"} key={tab} />
      )}
    </>
  );
}
