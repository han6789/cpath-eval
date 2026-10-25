import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import type { CourseDocument } from "../../types";
import CourseExtraction from "./CourseExtraction";

type Structure = {
  status: string;
  nodes: { id: string; kind: string; name: string }[];
};

const errStatus = (error: unknown) => (error as { status?: number } | null)?.status;
const uncertain = (error: unknown) => errStatus(error) === 0 || errStatus(error) === 504;

export default function CourseMaterials({ onOpenEdition }: { onOpenEdition?: (id: string, course: string) => void }) {
  const cache = useQueryClient();
  const [selected, setSelected] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [knowledgeIds, setKnowledgeIds] = useState<string[]>([]);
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
  const refresh = () =>
    cache.invalidateQueries({ queryKey: ["course-materials"] });
  const upload = useMutation({
    retry: false,
    mutationFn: async (buildIndex: boolean) => {
      if (!file || !course) throw new Error("请选择课程和文件。");
      const data = new FormData();
      data.append("file", file);
      data.append("course_id", course);
      data.append("knowledge_ids", JSON.stringify(knowledgeIds));
      const doc = await api<CourseDocument>("/teacher/materials", {
        method: "POST",
        body: data,
      });
      return buildIndex ? post<CourseDocument>(`/teacher/materials/${doc.id}/index`) : doc;
    },
    onSettled: refresh,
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
      <Panel title="课程资料 · 导入、索引与发布">
        <p>
          支持有文字层的 PDF、PPTX、DOCX、TXT/MD，最大 10MB、300 分块。旧 PPT 请先另存为
          PPTX，扫描 PDF 请先 OCR；DOCX 按正文段落和表格行定位，不提供排版页码。
        </p>
        <p className="fine">
          导入后调用已配置的 Embedding
          服务建立语义索引，可能按服务商规则计费。发布后供所属课程学生的现有 AI
          学伴检索；资料不会自动变成知识图谱先修关系。
        </p>
        <details>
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
        {courses.error && <ErrorBox error={courses.error} />}
        {structure.error && <ErrorBox error={structure.error} />}
        <form
          className="resource-form"
          onSubmit={(e) => {
            e.preventDefault();
            upload.mutate(true);
          }}
        >
          <label>
            所属课程
            <select
              aria-label="资料所属课程"
              value={course}
              disabled={upload.isPending || action.isPending}
              onChange={(e) => {
                setSelected(e.target.value);
                setKnowledgeIds([]);
              }}
            >
              {courses.data?.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            关联已发布知识点（可选，仅限本课）
            <select
              aria-label="资料关联知识点"
              multiple
              value={knowledgeIds}
              onChange={(e) =>
                setKnowledgeIds(
                  Array.from(e.target.selectedOptions, (o) => o.value),
                )
              }
            >
              {publishedPoints.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}（{k.id}）
                </option>
              ))}
            </select>
          </label>
          {structure.data && structure.data.status !== "published" && (
            <p className="fine">
              当前课程尚无已发布目录：请保持关联为空，在课程编排草稿中把资料绑定到知识点，经送审发布后生效。
            </p>
          )}
          <label>
            课程文件
            <input
              aria-label="课程文件"
              type="file"
              accept=".pdf,.pptx,.docx,.txt,.md"
              required
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </label>
          <button
            className="primary"
            disabled={!file || !course || upload.isPending || action.isPending}
          >
            {upload.isPending ? "正在解析并建立索引…" : "导入并建立索引"}
          </button>
          <button type="button" className="secondary" disabled={!file || !course || upload.isPending || action.isPending} onClick={() => upload.mutate(false)}>仅导入解析，用于候选构图</button>
        </form>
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
        {upload.isSuccess && (
          <div className="notice">
            {upload.data?.status === "indexed" ? "索引已建立。请核对资料，再点击发布供学生检索。" : "原件与解析片段已保存，尚未调用 Embedding；可选择片段生成课程候选。"}
          </div>
        )}
        {action.error && (uncertain(action.error) ? (
          <div className="notice" role="status">
            <p><strong>结果待确认：</strong>网络中断或网关超时，无法确认资料发布/撤回是否生效。</p>
            <p className="fine">请核对资料列表中的实际可见状态后再操作；页面不会自动重发。</p>
          </div>
        ) : (
          <ErrorBox error={action.error} />
        ))}
        {documents.isLoading ? (
          <Loading />
        ) : documents.error ? (
          <ErrorBox error={documents.error} />
        ) : !documents.data?.length ? (
          <Empty>本课程尚未导入资料。</Empty>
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
                        {doc.status === "indexed" ? "已索引" : "待索引"}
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
            student 资源绑定（见上方两层发布步骤）。撤回保留历史版本，历史已发布课程引用的原件受保护。
          </p>
        ) : null}
      </Panel>
      <CourseExtraction key={course} course={course} documents={documents.data || []} onOpen={onOpenEdition} />
    </>
  );
}
