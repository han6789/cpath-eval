import { useState } from "react";
import { apiBlob, downloadBlob } from "./api";
import { ErrorBox } from "./components";
import type { CitationVerification, CourseRetrieval, CourseSource } from "./types";

export async function downloadMaterial(documentId: string, filename: string) {
  downloadBlob(
    await apiBlob(
      `/materials/${documentId}/source`,
      "原资料已撤回或你没有访问权限。",
    ),
    filename,
  );
}

export default function CourseSources({
  retrieval,
  citations = [],
  verification,
}: {
  retrieval?: CourseRetrieval;
  citations?: CourseSource[];
  verification?: CitationVerification | null;
}) {
  const [error, setError] = useState<Error | null>(null);
  const [downloading, setDownloading] = useState(false);
  if (!retrieval) return null;
  const sources = citations.length ? citations : retrieval.sources;
  async function download(source: CourseSource) {
    setError(null);
    setDownloading(true);
    try {
      await downloadMaterial(source.document_id, source.document_name);
    } catch (e) {
      setError(e instanceof Error ? e : new Error("下载失败"));
    } finally {
      setDownloading(false);
    }
  }
  return (
    <div className="course-sources">
      <p className="fine">{retrieval.message}</p>
      {verification?.status === "verified" && (
        <p className="fine">引文原文已核对；这不代表已核实回答中的全部结论。</p>
      )}
      {verification?.status === "partial" && (
        <p className="notice">部分引文未核验：已核验 {verification.exact_count + verification.normalized_count} 条，
          另有 {verification.unverified_count} 条未能对应原文。下方仅列出已核验引文。</p>
      )}
      {verification?.status === "unverified" && (
        <p className="notice">本次引文未核验，正文供学习参考；下方为检索到的教材片段，请结合原文核对。</p>
      )}
      {verification?.status === "verified" && verification.normalized_count > 0 && (
        <p className="fine">引用已按教材原文恢复空格与换行，原文可在下方核对。</p>
      )}
      {retrieval.diagnostics && (
        <details className="rag-strategy">
          <summary>
            {retrieval.diagnostics.dense_status === "available"
              ? "关键词与语义检索"
              : "关键词检索（向量服务暂不可用）"}
            {retrieval.diagnostics.reranker_status === "applied" &&
              " · 已重排序"}
            {retrieval.graph_context?.status === "available" &&
              " · 知识图谱已核对"}
          </summary>
          {retrieval.diagnostics.warnings.map((warning, i) => (
            <p className="fine" key={i}>
              {warning}
            </p>
          ))}
          <p className="fine">
            核对了 {retrieval.diagnostics.candidate_count} 个候选片段；检索耗时{" "}
            {Math.round(retrieval.diagnostics.elapsed_ms)}{" "}
            ms。关系只说明课程知识联系，不代表学生掌握情况。
          </p>
          {!retrieval.graph_context && (
            <p className="fine">本问题采用文本检索，未启用图谱扩展。</p>
          )}
          {!!retrieval.graph_context?.nodes.length && (
            <p className="fine">
              关联知识：
              {retrieval.graph_context.nodes.map((n) => n.name).join("、")}
            </p>
          )}
          {retrieval.graph_context?.relations.map((r, i) => (
            <div key={i}>
              <strong>
                {
                  retrieval.graph_context?.nodes.find((n) => n.id === r.source)
                    ?.name
                }{" "}
                →{" "}
                {
                  retrieval.graph_context?.nodes.find((n) => n.id === r.target)
                    ?.name
                }{" "}
                · {r.kind === "PREREQUISITE_OF" ? "先修关系" : "普通关联"}
              </strong>
              <p className="fine">{r.reason}</p>
              <p className="fine">
                {r.provenance.locator} · 来源分块 {r.provenance.chunk_id}
              </p>
              <blockquote>{r.provenance.quote}</blockquote>
            </div>
          ))}
          {retrieval.graph_context?.status === "no_matches" && (
            <p className="fine">本次没有找到可用的已审核图谱关系。</p>
          )}
        </details>
      )}
      {!!sources.length && (
        <strong>
          {citations.length
            ? "回答引用的课程来源"
            : "检索到的课程片段（供核对）"}
        </strong>
      )}
      {sources.map((s) => (
        <details key={`${s.chunk_id}-${s.quote ?? ""}`}>
          <summary>
            {s.document_name} · {s.locator}
            {s.chapter && ` · ${s.chapter}`}
          </summary>
          {s.quote && <blockquote>{s.quote}</blockquote>}
          <p style={{ whiteSpace: "pre-wrap" }}>{s.excerpt}</p>
          <button
            type="button"
            className="text-link"
            disabled={downloading}
            onClick={() => void download(s)}
          >
            下载原资料
          </button>
        </details>
      ))}
      {!!retrieval.resource_gaps.length && (
        <details>
          <summary>课程资源缺口</summary>
          {retrieval.resource_gaps.map((gap, i) => (
            <p className="fine" key={i}>
              {gap.message}
            </p>
          ))}
        </details>
      )}
      {error && <ErrorBox error={error} />}
    </div>
  );
}
