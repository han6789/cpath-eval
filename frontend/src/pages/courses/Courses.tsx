import { Link, useSearchParams } from "react-router-dom";
import { scopedHref } from "../../app/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Empty, ErrorBox, Loading, PageTitle, Panel } from "../../components";
import { api } from "../../api";
import type { CourseSummary } from "../../studentLearningTypes";
import type { User } from "../../types";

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
    <>
      <PageTitle
        eyebrow="COURSE LEARNING"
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
        <div className="two-columns">
          {courses.data!.map((c) => (
            <Panel key={c.id} title={c.title}>
              <p className="fine">{c.description || "教师暂未填写课程说明。"}</p>
              <p>
                <Link className="primary" to={scopedHref(`/courses/${c.id}`, { editionId: params.get("course") === c.id ? params.get("edition") || undefined : undefined })}>
                  进入课程 →
                </Link>
              </p>
              <Badge>仅展示你有权访问的课程</Badge>
            </Panel>
          ))}
        </div>
      )}
    </>
  );
}
