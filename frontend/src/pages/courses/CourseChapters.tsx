import { useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { scopedHref } from "../../app/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { getCourseStructure, getLearningSummary } from "../../studentLearning";
import { sectionHref } from "../../studentLearningTypes";
import type { CourseStructure } from "../../studentLearningTypes";
import type { User } from "../../types";
import { TaskBoardSummary, TaskChips, CourseTaskShelf } from "./TaskPointCards";
import { READING_STATE_LABEL, readingProgress, type ReadingState } from "./taskPoints";
import { useCourseTasks } from "./useCourseTasks";
import "./studentLearning.css";
import "./course-atlas.css";

const READING_TONE: Record<ReadingState, string> = {
  read: "mint",
  in_progress: "neutral",
  not_started: "neutral",
  unavailable: "amber",
};

// 章节目录：真实发布结构 + 任务点视图。搜索与筛选只过滤显示，
// 不改顺序，也不改章节进度的分母；命中小节显示祖先路径。
export default function CourseChapters() {
  const { courseId } = useParams();
  const [params] = useSearchParams();
  const expectedEdition = params.get("edition");
  const client = useQueryClient();
  const me = client.getQueryData<User>(["me"]);
  const [keyword, setKeyword] = useState("");
  const [chapterId, setChapterId] = useState("");
  const [readingFilter, setReadingFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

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
  if (structureQuery.isLoading) return <Loading />;
  if (structureQuery.error)
    return (
      <Panel title="章节目录">
        <ErrorBox error={structureQuery.error} />
        <Link className="secondary" to="/courses">
          返回我的课程
        </Link>
      </Panel>
    );
  if (!structure) return <Loading />;
  if (expectedEdition && structure.status === "published" && structure.edition_id !== expectedEdition)
    return <Panel title="课程版本已变化"><p>当前链接的课程版本已失效，请重新进入当前发布版本。</p><Link className="primary" to={`/courses/${courseId}/chapters`}>查看当前目录</Link></Panel>;
  if (structure.status === "legacy_compatibility")
    return (
      <Panel title={structure.title}>
        <Empty>
          {structure.message}
          <br />
          <Link to="/graph">前往原知识图谱</Link>
        </Empty>
      </Panel>
    );

  const chapters = structure.nodes
    .filter((n) => n.kind === "Chapter")
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const sections = structure.nodes
    .filter((n) => n.kind === "Section")
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const knowledgeById = new Map(structure.nodes.map((n) => [n.id, n]));
  const summaryBySection = new Map(
    (summaryQuery.data?.sections ?? []).map((s) => [s.section_id, s]),
  );
  const catalogUnknown = !!tasks.catalogError || tasks.loading;
  const readingUnknown = !summaryQuery.data;

  const kw = keyword.trim();
  // 搜索覆盖小节名称与其下属知识点名称；命中子节时显示祖先路径，不改目录顺序。
  const matches = (sectionId: string): boolean => {
    if (!kw) return true;
    const section = knowledgeById.get(sectionId);
    if (!section) return false;
    if (section.name.includes(kw)) return true;
    return structure.nodes.some(
      (n) => n.kind === "KnowledgePoint" && n.parent_id === sectionId && n.name.includes(kw),
    );
  };
  const stateOf = (sectionId: string): ReadingState =>
    tasks.board.bySection.get(sectionId)?.reading.state ?? "unavailable";
  const matchesReading = (sectionId: string): boolean => {
    if (!readingFilter || readingUnknown) return true;
    const state = stateOf(sectionId);
    if (readingFilter === "read") return state === "read";
    if (readingFilter === "unread") return state === "not_started" || state === "in_progress";
    return state === "unavailable";
  };
  const visibleSections = (chapter: string) =>
    sections.filter(
      (s) =>
        s.parent_id === chapter &&
        (!chapterId || chapter === chapterId) &&
        matches(s.id) &&
        matchesReading(s.id),
    );
  const anyVisible = chapters.some((c) => visibleSections(c.id).length > 0);
  // 章节进度分母固定为本章全部小节，不随搜索或筛选变化。
  const chapterProgress = (chapter: string) =>
    readingProgress(
      sections
        .filter((s) => s.parent_id === chapter)
        .map((s) => tasks.board.bySection.get(s.id)!)
        .filter(Boolean),
    );

  const toggle = (chapter: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(chapter)) next.delete(chapter);
      else next.add(chapter);
      return next;
    });
  const filtering = !!kw || !!readingFilter;

  return (
    <div className="course-atlas-chapters">
      <nav className="lesson-breadcrumb" aria-label="课程位置">
        <Link to={scopedHref(`/courses/${courseId}`, { editionId: params.get("edition") || structure.edition_id || undefined })}>{structure.title}</Link>
        <span>/</span>
        <strong>章节目录</strong>
      </nav>
      <Panel
        title={`章节目录${structure.number !== null ? `（第 ${structure.number} 版）` : ""}`}
      >
        <div className="picker-toolbar chapter-task-toolbar">
          <input
            type="search"
            aria-label="搜索小节名称或知识点"
            placeholder="搜索小节或知识点名称"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <label className="picker-field">
            章节
            <select
              aria-label="按章节筛选"
              value={chapterId}
              onChange={(e) => setChapterId(e.target.value)}
            >
              <option value="">全部章节</option>
              {chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="picker-field">
            阅读状态
            <select
              aria-label="按阅读状态筛选"
              value={readingFilter}
              disabled={readingUnknown}
              onChange={(e) => setReadingFilter(e.target.value)}
            >
              <option value="">全部小节</option>
              <option value="unread">未读完的小节</option>
              <option value="read">已读完的小节</option>
              <option value="pending">正文未发布的小节</option>
            </select>
          </label>
          <small className="muted">
            共 {sections.length} 个小节
            {summaryQuery.data
              ? ` · 已阅 ${summaryQuery.data.totals.read_sections}/${summaryQuery.data.totals.sections}（当前可学习 ${summaryQuery.data.totals.available_sections}）`
              : summaryQuery.error
                ? " · 学习进度暂不可用，请稍后重试"
                : ""}
          </small>
        </div>
        <div className="chapter-task-summary">
          <span className="studio-overline">课程任务点</span>
          <TaskBoardSummary tasks={tasks} layout="row" />
        </div>
        {!anyVisible ? (
          <Empty>没有匹配的小节，请调整搜索或章节筛选。</Empty>
        ) : (
          <div className="chapter-tree chapter-task-view">
            {chapters.map((chapter) => {
              const list = visibleSections(chapter.id);
              if (!list.length) return null;
              const isCollapsed = collapsed.has(chapter.id) && !filtering;
              const progress = chapterProgress(chapter.id);
              const all = sections.filter((s) => s.parent_id === chapter.id);
              return (
                <section key={chapter.id} className="chapter-node">
                  <button
                    type="button"
                    className="chapter-toggle"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggle(chapter.id)}
                  >
                    <span className="chapter-caret" aria-hidden="true">{isCollapsed ? "▸" : "▾"}</span>
                    <span className="chapter-name">{chapter.name}</span>
                    <span className="chapter-chip-progress">
                      <span className="bar" aria-hidden="true">
                        <i style={{ width: `${readingUnknown ? 0 : progress.percent}%` }} />
                      </span>
                      {readingUnknown ? "进度待确认" : `已读完 ${progress.read}/${progress.total}`}
                    </span>
                  </button>
                  {!isCollapsed && (
                    <ul>
                      {list.map((s) => {
                        const summary = summaryBySection.get(s.id);
                        const sectionTasks = tasks.board.bySection.get(s.id);
                        const state = stateOf(s.id);
                        const path = [chapter.name, s.name].join(" / ");
                        return (
                          <li key={s.id}>
                            <div className="chapter-section-head">
                              <span className={`chapter-section-index ${state}`} aria-hidden="true">
                                {all.findIndex((item) => item.id === s.id) + 1}
                              </span>
                              <Link
                                to={sectionHref(courseId!, s.id, structure.edition_id)}
                                className="chapter-section-link"
                              >
                                {s.name}
                              </Link>
                              {summary && (
                                <Badge tone={READING_TONE[state]}>{READING_STATE_LABEL[state]}</Badge>
                              )}
                              {kw && s.name !== path && (
                                <small className="muted"> · {path}</small>
                              )}
                            </div>
                            {s.description && <p className="fine">{s.description}</p>}
                            {sectionTasks && (
                              <TaskChips
                                tasks={sectionTasks}
                                catalogUnknown={catalogUnknown}
                                readingUnknown={readingUnknown}
                              />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
        <CourseTaskShelf board={tasks.board} courseId={courseId} editionId={structure.edition_id} />
      </Panel>
    </div>
  );
}
