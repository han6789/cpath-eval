import { Badge, Empty } from "../../components";
import type { CourseDocument } from "../../types";
import { materialStages, processingLabel } from "./materialWorkbench";
import { useState } from "react";
import { FileText, Search } from "lucide-react";

export default function MaterialLibrary({
  documents,
  busy,
  onInspect,
  onExtract,
  onIndex,
  onPublish,
  onAnalyze,
}: {
  documents: CourseDocument[];
  busy: boolean;
  onInspect: (doc: CourseDocument) => void;
  onExtract: (doc: CourseDocument) => void;
  onIndex: (doc: CourseDocument) => void;
  onPublish: (doc: CourseDocument) => void;
  onAnalyze?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const visible = documents.filter(doc => doc.filename.toLowerCase().includes(search.trim().toLowerCase()) && (filter === "all" || (filter === "published" ? doc.published : filter === "private" ? !doc.published : !!doc.error)));
  return (
    <div className="material-library">
      <div className="studio-library-tools"><label className="studio-search"><Search size={16} /><input aria-label="搜索教学资料" placeholder="搜索文件名称" value={search} onChange={e => setSearch(e.target.value)} /></label><select aria-label="筛选资料状态" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">全部资料</option><option value="published">已发布</option><option value="private">教师私有</option><option value="failed">处理失败</option></select><small>{visible.length} / {documents.length} 份</small></div>
      {!documents.length && (
        <Empty>本课程尚未导入资料。请先上传教学文档。</Empty>
      )}
      {!!documents.length && !visible.length && <Empty>没有匹配的资料，请调整搜索或状态筛选。</Empty>}
      {visible.map((doc) => (
        <article className="material-library-row" key={doc.id}>
          <div className="material-row-title">
            <span className="studio-file-icon"><FileText size={22} /></span>
            <h3>{doc.filename}</h3>
            <Badge>{doc.chunk_count} 个文本块</Badge>
            <Badge tone={doc.published ? "mint" : "neutral"}>
              {doc.published ? "资料已发布" : "教师私有"}
            </Badge>
          </div>
          <div
            className="material-stage-list"
            aria-label={`${doc.filename}处理状态`}
          >
            {materialStages(doc)
              .slice(0, 5)
              .map((step) => (
                <span
                  key={step.label}
                  className={`material-stage ${step.state === "complete" ? "complete" : ""}`}
                >
                  <strong>{step.label}</strong>
                  {processingLabel(step.state)}
                </span>
              ))}
          </div>
          {doc.error && <p className="notice">上次处理未完成：{doc.error}</p>}
          <div className="material-row-actions">
            <button className="secondary" onClick={() => onInspect(doc)}>
              查看原文与处理详情
            </button>
            {onAnalyze && <button className="primary" disabled={busy || !doc.chunk_count} onClick={onAnalyze}>分析课程知识</button>}
            <button
              className={onAnalyze ? "text-link" : "primary"}
              disabled={busy || !doc.chunk_count}
              onClick={() => onExtract(doc)}
            >
              选择片段并抽取
            </button>
            <button
              className="text-link"
              disabled={busy}
              onClick={() => onIndex(doc)}
            >
              {doc.error ? "重试索引" : "建立 / 检查索引"}
            </button>
            {doc.status === "indexed" && (
              <button
                className="text-link"
                disabled={busy || (!doc.published && materialStages(doc).find(step => step.label === "检索索引")?.state !== "complete")}
                title={!doc.published ? "请先确认当前检索索引已完成；发布后还需课程学生访问绑定" : "撤回资料发布，不删除原文或历史记录"}
                onClick={() => onPublish(doc)}
              >
                {doc.published ? "撤回发布" : "发布"}
              </button>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}
