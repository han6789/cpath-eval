import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError, api, post } from "../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../components";
import { QUESTION_KINDS, questionRequestId, type ObjectiveResult, type PublicQuestion, type QuestionKind, type QuestionPage } from "../questions";
import { CourseSelect, PickerPagination } from "../components/pickerShared";
import { scopedHref } from "../app/navigation";
import type { User } from "../types";
import { planHref } from "../features/adaptive-learning/api";

function ObjectiveAnswer({ question, edition, onResult }: { question: PublicQuestion; edition?: string; onResult: (id: string) => void }) {
  const [optionIds, setOptionIds] = useState<string[]>([]), [boolean, setBoolean] = useState<boolean | null>(null), [blanks, setBlanks] = useState<string[]>(Array(question.blank_count).fill(""));
  const [busy, setBusy] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState<unknown>(null);
  const attempt = useRef<{ request_id: string; question_revision: number; expected_edition_id?: string; option_ids: string[]; boolean: boolean | null; blanks: string[] } | null>(null);
  const ready = question.kind === "single_choice" ? optionIds.length === 1 : question.kind === "multiple_choice" ? optionIds.length > 0 : question.kind === "true_false" ? boolean !== null : true;
  const submit = async () => {
    attempt.current ??= { request_id: questionRequestId(), question_revision: question.revision, ...(edition ? { expected_edition_id: edition } : {}), option_ids: [...optionIds], boolean, blanks: [...blanks] };
    setBusy(true); setError(null);
    try { const result = await post<ObjectiveResult>(`/questions/${question.id}/answers`, attempt.current); setPending(false); onResult(result.id); }
    catch (e) { setError(e); const unknown = e instanceof ApiError && e.outcomeUnknown; setPending(unknown); if (!unknown) attempt.current = null; } finally { setBusy(false); }
  };
  return <><fieldset className="objective-answer" disabled={busy || pending}><legend>我的作答</legend>
    {question.options.map((o, index) => <label key={o.id} className="objective-answer-option"><input type={question.kind === "single_choice" ? "radio" : "checkbox"} name="student-option" checked={optionIds.includes(o.id)} onChange={e => setOptionIds(question.kind === "single_choice" ? [o.id] : e.target.checked ? [...optionIds, o.id] : optionIds.filter(id => id !== o.id))} /><strong>{String.fromCharCode(65 + index)}</strong><span>{o.text}</span></label>)}
    {question.kind === "true_false" && [true, false].map(answer => <label key={String(answer)} className="objective-answer-option"><input type="radio" name="student-boolean" checked={boolean === answer} onChange={() => setBoolean(answer)} />{answer ? "正确" : "错误"}</label>)}
    {question.kind === "fill_blank" && blanks.map((answer, index) => <label key={index}>第 {index + 1} 空<input aria-label={`第 ${index + 1} 空作答`} maxLength={200} value={answer} onChange={e => setBlanks(all => all.map((a, i) => i === index ? e.target.value : a))} /><small>{question.blank_case_sensitive[index] ? "区分大小写" : "不区分大小写"}；忽略首尾空白并标准化全半角，内部空格保留。</small></label>)}
    </fieldset><p className="fine">{question.kind === "multiple_choice" ? "需全部选对；漏选、多选、错选均不得分。" : question.kind === "fill_blank" ? "各空等权，按正确空的比例计分。" : "服务器按标准答案确定性判分。"} 提交后展示正确答案和解析。</p>
    {error && <ErrorBox error={error} />}{pending && <p className="notice" role="status">提交结果待确认；答案和请求标识已保留，请核对原提交。</p>}<button className="primary" disabled={busy || (!pending && !ready)} onClick={() => void submit()}>{busy ? "正在提交…" : pending ? "核对原作答请求" : "提交作答并查看解析"}</button></>;
}

function AttemptResult({ id, question, children }: { id: string; question: PublicQuestion; children: ReactNode }) {
  const me = useQueryClient().getQueryData<User>(["me"]);
  const result = useQuery({ queryKey: ["objective-result", me?.id, id, question.id], queryFn: ({ signal }) => api<ObjectiveResult>(`/question-attempts/${encodeURIComponent(id)}`, { signal }), retry: false });
  if (result.isLoading) return <Loading />;
  if (result.error) return <><ErrorBox error={result.error} /><button className="secondary" disabled={result.isFetching} onClick={() => void result.refetch()}>重新读取本次作答</button></>;
  const r = result.data!;
  if (r.question_id !== question.id || r.question_revision !== question.revision) return <ErrorBox error="这条作答记录不属于当前题目或版本。" />;
  const correct = r.correct_answer.option_ids?.map(id => { const option = question.options.find(o => o.id === id); const index = question.options.findIndex(o => o.id === id); return `${String.fromCharCode(65 + index)} · ${option?.text || id}`; }).join("；") || (r.correct_answer.boolean !== undefined ? r.correct_answer.boolean ? "正确" : "错误" : null);
  return <><section className="objective-result" aria-label="客观题作答结果"><div className="objective-score"><strong>{r.score}<small> / {r.points}</small></strong><Badge tone={r.correct ? "mint" : "amber"}>{r.correct ? "回答正确" : "继续巩固"}</Badge></div><h3>正确答案</h3>{correct && <p>{correct}</p>}{r.correct_answer.blanks?.map((answers, i) => <p key={i}>第 {i + 1} 空：{answers.join(" / ")} · {r.blank_feedback.find(f => f.index === i)?.correct ? "本空正确" : "本空未得分"}</p>)}<h3>题目解析</h3><p className="question-preserve-lines">{r.explanation || "教师尚未填写解析。"}</p><h3>关联知识点</h3><div className="tags">{r.question.knowledge_points.map(k => <Badge key={k.id}>{k.name}</Badge>)}</div><p className="fine">{new Date(r.created_at).toLocaleString()} · 成绩与解析已保存，可在学习记录中查看。</p></section>{children}</>;
}

