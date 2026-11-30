import { ArrowRight, BookOpen, ChartNoAxesCombined, CheckCircle2, ListChecks, MapPin, Network, Sparkles } from "lucide-react";
import { useMemo } from "react";
import { CourseCover, StudioHeading } from "../../components/Studio";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { scopedHref } from "../../app/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { api } from "../../api";
import { getCourseStructure, getLearningSummary } from "../../studentLearning";
import { sectionHref } from "../../studentLearningTypes";
import type { CourseSummary } from "../../studentLearningTypes";
import type { User } from "../../types";
import { CourseTaskShelf, TaskBoardSummary } from "./TaskPointCards";
import { useCourseTasks } from "./useCourseTasks";
import "./studentLearning.css";
import "./course-atlas.css";
import LearningContext from "../../features/adaptive-learning/LearningContext";
import { useAdaptivePlan } from "../../features/adaptive-learning/api";

// 课程首页：真实课程信息 + 已发布结构概览 + 学习摘要（后端待实现时如实降级）。
export default function CourseHome() {
  const { courseId } = useParams();
  const [params] = useSearchParams();
  const expectedEdition = params.get("edition");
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
    queryKey: ["course-learning", me?.id, courseId, expectedEdition],
    queryFn: ({ signal }) => getLearningSummary(courseId!, expectedEdition, { signal }),
    enabled: !!courseId,
    retry: false,
    staleTime: 30000,
  });

  const structure = structureQuery.data ?? null;
  const adaptive = useAdaptivePlan(courseId, structure?.edition_id);
  const sectionIds = useMemo(
    () =>
      (structure?.nodes ?? [])
        .filter((n) => n.kind === "Section")
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
        .map((n) => n.id),
    [structure],
  );
  const tasks = useCourseTasks({
    courseId,
    editionId: structure?.status === "published" ? structure.edition_id : null,
    sectionIds,
    summary: summaryQuery.data ?? null,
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
  if (!structure) return <Loading />;
  if (expectedEdition && structure.status === "published" && structure.edition_id !== expectedEdition)
    return <Panel title="课程版本已变化"><p>当前链接的课程版本已失效，请重新进入当前发布版本。</p><Link className="primary" to={`/courses/${courseId}`}>查看当前课程</Link></Panel>;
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

  const chapters = structure.nodes.filter(n => n.kind === "Chapter").sort((a, b) => a.position - b.position);
  const reading = new Map(summary?.sections.map(s => [s.section_id, s]) ?? []);
  const scope = { courseId, editionId: structure.edition_id || undefined };
  const nextAction = !adaptive.isError && adaptive.data?.edition_id === structure.edition_id ? adaptive.data?.next_action : undefined;
  const sectionName = (id: string | null) => structure.nodes.find(n => n.id === id)?.name ?? "";
  const resumeSection = resume?.section_id ? sectionName(resume.section_id) : "";
  const chapterRead = (chapterId: string) => {
    const list = sections.filter(s => s.parent_id === chapterId);
    return { total: list.length, read: list.filter(s => tasks.board.bySection.get(s.id)?.reading.state === "read").length };
  };
  return (
    <div className="studio-course-home course-atlas-overview">
      <nav className="lesson-breadcrumb" aria-label="课程位置"><Link to="/courses">我的课程</Link><span>/</span><strong>课程概览</strong></nav>
      <section className="studio-course-hero">
        <div className="studio-course-hero-content"><span className="studio-overline">课程学习</span><Badge tone="mint">第 {structure.number} 版 · 已发布</Badge>
          <h1>{structure.title}</h1><p>{courseQuery.data?.description || structure.message}</p>
          <div className="studio-course-facts"><span><BookOpen size={16} />{chapters.length} 个章节 · {sections.length} 个小节</span><span><Network size={16} />{knowledgeCount} 个知识点</span><span><ListChecks size={16} />{tasks.totals.objective.total + tasks.totals.programming.total} 道练习题</span></div>
          <div className="studio-hero-actions">
            {nextAction?.href && !["advance", "complete", "content_issue"].includes(nextAction.kind) ? <Link className="primary" to={nextAction.href}>{nextAction.title}<ArrowRight size={16} /></Link> : nextAction?.kind === "advance" ? <Link className="primary" to={`/courses/${courseId}/plan?edition=${structure.edition_id}`}>核对下一轮学习<ArrowRight size={16} /></Link> : resumeUsable && resume ? <Link className="primary" to={resume.href!}>{resumeNotice[resume.status] ?? "继续学习"} →</Link> : sections[0] && <Link className="primary" to={sectionHref(courseId, sections[0].id, structure.edition_id)}>开始学习 <ArrowRight size={16} /></Link>}
            <Link className="secondary" to={scopedHref(`/courses/${courseId}/chapters`, scope)}>进入章节目录 →</Link>
          </div>
          {resumeUsable && resumeSection && <p className="studio-resume-note"><MapPin size={13} />上次读到《{resumeSection}》{summary?.position?.block_id ? "，正文内的位置已保存" : ""}；已阅状态以服务器记录为准。</p>}
        </div><CourseCover />
      </section>
      <LearningContext courseId={courseId} editionId={structure.edition_id} />
      <div className="studio-course-overview-grid"><section className="studio-course-syllabus">
        <StudioHeading label="学习内容" title="课程目录"><span>按章节展开小节，循序理解与练习。</span></StudioHeading>
        {!sections.length ? <Empty>本版还没有小节；请等待教师补充课程结构。</Empty> : chapters.map((chapter, i) => { const progress = chapterRead(chapter.id); return <details className="studio-chapter" key={chapter.id} open={i < 2}>
          <summary><span className="studio-chapter-number">{String(i + 1).padStart(2, "0")}</span><div><h3>{chapter.name}</h3><small>{progress.total} 节内容{summary ? ` · 已读完 ${progress.read}/${progress.total}` : ""}</small></div><span className="chapter-chip-progress"><span className="bar" aria-hidden="true"><i style={{ width: `${progress.total && summary ? Math.round(progress.read / progress.total * 100) : 0}%` }} /></span></span><span className="studio-expand">+</span></summary>
          <ul>{sections.filter(s => s.parent_id === chapter.id).map(s => <li key={s.id}><Link to={sectionHref(courseId, s.id, structure.edition_id)}><BookOpen size={16} /><span>{s.name}</span>{reading.get(s.id)?.reading_state === "read" ? <span className="studio-reading-done"><CheckCircle2 size={14} />已阅</span> : <small>{reading.get(s.id)?.reading_state === "in_progress" ? "学习中" : reading.get(s.id)?.reading_state === "not_started" ? "尚未开始" : "进度待确认"}</small>}<ArrowRight size={15} /></Link></li>)}</ul>
        </details>; })}
        {sections.some(s => !chapters.some(ch => ch.id === s.parent_id)) && <Panel title="其他小节">{sections.filter(s => !chapters.some(ch => ch.id === s.parent_id)).map(s => <p key={s.id}><Link to={sectionHref(courseId, s.id, structure.edition_id)}>{s.name} →</Link></p>)}</Panel>}
        <CourseTaskShelf board={tasks.board} courseId={courseId} editionId={structure.edition_id} />
      </section><aside className="studio-course-sidebar">
        <Panel title="你的学习进度" className="studio-progress-card">{summary ? <><div className="studio-progress-value"><strong>{summary.totals.read_sections}<small> / {summary.totals.sections}</small></strong><span>小节已阅</span></div><progress aria-label="课程阅读进度" value={summary.totals.read_sections} max={summary.totals.sections || 1} /><p className="fine">{`阅读进度：已阅 ${summary.totals.read_sections}/${summary.totals.sections}；当前可学习 ${summary.totals.available_sections}。`}</p><small>阅读记录与编程评测结果分别计算。</small></> : <p className="fine muted">{summaryQuery.error ? "学习进度暂不可用，请稍后重试；不影响阅读已发布正文与练习。" : "正在读取真实学习进度…"}</p>}</Panel>
        <Panel title="课程任务点" className="studio-task-card"><TaskBoardSummary tasks={tasks} /></Panel>
        <section className="studio-ai-card"><span className="studio-icon-ai"><Sparkles size={21} /></span><h2>带着问题，继续探索</h2><p>AI 学伴结合课程正文与资料，陪你理解知识、分析代码。</p><Link className="studio-ai-link" to={scopedHref("/chat", scope)}>打开 AI 学伴 <ArrowRight size={16} /></Link></section>
        <Panel title="学习工具"><nav className="studio-quick-links"><Link to={scopedHref("/graph", scope)}><Network size={18} /><span>课程知识图谱</span><ArrowRight size={15} /></Link><Link to={scopedHref("/practice", scope)}><BookOpen size={18} /><span>编程练习</span><ArrowRight size={15} /></Link><Link to={scopedHref("/practice?type=single_choice", scope)}><BookOpen size={18} /><span>客观题练习</span><ArrowRight size={15} /></Link><Link to={scopedHref("/report", scope)}><ChartNoAxesCombined size={18} /><span>学习报告</span><ArrowRight size={15} /></Link></nav></Panel>
      </aside></div>
    </div>
  );
}
