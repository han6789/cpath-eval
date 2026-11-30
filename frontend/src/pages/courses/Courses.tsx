import { Link, useSearchParams } from "react-router-dom";
import { scopedHref } from "../../app/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Empty, ErrorBox, Loading, PageTitle } from "../../components";
import { api } from "../../api";
import type { CourseSummary } from "../../studentLearningTypes";
import type { User } from "../../types";
import "./course-atlas.css";

// 我的课程：复用 GET /courses 的真实授权课程；不从演示题库拼造课程。
export default function Courses() {
  const [params] = useSearchParams();
  const client = useQueryClient();
  const me = client.getQueryData<User>(["me"]);
  const courses = useQuery({
    queryKey: ["student-courses", me?.id],
    queryFn: () => api<CourseSummary[]>("/courses"),
  });

  return (
    <div className="course-atlas-catalogue">
      <PageTitle
        eyebrow="课程索引"
        title="我的课程"
        description="进入教师已发布的课程，按章节阅读正文、完成练习并恢复上次学习位置。"
      />
      {courses.isLoading ? (
        <Loading />
      ) : courses.error ? (
        <ErrorBox error={courses.error} />
      ) : (courses.data?.length ?? 0) === 0 ? (
        <Empty>暂无可访问的课程。请联系教师完成选课或等待课程发布。</Empty>
      ) : (
        <section className="atlas-course-index" aria-label="可访问课程">
          <header className="atlas-index-heading"><span>已向你开放的课程</span><span>{courses.data!.length} 门课程</span></header>
          {courses.data!.map((c, index) => (
            <article className="atlas-course-entry" key={c.id}>
              <div className="atlas-course-folio" aria-hidden="true"><span>COURSE</span><strong>{String(index + 1).padStart(2, "0")}</strong></div>
              <div className="atlas-course-copy">
                <h2>{c.title}</h2>
                <p>{c.description || "教师暂未填写课程说明。"}</p>
                <small>仅展示你有权访问的课程</small>
              </div>
              <div className="atlas-course-action">
                <Link className="primary" to={scopedHref(`/courses/${c.id}`, { editionId: params.get("course") === c.id ? params.get("edition") || undefined : undefined })}>
                  进入课程 →
                </Link>
              </div>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
