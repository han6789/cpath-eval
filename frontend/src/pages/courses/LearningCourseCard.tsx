import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  return <section className="my-learning-courses">
    {compact && <div className="workspace-heading"><h2>我的课程</h2><Link className="text-link" to="/courses">全部课程 →</Link></div>}
    {courses.isLoading ? <Loading /> : courses.error ? <ErrorBox error={courses.error} /> : !courses.data?.length ?
      <Empty>暂无可访问的课程。请联系教师完成选课或等待课程发布。</Empty> :
      <div className="learning-course-list">{(compact ? courses.data.slice(0, 2) : courses.data).map(c => <LearningCourseCard key={c.id} course={c} />)}</div>}
  </section>;
}
