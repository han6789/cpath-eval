import { Link } from "react-router-dom";
import { useMemo } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, ArrowRight, Route } from "lucide-react";
import { api } from "../../api";
import { getLearningSummary } from "../../studentLearning";
import type { CourseSummary } from "../../studentLearningTypes";
import type { User } from "../../types";
import { Empty, ErrorBox, Loading } from "../../components";
import { useAdaptivePlan } from "../../features/adaptive-learning/api";

export function LearningCourseCard({ course }: { course: CourseSummary }) {
  const me = useQueryClient().getQueryData<User>(["me"]);
  const summary = useQuery({ queryKey: ["course-learning", me?.id, course.id, null], retry: false,
    queryFn: ({ signal }) => getLearningSummary(course.id, null, { signal }), staleTime: 30000 });
  const learning = summary.data;
  const plan = useAdaptivePlan(course.id, learning?.edition_id);
  const action = !plan.isError && plan.data?.course_id === course.id && plan.data?.edition_id === learning?.edition_id ? plan.data.next_action : undefined;
  const total = learning?.totals.sections || 0, read = learning?.totals.read_sections || 0;
  const href = action?.href && !["advance", "complete", "content_issue"].includes(action.kind) ? action.href : learning?.resume?.href || `/courses/${encodeURIComponent(course.id)}`;
  const planHref = `/courses/${encodeURIComponent(course.id)}/plan${learning?.edition_id ? `?edition=${encodeURIComponent(learning.edition_id)}` : ""}`;
  return <article className="learning-course-card">
    <div className="course-monogram" aria-hidden="true"><BookOpen size={28} /><span>COURSE / C</span></div>
    <div className="learning-course-content"><h3>{course.title}</h3><p>{course.description || "进入课程，查看学习目标与章节内容。"}</p>
      {learning?.status === "published" ? <div className="course-reading-progress"><span>阅读进度 {read} / {total} 节</span><progress aria-label={`${course.title}阅读进度`} max={total || 1} value={read} /></div> :
        <small>{summary.isLoading ? "正在读取进度…" : summary.error ? "进度暂不可用，可进入课程查看" : "等待教师发布课程正文"}</small>}
    </div>
    <div className="learning-course-actions">{action && <p className="course-next-action"><span>下一步</span><strong>{action.title}</strong></p>}<Link className="primary" to={href}>{href === action?.href ? action.title : learning?.resume?.href ? "继续学习" : "进入课程"}<ArrowRight size={18} /></Link><Link className="text-link" to={planHref}><Route size={16} />查看学习规划</Link></div>
  </article>;
}

export default function LearningCourses({ compact = false }: { compact?: boolean }) {
  const me = useQueryClient().getQueryData<User>(["me"]);
  const courses = useQuery({ queryKey: ["student-courses", me?.id], queryFn: () => api<CourseSummary[]>("/courses") });
  // 有正式正文的课程排在前面；只有演示目录、还没有正文的课程放后面，避免学生第一眼点进死路。
  const structures = useQueries({
    queries: (courses.data ?? []).map((course) => ({
      queryKey: ["course-structure", me?.id, course.id],
      queryFn: () => api<{ status: string }>(`/courses/${course.id}/structure`),
      staleTime: 60000,
      retry: false,
    })),
  });
  const published = useMemo(() => {
    const list = courses.data ?? [];
    return list
      .map((course, index) => ({ course, index }))
      .sort(
        (a, b) =>
          (structures[a.index]?.data?.status === "published" ? 0 : 1) -
          (structures[b.index]?.data?.status === "published" ? 0 : 1),
      )
      .map((item) => item.course);
  }, [courses.data, structures.map((item) => item.data?.status).join("|")]);
  return <section className="my-learning-courses">
    {compact && <div className="workspace-heading"><div><span className="studio-overline">接着上次的进度</span><h2>从这里，继续。</h2></div><Link className="text-link" to="/courses">全部课程 <ArrowRight size={16} /></Link></div>}
    {courses.isLoading ? <Loading /> : courses.error ? <><ErrorBox error={courses.error} /><button className="secondary" onClick={() => void courses.refetch()}>重新读取课程</button></> : !courses.data?.length ?
      <Empty>暂无可访问的课程。请联系教师完成选课或等待课程发布。</Empty> :
      <div className="learning-course-list">{(compact ? published.slice(0, 2) : published).map(c => <LearningCourseCard key={c.id} course={c} />)}</div>}
  </section>;
}