export default function ObjectivePractice({ kind, courses }: { kind: QuestionKind; courses: { id: string; title: string }[] }) {
  const client = useQueryClient();
  const [params] = useSearchParams(), navigate = useNavigate(); const [page, setPage] = useState(1); const me = useQueryClient().getQueryData<User>(["me"]);
  const course = params.get("course") || courses[0]?.id || "", questionId = params.get("question"), attemptId = params.get("attempt"), edition = params.get("edition") || undefined;
  const listQuery = new URLSearchParams({ kind, page: String(page), page_size: "20" }); if (edition) listQuery.set("expected_edition_id", edition); if (params.get("section")) listQuery.set("section_id", params.get("section")!);
  const list = useQuery({ queryKey: ["objective-practice", me?.id, course, kind, listQuery.toString()], enabled: !!course && !questionId, retry: false, queryFn: ({ signal }) => api<QuestionPage>(`/courses/${encodeURIComponent(course)}/questions?${listQuery}`, { signal }) });
  const detailQuery = edition ? `?expected_edition_id=${encodeURIComponent(edition)}` : "";
  const detail = useQuery({ queryKey: ["objective-question", me?.id, questionId, edition, course], enabled: !!questionId, retry: false, queryFn: ({ signal }) => api<PublicQuestion>(`/questions/${encodeURIComponent(questionId!)}${detailQuery}`, { signal }) });
  const move = (changes: Record<string, string | null>) => { const next = new URLSearchParams(params); next.set("type", kind); if (course) next.set("course", course); for (const [k, v] of Object.entries(changes)) { if (v === null) next.delete(k); else next.set(k, v); } navigate(`/practice?${next}`); };
  if (questionId) {
    if (detail.isLoading) return <Loading />; if (detail.error) return <ErrorBox error={detail.error} />; const q = detail.data!;
    if (q.course_id !== course || q.kind !== kind) return <ErrorBox error="题目不属于当前课程或题型，请返回练习入口。" />;
    return <Panel className="objective-student-panel" title={q.title} action={<button className="secondary" onClick={() => move({ question: null, attempt: null })}>返回课程练习</button>}><div className="tags"><Badge>{QUESTION_KINDS[q.kind]}</Badge><Badge>{q.points} 分</Badge><Badge>难度 {q.difficulty}/5</Badge></div><p className="question-preserve-lines objective-prompt">{q.prompt}</p>{attemptId ? <AttemptResult id={attemptId} question={q}><div className="notice"><p>本次作答已记录，学习路线会据此更新下一步安排。</p><Link className="primary" to={planHref(course, edition)}>回到学习路线，查看下一步 →</Link><button className="secondary" onClick={() => move({ attempt: null })}>再练一次</button></div></AttemptResult> : <ObjectiveAnswer key={`${q.id}:${q.revision}`} question={q} edition={edition} onResult={id => { for (const key of ["adaptive-plan", "objective-attempt-facts", "course-objective-progress", "course-learning", "report", "states"]) void client.invalidateQueries({ queryKey: [key] }); move({ attempt: id }); }} />}</Panel>;
  }
  return <Panel title={`${QUESTION_KINDS[kind]} · ${params.get("section") ? "本节练习" : "课程练习"}`}><CourseSelect courses={courses} value={course} onChange={id => { setPage(1); navigate(scopedHref(`/practice?type=${kind}`, { courseId: id || undefined })); }} />{list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data?.items.length ? (params.get("section") ? <Empty>本节暂无已发布的{QUESTION_KINDS[kind]}。<button className="secondary" onClick={() => move({ section: null })}>查看本课程全部{QUESTION_KINDS[kind]}</button></Empty> : <Empty>本课程当前没有已发布的{QUESTION_KINDS[kind]}。未发布题目不会在这里展示。</Empty>) : <><div className="objective-question-list">{list.data.items.map(q => <article key={q.id}><div><Badge>{q.points} 分</Badge><h3>{q.title}</h3><div className="tags">{q.knowledge_points.map(k => <Badge key={k.id}>{k.name}</Badge>)}</div></div><button className="primary" onClick={() => move({ question: q.id, attempt: null })}>开始作答</button></article>)}</div><PickerPagination page={page} pageSize={20} total={list.data.total} onPage={setPage} label="课程客观题 " /></>}</Panel>;
}
