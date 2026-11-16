import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put } from "../../api";
import { ErrorBox, Loading } from "../../components";
import AnswerMarkdown from "../../components/tutor/AnswerMarkdown";
import KnowledgeVisualization from "../../components/KnowledgeVisualization";
import { CODE_MAX, EXPLANATION_MAX, TEXT_MAX, newStableId } from "../../lessonTypes";
import type { AttributedText, LessonWriteBlock } from "../../lessonTypes";
import type { BodyBundle, BodyDetail, BodyWorkspace } from "./bodyTypes";
import { clearAuthoringDraft, readAuthoringDraft, storeAuthoringDraft } from "./authoringDrafts";

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const fields = (block: LessonWriteBlock) => Object.entries(block)
  .filter(([, value]) => value && typeof value === "object" && "origin" in value)
  .map(([key, value]) => [key, value as AttributedText] as const);
const fieldName: Record<string, string> = { body: "讲义", code: "代码", explanation: "代码说明", mistake: "常见错误", correction: "更正", counterexample: "反例", prompt: "课堂问题", caption: "演示说明" };
function bundle(item: BodyDetail): { value: BodyBundle | null; generation: string | null } {
  if (item.content) return { value: { content: item.content, coverage: item.coverage,
    example_tests: item.example_tests, code_checks: item.code_checks, warnings: [] }, generation: null };
  const latest = [...item.generations].reverse().find(g => ["succeeded", "adopted"].includes(g.status) && g.candidate);
  return { value: latest?.candidate || null, generation: latest?.id || null };
}

export default function CourseDraftLesson({ body, section, onDirty }: {
  body: BodyWorkspace; section: string; onDirty: (value: boolean) => void;
}) {
  const cache = useQueryClient();
  const path = `/teacher/course-bodies/${body.id}/sections/${section}`;
  const query = useQuery({ queryKey: ["body-detail", body.id, section], queryFn: () => api<BodyDetail>(path),
    refetchInterval: q => q.state.data?.generations.some(g => ["queued", "running"].includes(g.status)) ? 1500 : false });
  if (query.isLoading) return <Loading />;
  if (query.error) return <ErrorBox error={query.error} />;
  return query.data ? <LessonDraft key={`${body.id}:${section}`} item={query.data} body={body} path={path} onDirty={onDirty}
    onSaved={next => { cache.setQueryData(["body-detail", body.id, section], next); cache.invalidateQueries({ queryKey: ["body-workspace", body.plan_id] }); }} /> : null;
}

