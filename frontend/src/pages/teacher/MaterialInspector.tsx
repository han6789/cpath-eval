import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../../api";
import { Badge, Empty, ErrorBox, Loading } from "../../components";
import { downloadMaterial } from "../../CourseSources";
import type { CourseDocument } from "../../types";
import { materialStages, processingLabel } from "./materialWorkbench";

export default function MaterialInspector({
  doc,
  onClose,
  onExtract,
}: {
  doc: CourseDocument;
  onClose: () => void;
  onExtract: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    [search, setSearch] = useState("");
  const chunks = useQuery({
    queryKey: ["extraction-chunks", doc.id],
    queryFn: ({ signal }) =>
      api<{
        document_revision: string;
        chunks: { id: string; locator: string; content: string }[];
      }>(`/teacher/materials/${doc.id}/curriculum-chunks`, { signal }),
    retry: false,
  });
  const download = useMutation({
    mutationFn: () => downloadMaterial(doc.id, doc.filename),
    retry: false,
  });
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => {
      dialog.current?.close();
      previous?.focus();
    };
  }, []);
  const visible =
    chunks.data?.chunks.filter((c) =>
      `${c.locator} ${c.content}`.includes(search.trim()),
    ) || [];
  return (
    <dialog
      className="material-inspector"
      ref={dialog}
      aria-labelledby="material-inspector-title"
      onCancel={onClose}
    >
      <header>
        <div>
          <p className="eyebrow">资料详情</p>
          <h2 id="material-inspector-title">{doc.filename}</h2>
        </div>
        <button className="secondary" onClick={onClose}>
          关闭详情
        </button>
      </header>
      <div className="material-inspector-body">
        <h3>处理结果</h3>
        <ol className="material-stage-list">
          {materialStages(doc).map((step) => (
            <li
              className={`material-stage ${step.state === "complete" ? "complete" : ""}`}
              key={step.label}
            >
              <strong>{step.label}</strong>
              {processingLabel(step.state)}
            </li>
          ))}
        </ol>
        <p>
          {doc.chunk_count} 个文本块 ·{" "}
          {doc.processing
            ? `${doc.processing.vector_count} 个向量`
            : "向量数量尚未提供"}
        </p>
        {(doc.error || doc.processing?.error) && (
          <div className="notice">
            失败原因：{doc.error || doc.processing?.error}
            。可返回资料列表重试索引。
          </div>
        )}
        {doc.warnings.map((warning, i) => (
          <p className="notice" key={i}>
            {warning}
          </p>
        ))}
        <p className="fine">
          资料发布与课程学生访问绑定分别管理；已发布原件仍需当前课程版中的学生资源绑定。
        </p>
        <button
          className="secondary"
          disabled={download.isPending}
          onClick={() => download.mutate()}
        >
          下载原件
        </button>
        {download.error && <ErrorBox error={download.error} />}
        <h3>解析原文与位置</h3>
        <label>
          搜索原文
          <input
            aria-label="搜索资料原文"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="输入知识点或段落内容"
          />
        </label>
        {chunks.isLoading ? (
          <Loading />
        ) : chunks.error ? (
          <>
            <ErrorBox error={chunks.error} />
            <button className="secondary" onClick={() => chunks.refetch()}>
              重新读取原文
            </button>
          </>
        ) : (
          <>
            <p className="fine">
              内容版本{" "}
              {chunks.data?.document_revision?.slice(0, 12) || "未提供"} ·
              当前显示 {visible.length} 个片段；位置来自真实解析结果。
            </p>
            {!visible.length && <Empty>当前范围没有原文片段。</Empty>}
            {visible.map((chunk, i) => (
              <details
                className="material-source-chunk"
                key={chunk.id}
                open={i === 0}
              >
                <summary>
                  <Badge>{chunk.locator}</Badge>
                </summary>
                <p>{chunk.content}</p>
              </details>
            ))}
          </>
        )}
      </div>
      <footer>
        <button
          className="primary"
          disabled={!doc.chunk_count}
          onClick={onExtract}
        >
          用此资料选择片段并抽取 →
        </button>
      </footer>
    </dialog>
  );
}
