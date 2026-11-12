import { useState } from "react";
import { FileText, UploadCloud } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put } from "../../api";
import { isUncertainWrite as uncertain } from "../../writeOutcome";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import type { CourseDocument } from "../../types";
import CourseExtraction from "./CourseExtraction";
import RetrievalCheck, { MaterialDetails } from "./MaterialProcessing";
import MaterialLibrary from "./MaterialLibrary";
import { materialStages } from "./materialWorkbench";

type Structure = {
  status: string;
  nodes: { id: string; kind: string; name: string }[];
};


export default function CourseMaterials({ onOpenEdition, mode = "all", initialCourseId = "", onCourseChange, view = "all", onInspect, onExtract, preparationMode = false, onAnalyze }: {
  onOpenEdition?: (id: string, course: string) => void;
  mode?: "all" | "materials" | "planning";
  initialCourseId?: string;
  onCourseChange?: (id: string) => void;
  view?: "all" | "upload" | "library";
  onInspect?: (doc: CourseDocument) => void;
  onExtract?: (doc: CourseDocument) => void;
  preparationMode?: boolean;
  onAnalyze?: () => void;
}) {
  const cache = useQueryClient();
  const [selected, setSelected] = useState(initialCourseId);
  const [file, setFile] = useState<File | null>(null);
  const [vision, setVision] = useState(false);
  const [knowledgeIds, setKnowledgeIds] = useState<string[]>([]);
  const [uploadStage, setUploadStage] = useState<"upload" | "index" | null>(null);
  const [savedUpload, setSavedUpload] = useState<CourseDocument | null>(null);
  const courses = useQuery({
    queryKey: ["material-courses"],
    queryFn: () => api<{ id: string; title: string }[]>("/materials/courses"),
  });
  const course = selected || courses.data?.[0]?.id || "";
  // 契约 §9.5：既有知识选择器只使用所选课程已发布 structure 中的知识节点，不使用全局 /knowledge 集合。
  const structure = useQuery({
    queryKey: ["course-structure", course],
    enabled: !!course,
    queryFn: () => api<Structure>(`/courses/${course}/structure`),
  });
  const publishedPoints =
    structure.data?.status === "published"
      ? structure.data.nodes.filter((n) => n.kind === "KnowledgePoint")
      : [];
  const documents = useQuery({
    queryKey: ["course-materials", course],
    enabled: !!course,
    queryFn: () =>
      api<CourseDocument[]>(
        `/teacher/materials?course_id=${encodeURIComponent(course)}`,
      ),
  });
  const refresh = () => {
    cache.invalidateQueries({ queryKey: ["course-materials"] });
    cache.invalidateQueries({ queryKey: ["knowledge-index", course] });
  };
  const upload = useMutation({
    retry: false,
    mutationFn: async (buildIndex: boolean) => {
      if (!file || !course) throw new Error("请选择课程和文件。");
      setUploadStage("upload"); setSavedUpload(null);
      const data = new FormData();
      data.append("file", file);
      data.append("course_id", course);
      data.append("knowledge_ids", JSON.stringify(knowledgeIds));
      data.append("parse_mode", vision ? "vision" : "local");
      const doc = await api<CourseDocument>("/teacher/materials", {
        method: "POST",
        body: data,
      });
      setSavedUpload(doc);
      if (buildIndex) { setUploadStage("index"); return post<CourseDocument>(`/teacher/materials/${doc.id}/index`); }
      return doc;
    },
    onSettled: () => { setUploadStage(null); refresh(); },
  });
  const action = useMutation({
    retry: false,
    mutationFn: ({ doc, index }: { doc: CourseDocument; index: boolean }) =>
      index
        ? post<CourseDocument>(`/teacher/materials/${doc.id}/index`)
        : put<CourseDocument>(`/teacher/materials/${doc.id}`, {
            published: !doc.published,
            knowledge_ids: doc.knowledge_ids,
          }),
    onSettled: refresh,
  });
  return (
    <>
      {mode === "planning" && <Panel title="选择课程 · AI 规划">
        <label>所属课程<select aria-label="AI 规划课程" value={course} onChange={e => { setSelected(e.target.value); onCourseChange?.(e.target.value); }}>
          {courses.data?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select></label>
        {courses.error && <ErrorBox error={courses.error} />}
        {documents.error && <ErrorBox error={documents.error} />}
        {!documents.isLoading && !documents.data?.length && <Empty>请先到“课程资料”导入真实教学材料。</Empty>}
      </Panel>}
      {mode !== "planning" && <Panel title={view === "library" ? "已上传教学资料" : "上传课程资料"}>
        {courses.error && <ErrorBox error={courses.error} />}
        {structure.error && <ErrorBox error={structure.error} />}
        {view !== "library" && <><form className="material-upload-form" onSubmit={e => { e.preventDefault(); upload.mutate(!preparationMode); }}>
          <label>所属课程<select aria-label="资料所属课程" value={course} disabled={upload.isPending || action.isPending}
            onChange={e => { setSelected(e.target.value); onCourseChange?.(e.target.value); setKnowledgeIds([]); }}>
            {courses.data?.map(c => <option value={c.id} key={c.id}>{c.title}</option>)}
          </select></label>
          <label className="material-dropzone" htmlFor="course-file">
            {file ? <FileText size={38} /> : <UploadCloud size={38} />}
            <strong>{file ? file.name : "点击选择教学文档"}</strong>
            <span>PDF · PPTX · DOCX · TXT · MD，最大 10MB</span>
            <input id="course-file" aria-label="课程文件" type="file" accept=".pdf,.pptx,.docx,.txt,.md,.png,.jpg,.jpeg,.webp" required
              disabled={upload.isPending || action.isPending} onChange={e => { setFile(e.target.files?.[0] || null); upload.reset(); setSavedUpload(null); }} />
          </label>
          <div className="upload-actions">
            <label><input type="checkbox" checked={vision} disabled={upload.isPending} onChange={e => setVision(e.target.checked)} />使用AI视觉解析（扫描PDF、PNG/JPEG/WebP；计入知识引擎预算，结果须核对原件）</label>
            <button className="primary" disabled={!file || !course || upload.isPending || action.isPending}>
              <UploadCloud size={18} />{upload.isPending ? uploadStage === "index" ? "解析已完成，正在建立索引…" : "正在上传并解析…" : preparationMode ? "上传并解析" : "导入并建立索引"}
            </button>
            {!preparationMode && <button type="button" className="secondary" disabled={!file || !course || upload.isPending || action.isPending} onClick={() => upload.mutate(false)}>仅导入解析，用于候选构图</button>}
          </div>
          <p className="fine">导入保存原件和可定位的文本分块；建立索引会调用已配置的 Embedding 服务。AI 知识抽取在下一步单独执行。</p>
          <details><summary>高级：关联已有知识点（可选）</summary>
            <label>关联已发布知识点（仅限本课）<select aria-label="资料关联知识点" multiple value={knowledgeIds}
              onChange={e => setKnowledgeIds(Array.from(e.target.selectedOptions, o => o.value))}>
              {publishedPoints.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
            </select></label>
            {structure.data && structure.data.status !== "published" && <p className="fine">当前课程尚无已发布目录，可先保持关联为空，后续在课程草稿中绑定。</p>}
          </details>
        </form>
        {preparationMode && upload.isSuccess && savedUpload && <div className="notice" role="status">“{savedUpload.filename}”{savedUpload.chunk_count > 0 && !savedUpload.error ? "已上传并解析，可继续添加资料或开始整理课程知识。" : "已保存，请在资料列表核对解析结果。"}{savedUpload.chunk_count > 0 && !savedUpload.error && <button type="button" className="primary" onClick={onAnalyze}>下一步：分析与知识审核</button>}</div>}
        <details className="material-help">
          <summary className="fine">资料公开步骤（两层发布，均为教师显式操作）</summary>
          <ol className="fine">
            <li>
              导入与解析：原件默认未发布；解析、选块抽取、候选处置与索引都可以在私有状态下进行。
            </li>
            <li>
              首次课程发布：课程尚无发布版时，先在课程编排中以“仅教师”资源绑定完成送审、审核、发布，建立当前发布指针；资料保持私有。
            </li>
            <li>
              资料设为已发布：确认原件全部内容可公开后建立索引，再点击“发布”。此时课程内该文档仍是仅教师绑定（或未绑定），学生仍不可读。
            </li>
            <li>
              学生绑定发布：基于当前发布版新建课程草稿，把该文档的资源访问范围改为“课程学生”，重新送审、审核并发布后，学生才能读取原件与检索。
            </li>
          </ol>
          <p className="fine">
            不会自动撤回他人已公开的旧资料；同一原件混有私有内容时请另备可公开版本，不能用访问范围过滤替代原件隔离。中途失败停在最近真实状态，不自动补发请求。
          </p>
        </details>
        <p className="fine">扫描 PDF 可选择视觉解析；旧 PPT 请另存 PPTX。DOCX 使用段落/表格位置。</p>
        </>}
        {upload.error && (uncertain(upload.error) ? (
          <div className="notice" role="status">
            <p><strong>结果待确认：</strong>网络中断或网关超时，无法确认导入是否成功。课程与文件选择已保留。</p>
            <p className="fine">
              请核对下方资料列表；同一课程同一原件重复导入会按内容复用，不会产生重复文件。
            </p>
          </div>
        ) : (
          <ErrorBox error={upload.error} />
        ))}
        {upload.error && savedUpload && <p className="notice">文件上传和解析结果已经保存，索引操作尚未确认完成。请到资料列表查看“{savedUpload.filename}”的真实状态后重试。</p>}
        {upload.isSuccess && !preparationMode && (
          <div className="notice">
            {upload.data && materialStages(upload.data).find(step => step.label === "检索索引")?.state === "complete" ? "原件与解析片段已保存，检索索引已建立或复用；资料发布与课程学生访问绑定仍需分别核对。" : "原件与解析片段已保存，当前检索索引尚未确认完成；可返回列表核对，或选择片段生成课程候选。"}
          </div>
        )}
        {action.error && (uncertain(action.error) ? (
          <div className="notice" role="status">
            <p><strong>结果待确认：</strong>网络中断或网关超时，无法确认索引或资料发布/撤回操作是否生效。</p>
            <p className="fine">请核对资料列表中的实际可见状态后再操作；页面不会自动重发。</p>
          </div>
        ) : (
          <ErrorBox error={action.error} />
        ))}
        {view !== "upload" && <>{view !== "library" && <div className="material-summary">
          <span><strong>{documents.data?.length ?? 0}</strong> 份资料</span>
          <span><strong>{documents.data?.reduce((count, doc) => count + doc.chunk_count, 0) ?? 0}</strong> 文本分块</span>
          <span><strong>{documents.data?.filter(doc => doc.processing ? doc.processing.index === "complete" : doc.status === "indexed").length ?? 0}</strong> 已索引</span>
        </div>}
        {documents.isLoading ? (
          <Loading />
        ) : documents.error ? (
          <ErrorBox error={documents.error} />
        ) : !documents.data?.length ? (
          <Empty>本课程尚未导入资料。</Empty>
        ) : view === "library" ? (
          <MaterialLibrary documents={documents.data!} busy={action.isPending || upload.isPending}
            onInspect={doc => onInspect?.(doc)} onExtract={doc => onExtract?.(doc)}
            onAnalyze={onAnalyze}
            onIndex={doc => action.mutate({ doc, index: true })} onPublish={doc => action.mutate({ doc, index: false })} />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>资料</th>
                  <th>分块 / 状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {documents.data.map((doc) => (
                  <tr key={doc.id}>
                    <td>
                      {doc.filename}
                      <MaterialDetails doc={doc} />
                      {doc.error && <p>{doc.error}</p>}
                      {doc.warnings.map((w, i) => (
                        <p className="fine" key={i}>
                          {w}
                        </p>
                      ))}
                    </td>
                    <td>
                      {doc.chunk_count} 块{" "}
                      <Badge>
                        {doc.status === "indexed" ? "已索引" : doc.status === "parsed" ? "已解析 · 待索引" : doc.status}
                      </Badge>
                      <Badge>{doc.published ? "已发布" : "未发布"}</Badge>
                    </td>
                    <td>
                      <button
                        className="secondary"
                        disabled={action.isPending || upload.isPending}
                        onClick={() => action.mutate({ doc, index: true })}
                      >
                        建立 / 检查索引
                      </button>
                      {doc.status === "indexed" && (
                        <button
                          className="secondary"
                          disabled={action.isPending || upload.isPending}
                          onClick={() => action.mutate({ doc, index: false })}
                        >
                          {doc.published ? "撤回发布" : "发布"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {documents.data?.length ? (
          <p className="fine">
            “发布”只改变资料原件对学生下载与检索的可见性；学生实际读取原件还需要课程发布版中的
            student 资源绑定。{view === "all" ? "操作顺序见上方两层发布步骤。" : "访问范围请在课程编排中核对。"}撤回保留历史版本，历史已发布课程引用的原件受保护。
          </p>
        ) : null}
        </>}
      </Panel>}
      {mode !== "planning" && view === "all" && course && <RetrievalCheck key={course} course={course} />}
      {mode !== "materials" && <CourseExtraction key={course} course={course} documents={documents.data || []} onOpen={onOpenEdition} />}
    </>
  );
}