function LessonDraft({ item, body, path, onDirty, onSaved }: {
  item: BodyDetail; body: BodyWorkspace; path: string; onDirty: (value: boolean) => void; onSaved: (item: BodyDetail) => void;
}) {
  const source = bundle(item);
  const identity = useQueryClient().getQueryData<{ id: string }>(["me"])?.id || "session";
  const localKey = `cpatheval-whole-lesson:${identity}:${body.id}:${item.section_id}`;
  const [draft, setDraft] = useState<BodyBundle | null>(null), [base, setBase] = useState(item.revision);
  const [generation, setGeneration] = useState<string | null>(null);
  const [restore, setRestore] = useState(() => readAuthoringDraft<{ revision: number; generation: string | null; value: BodyBundle }>(localKey));
  const [storageFailed, setStorageFailed] = useState(false);
  const shown = draft || source.value;
  useEffect(() => {
    onDirty(!!draft);
    if (draft) setStorageFailed(!storeAuthoringDraft(localKey, { revision: base, generation, value: draft }));
  }, [draft, base, generation, localKey, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  const save = useMutation({ retry: false, mutationFn: () => put<BodyDetail>(path, {
    revision: base, reason: "教师在整课草稿中修改并保存小节正文", content: draft!.content,
    coverage: draft!.coverage, example_tests: draft!.example_tests, ...(generation ? { generation_id: generation } : {}),
  }), onSuccess: next => { clearAuthoringDraft(localKey); setRestore(null); setDraft(null); onDirty(false); onSaved(next); } });
  const code = useMutation({ retry: false, mutationFn: () => post<BodyDetail>(`${path}/verify-code${source.generation ? `?generation_id=${source.generation}` : ""}`,
    { revision: item.revision, reason: "教师明确核对当前代码示例" }), onSuccess: onSaved });
  if (!shown) return <div className="draft-empty"><h3>{item.title}</h3><p>这一节尚未完成。可在上方查看生成进度或继续生成剩余正文。</p></div>;
  const editText = (index: number, field: string, text: string) => setDraft(previous => {
    if (!previous) return previous;
    const next = clone(previous), block = next.content.blocks[index] as unknown as Record<string, AttributedText>;
    block[field] = { ...block[field], text, origin: "teacher" }; return next;
  });
  return <article className="draft-lesson" aria-label="整课草稿小节正文">
    <header><div><h2>{item.title}</h2><p>{item.content ? "教师已保存正文" : "AI 草稿，尚未审核"} · {shown.content.knowledge_ids.length} 个知识点</p></div>
      <div className="inline-actions">{draft ? <><button disabled={save.isPending || base !== item.revision} onClick={() => save.mutate()}>保存本节修改</button>
        <button className="secondary" disabled={save.isPending} onClick={() => { setDraft(null); clearAuthoringDraft(localKey); setRestore(null); }}>取消修改</button></>
        : <button disabled={body.status === "reviewed"} onClick={() => { setDraft(clone(source.value!)); setBase(item.revision); setGeneration(source.generation); }}>修改这一节</button>}</div></header>
    {restore && !draft && <div className="notice">有未保存的本地正文。
      <button disabled={restore.revision !== item.revision || body.status === "reviewed"} onClick={() => { setDraft(clone(restore.value)); setBase(restore.revision); setGeneration(restore.generation); setRestore(null); }}>恢复本节修改</button>
      <button className="text-link" onClick={() => { clearAuthoringDraft(localKey); setRestore(null); }}>舍弃本地副本</button>
      {restore.revision !== item.revision && <span>服务器已变化，请先核对版本，旧副本未覆盖。</span>}</div>}
    {storageFailed && <p role="alert">本地副本保存失败，请先保存本节再离开。</p>}
    {draft && base !== item.revision && <p role="alert">服务器正文已变化，本地输入仍保留；请先核对，不能覆盖新版本。</p>}
    {(save.error || code.error) && <ErrorBox error={save.error || code.error} />}
    {shown.warnings.length > 0 && <details><summary>本节待核对提醒 · {shown.warnings.length}</summary>{shown.warnings.map((warning, i) => <p key={i}>{warning}</p>)}</details>}
    {shown.content.blocks.map((block, index) => <section key={block.id} className="draft-paragraph">
      {block.type === "visualization" && <KnowledgeVisualization title={block.title} spec={block.spec} />}
      {fields(block).map(([key, text]) => draft ? <label key={key}>{fieldName[key] || key}
        <textarea aria-label={`编辑${index + 1}-${fieldName[key] || key}`} value={text.text}
          maxLength={key === "code" ? CODE_MAX : block.type === "explanation" ? EXPLANATION_MAX : TEXT_MAX}
          rows={key === "code" ? 9 : Math.min(18, Math.max(5, text.text.split("\n").length + 2))}
          onChange={e => editText(index, key, e.target.value)} disabled={save.isPending} /></label>
        : key === "code" ? <pre key={key}><code>{text.text}</code></pre> : <AnswerMarkdown key={key} text={text.text} />)}
      {draft && <button className="text-link" disabled={shown.content.blocks.length <= 1 || Object.values(shown.coverage).some(ids => ids.includes(block.id)) || save.isPending}
        onClick={() => setDraft(previous => { const next = clone(previous!); next.content.blocks = next.content.blocks.filter(b => b.id !== block.id);
          next.example_tests = next.example_tests.filter(t => t.block_id !== block.id); return next; })}>移除这一段</button>}
      {block.type === "check" && block.teacher_notes && <details><summary>教师参考答案</summary><p>{block.teacher_notes}</p></details>}
    </section>)}
    {draft && <button className="secondary" disabled={shown.content.blocks.length >= 18 || save.isPending} onClick={() => setDraft(previous => {
      const next = clone(previous!); next.content.blocks.push({ id: newStableId(), type: "explanation", body: { text: "", origin: "teacher", citation_ids: [], note: "" } }); return next;
    })}>添加一段讲义</button>}
    <details className="draft-evidence"><summary>教材依据与代码检查</summary>
      {shown.content.citations.map(c => <blockquote key={c.id}><strong>{c.source.locator}</strong><p>{c.source.quote}</p></blockquote>)}
      <p>{shown.content.blocks.some(b => b.type === "code") ? "代码检查以当前代码和用例指纹为准；修改后需要重新验证。" : "本节没有可执行代码，无需运行验证。"}</p>
      {shown.content.blocks.some(b => b.type === "code") && <button className="secondary" disabled={!!draft || code.isPending || body.status === "reviewed"} onClick={() => code.mutate()}>重新验证本节代码（Judge0）</button>}
      <p>知识覆盖引用的讲解段落须保留，可直接改写其内容；其他段落可移除。</p>
    </details>
  </article>;
}
