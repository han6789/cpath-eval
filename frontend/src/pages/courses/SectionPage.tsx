import { Sparkles, BookOpen, Code2, ListChecks } from "lucide-react";
import { LearningOutline } from "../../components/Studio";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { ApiError, api, statusLabel } from "../../api";
import { scopedHref } from "../../app/navigation";
import { downloadMaterial } from "../../CourseSources";
import { getCourseStructure, getStudentLesson } from "../../studentLearning";
import { courseSourceSectionHref, parseCourseSourceParams } from "../../studentLearningTypes";
import type {
  CourseStructure,
  StudentLessonBlock,
  StudentResource,
} from "../../studentLearningTypes";
import type { State, Submission, User } from "../../types";
import LessonBlocks from "./LessonBlocks";
import LessonGraph, { type KnowledgeStatusInfo } from "./LessonGraph";
import LessonTutor from "./LessonTutor";
import { ObjectiveCard, ProblemCard, SectionTaskBar } from "./TaskPointCards";
import { objectivePracticeHref, objectiveProgress, type ReadingState } from "./taskPoints";
import { useCourseTasks } from "./useCourseTasks";
import { usePositionSync } from "./usePositionSync";
import "./studentLearning.css";
import "./course-atlas.css";
import LearningContext from "../../features/adaptive-learning/LearningContext";
import LearningScaffold from "../../features/adaptive-learning/LearningScaffold";

// 跨章节排序：按（章 position → 小节 position → id），不同章 position 不再互相打架。
export function orderedSections(structure: CourseStructure) {
  const chapters = structure.nodes
    .filter((n) => n.kind === "Chapter")
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const chapterOrder = new Map(chapters.map((c, i) => [c.id, i]));
  const sections = structure.nodes
    .filter((n) => n.kind === "Section")
    .sort(
      (a, b) =>
        (chapterOrder.get(a.parent_id ?? "") ?? Number.MAX_SAFE_INTEGER) -
          (chapterOrder.get(b.parent_id ?? "") ?? Number.MAX_SAFE_INTEGER) ||
        a.position - b.position ||
        a.id.localeCompare(b.id),
    );
  const parentName = (nodeId: string) => {
    const node = structure.nodes.find((n) => n.id === nodeId);
    if (!node || !node.parent_id) return "";
    const parent = structure.nodes.find((n) => n.id === node.parent_id);
    return parent ? `${parent.name} / ${node.name}` : node.name;
  };
  return { chapters, sections, parentName };
}

function cardContent(structure: CourseStructure, resource: StudentResource): string | null {
  if (resource.kind !== "card") return null;
  const hit = structure.resources.find(
    (r) => r.kind === "card" && r.target_id === resource.id && r.available,
  );
  return hit?.content ?? null;
}

