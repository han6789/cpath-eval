import AnswerMarkdown from "../../components/tutor/AnswerMarkdown";
import KnowledgeVisualization from "../../components/KnowledgeVisualization";
import { useState } from "react";
import { Badge, Empty } from "../../components";
import {
  BLOCK_LABELS,
  ORIGIN_LABELS,
  ORIGIN_TONES,
  type AttributedText,
} from "../../lessonTypes";
import type {
  StudentCitation,
  StudentLessonBlock,
} from "../../studentLearningTypes";

export function AttributedView({
  label,
  text,
  citationsById,
  onDownloadCitation,
}: {
  label?: string;
  text: AttributedText;
  citationsById: Map<string, StudentCitation>;
  onDownloadCitation?: (documentId: string, documentName: string) => void;
}) {
  const cited = text.citation_ids
    .map((id) => citationsById.get(id))
    .filter(Boolean) as StudentCitation[];
  return (
    <div className="lesson-attributed">
      {label && <h4>{label}</h4>}
      <Badge tone={ORIGIN_TONES[text.origin]}>{ORIGIN_LABELS[text.origin]}</Badge>
      <AnswerMarkdown text={text.text} />
      {text.note && <p className="fine">说明：{text.note}</p>}
      {cited.length > 0 && (
        <details className="lesson-citations">
          <summary>来源引用（{cited.length}）</summary>
          <ul>
            {cited.map((c) => (
              <li key={c.id}>
                {c.document_name} · {c.locator}
                <blockquote>{c.quote}</blockquote>
                {onDownloadCitation && (
                  <button
                    type="button"
                    className="text-link"
                    onClick={() =>
                      onDownloadCitation(c.document_id, c.document_name)
                    }
                  >
                    下载原资料
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export default function LessonBlocks({
  blocks,
  citations,
  readBlockIds,
  canMarkRead,
  onMarkRead,
  onAskTutor,
  tutorBusyId,
  onDownloadCitation,
}: {
  blocks: StudentLessonBlock[];
  citations: StudentCitation[];
  readBlockIds: ReadonlySet<string>;
  canMarkRead: boolean;
  onMarkRead: (blockId: string) => void;
  onAskTutor: (blockId: string, promptText: string) => void;
  tutorBusyId: string | null;
  onDownloadCitation?: (documentId: string, documentName: string) => void;
}) {
  const citationsById = new Map(citations.map((c) => [c.id, c]));
  if (!blocks.length)
    return <Empty>本节暂无可展示的正文内容。</Empty>;
  return (
    <div className="lesson-blocks">
      {blocks.map((block) => {
        const read = readBlockIds.has(block.id);
        return (
          <section key={block.id} id={`block-${block.id}`} className="lesson-block">
            <header className="lesson-block-head">
              <h3>{BLOCK_LABELS[block.type]}</h3>
              <div className="tags">
                {read && <Badge tone="mint">已确认阅读</Badge>}
                {canMarkRead && !read && (
                  <button
                    type="button"
                    className="text-link"
                    aria-label={`确认已阅读 ${BLOCK_LABELS[block.type]}`}
                    onClick={() => onMarkRead(block.id)}
                  >
                    本块已阅
                  </button>
                )}
              </div>
            </header>
            {block.type === "objective" && (
              <AttributedView text={block.body} citationsById={citationsById} onDownloadCitation={onDownloadCitation} />
            )}
            {block.type === "visualization" && <><KnowledgeVisualization title={block.title} spec={block.spec} /><AttributedView label="演示说明" text={block.caption} citationsById={citationsById} onDownloadCitation={onDownloadCitation} /></>}
            {block.type === "explanation" && (
              <AttributedView text={block.body} citationsById={citationsById} onDownloadCitation={onDownloadCitation} />
            )}
            {block.type === "code" && (
              <>
                <pre className="lesson-code mono">{block.code.text}</pre>
                <AttributedView
                  label="代码说明"
                  text={block.explanation}
                  citationsById={citationsById} onDownloadCitation={onDownloadCitation}
                />
                <p className="fine">代码示例仅展示，不在此页面运行。可进入关联编程练习运行与验证。</p>
              </>
            )}
            {block.type === "pitfall" && (
              <>
                <AttributedView label="常见错误" text={block.mistake} citationsById={citationsById} onDownloadCitation={onDownloadCitation} />
                <AttributedView label="更正写法" text={block.correction} citationsById={citationsById} onDownloadCitation={onDownloadCitation} />
                {block.counterexample && (
                  <AttributedView
                    label="反例（仅展示）"
                    text={block.counterexample}
                    citationsById={citationsById} onDownloadCitation={onDownloadCitation}
                  />
                )}
              </>
            )}
            {block.type === "check" && (
              <>
                <AttributedView text={block.prompt} citationsById={citationsById} onDownloadCitation={onDownloadCitation} />
                <CheckResponse
                  blockId={block.id}
                  onAskTutor={onAskTutor}
                  busy={tutorBusyId === block.id}
                />
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}

function CheckResponse({
  blockId,
  onAskTutor,
  busy,
}: {
  blockId: string;
  onAskTutor: (blockId: string, answer: string) => void;
  busy: boolean;
}) {
  const [answer, setAnswer] = useState("");
  return (
    <div className="lesson-check">
      <label htmlFor={`check-answer-${blockId}`}>我的回答（形成性检查，不计分）</label>
      <textarea
        id={`check-answer-${blockId}`}
        rows={3}
        maxLength={2000}
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
      />
      <button
        type="button"
        className="secondary"
        disabled={busy || !answer.trim()}
        aria-label="请学伴反馈本条理解检查"
        onClick={() => onAskTutor(blockId, answer)}
      >
        {busy ? "学伴反馈中…" : "请学伴反馈"}
      </button>
      <p className="fine">回答仅用于形成性对话，不会自动判分或标记掌握。</p>
    </div>
  );
}
