import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { ApiError, api, apiBlob, downloadBlob } from "../../api";
import { getCourseStructure, getLearningSummary, getStudentLesson, putLearningPosition } from "../../studentLearning";
import { courseSourceSectionHref, parseCourseSourceParams } from "../../studentLearningTypes";
import type {
  CourseStructure,
  LearningPositionWrite,
  StudentLessonBlock,
  StudentResource,
} from "../../studentLearningTypes";
import type { State, User } from "../../types";
import LessonBlocks from "./LessonBlocks";
import LessonGraph, { type KnowledgeStatusInfo } from "./LessonGraph";
import LessonTutor from "./LessonTutor";
import "./studentLearning.css";

const GAP_LABELS: Record<string, string> = {
  exercise: "练习",
  video: "视频",
  file: "文件",
  material: "材料",
};

function sectionOrder(structure: CourseStructure) {
  const sections = structure.nodes
    .filter((n) => n.kind === "Section")
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const parentName = (nodeId: string) => {
    const node = structure.nodes.find((n) => n.id === nodeId);
    if (!node || !node.parent_id) return "";
    const parent = structure.nodes.find((n) => n.id === node.parent_id);
    return parent ? `${parent.name} / ${node.name}` : node.name;
  };
  return { sections, parentName };
}

function cardContent(
  structure: CourseStructure,
  resource: StudentResource,
): string | null {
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
  const fromSubmission = params.get("submission");

  const structureQuery = useQuery({
    queryKey: ["course-structure", me?.id, courseId],
    queryFn: ({ signal }) => getCourseStructure(courseId!, { signal }),
    enabled: !!courseId,
    retry: false,
  });

  const lessonQuery = useQuery({
    queryKey: ["student-lesson", me?.id, courseId, sectionId, editionParam],
    queryFn: ({ signal }) => getStudentLesson(courseId!, sectionId!, editionParam, { signal }),
    enabled: !!courseId && !!sectionId,
    retry: false,
  });

  // 学习状态（已有接口）：无观测显示“未观测”，不用先验冒充分数。
  const statesQuery = useQuery({
    queryKey: ["states", me?.id],
    queryFn: () => api<State[]>("/learning/states"),
    enabled: !!me,
    staleTime: 60000,
  });

  // I4 §6.1 学习摘要：后端尚未实现（联调依赖）；失败时显示“暂不可用”，不伪造进度。
  const summaryQuery = useQuery({
    queryKey: ["course-learning", me?.id, courseId, editionParam],
    queryFn: ({ signal }) => getLearningSummary(courseId!, editionParam, { signal }),
    enabled: !!courseId,
    retry: false,
    staleTime: 30000,
  });

  const structure = structureQuery.data ?? null;
  const lessonRead = lessonQuery.data ?? null;
  const { sections, parentName } = useMemo(
    () => (structure ? sectionOrder(structure) : { sections: [], parentName: () => "" }),
    [structure],
  );
  const index = sections.findIndex((s) => s.id === sectionId);
  const prev = index > 0 ? sections[index - 1] : null;
  const next = index >= 0 && index < sections.length - 1 ? sections[index + 1] : null;

  const statesById = useMemo(() => {
    const map = new Map<string, KnowledgeStatusInfo>();
    for (const s of statesQuery.data ?? [])
      map.set(s.knowledge_id, { mastery: s.mastery, observations: s.observations });
    return map;
  }, [statesQuery.data]);

  // —— 阅读确认与位置写入（I4 §6.2；后端待实现时如实显示“位置未同步”）——
  const [readBlockIds, setReadBlockIds] = useState<string[]>([]);
  const [positionState, setPositionState] = useState<"idle" | "saving" | "synced" | "unsynced">("idle");
  const positionWrite = useMutation({
    mutationFn: (payload: LearningPositionWrite) => putLearningPosition(courseId!, payload),
    retry: false,
    onSuccess: () => setPositionState("synced"),
    onError: () => setPositionState("unsynced"),
  });
  const writeSeq = useRef(0);
  useEffect(() => {
    setReadBlockIds([]);
    setPositionState("idle");
  }, [courseId, sectionId, lessonRead?.edition_id, lessonRead?.content_revision]);

  const markRead = (blockId: string) => {
    if (!lessonRead || lessonRead.availability !== "available") return;
    const next = readBlockIds.includes(blockId)
      ? readBlockIds
      : [...readBlockIds, blockId].slice(-18);
    setReadBlockIds(next);
    writeSeq.current += 1;
    setPositionState("saving");
    positionWrite.mutate({
      version: "course-position-write.v1",
      edition_id: lessonRead.edition_id,
      revision: summaryQuery.data?.progress_revision ?? 0,
      write_id: `w-${Date.now().toString(36)}-${writeSeq.current}`.slice(0, 80),
      section_id: lessonRead.section_id,
      content_revision: lessonRead.content_revision,
      block_id: blockId,
      offset_ratio: 0,
      read_block_ids: next,
    });
  };

  // OJ 评测完成后带回 submission 定位；只用于提示，不据此标完成。
  const [returnedSubmission] = useState(fromSubmission);
  useEffect(() => {
    if (!fromSubmission) return;
    const next = new URLSearchParams(params);
    next.delete("submission");
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromSubmission]);

  const [tutorPrompt, setTutorPrompt] = useState<{
    blockId: string;
    promptText: string;
    answer: string;
  } | null>(null);

  // #block-<id> 锚点定位：正文重验通过后滚动，不抢焦点。
  useEffect(() => {
    if (lessonRead?.availability !== "available") return;
    const anchor = window.location.hash.replace(/^#block-/, "");
    if (!anchor) return;
    const el = document.getElementById(`block-${anchor}`);
    if (el) el.scrollIntoView?.({ block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonRead?.availability, lessonRead?.content_revision]);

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
  const editionChanged = lessonError instanceof ApiError && lessonError.status === 409;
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

  if (lessonRead && lessonRead.availability === "unavailable")
    return (
      <Panel title={sectionName}>
        <Empty>{lessonRead.message}</Empty>
        <Link className="secondary" to={`/courses/${courseId}/chapters`}>
          返回章节目录
        </Link>
      </Panel>
    );

  if (!lessonRead || lessonRead.availability !== "available" || !lesson) return null;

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

  return (
    <>
      <nav className="lesson-breadcrumb" aria-label="课程位置">
        <Link to={`/courses/${courseId}`}>{structure.title}</Link>
        <span>/</span>
        <Link to={`/courses/${courseId}/chapters`}>章节目录</Link>
        <span>/</span>
        <strong>{sectionName}</strong>
        {structure.number !== null && <Badge>第 {structure.number} 版</Badge>}
      </nav>
      {returnedSubmission && (
        <p className="notice" role="status">
          {`已从评测结果返回本节（评测记录 ${returnedSubmission}）；评测完成不代表本节内容已全部阅读。`}
        </p>
      )}
      <div className="lesson-layout">
        <div className="lesson-main">
          <h2>{lesson.title}</h2>
          <div className="lesson-meta">
            <Badge>正文修订 r{lessonRead.content_revision}</Badge>
            {positionState === "saving" && <Badge tone="amber">位置保存中…</Badge>}
            {positionState === "synced" && <Badge tone="mint">阅读位置已同步</Badge>}
            {positionState === "unsynced" && (
              <Badge tone="amber">位置未同步（续学服务待后端启用）</Badge>
            )}
            {summaryQuery.error && (
              <small className="muted">学习摘要暂不可用（后端联调依赖 I4 §6）</small>
            )}
          </div>
          <LessonBlocks
            blocks={lesson.blocks}
            citations={lesson.citations}
            readBlockIds={new Set(readBlockIds)}
            canMarkRead
            onMarkRead={markRead}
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
          />
          <LessonTutor
            pendingPrompt={tutorPrompt}
            courseId={courseId}
            sectionId={sectionId}
            contentRevision={lessonRead.content_revision}
            onConsumed={() => setTutorPrompt(null)}
          />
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
          <Panel title="练习与资源（本节关联）">
            <ul className="lesson-resources">
              {practiceResources.map((r) => (
                <li key={r.id}>
                  {r.available ? (
                    <Link className="resource-link" to={practicesHref(r.id)}>
                      {r.title} →
                    </Link>
                  ) : (
                    <span>{r.title} · 资源已不可用</span>
                  )}
                  {r.is_demo && <Badge>演示</Badge>}
                </li>
              ))}
              {otherResources.map((r) => {
                const content = cardContent(structure, r);
                return (
                  <li key={`${r.kind}:${r.id}`}>
                    {r.kind === "document" && r.available && r.href ? (
                      <button
                        type="button"
                        className="text-link"
                        onClick={async () => {
                          try {
                            downloadBlob(await apiBlob(r.href!, "资料下载失败"), r.title);
                          } catch {
                            /* 下载失败保持按钮可用；错误由下一次操作重试暴露 */
                          }
                        }}
                      >
                        {r.title} · 下载原资料
                      </button>
                    ) : r.kind === "card" && r.available ? (
                      <details>
                        <summary>{r.title}</summary>
                        {content ? <p>{content}</p> : <p className="fine">卡片内容需在目录资源中查看。</p>}
                      </details>
                    ) : r.kind === "project" && r.available ? (
                      <Link className="resource-link" to={`/projects/${r.id}`}>
                        {r.title} →
                      </Link>
                    ) : (
                      <span>{r.title} · 资源已不可用</span>
                    )}
                    {r.is_demo && <Badge>演示</Badge>}
                  </li>
                );
              })}
              {lesson.resources.length === 0 && (
                <li>本节尚未关联可用资源。</li>
              )}
            </ul>
            {lesson.resource_gaps.map((gap) => (
              <p key={gap.kind} className="fine">
                {`缺口（${GAP_LABELS[gap.kind] ?? gap.kind}）：${gap.reason}`}
              </p>
            ))}
          </Panel>
          <Panel title="先修与本节知识">
            <LessonGraph
              nodes={structure.nodes}
              relations={
                lesson.relations.length
                  ? lesson.relations
                  : structure.relations
                      .filter((r) => r.kind === "PREREQUISITE_OF")
                      .map((r) => ({ source: r.source, target: r.target, kind: r.kind, reason: r.reason }))
              }
              centerIds={lesson.knowledge_ids}
              states={statesById}
              parentLabel={parentName}
            />
          </Panel>
        </aside>
      </div>
    </>
  );
}
