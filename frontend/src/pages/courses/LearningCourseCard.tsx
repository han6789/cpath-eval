import { Link } from "react-router-dom";
import { useMemo } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, ArrowRight } from "lucide-react";
import { api } from "../../api";
import { getLearningSummary } from "../../studentLearning";
import type { CourseSummary } from "../../studentLearningTypes";
import type { User } from "../../types";
import { Empty, ErrorBox, Loading } from "../../components";

export function LearningCourseCard({ course }: { course: CourseSummary }) {
  const me = useQueryClient().getQueryData<User>(["me"]);
  const summary = useQuery({ queryKey: ["course-learning", me?.id, course.id, null], retry: false,
    queryFn: ({ signal }) => getLearningSummary(course.id, null, { signal }), staleTime: 30000 });
  const learning = summary.data;
  const total = learning?.totals.sections || 0, read = learning?.totals.read_sections || 0;
  const href = learning?.resume.href || `/courses/${course.id}`;
  return <article className="learning-course-card">
    <div className="course-monogram"><BookOpen size={28} /></div>
    <div className="learning-course-content"><h3>{course.title}</h3><p>{course.description || "进入课程，查看学习目标与章节内容。"}</p>
      {learning?.status === "published" ? <div className="course-reading-progress"><span>阅读进度 {read} / {total} 节</span><progress aria-label={`${course.title}阅读进度`} max={total || 1} value={read} /></div> :
        <small>{summary.isLoading ? "正在读取进度…" : summary.error ? "进度暂不可用，可进入课程查看" : "等待教师发布课程正文"}</small>}
    </div>
    <Link className="primary" to={href}>{learning?.resume.href ? "继续学习" : "进入课程"}<ArrowRight size={15} /></Link>
  </article>;
}

export default function LearningCourses({ compact = false }: { compact?: boolean }) {
  const me = useQueryClient().getQueryData<User>(["me"]);
  const courses = useQuery({ queryKey: ["student-courses", me?.id], queryFn: () => api<CourseSummary[]>("/courses") });
  // 有正式正文的课程排在前面；只有演示目录、还没有正文的课程放后面，避免学生第一眼点进死路。
  const structures = useQueries({
    queries: (courses.data ?? []).map((course) => ({
      queryKey: ["course-structure", course.id],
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
    {compact && <div className="workspace-heading"><h2>我的课程</h2><Link className="text-link" to="/courses">全部课程 →</Link></div>}
    {courses.isLoading ? <Loading /> : courses.error ? <ErrorBox error={courses.error} /> : !courses.data?.length ?
      <Empty>暂无可访问的课程。请联系教师完成选课或等待课程发布。</Empty> :
      <div className="learning-course-list">{(compact ? published.slice(0, 2) : published).map(c => <LearningCourseCard key={c.id} course={c} />)}</div>}
  </section>;
}
