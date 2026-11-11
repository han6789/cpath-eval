import { useState } from "react";
import { downloadMaterial } from "../../CourseSources";
import { ErrorBox } from "../../components";
import type { CourseRetrieval, CourseSource, TutorReply } from "../../types";

// 学生视角的引用展示：默认折叠为「参考了 N 处教材依据」，展开后显示
// 文档名、页码和服务端核验过的原文引用；未被回答引用的检索片段、
// 资源缺口等内部诊断只在折叠的「技术详情」里出现。

function pageLabel(source: CourseSource): string {
  if (source.page != null) return `第 ${source.page} 页`;
  return source.locator;
}

function Citation({ source }: { source: CourseSource }) {
  const [error, setError] = useState<Error | null>(null);
  const [downloading, setDownloading] = useState(false);
  return (
    <div className="tutor-citation">
      <strong className="tutor-citation-title">
        {source.document_name} · {pageLabel(source)}
        {source.chapter && ` · ${source.chapter}`}
      </strong>
      {source.parse_method === "vision" && <p className="notice">AI视觉识别或图示描述，尚未人工核对，请对照原始资料。</p>}
      {source.quote && <blockquote className="tutor-citation-quote">{source.quote}</blockquote>}
      <button
        type="button"
        className="text-link"
        disabled={downloading}
        onClick={() => {
          setError(null);
          setDownloading(true);
          downloadMaterial(source.document_id, source.document_name)
            .catch((e) => setError(e instanceof Error ? e : new Error("下载失败")))
            .finally(() => setDownloading(false));
        }}
      >
        下载原资料
      </button>
      {error && <ErrorBox error={error} />}
    </div>
  );
}

export default function CitationList({
  citations,
  retrieval,
  verification,
}: {
  citations: CourseSource[];
  retrieval?: CourseRetrieval;
  verification?: TutorReply["evidence"]["citation_verification"];
}) {
  if (!citations.length && !retrieval) return null;
  const uncited = (retrieval?.sources ?? []).filter(
    (s) => !citations.some((c) => c.chunk_id === s.chunk_id),
  );
  const gaps = retrieval?.resource_gaps ?? [];
  const hasTechnical = !!(retrieval?.message || uncited.length || gaps.length);
  if (!citations.length) {
    // 未产生核验引用（例如规则回复或历史旧消息）：仍允许核对检索到的资料。
    return (
      <div className="tutor-citations">
        <details>
          <summary>参考的课程资料（{retrieval?.sources.length ?? 0} 处，供核对）</summary>
          {(retrieval?.sources ?? []).map((s) => <Citation key={s.chunk_id} source={s} />)}
          {hasTechnical && (
            <details className="tutor-technical">
              <summary>技术详情</summary>
              {retrieval?.message && <p className="fine">{retrieval.message}</p>}
              {gaps.map((gap, i) => <p className="fine" key={i}>{gap.message}</p>)}
            </details>
          )}
        </details>
      </div>
    );
  }
  return (
    <div className="tutor-citations">
      <details>
        <summary>参考了 {citations.length} 处教材依据</summary>
        <p className="fine">引用原文供核对，不代表回答的每个结论均已确认。</p>
        {verification && ["partial", "unverified"].includes(verification.status) && <p className="notice">部分引用未能核对，请结合教材原文判断。</p>}
        {citations.map((source, index) => <Citation key={`${source.chunk_id}-${index}`} source={source} />)}
        {hasTechnical && (
          <details className="tutor-technical">
            <summary>回答是怎么来的（技术详情）</summary>
            {retrieval?.message && <p className="fine">{retrieval.message}</p>}
            {!!uncited.length && (
              <>
                <p className="fine">以下检索片段未被本条回答引用：</p>
                {uncited.map((s) => (
                  <details key={s.chunk_id}>
                    <summary>{s.document_name} · {pageLabel(s)}</summary>
                    <p style={{ whiteSpace: "pre-wrap" }}>{s.excerpt}</p>
                  </details>
                ))}
              </>
            )}
            {gaps.map((gap, i) => <p className="fine" key={i}>{gap.message}</p>)}
          </details>
        )}
      </details>
    </div>
  );
}
