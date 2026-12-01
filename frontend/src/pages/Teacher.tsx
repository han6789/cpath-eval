import { lazy, Suspense, useEffect } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { teacherHref, type TeacherWorkspace } from "../app/navigation";
import { useQuery, useMutation } from "@tanstack/react-query";
import { BookOpen, CheckCircle2, Code2, Download, GraduationCap, ListFilter, Users } from "lucide-react";
import { api, apiBlob, downloadBlob } from "../api";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
import type { State } from "../types";
import { useAdaptiveLearner } from "../features/adaptive-learning/api";
import "./teacher/teacher-spring.css";
const ProblemAuthoring = lazy(() => import("./teacher/ProblemAuthoring"));
const CourseMaterials = lazy(() => import("./teacher/CourseMaterials"));
const CoursePlanningWorkspace = lazy(() => import("./teacher/CoursePlanningWorkspace"));
const CourseDraftWorkspace = lazy(() => import("./teacher/CourseDraftWorkspace"));
const BatchLessonWorkspace = lazy(() => import("./teacher/BatchLessonWorkspace"));
const CurriculumManager = lazy(() => import("./teacher/CurriculumManager"));
const CourseKnowledgeGraph = lazy(() => import("./teacher/CourseKnowledgeGraph"));
const TeachingHome = lazy(() => import("./teacher/TeachingHome"));
const CourseManagement = lazy(() => import("./teacher/CourseManagement"));
const MaterialsWorkspace = lazy(() => import("./teacher/MaterialsWorkspace"));
const CoursePreparation = lazy(() => import("./teacher/CoursePreparation"));
const TeacherAdaptiveOverview = lazy(() => import("../features/adaptive-learning/TeacherAdaptiveOverview"));
const TeacherLearnerProfile = lazy(() => import("../features/adaptive-learning/TeacherLearnerProfile"));
const TeachingTasks = lazy(() => import("../features/teaching-tasks/TeachingTasks"));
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
  filters: { course_id: string | null; class_id: string | null; student_id: string | null };
  filter_options: {
    courses: { id: string; title: string }[];
    classes: { id: string; title: string; course_id: string }[];
    students: { id: string; display_name: string }[];
  };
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
  const tab = ["home", "courses", "materials", "curriculum", "graph", "problems", "overview", "tasks", "projects", "reviews", "legacy-graph"].includes(requested) ? requested : "home";
  const course = route.courseId || params.get("course") || "";
  const editionId = params.get("edition") || undefined;
  const me = useAdaptiveLearner();
  const resume = params.get("resume") === "1" || tab === "curriculum" && !["tool", "edition", "editor", "analysis", "plan", "body_plan", "new_draft"].some(key => params.has(key));
  const setCourse = (value: string) => navigate(teacherHref(tab, { courseId: value, editionId: value === course ? editionId : undefined }, value === course ? params : undefined), { replace: true });
  const courseFilter = course;
  const classFilter = params.get("class") || "";
  const studentFilter = params.get("student") || "";
  const selected = studentFilter;
  const analyticsContext = (student = selected, classId = classFilter) => {
    const context = new URLSearchParams();
    if (student) context.set("student", student);
    if (classId) context.set("class", classId);
    if (student && params.get("map_node")) context.set("map_node", params.get("map_node")!);
    return context;
  };
  const reportQuery = (student = studentFilter) => {
    const query = new URLSearchParams();
    if (courseFilter) query.set("course_id", courseFilter);
    if (classFilter) query.set("class_id", classFilter);
    if (student) query.set("student_id", student);
    return query;
  };
  // URL 是工具位置的唯一来源；刷新、后退以及原有任务深链保持一致。
  const explicitTool = params.get("tool");
  const planning = ["edit", "extract", "body", "draft"].includes(explicitTool || "") ? explicitTool!
    : params.has("body_plan") ? "body" : params.has("analysis") || params.has("plan") ? "extract" : params.has("edition") || params.has("editor") ? "edit" : "draft";
  const authoringHref = (tool: string, editor?: string) => {
    const next = new URLSearchParams({ tool });
    if (editor) next.set("editor", editor);
    return teacherHref("curriculum", { courseId: course, editionId: tool === "edit" ? editionId : undefined }, next);
  };
  const planningCourses = useQuery({ queryKey: ["planning-course-selector"], enabled: tab === "curriculum", queryFn: () => api<{ id: string; title: string; published_id?: string | null }[]>("/teacher/curriculum/courses") });
  // 直接进入课程编辑时选择有权限的课程，优先继续草稿；不重建已有课程。
  // 教师不再先面对“请选择课程 / 请选择版本”两个空态。
  useEffect(() => {
    if (tab !== "curriculum" || course || !planningCourses.data?.length) return;
    setCourse((planningCourses.data.find(item => item.published_id) || planningCourses.data[0]).id);
  }, [tab, course, planningCourses.data]);
  const curriculumEditions = useQuery({
    queryKey: ["curriculum-editions", course],
    enabled: tab === "curriculum" && planning === "edit" && !!course && !editionId && !resume,
    retry: false,
    queryFn: () =>
      api<{ id: string; number: number; status: string }[]>(
        `/teacher/courses/${encodeURIComponent(course)}/editions`,
      ),
  });
  useEffect(() => {
    if (tab !== "curriculum" || resume || planning !== "edit" || !course || editionId || !curriculumEditions.data?.length || !planningCourses.data) return;
    const pick =
      curriculumEditions.data.find((e) => e.status === "draft") ||
      curriculumEditions.data.find((e) => e.id === planningCourses.data?.find(c => c.id === course)?.published_id) ||
      curriculumEditions.data[0];
    navigate(teacherHref("curriculum", { courseId: course, editionId: pick.id }, params), {
      replace: true,
    });
  }, [tab, resume, planning, course, editionId, curriculumEditions.data, planningCourses.data, params]);
  const overview = useQuery({
    queryKey: ["teacher-overview", me?.id, courseFilter, classFilter, studentFilter, editionId || null],
    queryFn: async ({ signal }) => {
      const query = reportQuery();
      const value = await api<Overview>(`/teacher/overview${query.size ? `?${query}` : ""}`, { signal });
      if (!value || value.filters?.course_id !== (courseFilter || null) || value.filters?.class_id !== (classFilter || null) || value.filters?.student_id !== (studentFilter || null)) {
        throw new Error("学习分析返回的课程、班级或学生范围与当前选择不一致，请重新读取。");
      }
      return value;
    },
    enabled: tab === "overview" && !!me?.id, retry: false, staleTime: 0,
    refetchOnWindowFocus: true, refetchInterval: () => document.hidden ? false : 15000,
  });
  const detail = useQuery({
    queryKey: ["teacher-student", me?.id, selected, courseFilter, classFilter, editionId || null],
    queryFn: async ({ signal }) => {
      const query = reportQuery("");
      const value = await api<{
        user: { id: string; display_name: string };
        course_id: string | null;
        class_id: string | null;
        states: State[];
        submissions: ProgrammingRecord[];
        objective: ObjectiveStat;
        programming: ProgrammingStat;
        objective_attempts: ObjectiveAttempt[];
        progress: Overview["progress"];
      }>(`/teacher/students/${encodeURIComponent(selected)}${query.size ? `?${query}` : ""}`, { signal });
      if (!value || value.user?.id !== selected || value.course_id !== (courseFilter || null) || value.class_id !== (classFilter || null)) {
        throw new Error("学生记录返回的学生、课程或班级范围与当前选择不一致，请重新读取。");
      }
      return value;
    },
    enabled: tab === "overview" && !!selected && !!me?.id, retry: false, staleTime: 0,
    refetchOnWindowFocus: true, refetchInterval: () => document.hidden ? false : 15000,
  });
  const download = useMutation({
    mutationFn: async () => {
      const query = reportQuery();
      downloadBlob(
        await apiBlob(`/teacher/report.csv${query.size ? `?${query}` : ""}`, "报告导出失败"),
        "cpatheval-report.csv",
      );
    },
  });
  const d = overview.data;
  if (["projects", "reviews", "legacy-graph"].includes(tab)) return <Navigate to="/teacher/courses" replace />;
  return (
    <div className={`teacher-workspace teacher-workspace-${tab}`}>
      {tab !== "home" && !(tab === "curriculum" && ["edit", "draft"].includes(planning)) && !(course && tab === "materials") && <PageTitle
        eyebrow="教学工作区"
        title={({ home: "教学工作台", courses: "我的课程", materials: "课程资料", curriculum: planning === "body" ? "批量编写正文" : "生成课程目录", graph: "课程知识地图", problems: "题目管理", overview: "学习分析", tasks: "教学任务与班级", projects: "实践项目管理", reviews: "项目审核" } as Record<string, string>)[tab] || "知识库维护"}
        description={tab === "courses" ? "让课程持续生长。继续备课，或开始一门新的课程。" : tab === "overview" ? "按课程、班级和学生查看真实作答、评测证据与学习进度。" : tab === "materials" ? "上传大纲、教材或课件，查看解析与索引结果，再开始 AI 课程规划。" : tab === "problems" ? "编写与维护练习，让每一次尝试都有清楚的反馈。" : "从真实资料到课程发布，按步骤完成教学准备。"}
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
      {tab === "curriculum" && resume && !course && (planningCourses.isLoading ? <Loading /> : planningCourses.error ? <ErrorBox error={planningCourses.error} /> : !planningCourses.data?.length ? <Empty>还没有可备课的课程。<Link to="/teacher/courses">前往我的课程创建课程</Link></Empty> : null)}
      {course && ["materials", "curriculum", "problems"].includes(tab) && <Suspense fallback={<Loading />}><CoursePreparation key={`${course}:${params.toString()}`} course={course} editionId={editionId} resume={resume} current={tab === "materials" ? "materials" : tab === "curriculum" ? planning === "body" || params.get("editor") === "lessons" ? "body" : params.get("editor") === "release" ? "release" : "outline" : ""} /></Suspense>}
      <Suspense fallback={<Loading />}>
      {tab === "home" ? <TeachingHome /> : tab === "courses" ? <CourseManagement /> : tab === "tasks" ? <TeachingTasks teacher /> : tab === "overview" ? (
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
                    <select aria-label="课程筛选" value={courseFilter} onChange={(event) => { const value = event.target.value; navigate(teacherHref("overview", value ? { courseId: value } : {})); }}>
                      <option value="">全部授权课程</option>
                      {d.filter_options.courses.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                    </select>
                  </label>
                  <label><Users size={16} />班级
                    <select aria-label="班级筛选" value={classFilter} onChange={(event) => {
                      const classId = event.target.value;
                      const classCourse = d.filter_options.classes.find(item => item.id === classId)?.course_id;
                      navigate(teacherHref("overview", { courseId: courseFilter || classCourse, editionId }, analyticsContext("", classId)));
                    }}>
                      <option value="">全部授权班级</option>
                      {d.filter_options.classes.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                    </select>
                  </label>
                  <label><Users size={16} />学生
                    <select aria-label="学生筛选" value={studentFilter} onChange={(event) => { navigate(teacherHref("overview", { courseId: courseFilter, editionId }, analyticsContext(event.target.value))); }}>
                      <option value="">全部学生</option>
                      {d.filter_options.students.map((item) => <option key={item.id} value={item.id}>{item.display_name}</option>)}
                    </select>
                  </label>
                  <span className="analytics-filter-scope">{courseFilter ? "当前课程" : "全部授权课程"} · {classFilter ? "当前班级" : "全部授权班级"} · {studentFilter ? "当前学生" : "全部授权学生"}</span>
                </div>
              </Panel>
              {courseFilter && <Suspense fallback={<Loading />}><TeacherAdaptiveOverview courseId={courseFilter} studentId={studentFilter || undefined} classId={classFilter || undefined} editionId={editionId} /></Suspense>}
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
              <Panel title="学生学习情况">
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>学生</th>
                        <th>客观题</th>
                        <th>编程提交</th>
                        <th>阅读过的小节</th>
                        <th>详情</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.students.map((s) => (
                        <tr key={s.id}>
                          <td>{s.display_name}</td>
                          <td>{s.objective_attempts ?? "—"}</td>
                          <td>{s.programming_submissions ?? s.submissions}</td>
                          <td>{s.read_sections ?? 0}</td>
                          <td>
                            <button
                              className="text-link"
                              onClick={() => navigate(teacherHref("overview", { courseId: courseFilter, editionId }, analyticsContext(s.id)))}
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
                <Panel title={`学生详情 · ${!detail.error && detail.data?.user?.display_name || selected}`} action={<div className="analytics-detail-actions"><button className="text-link" onClick={() => navigate(teacherHref("overview", { courseId: courseFilter, editionId }, analyticsContext("")))}>收起详情</button>{courseFilter && <Link className="text-link" to={teacherHref("curriculum", { courseId: courseFilter, editionId }, analyticsContext())}>回到课程编排 →</Link>}</div>}>
                  {detail.isLoading ? (
                    <Loading />
                  ) : detail.error ? (
                    <ErrorBox error={detail.error} />
                  ) : (
                    <>
                      <div className="detail-summary-grid">
                        <div><span>客观题</span><strong>{detail.data?.objective.attempt_count ?? 0}</strong><small>{detail.data?.objective.accuracy == null ? "暂无正确率" : `正确率 ${Math.round(detail.data.objective.accuracy * 100)}%`}</small></div>
                        <div><span>编程提交</span><strong>{detail.data?.programming.submission_count ?? 0}</strong><small>{detail.data?.programming.pass_rate == null ? "暂无通过率" : `通过率 ${Math.round(detail.data.programming.pass_rate * 100)}%`}</small></div>
                        <div><span>阅读过的小节</span><strong>{detail.data?.progress?.courses.reduce((sum, item) => sum + item.read_sections, 0) ?? 0}</strong><small>已记录小节</small></div>
                      </div>
                      {courseFilter && <div className="analytics-detail-links"><Link className="secondary" to={teacherHref("problems", { courseId: courseFilter, editionId }, analyticsContext())}>查看本课题目</Link><Link className="secondary" to={teacherHref("graph", { courseId: courseFilter, editionId }, analyticsContext())}>查看本课知识地图</Link><span className="fine">详情数据来自当前课程和班级筛选范围内的真实作答、Judge0 提交与阅读记录。</span></div>}
                      <Suspense fallback={<Loading />}><TeacherLearnerProfile key={`${me?.id}:${courseFilter}:${classFilter}:${selected}:${editionId || ""}`} courseId={courseFilter || undefined} studentId={selected} classId={classFilter || undefined} editionId={editionId} /></Suspense>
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
      ) : (
        <ProblemAuthoring key={course} initialCourseId={course} onCourseChange={setCourse} />
      )}
      {tab === "curriculum" && !resume && <div className="authoring-route">
          {planning === "draft" && <>{!course && <Panel title="选择备课课程"><label>所属课程<select aria-label="整课备课所属课程" value={course} onChange={e => setCourse(e.target.value)}><option value="">请选择课程</option>{planningCourses.data?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label></Panel>}{planningCourses.error && <ErrorBox error={planningCourses.error} />}{course && <CourseDraftWorkspace key={course} course={course} onImported={id => navigate(teacherHref("curriculum", { courseId: course, editionId: id }, new URLSearchParams({ tool: "edit", editor: "release" })))} />}</>}
          {planning === "body" && <div><Panel title="正文课程"><label>所属课程<select aria-label="正文所属课程" value={course} onChange={e => setCourse(e.target.value)}><option value="">请选择课程</option>{planningCourses.data?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label></Panel>{course && <BatchLessonWorkspace key={course} course={course} onImported={(editionId) => {
            const next = new URLSearchParams(params);
            next.delete("body_plan");
            next.delete("body_section");
            next.delete("section");
            next.set("tool", "edit");
            next.set("editor", "lessons");
            navigate(teacherHref("curriculum", { courseId: course, editionId }, next));
          }} />}</div>}
          {planning === "extract" && <div>
            <Panel title="规划课程"><label>所属课程<select aria-label="自动规划所属课程" value={course} onChange={e => setCourse(e.target.value)}><option value="">请选择课程</option>{planningCourses.data?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>{planningCourses.error && <ErrorBox error={planningCourses.error} />}</Panel>
            {course && <CoursePlanningWorkspace key={course} course={course} />}
            <details><summary>补充工具 · 局部资料抽取</summary>
            <CourseMaterials mode="planning" initialCourseId={course} onCourseChange={setCourse} onOpenEdition={(id, value) => {
              navigate(teacherHref("curriculum", { courseId: value, editionId: id }, new URLSearchParams({ tool: "edit" })), { replace: true });
            }} />
            </details>
          </div>}
          {planning === "edit" && <CurriculumManager studio key={course} onPositionChange={(editor, section) => { const next = new URLSearchParams(params); next.set("tool", "edit"); next.set("editor", editor); if (section) next.set("section", section); else next.delete("section"); navigate(teacherHref("curriculum", { courseId: course, editionId }, next)); }} initialEditionId={editionId} initialCourseId={course} initialWorkspace={params.get("editor") || undefined} initialSectionId={params.get("section") || undefined} onScopeChange={(value, id) => navigate(teacherHref("curriculum", { courseId: value, editionId: id }, new URLSearchParams(value === course ? params : undefined)), { replace: true })} />}
          <details className="preparation-tools"><summary>更多备课工具</summary><nav className="authoring-tools" aria-label="课程编辑工具">
            <Link to={authoringHref("edit")}>直接编写课程</Link>
            <Link to={authoringHref("draft")}>AI 整课草稿</Link>
            <Link to={authoringHref("extract")}>生成课程目录</Link>
            <Link to={authoringHref("body")}>批量生成正文</Link>
            <Link to={teacherHref("problems", { courseId: course })}>配置题目</Link>
          </nav></details>
      </div>}
      </Suspense>
    </div>
  );
}
