import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { teacherHref, type TeacherWorkspace } from "../app/navigation";
import { useQuery, useMutation } from "@tanstack/react-query";
import { BookOpen, CheckCircle2, Code2, Download, GraduationCap, ListFilter, Users } from "lucide-react";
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
import CoursePlanningWorkspace from "./teacher/CoursePlanningWorkspace";
import BatchLessonWorkspace from "./teacher/BatchLessonWorkspace";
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
  objective_attempts?: number | null;
  programming_submissions?: number;
  read_sections?: number;
  tracked_sections?: number;
};
type ObjectiveTypeStat = { attempt_count: number; correct_count: number; accuracy: number | null; average_score: number | null };
type ObjectiveAttempt = {
  id: string; question_id: string; student_id?: string; course_id?: string | null; kind: string;
  title: string; score: number; points: number; correct: boolean; created_at: string;
  knowledge_points?: { id: string; name: string }[];
};
type ObjectiveStat = {
  attempt_count: number; correct_count: number; accuracy: number | null; average_score: number | null;
  earned_points: number; total_points: number; by_type: Record<string, ObjectiveTypeStat>;
  by_knowledge: { id: string; name: string; attempt_count: number; correct_count: number; accuracy: number | null }[];
  wrong_questions: { question_id: string; title: string; kind: string; attempt_count: number; wrong_count: number; knowledge_points: { id: string; name: string }[] }[];
  recent: ObjectiveAttempt[];
};
type ProgrammingRecord = {
  id: string; problem_id: string; problem_title: string; course_id?: string | null; status: string;
  score: number | null; pass_ratio: number | null; judge_mode: string; created_at: string;
  diagnostics: { error_pattern?: string }[]; test_results: { status: string; passed: boolean; hidden: boolean; time?: number | null; memory?: number | null }[];
};
type ProgrammingStat = {
  submission_count: number; accepted_count: number; pass_rate: number | null; average_score: number | null;
  judge0_count: number; by_status: Record<string, number>; by_knowledge: { id: string; name: string; submission_count: number; accepted_count: number; pass_rate: number | null }[];
  recent: ProgrammingRecord[];
};
type Overview = {
  classes: { id: string; title: string; course_id?: string }[];
  courses?: { id: string; title: string }[];
  students: Student[];
  errors: Record<string, number>;
  submission_count: number;
  accepted_count: number;
  data_note: string;
  objective?: ObjectiveStat;
  programming?: ProgrammingStat;
  progress?: { learners: number; courses: { course_id: string; students: number; tracked_sections: number; read_sections: number }[] };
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
  const [courseFilter, setCourseFilter] = useState(course);
  const [studentFilter, setStudentFilter] = useState("");
  const [planning, setPlanning] = useState<"extract" | "edit" | "body">(params.has("body_plan") ? "body" : params.has("analysis") || params.has("plan") ? "extract" : course ? "edit" : "extract");
  const [planningStarted, setPlanningStarted] = useState(tab === "curriculum");
  useEffect(() => { if (tab === "curriculum") setPlanningStarted(true); }, [tab]);
  const planningAnalysisId = params.get("analysis"), planningProposalId = params.get("plan");
  const planningBodyId = params.get("body_plan");
  useEffect(() => { if (planningBodyId) setPlanning("body"); else if (planningAnalysisId || planningProposalId) setPlanning("extract"); }, [planningAnalysisId, planningProposalId, planningBodyId]);
  const planningCourses = useQuery({ queryKey: ["planning-course-selector"], enabled: tab === "curriculum", queryFn: () => api<{ id: string; title: string }[]>("/teacher/curriculum/courses") });
  // 直接进入“AI课程规划”时：自动选中有权限的第一门课程，并打开当前发布版，
  // 教师不再先面对“请选择课程 / 请选择版本”两个空态。
  useEffect(() => {
    if (tab !== "curriculum" || course || !planningCourses.data?.length) return;
    setCourse(planningCourses.data[0].id);
  }, [tab, course, planningCourses.data]);
  const curriculumEditions = useQuery({
    queryKey: ["curriculum-editions", course],
    enabled: tab === "curriculum" && !!course && !editionId,
    retry: false,
    queryFn: () =>
      api<{ id: string; number: number; status: string }[]>(
        `/teacher/courses/${encodeURIComponent(course)}/editions`,
      ),
  });
  useEffect(() => {
    if (tab !== "curriculum" || !course || editionId || !curriculumEditions.data?.length) return;
    const pick =
      curriculumEditions.data.find((e) => e.status === "published") ||
      curriculumEditions.data[0];
    navigate(teacherHref("curriculum", { courseId: course, editionId: pick.id }), {
      replace: true,
    });
  }, [tab, course, editionId, curriculumEditions.data]);
  const overview = useQuery({
    queryKey: ["teacher-overview", courseFilter, studentFilter],
    queryFn: () => {
      const query = new URLSearchParams();
      if (courseFilter) query.set("course_id", courseFilter);
      if (studentFilter) query.set("student_id", studentFilter);
      return api<Overview>(`/teacher/overview${query.size ? `?${query}` : ""}`);
    },
    enabled: tab === "overview",
  });
  const detail = useQuery({
    queryKey: ["teacher-student", selected, courseFilter],
    queryFn: () =>
      api<{
        user: { display_name: string };
        states: State[];
        submissions: ProgrammingRecord[];
        objective: ObjectiveStat;
        programming: ProgrammingStat;
        objective_attempts: ObjectiveAttempt[];
        progress: Overview["progress"];
      }>(`/teacher/students/${selected}${courseFilter ? `?course_id=${encodeURIComponent(courseFilter)}` : ""}`),
    enabled: !!selected,
  });
  const download = useMutation({
    mutationFn: async () =>
      downloadBlob(
        await apiBlob(`/teacher/report.csv${courseFilter || studentFilter ? `?${new URLSearchParams({ ...(courseFilter ? { course_id: courseFilter } : {}), ...(studentFilter ? { student_id: studentFilter } : {}) })}` : ""}`, "报告导出失败"),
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
  const objectiveOption = useMemo<EChartsOption | null>(() => {
    const stats = d?.objective?.by_type;
    if (!stats) return null;
    const labels = ["single_choice", "multiple_choice", "true_false", "fill_blank"];
    return {
      tooltip: { valueFormatter: (value) => `${Number(value).toFixed(1)}%` },
      grid: { left: 55, right: 20, top: 20, bottom: 40 },
      xAxis: { type: "category", data: ["单选", "多选", "判断", "填空"] },
      yAxis: { type: "value", min: 0, max: 100, axisLabel: { formatter: "{value}%" } },
      series: [{ type: "bar", data: labels.map((key) => Math.round((stats[key]?.accuracy ?? 0) * 100)),
        itemStyle: { color: "#d97757", borderRadius: [6, 6, 0, 0] }, barWidth: 32 }],
    };
  }, [d]);
  const statusOption = useMemo<EChartsOption | null>(() => {
    const statuses = d?.programming?.by_status;
    if (!statuses || !Object.keys(statuses).length) return null;
    const labels: Record<string, string> = { accepted: "全部通过", wrong_answer: "答案错误", compile_error: "编译错误", runtime_error: "运行异常", queued: "排队中", judging: "评测中", service_error: "服务异常" };
    return {
      tooltip: {}, grid: { left: 70, right: 20, top: 20, bottom: 45 },
      xAxis: { type: "category", data: Object.keys(statuses).map((key) => labels[key] || key), axisLabel: { interval: 0, rotate: 20 } },
      yAxis: { type: "value", minInterval: 1 },
      series: [{ type: "bar", data: Object.values(statuses), itemStyle: { color: "#0f766e", borderRadius: [6, 6, 0, 0] }, barWidth: 28 }],
    };
  }, [d]);
  return (
    <>
      {!(tab === "curriculum" && planning === "edit") && <PageTitle
        eyebrow="教学管理"
        title={({ home: "教学工作台", courses: "我的课程", materials: "课程资料", curriculum: "AI 课程规划与发布", graph: "课程知识地图", problems: "题目管理", overview: "学习分析", projects: "实践项目管理", reviews: "项目审核" } as Record<string, string>)[tab] || "知识库维护"}
        description={tab === "home" ? "课程建设、AI 辅助教学与真实学习反馈，都从这里开始。" : tab === "courses" ? "管理课程与学生，继续备课或发布新的教学内容。" : tab === "overview" ? "按课程和学生查看真实作答、评测证据与学习进度。" : tab === "materials" ? "上传大纲、教材或课件，查看解析与索引结果，再开始 AI 课程规划。" : "从真实资料到课程发布，按步骤完成教学准备。"}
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
          ["graph", "3 · 课程知识地图"],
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
              <div className="notice analytics-note">{d.data_note}</div>
              <Panel className="analytics-filters">
                <div className="analytics-filter-row">
                  <label><ListFilter size={16} />课程
                    <select value={courseFilter} onChange={(event) => { const value = event.target.value; setCourseFilter(value); setStudentFilter(""); setSelected(""); navigate(teacherHref("overview", value ? { courseId: value } : {}), { replace: true }); }}>
                      <option value="">全部授权课程</option>
                      {(d.courses || Array.from(new Map(d.classes.map((item) => [item.course_id || item.id, { id: item.course_id || item.id, title: item.title }])).values())).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                    </select>
                  </label>
                  <label><Users size={16} />学生
                    <select value={studentFilter} onChange={(event) => { setStudentFilter(event.target.value); setSelected(event.target.value); }}>
                      <option value="">全部学生</option>
                      {d.students.map((item) => <option key={item.id} value={item.id}>{item.display_name}</option>)}
                    </select>
                  </label>
                  <span className="analytics-filter-scope">{courseFilter ? "当前课程" : "全部授权课程"} · {studentFilter ? "当前学生" : "全部授权学生"}</span>
                </div>
              </Panel>
              <div className="stats-grid">
                <div className="stat-card">
                  <div>
                    授权课程
                    <GraduationCap size={20} />
                  </div>
                  <strong>{(d.courses || d.classes).length}</strong>
                  <small>
                    {(d.courses || d.classes).map((c) => c.title).join("、") || "暂无授权课程"}
                  </small>
                </div>
                <div className="stat-card">
                  <div>
                    授权学生
                    <Users size={20} />
                  </div>
                  <strong>{d.students.length}</strong>
                  <small>按课程权限去重</small>
                </div>
                <div className="stat-card">
                  <div><BookOpen size={18} />客观题作答</div>
                  <strong>{d.objective?.attempt_count ?? 0}</strong>
                  <small>{d.objective?.accuracy == null ? "暂无作答" : `正确率 ${Math.round(d.objective.accuracy * 100)}%`}</small>
                </div>
                <div className="stat-card">
                  <div><Code2 size={18} />编程提交</div>
                  <strong>{d.programming?.submission_count ?? d.submission_count}</strong>
                  <small>{d.programming?.pass_rate == null ? "暂无提交" : `通过率 ${Math.round(d.programming.pass_rate * 100)}%`}</small>
                </div>
              </div>
              <div className="two-columns">
                <Panel title="知识点掌握度（编程评测证据）">
                  {heatmapOption ? (
                    <Chart height={330} option={heatmapOption} />
                  ) : (
                    <Empty>暂无实际提交，热力图将在评测后生成。</Empty>
                  )}
                </Panel>
                <Panel title="客观题各题型正确率">
                  {objectiveOption ? (
                    <Chart option={objectiveOption} />
                  ) : (
                    <Empty>暂无客观题作答记录。</Empty>
                  )}
                </Panel>
              </div>
              <div className="two-columns">
                <Panel title="编程评测状态">
                  {statusOption ? <Chart option={statusOption} /> : <Empty>暂无真实 Judge0 提交记录。</Empty>}
                  <p className="fine">Judge0 提交 {d.programming?.judge0_count ?? 0} 次；客观题成绩不计入掌握度。</p>
                </Panel>
                <Panel title="错误诊断分布">
                  {errorsOption ? <Chart option={errorsOption} /> : <Empty>目前没有错误诊断证据。</Empty>}
                </Panel>
              </div>
              <div className="two-columns">
                <Panel title="客观题知识点关联">
                  {d.objective?.by_knowledge?.length ? <div className="analytics-bars">{d.objective.by_knowledge.slice(0, 8).map((item) => <div className="analytics-bar-row" key={item.id}><span>{item.name}</span><progress max={1} value={item.accuracy ?? 0} /><b>{item.accuracy == null ? "—" : `${Math.round(item.accuracy * 100)}%`}</b></div>)}</div> : <Empty>暂无客观题知识点数据。</Empty>}
                </Panel>
                <Panel title="客观题错题分布">
                  {d.objective?.wrong_questions?.length ? <div className="analytics-wrong-list">{d.objective.wrong_questions.slice(0, 6).map((item) => <div key={item.question_id}><strong>{item.title}</strong><span>{item.wrong_count}/{item.attempt_count} 次错误 · {item.knowledge_points.map((point) => point.name).join("、") || "未关联知识点"}</span></div>)}</div> : <Empty>暂无错题记录。</Empty>}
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
                        <th>客观题</th>
                        <th>编程提交</th>
                        <th>阅读进度</th>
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
                          <td>{s.objective_attempts ?? "—"}</td>
                          <td>{s.programming_submissions ?? s.submissions}</td>
                          <td>{s.tracked_sections ? `${s.read_sections ?? 0}/${s.tracked_sections}` : "—"}</td>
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
                <Panel title={`学生详情 · ${detail.data?.user?.display_name || selected}`} action={<div className="analytics-detail-actions"><button className="text-link" onClick={() => { setSelected(""); setStudentFilter(""); }}>收起详情</button>{courseFilter && <Link className="text-link" to={teacherHref("curriculum", { courseId: courseFilter })}>回到课程编排 →</Link>}</div>}>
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
                      <div className="detail-summary-grid">
                        <div><span>客观题</span><strong>{detail.data?.objective.attempt_count ?? 0}</strong><small>{detail.data?.objective.accuracy == null ? "暂无正确率" : `正确率 ${Math.round(detail.data.objective.accuracy * 100)}%`}</small></div>
                        <div><span>编程提交</span><strong>{detail.data?.programming.submission_count ?? 0}</strong><small>{detail.data?.programming.pass_rate == null ? "暂无通过率" : `通过率 ${Math.round(detail.data.programming.pass_rate * 100)}%`}</small></div>
                        <div><span>阅读记录</span><strong>{detail.data?.progress?.courses.reduce((sum, item) => sum + item.read_sections, 0) ?? 0}</strong><small>已记录小节</small></div>
                      </div>
                      {courseFilter && <div className="analytics-detail-links"><Link className="secondary" to={teacherHref("problems", { courseId: courseFilter })}>查看本课题目</Link><Link className="secondary" to={teacherHref("graph", { courseId: courseFilter })}>查看本课知识地图</Link><span className="fine">详情数据来自当前课程筛选范围内的真实作答、Judge0 提交与阅读记录。</span></div>}
                      <div className="table-scroll analytics-records"><table><thead><tr><th>时间</th><th>类型</th><th>题目</th><th>结果</th><th>评测</th></tr></thead><tbody>
                        {(detail.data?.objective_attempts || []).slice(0, 12).map((item) => <tr key={`objective-${item.id}`}><td>{new Date(item.created_at).toLocaleString()}</td><td><Badge>客观题</Badge></td><td>{item.title}</td><td>{item.correct ? <Badge tone="mint">正确 · {item.score}/{item.points}</Badge> : <Badge tone="orange">错误 · {item.score}/{item.points}</Badge>}</td><td>{item.knowledge_points?.map((point) => point.name).join("、") || "—"}</td></tr>)}
                        {(detail.data?.submissions || []).slice(0, 12).map((item) => <tr key={`submission-${item.id}`}><td>{new Date(item.created_at).toLocaleString()}</td><td><Badge tone="mint"><Code2 size={12} />编程题</Badge></td><td>{item.problem_title}</td><td>{item.status} · {item.score == null ? "—" : `${item.score}分`}</td><td>{item.judge_mode === "judge0" ? <span className="record-mode"><CheckCircle2 size={13} /> Judge0 · {item.test_results.filter((test) => test.passed).length}/{item.test_results.length || 0}</span> : item.judge_mode}</td></tr>)}
                      </tbody></table></div>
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
            <button className={planning === "edit" ? "active" : ""} onClick={() => setPlanning("edit")}>课程内容与发布</button>
            <button className={planning === "extract" ? "active" : ""} onClick={() => setPlanning("extract")}>AI 自动规划</button>
            <button className={planning === "body" ? "active" : ""} onClick={() => setPlanning("body")}>批量生成正文</button>
          </div>
          {planning === "body" && <div><Panel title="正文课程"><label>所属课程<select aria-label="正文所属课程" value={course} onChange={e => setCourse(e.target.value)}><option value="">请选择课程</option>{planningCourses.data?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label></Panel>{course && <BatchLessonWorkspace key={course} course={course} onImported={(editionId) => {
            const next = new URLSearchParams(params);
            next.delete("body_plan");
            next.delete("body_section");
            setPlanning("edit");
            navigate(teacherHref("curriculum", { courseId: course, editionId }, next));
          }} />}</div>}
          <div hidden={planning !== "extract"}>
            <Panel title="规划课程"><label>所属课程<select aria-label="自动规划所属课程" value={course} onChange={e => setCourse(e.target.value)}><option value="">请选择课程</option>{planningCourses.data?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>{planningCourses.error && <ErrorBox error={planningCourses.error} />}</Panel>
            {course && <CoursePlanningWorkspace key={course} course={course} />}
            <details><summary>补充工具 · 局部资料抽取</summary>
            <CourseMaterials mode="planning" initialCourseId={course} onCourseChange={setCourse} onOpenEdition={(id, value) => {
              navigate(teacherHref("curriculum", { courseId: value, editionId: id }), { replace: true }); setPlanning("edit");
            }} />
            </details>
          </div>
          <div hidden={planning !== "edit"}>
            <CurriculumManager studio onPositionChange={(editor, section) => { const next = new URLSearchParams(params); next.set("editor", editor); if (section) next.set("section", section); else next.delete("section"); navigate(teacherHref("curriculum", { courseId: course, editionId }, next)); }} initialEditionId={editionId} initialCourseId={course} initialWorkspace={params.get("editor") || undefined} initialSectionId={params.get("section") || undefined} onScopeChange={(value, id) => navigate(teacherHref("curriculum", { courseId: value, editionId: id }, new URLSearchParams(params)), { replace: true })} />
          </div>
      </div>}
    </>
  );
}
