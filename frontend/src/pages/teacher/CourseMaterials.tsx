import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import type { CourseDocument, Knowledge } from "../../types";
import CourseExtraction from "./CourseExtraction";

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
  const knowledge = useQuery({
    queryKey: ["knowledge"],
    queryFn: () => api<Knowledge[]>("/knowledge"),
  });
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
    <><Panel title="课程资料 · 导入、索引与发布">
      <p>
        支持有文字层的 PDF、PPTX、DOCX、TXT/MD，最大 10MB、300 分块。旧 PPT 请先另存为
        PPTX，扫描 PDF 请先 OCR；DOCX 按正文段落和表格行定位，不提供排版页码。
      </p>
      <p className="fine">
        导入后调用已配置的 Embedding
        服务建立语义索引，可能按服务商规则计费。发布后供所属课程学生的现有 AI
        学伴检索；资料不会自动变成知识图谱先修关系。
      </p>
      {courses.error && <ErrorBox error={courses.error} />}
      {knowledge.error && <ErrorBox error={knowledge.error} />}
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
            onChange={(e) => setSelected(e.target.value)}
          >
            {courses.data?.map((c) => (
              <option value={c.id} key={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          关联知识点（可选，人工确认）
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
            {knowledge.data?.map((k) => (
              <option key={k.id} value={k.id}>
                {k.chapter} · {k.name}
              </option>
            ))}
          </select>
        </label>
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
      {upload.error && <ErrorBox error={upload.error} />}
      {upload.isSuccess && (
        <div className="notice">
          {upload.data?.status === "indexed" ? "索引已建立。请核对资料，再点击发布供学生检索。" : "原件与解析片段已保存，尚未调用 Embedding；可选择片段生成课程候选。"}
        </div>
      )}
      {action.error && <ErrorBox error={action.error} />}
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
    </Panel><CourseExtraction key={course} course={course} documents={documents.data || []} onOpen={onOpenEdition} /></>
  );
}
