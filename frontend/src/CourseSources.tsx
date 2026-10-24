import { useState } from "react";
import { token } from "./api";
import { ErrorBox } from "./components";
import type { CourseRetrieval, CourseSource } from "./types";

export async function downloadMaterial(documentId: string, filename: string) {
  const response = await fetch(`/api/v1/materials/${documentId}/source`, {
    headers: { Authorization: `Bearer ${token()}` },
  });
  if (!response.ok) throw new Error("原资料已撤回或你没有访问权限。");
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function CourseSources({
  retrieval,
  citations = [],
}: {
  retrieval?: CourseRetrieval;
  citations?: CourseSource[];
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
