// 学生视图安全投影预览（契约 §3.2/§6.3）：纯文本与代码渲染，剥离教师专用字段。
// 本地预览不代表服务器投影；服务器预览也不代表发布，正式可见性以发布版 API 为准。
import AnswerMarkdown from "../../components/tutor/AnswerMarkdown";
import KnowledgeVisualization from "../../components/KnowledgeVisualization";
import { Badge } from "../../components";
import {
  BLOCK_LABELS,
  GAP_KIND_LABELS,
  ORIGIN_LABELS,
  ORIGIN_TONES,
} from "../../lessonTypes";
import type {
  AttributedText,
  LessonBlock,
  LessonCitation,
  LessonCatalogItem,
  LessonGap,
  LessonRelationRef,
  LessonResourceRef,
} from "../../lessonTypes";
import type { CurriculumNode } from "../../curriculumTypes";

function OriginTag({ text }: { text: AttributedText }) {
  const tone = ORIGIN_TONES[text.origin];
  return (
    <Badge tone={tone || undefined}>{ORIGIN_LABELS[text.origin]}</Badge>
  );
}

// 教师侧查看生成提案与活动正文时复用同一来源标注渲染；学生投影同样基于它。
export function AttributedView({
  field,
  text,
  citations,
}: {
  field: string;
  text: AttributedText;
  citations: LessonCitation[];
}) {
  const cited = text.citation_ids
    .map(id => citations.find(c => c.id === id))
    .filter((c): c is LessonCitation => !!c);
  return (
    <div className="lesson-attributed">
      <p className="lesson-origin">
        <OriginTag text={text} />
        {field && <span className="fine"> {field}</span>}
      </p>
      {field === "代码" ? <pre className="lesson-text">{text.text}</pre> : <AnswerMarkdown text={text.text} />}
      {text.note && <p className="fine">说明：{text.note}</p>}
      {!!cited.length && (
        <ul className="fine lesson-cites">
          {cited.map(c => (
            <li key={c.id}>
              来源 {c.source.reference_id || "（未知文档）"} · {c.source.locator}
              {c.source.quote ? ` · “${c.source.quote}”` : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function LessonContentPreview({
  title,
  blocks,
  citations,
  knowledgeIds,
  relationRefs,
  resourceLinks,
  resourceGaps,
  nodes,
  catalog,
  variant,
}: {
  title: string;
  blocks: LessonBlock[];
  citations: LessonCitation[];
  knowledgeIds: string[];
  relationRefs: LessonRelationRef[];
  resourceLinks: LessonResourceRef[];
  resourceGaps: LessonGap[];
  nodes: CurriculumNode[];
  catalog: LessonCatalogItem[];
  variant: "active" | "draft" | "server";
}) {
  const nameOf = (id: string) => nodes.find(n => n.id === id)?.name || id;
  const resourceTitle = (r: LessonResourceRef) =>
    catalog.find(c => c.kind === r.kind && c.id === r.target_id)?.title ||
    r.target_id;
  const usedCitations = citations.filter(c =>
    blocks.some(b => blockCitationIds(b).includes(c.id)),
  );
  return (
    <div className="lesson-preview" aria-label="小节学生视图预览">
      <p className="fine">
        {variant === "active"
          ? "按当前活动正文投影；学生实际读取还取决于发布版本与资料可见性。"
          : variant === "server"
          ? "服务器已保存正文或提案的安全预览，仅教师可见；课程尚未发布。"
          : "本地未保存草稿预览，仅教师可见；保存并发布前学生不会读到。"}
        教师批注与生成记录不进入学生视图；演示标记与可点击性由服务器按真实记录投影。
      </p>
      <h3>{title || "（未命名小节）"}</h3>
      {!!knowledgeIds.length && (
        <p className="fine">关联知识点：{knowledgeIds.map(nameOf).join("、")}</p>
      )}
      {blocks.map(block => (
        <section key={block.id} className="lesson-block">
          <h4>{BLOCK_LABELS[block.type]}</h4>
          {block.type === "objective" && (
            <AttributedView field="" text={block.body} citations={citations} />
          )}
          {block.type === "visualization" && <><KnowledgeVisualization title={block.title} spec={block.spec} /><AttributedView field="演示说明" text={block.caption} citations={citations} /></>}
          {block.type === "explanation" && (
            <AttributedView field="" text={block.body} citations={citations} />
          )}
          {block.type === "code" && (
            <>
              <p className="fine">
                {variant === "server"
                  ? "语言 C · 此预览不执行代码；实际 Judge0 验证结果见工作台的真实代码验证记录。"
                  : "语言 C · 示例状态 not_run（不声称编译或评测通过）"}
              </p>
              <AttributedView field="代码" text={block.code} citations={citations} />
              <AttributedView field="解释" text={block.explanation} citations={citations} />
            </>
          )}
          {block.type === "pitfall" && (
            <>
              <AttributedView field="常见错误" text={block.mistake} citations={citations} />
              <AttributedView field="更正" text={block.correction} citations={citations} />
              {block.counterexample && (
                <AttributedView
                  field="反例（仅展示，不执行）"
                  text={block.counterexample}
                  citations={citations}
                />
              )}
            </>
          )}
          {block.type === "check" && (
            <>
              <AttributedView
                field="开放式作答（open_response）"
                text={block.prompt}
                citations={citations}
              />
              <p className="fine">（教师批注不进入学生视图）</p>
            </>
          )}
        </section>
      ))}
      {!!relationRefs.length && (
        <section className="lesson-block">
          <h4>本节知识关系</h4>
          <ul className="fine">
            {relationRefs.map(r => (
              <li key={`${r.source}-${r.target}-${r.kind}`}>
                {nameOf(r.source)} → {nameOf(r.target)} · {r.kind}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="lesson-block">
        <h4>关联资源</h4>
        {!resourceLinks.length && <p className="fine">本节暂无关联资源。</p>}
        <ul>
          {resourceLinks.map(r => (
            <li key={`${r.kind}:${r.target_id}`}>
              {r.kind === "problem" ? (
                <a href={`/practice/${r.target_id}`}>{resourceTitle(r)} →</a>
              ) : (
                <span>
                  {resourceTitle(r)}（{r.kind}）
                </span>
              )}
            </li>
          ))}
        </ul>
        {!!resourceGaps.length && (
          <ul className="fine">
            {resourceGaps.map((g, i) => (
              <li key={i}>
                {GAP_KIND_LABELS[g.kind]}缺口：{g.reason}
              </li>
            ))}
          </ul>
        )}
      </section>
      {!!usedCitations.length && (
        <section className="lesson-block">
          <h4>本节引用来源</h4>
          <ul className="fine">
            {usedCitations.map(c => (
              <li key={c.id}>
                {c.source.reference_id} · 定位 {c.source.locator} · 版本{" "}
                {(c.source.revision ?? "").slice(0, 12)}
                ：{c.source.quote}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function blockCitationIds(block: LessonBlock): string[] {
  switch (block.type) {
    case "visualization":
      return block.caption.citation_ids;
    case "objective":
    case "explanation":
      return block.body.citation_ids;
    case "code":
      return [...block.code.citation_ids, ...block.explanation.citation_ids];
    case "pitfall":
      return [
        ...block.mistake.citation_ids,
        ...block.correction.citation_ids,
        ...(block.counterexample?.citation_ids ?? []),
      ];
    case "check":
      return block.prompt.citation_ids;
  }
}
