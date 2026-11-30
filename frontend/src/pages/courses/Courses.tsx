import { Link, useSearchParams } from "react-router-dom";
import { scopedHref } from "../../app/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Empty, ErrorBox, Loading, PageTitle } from "../../components";
import { api } from "../../api";
import type { CourseSummary } from "../../studentLearningTypes";
import type { User } from "../../types";
import { ArrowUpRight, BookOpen, Network, Route } from "lucide-react";
import CourseGrowthArt from "./CourseGrowthArt";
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
        eyebrow="我的学习书架"
        title="我的课程"
        description="从一节课开始，把读懂的知识，变成亲手写出的代码。"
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
                <div className="atlas-course-action"><Link className="primary" to={scopedHref(`/courses/${c.id}`, { editionId: params.get("course") === c.id ? params.get("edition") || undefined : undefined })}>进入课程 <ArrowUpRight size={19} /></Link><span>正文 · 练习 · 学习路线</span></div>
              </div>
              <div className="atlas-course-art"><CourseGrowthArt /></div>
            </article>
          ))}
        </section>
      )}
      <section className="atlas-learning-ways" aria-label="课程中的学习工具">
        <div><BookOpen size={23} /><h2>读懂一个想法</h2><p>沿着课程正文，理解知识与示例。</p></div>
        <div><Route size={23} /><h2>找到自己的节奏</h2><p>逐点闯关，或从全貌开始逐轮深入。</p></div>
        <div><Network size={23} /><h2>把知识连起来</h2><p>在课程地图中，探索小节与知识的联系。</p></div>
      </section>
    </div>
  );
}
