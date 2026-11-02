import { teacherHref } from "../../app/navigation";
import type { CourseDocument } from "../../types";

export type MaterialPanel =
  "library" | "upload" | "extract" | "review" | "retrieval" | "fullbook";
export function materialHref(
  courseId: string,
  editionId?: string,
  panel: MaterialPanel = "library",
  documentId?: string,
) {
  const params = new URLSearchParams({ panel });
  if (documentId) params.set("document", documentId);
  return teacherHref("materials", { courseId, editionId }, params);
}

// A stored index can belong to an obsolete embedding space. Prefer processing.index.
export function materialStages(doc: CourseDocument) {
  const knownParsed = ["parsed", "indexed"].includes(doc.status);
  return [
    { label: "文件上传", state: doc.processing?.upload || "complete" },
    {
      label: "文本解析",
      state: doc.processing?.parse || (knownParsed ? "complete" : "unknown"),
    },
    {
      label: "文本分块",
      state:
        doc.processing?.chunk || (doc.chunk_count > 0 ? "complete" : "empty"),
    },
    {
      label: "向量生成",
      state:
        doc.processing?.embedding ||
        (doc.status === "indexed" ? "complete" : "pending"),
    },
    {
      label: "检索索引",
      state:
        doc.processing?.index ||
        (doc.status === "indexed" ? "complete" : "pending"),
    },
    { label: "资料发布", state: doc.published ? "complete" : "private" },
  ];
}
export const processingLabel = (state: string) =>
  ({
    complete: "已完成",
    empty: "没有文本",
    pending: "待处理",
    private: "未发布",
    failed: "失败",
    error: "失败",
    running: "处理中",
    processing: "处理中",
    unknown: "待核对",
  })[state] || "待核对";
