import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { api } from "../../api";
import { getCourseStructure, getLearningSummary } from "../../studentLearning";
import { sectionHref } from "../../studentLearningTypes";
import type { CourseSummary } from "../../studentLearningTypes";
import type { User } from "../../types";

// 课程首页：真实课程信息 + 已发布结构概览 + 学习摘要（后端待实现时如实降级）。
export default function CourseHome() {
  const { courseId } = useParams();
  const client = useQueryClient();
  const me = client.getQueryData<User>(["me"]);

  const courseQuery = useQuery({
    queryKey: ["course-info", me?.id, courseId],
    queryFn: ({ signal }) =>
      api<CourseSummary[]>(
        "/courses",
        // GET /courses 返回全量课程；此处仅作展示信息来源。
        { signal },
      ).then((list) => list.find((c) => c.id === courseId) ?? null),
    enabled: !!courseId,
    retry: false,
  });
  const structureQuery = useQuery({
    queryKey: ["course-structure", me?.id, courseId],
    queryFn: ({ signal }) => getCourseStructure(courseId!, { signal }),
    enabled: !!courseId,
    retry: false,
  });
  const summaryQuery = useQuery({
    queryKey: ["course-learning", me?.id, courseId, null],
    queryFn: ({ signal }) => getLearningSummary(courseId!, null, { signal }),
    enabled: !!courseId,
    retry: false,
    staleTime: 30000,
  });

  if (!courseId) return null;
  if (structureQuery.isLoading || courseQuery.isLoading) return <Loading />;
  if (structureQuery.error)
    return (
      <Panel title="课程学习">
        <ErrorBox error={structureQuery.error} />
        <Link className="secondary" to="/courses">
          返回我的课程
        </Link>
      </Panel>
    );
  const structure = structureQuery.data!;
  if (structure.status === "legacy_compatibility")
    return (
      <Panel title={structure.title}>
        <Empty>
          {structure.message}
          <br />
          <Link to="/graph">前往原知识图谱</Link>
          {" · "}
          <Link to="/practice">前往编程练习</Link>
        </Empty>
      </Panel>
    );

  const sections = structure.nodes
    .filter((n) => n.kind === "Section")
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const knowledgeCount = structure.nodes.filter((n) => n.kind === "KnowledgePoint").length;
  const summary = summaryQuery.data ?? null;
  const resume = summary?.resume ?? null;
  const resumeUsable =
    resume &&
    resume.href &&
    ["current", "edition_changed", "block_changed"].includes(resume.status) &&
    resume.section_id;
  const resumeNotice: Record<string, string> = {
    current: "继续上次学习位置",
    edition_changed: "课程已发布新版，建议从对应小节重新开始阅读",
    block_changed: "上次阅读的块在新版中已变化，将回到小节开头",
  };

  return (
    <>
      <nav className="lesson-breadcrumb" aria-label="课程位置">
        <Link to="/courses">我的课程</Link>
        <span>/</span>
        <strong>{structure.title}</strong>
      </nav>
      <Panel
        title={structure.title}
        action={
          <Link className="primary" to={`/courses/${courseId}/chapters`}>
            进入章节目录 →
          </Link>
        }
      >
        <p className="fine">{courseQuery.data?.description || structure.message}</p>
        <p>
          <Badge>第 {structure.number} 版 · 已发布</Badge>
          <Badge>{sections.length} 个小节</Badge>
          <Badge>{knowledgeCount} 个知识点</Badge>
        </p>
        {summary ? (
          <p className="fine">
            {`阅读进度：已阅 ${summary.totals.read_sections}/${summary.totals.sections}；当前可学习 ${summary.totals.available_sections}。`}
          </p>
        ) : summaryQuery.error ? (
          <p className="fine muted">
            学习进度暂不可用（续学服务待后端启用，联调依赖 I4 §6）；不影响阅读正文与练习。
          </p>
        ) : null}
        {resumeUsable && resume && (
          <p>
            <Link className="primary" to={resume.href!}>
              {resumeNotice[resume.status] ?? "继续学习"} →
            </Link>
          </p>
        )}
      </Panel>
      <Panel title="最近小节">
        {sections.length === 0 ? (
          <Empty>本版还没有小节；请等待教师补充课程结构。</Empty>
        ) : (
          <ul className="lesson-resources">
            {sections.slice(0, 5).map((s) => (
              <li key={s.id}>
                <Link className="resource-link" to={sectionHref(courseId!, s.id, structure.edition_id)}>
                  {s.name} →
                </Link>
              </li>
            ))}
          </ul>
        )}
        {sections.length > 5 && (
          <p className="fine">
            <Link to={`/courses/${courseId}/chapters`}>查看全部 {sections.length} 个小节 →</Link>
          </p>
        )}
      </Panel>
    </>
  );
}
