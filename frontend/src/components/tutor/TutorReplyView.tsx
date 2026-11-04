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
      {!!display.hypotheses.length && (
        <details className="tutor-hypotheses">
          <summary>学伴的初步判断（尚未验证）</summary>
          {display.hypotheses.map((statement, i) => (
            <p key={i}>{statement}</p>
          ))}
        </details>
      )}
      <CitationList citations={citations} retrieval={retrieval} />
      {after}
    </>
  );
}
