import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { teacherHref, type TeacherWorkspace } from "../app/navigation";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Download, GraduationCap, Users } from "lucide-react";
import type { EChartsOption } from "echarts";
import { api, apiBlob, downloadBlob } from "../api";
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
import CourseKnowledgeGraph from "./teacher/CourseKnowledgeGraph";
import TeachingHome from "./teacher/TeachingHome";
import CourseManagement from "./teacher/CourseManagement";
import MaterialsWorkspace from "./teacher/MaterialsWorkspace";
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
export default function Teacher({ workspace }: { workspace?: TeacherWorkspace } = {}) {
  const [params] = useSearchParams();
  const route = useParams(), navigate = useNavigate();
  const requested = workspace || params.get("workspace") || "home";
  const tab = ["home", "courses", "materials", "curriculum", "graph", "problems", "overview", "projects", "reviews", "legacy-graph"].includes(requested) ? requested : "home";
  const course = route.courseId || params.get("course") || "";
  const editionId = params.get("edition") || undefined;
  const setTab = (value: string) => navigate(teacherHref(value, { courseId: course, editionId }));
  const setCourse = (value: string) => navigate(teacherHref(tab, { courseId: value, editionId: value === course ? editionId : undefined }), { replace: true });
  const [selected, setSelected] = useState("");
  const [planning, setPlanning] = useState<"extract" | "edit">(course ? "edit" : "extract");
  const [planningStarted, setPlanningStarted] = useState(tab === "curriculum");
  useEffect(() => { if (tab === "curriculum") setPlanningStarted(true); }, [tab]);
  const overview = useQuery({
    queryKey: ["teacher-overview"],
    queryFn: () => api<Overview>("/teacher/overview"),
    enabled: tab === "overview",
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
    mutationFn: async () =>
      downloadBlob(
        await apiBlob("/teacher/report.csv", "报告导出失败"),
        "cpatheval-report.csv",
      ),
  });
  const d = overview.data;
  const labels = useMemo(
    () => Array.from(new Set(d?.students.flatMap((s) => s.states.map((k) => k.name)) ?? [])),
    [d?.students],
  );
  const heatmapOption = useMemo<EChartsOption | null>(() => {
    if (!d || !labels.length) return null;
    return {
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
            s.states.map((k) => [labels.indexOf(k.name), y, k.mastery]),
          ),
        },
      ],
    };
  }, [d, labels]);
  const errorsOption = useMemo<EChartsOption | null>(() => {
    if (!d || !Object.keys(d.errors).length) return null;
    return {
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
    };
  }, [d]);
  return (
    <>
      {!(tab === "curriculum" && planning === "edit") && <PageTitle
        eyebrow="教学管理"
        title={({ home: "教学工作台", courses: "我的课程", materials: "课程资料", curriculum: "AI 课程规划与发布", graph: "课程知识图谱", problems: "题目管理", overview: "学习分析", projects: "实践项目管理", reviews: "项目审核" } as Record<string, string>)[tab] || "知识库维护"}
        description={tab === "home" ? "课程建设、AI 辅助教学与真实学习反馈，都从这里开始。" : tab === "courses" ? "管理课程与学生，继续备课或发布新的教学内容。" : tab === "overview" ? "查看全部授权班级的真实学习记录；此页统计不按当前课程筛选。" : tab === "materials" ? "上传大纲、教材或课件，查看解析与索引结果，再开始 AI 课程规划。" : "从真实资料到课程发布，按步骤完成教学准备。"}
        action={
          tab === "overview" ?
          <button
            className="secondary"
            disabled={download.isPending}
            onClick={() => download.mutate()}
          >
            <Download size={16} />
            导出学习报告
          </button>
          : undefined
        }
      />}
      {download.error && <ErrorBox error={download.error} />}
      {!["home", "courses", "curriculum"].includes(tab) && <div className="tabs page-tabs teacher-workflow-tabs">
        {[
          ["materials", "1 · 课程资料"],
          ["curriculum", "2 · AI 课程规划与发布"],
          ["graph", "3 · 课程知识图谱"],
          ["problems", "4 · 题目管理"],
          ["overview", "5 · 学习反馈"],
        ].map(([id, label]) => (
          <button
            className={tab === id ? "active" : ""}
            key={id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>}
      {tab === "home" ? <TeachingHome /> : tab === "courses" ? <CourseManagement /> : tab === "overview" ? (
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
                  {heatmapOption ? (
                    <Chart height={330} option={heatmapOption} />
                  ) : (
                    <Empty>暂无实际提交，热力图将在评测后生成。</Empty>
                  )}
                </Panel>
                <Panel title="高频错误候选">
                  {errorsOption ? (
                    <Chart option={errorsOption} />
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
      ) : tab === "curriculum" ? null : tab === "materials" ? (
        <>
          <MaterialsWorkspace key={course} course={course} onCourseChange={setCourse} />
        </>
      ) : tab === "graph" ? (
        <CourseKnowledgeGraph key={course} initialCourseId={course} onCourseChange={setCourse} />
      ) : tab === "legacy-graph" ? (
        <GraphManager />
      ) : tab === "reviews" ? (
        <ProjectReviews />
      ) : (
        <ResourceManager kind={tab as "problems" | "projects"} key={`${tab}:${course}`} initialCourseId={course} onCourseChange={setCourse} />
      )}
      {planningStarted && <div className="authoring-route" hidden={tab !== "curriculum"}>
          <div className="tabs page-tabs">
            <button className={planning === "extract" ? "active" : ""} onClick={() => setPlanning("extract")}>从真实资料生成结构</button>
            <button className={planning === "edit" ? "active" : ""} onClick={() => setPlanning("edit")}>课程编排 · 小节内容 · 审核发布</button>
          </div>
          <div hidden={planning !== "extract"}>
            <CourseMaterials mode="planning" initialCourseId={course} onCourseChange={setCourse} onOpenEdition={(id, value) => {
              navigate(teacherHref("curriculum", { courseId: value, editionId: id }), { replace: true }); setPlanning("edit");
            }} />
          </div>
          <div hidden={planning !== "edit"}>
            <CurriculumManager studio onPositionChange={(editor, section) => { const next = new URLSearchParams(params); next.set("editor", editor); if (section) next.set("section", section); else next.delete("section"); navigate(teacherHref("curriculum", { courseId: course, editionId }, next)); }} initialEditionId={editionId} initialCourseId={course} initialWorkspace={params.get("editor") || undefined} initialSectionId={params.get("section") || undefined} onScopeChange={(value, id) => navigate(teacherHref("curriculum", { courseId: value, editionId: id }, new URLSearchParams(params)), { replace: true })} />
          </div>
      </div>}
      <details className="workspace-extras"><summary>其他教学工具</summary><div className="tags">
        <button className="secondary" onClick={() => setTab("projects")}>实践项目管理</button>
        <button className="secondary" onClick={() => setTab("reviews")}>项目审核</button>
        <button className="secondary" onClick={() => setTab("legacy-graph")}>旧知识库维护</button>
      </div></details>
    </>
  );
}
