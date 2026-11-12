import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { teacherHref } from "../../app/navigation";
import type { CourseDocument } from "../../types";
import type { CourseEdition } from "../../curriculumTypes";
import CourseMaterials from "./CourseMaterials";
import CourseExtraction from "./CourseExtraction";
import BookAnalysisWorkspace from "./BookAnalysisWorkspace";
import CandidateReview from "./CandidateReview";
import MaterialInspector from "./MaterialInspector";
import RetrievalCheck from "./MaterialProcessing";
import KnowledgeIndexPanel from "./KnowledgeIndexPanel";
import { materialHref, type MaterialPanel } from "./materialWorkbench";
import "./materialsWorkspace.css";
import { FileText, Sparkles, Layers, Database } from "lucide-react";

type EditionSummary = Pick<
  CourseEdition,
  "id" | "number" | "status" | "origin"
>;
const statuses: Record<string, string> = {
  draft: "草稿",
  in_review: "待审核",
  approved: "审核通过",
  rejected: "已驳回",
  published: "已发布",
};

export default function MaterialsWorkspace({
  course,
  onCourseChange,
}: {
  course: string;
  onCourseChange: (id: string) => void;
}) {
  const [params, setParams] = useSearchParams(),
    cache = useQueryClient();
  const requested = params.get("panel") || "library";
  const panel: MaterialPanel = [
    "library",
    "upload",
    "extract",
    "review",
    "retrieval",
    "fullbook",
  ].includes(requested)
    ? (requested as MaterialPanel)
    : "library";
  const editionId = params.get("edition") || undefined,
    documentId = params.get("document") || "";
  const docs = useQuery({
    queryKey: ["course-materials", course],
    enabled: !!course,
    retry: false,
    queryFn: ({ signal }) =>
      api<CourseDocument[]>(
        `/teacher/materials?course_id=${encodeURIComponent(course)}`,
        { signal },
      ),
  });
  const editions = useQuery({
    queryKey: ["course-editions", course],
    enabled: !!course && panel === "review",
    retry: false,
    queryFn: ({ signal }) =>
      api<EditionSummary[]>(
        `/teacher/courses/${encodeURIComponent(course)}/editions`,
        { signal },
      ),
  });
  const chosenEdition =
    editionId ||
    editions.data?.find((row) => row.origin === "extraction_candidate")?.id ||
    editions.data?.[0]?.id;
  const detail = useQuery({
    queryKey: ["material-review-edition", course, chosenEdition],
    enabled: panel === "review" && !!chosenEdition,
    retry: false,
    queryFn: async ({ signal }) => {
      const row = await api<CourseEdition>(
        `/teacher/course-editions/${encodeURIComponent(chosenEdition!)}`,
        { signal },
      );
      if (row.course_id !== course)
        throw new Error("所选版本不属于当前课程，请重新选择。");
      return row;
    },
  });
  const show = (next: MaterialPanel, id?: string, edition = editionId) => {
    const query = new URLSearchParams({ panel: next });
    if (edition) query.set("edition", edition);
    if (id) query.set("document", id);
    setParams(query);
  };
  const inspected =
    panel === "library" && !docs.error
      ? docs.data?.find((doc) => doc.id === documentId)
      : undefined;
  const row = detail.error ? undefined : detail.data;
  const trace = row?.curriculum.extraction;
  const unresolved = trace
    ? trace.nodes.filter((n) => n.resolution === "pending").length +
      trace.relations.filter((r) => r.resolution === "pending").length
    : 0;
  return (
    <div className="materials-workspace">
      {!course ? (
        <Empty>请先从“我的课程”选择课程，再上传教学资料。</Empty>
      ) : (
      <div className="studio-material-layout">
      <aside className="studio-material-rail"><p className="studio-overline">资料与知识</p>
      <nav className="material-workflow" aria-label="资料与知识工具">
        <Link
          aria-current={["library", "upload"].includes(panel) ? "step" : undefined}
          to={materialHref(course, editionId, "library")}
        >
          <FileText size={14} aria-hidden="true" />教学资料
        </Link>
        <Link
          aria-current={panel === "fullbook" ? "step" : undefined}
          to={materialHref(course, editionId, "fullbook")}
        >
          <Sparkles size={14} aria-hidden="true" />分析与知识审核
        </Link>
        <details className="material-extra-tools" open={["extract", "review", "retrieval"].includes(panel)}><summary>更多资料工具</summary>
        <Link
          aria-current={panel === "extract" ? "step" : undefined}
          to={materialHref(course, editionId, "extract")}
        >
          <Layers size={14} aria-hidden="true" />局部原文抽取
        </Link>
        <Link
          aria-current={panel === "review" ? "step" : undefined}
          to={materialHref(course, editionId, "review")}
        >
          <Database size={14} aria-hidden="true" />候选审核记录
        </Link>
        <Link
          aria-current={panel === "retrieval" ? "step" : undefined}
          to={materialHref(course, editionId, "retrieval")}
        >
          <Database size={14} aria-hidden="true" />检索自检
        </Link>
        <Link to={teacherHref("graph", { courseId: course, editionId })}>
          <Layers size={14} aria-hidden="true" />知识地图
        </Link>
        </details>
      </nav>
      <div className="studio-material-note"><Sparkles size={19} /><h3>AI 提议，你来决定</h3><p>知识与关系先成为候选，经教师审核后才能进入课程。跨阶段流程见上方“备课流程”。</p></div>
      </aside><div className="studio-material-content">
      <div className="material-workspace-toolbar">
        <div className="material-facts" aria-label="课程资料概况">
          <span><FileText size={15} aria-hidden="true" /><strong>{docs.error || !docs.data ? "—" : docs.data.length}</strong>份资料</span>
          <span><Layers size={15} aria-hidden="true" /><strong>{docs.error || !docs.data ? "—" : docs.data.reduce((n, d) => n + d.chunk_count, 0)}</strong>个文本块</span>
          <span><Database size={15} aria-hidden="true" /><strong>{docs.error || !docs.data ? "—" : docs.data.filter(d => d.processing ? d.processing.index === "complete" : d.status === "indexed").length}</strong>份索引就绪</span>
        </div>
        {panel === "library" ? (
          <Link
            className="primary"
            to={materialHref(course, editionId, "upload")}
          >
            上传教学资料
          </Link>
        ) : (
          <Link className="secondary" to={materialHref(course, editionId)}>
            返回资料列表
          </Link>
        )}
      </div>
          {["library", "upload"].includes(panel) && (
            <CourseMaterials
              key={`${course}:${panel}`}
              mode="materials"
              view={panel as "library" | "upload"}
              initialCourseId={course}
              onCourseChange={onCourseChange}
              onInspect={(doc) => show("library", doc.id)}
              onExtract={(doc) => show("extract", doc.id)}
              preparationMode
              onAnalyze={() => show("fullbook")}
            />
          )}
          {panel === "upload" && (
            <p className="fine">
              上传成功后返回资料列表核对。解析、索引、资料发布及课程访问绑定分别展示，失败时保留最近真实状态。
            </p>
          )}
          {panel === "retrieval" && (
            <RetrievalCheck key={course} course={course} />
          )}
          {panel === "library" && course && <details className="material-index-tools"><summary>检索索引与学生资料访问</summary><KnowledgeIndexPanel key={`index:${course}`} course={course} /></details>}
          {panel === "fullbook" && (docs.isLoading ? <Loading /> : docs.error ? <ErrorBox error={docs.error} /> :
            <BookAnalysisWorkspace key={course} course={course} documents={docs.data || []} initialId={params.get("analysis") || ""}
              onSelect={id => { const next = new URLSearchParams(params); next.set("analysis", id); setParams(next); }} />)}
          {panel === "extract" &&
            (docs.isLoading ? (
              <Loading />
            ) : docs.error ? (
              <ErrorBox error={docs.error} />
            ) : (
              <CourseExtraction
                key={`${course}:${documentId}`}
                course={course}
                documents={docs.data || []}
                initialDocumentId={documentId}
                onHistory={() => show("review")}
                onOpen={(id, c) => {
                  if (c === course) show("review", undefined, id);
                }}
              />
            ))}
          {panel === "review" && (
            <>
              <Panel title="知识候选审核">
                <p className="fine">
                  原文证据与模型判断分开核对。保留、合并、舍弃通过原审核 API
                  整批保存；名称、说明和关系修改在课程编排中完成。
                </p>
                <label>
                  课程版本与抽取记录
                  <select
                    aria-label="选择知识审核版本"
                    value={chosenEdition || ""}
                    onChange={(e) => show("review", undefined, e.target.value)}
                  >
                    <option value="">请选择版本</option>
                    {editionId &&
                      !editions.data?.some((e) => e.id === editionId) && (
                        <option value={editionId}>正在核对所选版本…</option>
                      )}
                    {editions.data?.map((e) => (
                      <option key={e.id} value={e.id}>
                        第 {e.number} 版 · {statuses[e.status]} ·{" "}
                        {e.origin === "extraction_candidate"
                          ? "AI 抽取批次"
                          : "课程编排版本"}
                      </option>
                    ))}
                  </select>
                </label>
                {(editions.error || detail.error) && (
                  <>
                    <ErrorBox error={editions.error || detail.error} />
                    <button
                      className="secondary"
                      onClick={() => {
                        editions.refetch();
                        detail.refetch();
                      }}
                    >
                      重新读取审核记录
                    </button>
                  </>
                )}
                {(editions.isLoading || detail.isLoading) && <Loading />}
                {row && (
                  <div className="material-review-summary">
                    <Badge>
                      第 {row.number} 版 · {statuses[row.status]}
                    </Badge>
                    <Badge>{trace?.nodes.length || 0} 个候选节点</Badge>
                    <Badge>{trace?.relations.length || 0} 条候选关系</Badge>
                    <Badge tone={unresolved ? "amber" : "mint"}>
                      {unresolved ? `${unresolved} 项待处理` : "无待处理项"}
                    </Badge>
                  </div>
                )}
                {!editions.isLoading &&
                  !editions.error &&
                  !editions.data?.length && (
                    <Empty>
                      还没有课程草稿或抽取记录。请先选择原文片段生成候选。
                    </Empty>
                  )}
              </Panel>
              {row &&
                (trace ? (
                  <CandidateReview
                    key={`${row.id}:${row.revision}`}
                    compact
                    edition={row}
                    onResolved={(updated) => {
                      cache.setQueryData(
                        ["material-review-edition", course, chosenEdition],
                        updated,
                      );
                      cache.invalidateQueries({
                        queryKey: ["course-editions", course],
                      });
                    }}
                  />
                ) : (
                  <Empty>
                    这个版本没有 AI 抽取记录，可切换到历史抽取版本查看。
                  </Empty>
                ))}
              {row && (
                <div className="material-next-step">
                  <p>
                    {unresolved && row.status === "draft"
                      ? "请先保存全部候选处置，再进入课程编排。"
                      : row.status === "published"
                        ? "这是已发布版本的审核记录。修改时需在课程编排中基于当前版本新建草稿。"
                        : "候选处置不等于正式发布，后续仍需送审、审核和显式发布。"}
                  </p>
                  {unresolved && row.status === "draft" ? (
                    <button className="primary" disabled>
                      进入课程编排
                    </button>
                  ) : (
                    <Link
                      className="primary"
                      to={teacherHref("curriculum", {
                        courseId: course,
                        editionId: row.id,
                      })}
                    >
                      进入课程编排 →
                    </Link>
                  )}
                  <Link
                    className="secondary"
                    to={teacherHref("graph", { courseId: course, editionId })}
                  >
                    查看已发布知识图谱
                  </Link>
                </div>
              )}
            </>
          )}
          {inspected && (
            <MaterialInspector
              key={inspected.id}
              doc={inspected}
              onClose={() => show("library")}
              onExtract={() => show("extract", inspected.id)}
            />
          )}
    </div></div>
      )}
    </div>
  );
}