export default function SectionPage() {
  const { courseId, sectionId } = useParams();
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const me = client.getQueryData<User>(["me"]);
  const editionParam = params.get("edition");

  // 版本门禁（统一）：structure / learning / lesson 都按 edition 校验；
  // 可见时每 30s 只读重验可用性，聚焦时重验，隐藏页暂停。
  const structureQuery = useQuery({
    queryKey: ["course-structure", me?.id, courseId],
    queryFn: ({ signal }) => getCourseStructure(courseId!, { signal }),
    enabled: !!courseId,
    retry: false,
    refetchOnWindowFocus: true,
  });
  const lessonQuery = useQuery({
    queryKey: ["student-lesson", me?.id, courseId, sectionId, editionParam],
    queryFn: ({ signal }) => getStudentLesson(courseId!, sectionId!, editionParam, { signal }),
    enabled: !!courseId && !!sectionId,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (document.hidden ? false : 30000),
  });
  const statesQuery = useQuery({
    queryKey: ["states", me?.id],
    queryFn: () => api<State[]>("/learning/states"),
    enabled: !!me,
    staleTime: 60000,
    refetchOnWindowFocus: true,
  });

  const structure = structureQuery.data ?? null;
  const lessonRead = lessonQuery.data ?? null;
  const lessonAvailable = lessonRead?.availability === "available" && !!lessonRead.lesson;
  const activeEdition = lessonRead?.edition_id ?? editionParam ?? structure?.edition_id ?? null;

  // I4 §6.1/§6.2：学习摘要与位置写入统一状态（摘要未成功读取时不发猜测写入）。
  const position = usePositionSync({
    courseId: courseId!,
    editionId: activeEdition,
    sectionId: sectionId!,
    contentRevision: lessonRead?.content_revision ?? null,
    enabled: !!courseId && !!sectionId,
  });

  const { chapters, sections, parentName } = useMemo(
    () => (structure ? orderedSections(structure) : { chapters: [], sections: [], parentName: () => "" }),
    [structure],
  );
  const index = sections.findIndex((s) => s.id === sectionId);
  const prev = index > 0 ? sections[index - 1] : null;
  const next = index >= 0 && index < sections.length - 1 ? sections[index + 1] : null;

  const sectionIds = useMemo(() => sections.map((s) => s.id), [sections]);
  const tasks = useCourseTasks({
    courseId,
    editionId: structure?.status === "published" ? activeEdition : null,
    sectionIds,
    summary: position.summary,
  });

  const statesById = useMemo(() => {
    const map = new Map<string, KnowledgeStatusInfo>();
    for (const s of statesQuery.data ?? [])
      map.set(s.knowledge_id, { mastery: s.mastery, observations: s.observations });
    return map;
  }, [statesQuery.data]);
  const passEvidence = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const k of position.summary?.knowledge ?? []) map.set(k.knowledge_id, k.has_pass_evidence);
    return map;
  }, [position.summary]);

  // —— OJ 返回：读取本人提交、验证属于本节关联题；刷新摘要/正文/状态 ——
  const [returnedSubmission] = useState(() => params.get("submission"));
  useEffect(() => {
    if (!returnedSubmission) return;
    const next = new URLSearchParams(params);
    next.delete("submission");
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnedSubmission]);
  const submissionQuery = useQuery({
    queryKey: ["section-return-submission", me?.id, courseId, sectionId, returnedSubmission],
    queryFn: () => api<Submission>(`/submissions/${returnedSubmission}`),
    enabled: !!returnedSubmission && lessonAvailable,
    retry: false,
  });
  useEffect(() => {
    if (!returnedSubmission) return;
    // 返回时刷新学习摘要、正文可用性与状态（契约 §5）。
    client.invalidateQueries({ queryKey: ["course-learning"] });
    client.invalidateQueries({ queryKey: ["student-lesson", me?.id, courseId, sectionId] });
    client.invalidateQueries({ queryKey: ["states", me?.id] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnedSubmission]);

  const [tutorPrompt, setTutorPrompt] = useState<{
    blockId: string;
    promptText: string;
    answer: string;
  } | null>(null);

  // #block-<id> 锚点 / 服务器位置恢复：正文重验通过后滚动，不抢焦点。
  const restoredRef = useRef(false);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!lessonAvailable) return;
    const anchor =
      window.location.hash.replace(/^#block-/, "") ||
      (position.view.serverPosition?.section_id === sectionId
        ? position.view.serverPosition?.block_id
        : "");
    if (!anchor || restoredRef.current) return;
    const el = document.getElementById(`block-${anchor}`);
    if (el) {
      restoredRef.current = true;
      el.scrollIntoView?.({ block: "start" });
      if (!window.location.hash)
        setRestoreNotice("已恢复上次阅读位置；已阅状态以当前正文的服务器记录为准。");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonAvailable, position.view.serverPosition]);

  // 块内位置游标：滚动时定位当前块，防抖保存（hook 内 1s 防抖 / 5s 节流）。
  const positionRef = useRef(position);
  positionRef.current = position;
  useEffect(() => {
    if (!lessonAvailable) return;
    const onScroll = () => {
      const blocks = Array.from(document.querySelectorAll<HTMLElement>(".lesson-block"));
      let current: HTMLElement | null = null;
      for (const el of blocks) {
        if (el.getBoundingClientRect().top <= 140) current = el;
      }
      if (!current) return;
      const rect = current.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, -rect.top / Math.max(rect.height, 1)));
      positionRef.current.saveCursor(current.id.replace(/^block-/, ""), ratio);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonAvailable]);

  // —— 原件下载（复用 CourseSources.downloadMaterial，展示错误）——
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const download = async (resource: StudentResource) => {
    setDownloadError(null);
    setDownloadingId(resource.id);
    try {
      await downloadMaterial(resource.id, resource.title);
    } catch (e) {
      setDownloadError(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloadingId(null);
    }
  };
  const downloadCitation = (documentId: string, documentName: string) =>
    download({
      kind: "document",
      id: documentId,
      title: documentName,
      is_demo: false,
      available: true,
      href: null,
    });

  if (!courseId || !sectionId) return null;
  if (structureQuery.isLoading || lessonQuery.isLoading) return <Loading />;
  if (structureQuery.error)
    return (
      <Panel title="小节学习">
        <ErrorBox error={structureQuery.error} />
        <Link className="secondary" to={`/courses/${courseId}/chapters`}>
          返回章节目录
        </Link>
      </Panel>
    );
  if (!structure)
    return (
      <Panel title="小节学习">
        <Empty>课程结构不存在。</Empty>
      </Panel>
    );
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

  const lesson = lessonRead?.lesson ?? null;
  const sectionNode = structure.nodes.find((n) => n.id === sectionId);
  const sectionName = sectionNode?.name ?? sectionId;
  const lessonError = lessonQuery.error;
  const editionChanged =
    (lessonError instanceof ApiError && lessonError.status === 409) ||
    (lessonAvailable && structure.edition_id !== null && lessonRead!.edition_id !== structure.edition_id);
  const notFound = lessonError instanceof ApiError && lessonError.status === 404;

  if (editionChanged)
    return (
      <Panel title={sectionName}>
        <div className="notice" role="status">
          课程发布版本已变化，正文与目录不一致；请重新读取目录后进入当前版本。
        </div>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const next = new URLSearchParams(params);
            next.delete("edition");
            setParams(next);
            client.invalidateQueries({ queryKey: ["course-structure", me?.id, courseId] });
          }}
        >
          重新读取当前版本
        </button>
        <p>
          <Link to={`/courses/${courseId}/chapters`}>返回章节目录</Link>
        </p>
      </Panel>
    );

  if (notFound)
    return (
      <Panel title={sectionName}>
        <ErrorBox error={lessonError} />
        <p className="fine">该小节可能尚未发布正文、已撤回，或当前账号无权访问。</p>
        <Link className="secondary" to={`/courses/${courseId}/chapters`}>
          返回章节目录
        </Link>
      </Panel>
    );

  // 读取失败（网络/服务器错误）不展示失效缓存正文。
  if (lessonQuery.isError)
    return (
      <Panel title={sectionName}>
        <ErrorBox error={lessonError} />
        <button type="button" className="secondary" disabled={lessonQuery.isFetching} onClick={() => void lessonQuery.refetch()}>
          重新读取本节正文
        </button>
        <p>
          <Link to={`/courses/${courseId}/chapters`}>返回章节目录</Link>
        </p>
      </Panel>
    );

  if (lessonRead && lessonRead.availability === "unavailable")
    return (
      <Panel title={sectionName}>
        <Empty>{lessonRead.message}</Empty>
        <Link className="secondary" to={`/courses/${courseId}/chapters`}>
          返回章节目录
        </Link>
      </Panel>
    );

  if (!lessonRead || !lessonAvailable || !lesson) return null;

  const practiceResources = lesson.resources.filter((r) => r.kind === "problem");
  const otherResources = lesson.resources.filter((r) => r.kind !== "problem");
  const practicesHref = (problemId: string) => {
    const query = new URLSearchParams({
      from_course: courseId,
      from_section: sectionId,
      from_edition: lessonRead.edition_id,
      from_content_revision: String(lessonRead.content_revision),
    });
    return `/practice/${encodeURIComponent(problemId)}?${query.toString()}`;
  };
  const practiceFacts = new Map(
    (position.summary?.practices ?? [])
      .filter((p) => p.section_id === sectionId)
      .map((p) => [p.problem_id, p]),
  );
  const source = parseCourseSourceParams(params);
  const submissionRejected =
    "该评测记录不存在、不属于当前账号，或不属于本节关联题。";
  const submissionOwn =
    submissionQuery.data &&
    practiceResources.some((r) => r.id === submissionQuery.data!.problem_id);
  const sourceNotice = returnedSubmission
    ? submissionQuery.isError
      ? submissionRejected
      : submissionQuery.data
        ? submissionOwn
          ? `已从评测结果返回本节（评测记录 ${returnedSubmission} · 状态：${statusLabel[submissionQuery.data!.status] ?? submissionQuery.data!.status}）；评测完成不代表本节内容已全部阅读。`
          : submissionRejected
        : null
    : null;

  const readBlockIds = new Set(position.view.readBlockIds);
  const readingDone = lesson.blocks.filter((b) => readBlockIds.has(b.id)).length;
  const readingUnknown = position.view.progressRevision === null;
  const readingState: ReadingState =
    readingDone >= lesson.blocks.length ? "read" : readingDone > 0 ? "in_progress" : "not_started";
  const objectiveTasks = tasks.board.bySection.get(sectionId)?.objective ?? [];
  const objective = objectiveProgress(objectiveTasks);
  const programmingAccepted = practiceResources.filter(
    (r) => practiceFacts.get(r.id)?.has_accepted,
  ).length;
  const catalogUnknown = !!tasks.catalogError || tasks.loading;
  const jumpToPractice = () =>
    document.getElementById("section-practice")?.scrollIntoView({ block: "start", behavior: "smooth" });
  const jumpToReading = () => {
    const unread = lesson.blocks.find((b) => !readBlockIds.has(b.id));
    const el = unread ? document.getElementById(`block-${unread.id}`) : null;
    if (el) el.scrollIntoView({ block: "start", behavior: "smooth" });
    else jumpToPractice();
  };

  return (
    <div className="studio-reading-page course-atlas-reading">
      <nav className="lesson-breadcrumb" aria-label="课程位置">
        <Link to={scopedHref(`/courses/${courseId}`, { editionId: activeEdition || undefined })}>{structure.title}</Link>
        <span>/</span>
        <Link to={scopedHref(`/courses/${courseId}/chapters`, { editionId: activeEdition || undefined })}>章节目录</Link>
        <span>/</span>
        <strong>{sectionName}</strong>
        {structure.number !== null && <Badge>第 {structure.number} 版</Badge>}
      </nav>
      {sourceNotice && (
        <p className="notice" role="status">
          {sourceNotice}
        </p>
      )}
      {restoreNotice && (
        <p className="notice" role="status">
          {restoreNotice}
        </p>
      )}
      <header className="studio-reading-heading"><div><span className="studio-overline">第 {index + 1} / {sections.length} 节 · 小节学习</span><h1>{lesson.title}</h1></div><a className="studio-ai-link" href="#lesson-tutor"><Sparkles size={17} />本节 AI 学伴</a></header>
      <div className="lesson-layout studio-reading-layout">
        <LearningOutline structure={structure} courseId={courseId!} sectionId={sectionId!} readSectionIds={position.summary?.sections.filter(s => s.reading_state === "read").map(s => s.section_id)} />
        <div className="lesson-main">
          <p className="studio-reading-label"><BookOpen size={15} />课程正文 <span>阅读、思考，再动手练习</span></p>
          <LearningContext courseId={courseId} editionId={lessonRead.edition_id} sectionId={sectionId} />
          <SectionTaskBar
            reading={{ done: readingDone, total: lesson.blocks.length, state: readingState }}
            readingUnknown={readingUnknown}
            objective={objective}
            programming={{ total: practiceResources.length, accepted: programmingAccepted }}
            catalogUnknown={catalogUnknown}
            onJumpReading={jumpToReading}
            onJumpPractice={jumpToPractice}
          />
          <div className="lesson-meta">
            <Badge>正文已保存</Badge>
            {position.view.status === "saving" && <Badge tone="amber">位置保存中…</Badge>}
            {position.view.status === "synced" && <Badge tone="mint">阅读位置已同步</Badge>}
            {position.view.status === "unsynced" && (
              <>
                <Badge tone="amber">位置未同步</Badge>
                <button type="button" className="text-link" onClick={() => position.retrySave()}>
                  重试保存
                </button>
              </>
            )}
            {position.view.status === "no-summary" && (
              <Badge tone="amber">位置未同步（学习摘要不可用，勾选仅保留在本页）</Badge>
            )}
            {position.view.status === "conflict" && (
              <Badge tone="amber">位置冲突，需要处理</Badge>
            )}
            {position.view.status === "unknown" && (
              <Badge tone="amber">位置写入结果待确认</Badge>
            )}
            {position.summaryError && (
              <small className="muted">暂时无法读取学习进度，请稍后重试。</small>
            )}
          </div>
          {position.view.status === "conflict" && (
            <div className="notice" role="status">
              你在另一个窗口也打开了这节课。请选择保留哪一份阅读进度：
              <button type="button" className="secondary" onClick={() => void position.adoptServer()}>
                使用另一窗口的进度
              </button>
              <button type="button" className="secondary" onClick={() => void position.saveMine()}>
                保留我这边的勾选
              </button>
            </div>
          )}
          {position.view.status === "unknown" && (
            <div className="notice" role="status">
              位置写入结果未知；请先核对服务器状态，不要盲目重发。
              <button type="button" className="secondary" onClick={() => void position.reconcile()}>
                核对服务器状态
              </button>
            </div>
          )}
          {position.view.reconcileNotice && (
            <p className="notice" role="status">
              {position.view.reconcileNotice}
            </p>
          )}
          <LearningScaffold key={`${lessonRead.edition_id}:${sectionId}:${lessonRead.content_revision}`} courseId={courseId} editionId={lessonRead.edition_id} sectionId={sectionId} blocks={lesson.blocks} />
          <LessonBlocks
            blocks={lesson.blocks}
            citations={lesson.citations}
            readBlockIds={new Set(position.view.readBlockIds)}
            canMarkRead={position.view.progressRevision !== null && !["unknown", "conflict", "unsynced"].includes(position.view.status)}
            onMarkRead={position.markRead}
            onAskTutor={(blockId, answer) => {
              const block = lesson.blocks.find((b) => b.id === blockId);
              setTutorPrompt({
                blockId,
                promptText: block?.type === "check" ? block.prompt.text : "",
                answer,
              });
              document.getElementById("lesson-tutor")?.scrollIntoView?.({ block: "start" });
            }}
            tutorBusyId={null}
            onDownloadCitation={(documentId, documentName) =>
              void downloadCitation(documentId, documentName)
            }
          />
          <section className="section-practice" id="section-practice">
            <div className="section-practice-head">
              <h2><Code2 size={17} aria-hidden="true" />本节练习</h2>
              <Link className="text-link" to={scopedHref(`/practice?type=single_choice&section=${encodeURIComponent(sectionId!)}`, { courseId, editionId: lessonRead.edition_id })}>本节客观题练习 →</Link>
            </div>
            <p className="section-practice-note">
              阅读任务点与练习分开记录：读完不等于练过，评测通过也不代表本节正文已全部阅读。
              {tasks.attemptsError
                ? "客观题作答记录暂不可用，这里只列出题目。"
                : objective.total > 0
                  ? "客观题状态汇总本人在当前题目修订上的全部作答，曾答对会保留记录。"
                  : ""}
            </p>
            {tasks.catalogError && (
              <p className="task-board-warning" role="status">
                课程题目读取失败，客观题列表可能不完整。
                <button type="button" className="text-link" onClick={tasks.retry}>重新读取</button>
              </p>
            )}
            {practiceResources.length > 0 && (
              <ul className="task-cards">
                {practiceResources.map((r) => {
                  const facts = practiceFacts.get(r.id);
                  const blocked = !!facts && !facts.admission.ready;
                  const meta = tasks.problemsById.get(r.id);
                  const status = facts?.has_accepted
                    ? { tone: "mint", label: "已通过（历史正式评测）" }
                    : facts?.latest
                      ? { tone: "amber", label: `最近评测：${statusLabel[facts.latest.status] ?? facts.latest.status}` }
                      : { tone: "neutral", label: "暂无评测记录" };
                  return (
                    <ProblemCard
                      key={r.id}
                      title={r.title}
                      href={r.available && !blocked ? practicesHref(r.id) : null}
                      difficulty={meta?.difficulty ?? null}
                      excerpt={meta?.description_excerpt}
                      tags={meta?.knowledge_tags ?? []}
                      status={status}
                      blocked={r.available && blocked}
                      blockedReason={facts?.admission.message}
                      unavailable={!r.available}
                      demo={r.is_demo}
                    />
                  );
                })}
              </ul>
            )}
            {objectiveTasks.length > 0 && (
              <ul className="task-cards">
                {objectiveTasks.map((task) => (
                  <ObjectiveCard
                    key={task.question.id}
                    task={task}
                    href={objectivePracticeHref(courseId!, lessonRead.edition_id, task.question)}
                  />
                ))}
              </ul>
            )}
            {practiceResources.length === 0 && objectiveTasks.length === 0 && (
              <Empty>
                <ListChecks size={16} aria-hidden="true" /> 本节还没有关联的练习题。
                {catalogUnknown ? "题目列表仍在读取或暂不可用。" : "可以先完成阅读任务点，或到课程题库继续练习。"}
              </Empty>
            )}
          </section>
          <div className="lesson-nav">
            {prev ? (
              <Link
                className="secondary"
                to={`/courses/${courseId}/sections/${prev.id}?edition=${lessonRead.edition_id}`}
              >
                上一节：{prev.name}
              </Link>
            ) : (
              <span />
            )}
            {next ? (
              <Link
                className="secondary"
                to={`/courses/${courseId}/sections/${next.id}?edition=${lessonRead.edition_id}`}
              >
                下一节：{next.name}
              </Link>
            ) : (
              <span />
            )}
          </div>
        </div>
        <aside className="lesson-side">
          <LessonTutor key={`${courseId}:${lessonRead.edition_id}:${sectionId}:${lessonRead.content_revision}`}
            context={{ course_id: courseId!, edition_id: lessonRead.edition_id, section_id: sectionId!, content_revision: lessonRead.content_revision }}
            blocks={lesson.blocks} pendingPrompt={tutorPrompt} onConsumed={() => setTutorPrompt(null)} />

          <Panel title="本节资料">
            <p><Link className="text-link" to="#section-practice" onClick={(e) => { e.preventDefault(); jumpToPractice(); }}>本节练习与任务点 →</Link></p>
            {downloadError && <ErrorBox error={downloadError} />}
            <ul className="lesson-resources">
              {otherResources.map((r) => {
                const content = cardContent(structure, r);
                return (
                  <li key={`${r.kind}:${r.id}`}>
                    {r.kind === "document" && r.available ? (
                      <button
                        type="button"
                        className="text-link"
                        disabled={downloadingId === r.id}
                        onClick={() => void download(r)}
                      >
                        {r.title} · {downloadingId === r.id ? "下载中…" : "下载原资料"}
                      </button>
                    ) : r.kind === "card" && r.available ? (
                      <details>
                        <summary>{r.title}</summary>
                        {content ? <p>{content}</p> : <p className="fine">卡片内容需在目录资源中查看。</p>}
                      </details>
                     ) : r.kind === "project" && r.available ? (
                      <span>{r.title} · 历史项目，当前教学版本不开放</span>
                    ) : (
                      <span>{r.title} · 资源已不可用</span>
                    )}
                    {r.is_demo && <Badge>演示</Badge>}
                  </li>
                );
              })}
              {otherResources.length === 0 && <li>本节尚未关联可下载的资料。</li>}
            </ul>
          </Panel>
          <Panel title="先修与本节知识">
            <LessonGraph
              nodes={structure.nodes}
              relations={
                lesson.relations.length
                  ? [
                      ...lesson.relations,
                      ...structure.relations
                        .filter(
                          (r) =>
                            r.kind === "PREREQUISITE_OF" &&
                            !lesson.relations.some(
                              (lr) => lr.source === r.source && lr.target === r.target && lr.kind === r.kind,
                            ),
                        )
                        .map((r) => ({ source: r.source, target: r.target, kind: r.kind, reason: r.reason })),
                    ]
                  : structure.relations.map((r) => ({
                      source: r.source,
                      target: r.target,
                      kind: r.kind,
                      reason: r.reason,
                    }))
              }
              centerIds={lesson.knowledge_ids}
              states={statesById}
              passEvidence={passEvidence}
              parentLabel={parentName}
            />
          </Panel>
        </aside>
      </div>
    </div>
  );
}
