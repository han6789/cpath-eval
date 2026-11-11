import type { ReactNode } from "react";
import { Badge } from "../../components";
import "./tutor.css";
import type { TutorEvidence } from "./displayModel";
import {
  citationsOf,
  retrievalOf,
  toTutorDisplay,
} from "./displayModel";
import AnswerMarkdown from "./AnswerMarkdown";
import CitationList from "./CitationList";
import TutorErrorNotice from "./TutorErrorNotice";
import { Link } from "react-router-dom";

// 三个学伴入口（AI 聊天页 / 课程小节学伴 / 编程工作台学伴）共用的回复视图：
// 第一屏只出现回答正文与依据徽标；引用默认折叠；失败轮次显示学生可读的
// 错误提示和重试入口，技术详情收进折叠区。

export default function TutorReplyView({
  reply,
  onRetry,
  retryLabel,
  after,
}: {
  reply: { mode: string; content: string; evidence?: TutorEvidence | null; warning?: string | null };
  onRetry?: () => void;
  retryLabel?: string;
  after?: ReactNode;
}) {
  const display = toTutorDisplay(reply);
  const citations = citationsOf(reply.evidence);
  const retrieval = retrievalOf(reply.evidence);
  if (display.kind === "failed" && display.error) {
    const technical = [
      display.error.technical,
      display.answerText ? `降级回复原文：${display.answerText}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    return (
      <>
        <TutorErrorNotice
          message={display.error.message}
          technical={technical}
          onRetry={onRetry}
          retryLabel={retryLabel}
        />
        <CitationList citations={[]} retrieval={retrieval} />
        {after}
      </>
    );
  }
  const answerText = display.answerText || reply.content;
  return (
    <>
      {display.basis === "course" ? (
        <Badge tone="mint">依据教材回答</Badge>
      ) : display.basis === "general" ? (
        <Badge tone="neutral">通用知识补充</Badge>
      ) : reply.mode === "llm" ? (
        <Badge tone="mint">AI 学伴</Badge>
      ) : (
        <Badge tone="neutral">学习提示</Badge>
      )}
      <AnswerMarkdown text={answerText} />
      <CitationList citations={citations} retrieval={retrieval} verification={reply.evidence?.citation_verification} />
      {!!retrieval?.engine_trace?.indexes.length && <details><summary>本次如何搜集教材证据</summary>
        <p>先按课程权限筛选资料，再检索片段，回查SQL原文，最后核对引用与发布版本。实体关系只是检索导航，不代表已审核事实。</p>
        {retrieval.engine_trace.indexes.map(index => <div key={index.key}><p>{index.mode === "mix" ? "图谱 + 向量混合检索" : "向量检索（当前范围尚无就绪实体图）"} · 命中 {index.entities.length} 个实体、{index.relations.length} 条关系。</p>
          {index.entities.slice(0, 12).map(name => <Link className="text-link" key={name} to={`${index.scope === "staff" ? `/teacher/courses/${encodeURIComponent(index.course_id)}/graph` : "/graph"}?${new URLSearchParams({ course: index.course_id, map_view: "engine", engine_scope: index.scope || "student", engine_node: name })}`}>{name} </Link>)}</div>)}
        <p>最终送入回答的可核验片段：{retrieval.engine_trace.source_chunk_ids.length} 处。引用核验不等于每条结论均已确认。</p>
      </details>}
      {after}
    </>
  );
}
