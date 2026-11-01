import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError, api } from "../../api";
import { Badge, ErrorBox, Panel } from "../../components";
import KnowledgePicker from "../../components/KnowledgePicker";
import { QUESTION_KINDS, emptyObjective, publishObjectiveQuestion, questionRequestId, readPrivateQuestion, saveObjectiveQuestion, type ObjectiveContent, type PrivateQuestion, type QuestionKind } from "../../questions";
import { useAuthoringLeaveProtection } from "./authoringDrafts";
import type { CourseStructure } from "../../studentLearningTypes";

type EditorProps = { value: ObjectiveContent; disabled: boolean; onChange: (value: ObjectiveContent) => void };
function ChoiceOptions({ value, disabled, onChange, multiple }: EditorProps & { multiple: boolean }) {
  return <fieldset disabled={disabled} className="question-options"><legend>选项与标准答案（仅教师可见）</legend>{value.options.map((option, index) => <div className="question-option-edit" key={option.id}>
    <label><input type={multiple ? "checkbox" : "radio"} name="correct-option" aria-label={`正确选项 ${index + 1}`} checked={value.correct_option_ids.includes(option.id)} onChange={e => onChange({ ...value, correct_option_ids: multiple ? e.target.checked ? [...value.correct_option_ids, option.id] : value.correct_option_ids.filter(id => id !== option.id) : [option.id] })} />{String.fromCharCode(65 + index)}</label>
    <textarea aria-label={`选项 ${index + 1} 内容`} value={option.text} maxLength={2000} rows={2} onChange={e => onChange({ ...value, options: value.options.map(o => o.id === option.id ? { ...o, text: e.target.value } : o) })} />
    <button type="button" className="text-link" disabled={value.options.length <= 2} onClick={() => onChange({ ...value, options: value.options.filter(o => o.id !== option.id), correct_option_ids: value.correct_option_ids.filter(id => id !== option.id) })}>移除</button>
  </div>)}<button type="button" className="secondary" disabled={value.options.length >= 20} onClick={() => onChange({ ...value, options: [...value.options, { id: "option-" + questionRequestId(), text: "" }] })}>添加选项</button><p className="fine">{multiple ? "多选按选项集合完全一致计分；漏选、多选或错选为零分。" : "单选只能指定一个正确选项。"}</p></fieldset>;
}
export const SingleChoiceEditor = (props: EditorProps) => <ChoiceOptions {...props} multiple={false} />;
export const MultipleChoiceEditor = (props: EditorProps) => <ChoiceOptions {...props} multiple />;
export function TrueFalseEditor({ value, disabled, onChange }: EditorProps) {
  return <fieldset disabled={disabled}><legend>判断题标准答案（仅教师可见）</legend>{[true, false].map(answer => <label className="question-inline-option" key={String(answer)}><input type="radio" name="correct-boolean" checked={value.correct_boolean === answer} onChange={() => onChange({ ...value, correct_boolean: answer })} />{answer ? "正确" : "错误"}</label>)}</fieldset>;
}
export function FillBlankEditor({ value, disabled, onChange }: EditorProps) {
  return <fieldset disabled={disabled} className="question-fill-editor"><legend>填空答案（仅教师可见）</legend>{value.blanks.map((blank, index) => <div key={index}><label>第 {index + 1} 空可接受答案（每行一个）<textarea aria-label={`第 ${index + 1} 空标准答案`} value={blank.accepted_answers.join("\n")} rows={3} onChange={e => onChange({ ...value, blanks: value.blanks.map((b, i) => i === index ? { ...b, accepted_answers: e.target.value.split("\n") } : b) })} /></label><label className="question-inline-option"><input type="checkbox" checked={blank.case_sensitive} onChange={e => onChange({ ...value, blanks: value.blanks.map((b, i) => i === index ? { ...b, case_sensitive: e.target.checked } : b) })} />区分大小写</label><button type="button" className="text-link" disabled={value.blanks.length <= 1} onClick={() => onChange({ ...value, blanks: value.blanks.filter((_, i) => i !== index) })}>移除此空</button></div>)}<button type="button" className="secondary" disabled={value.blanks.length >= 12} onClick={() => onChange({ ...value, blanks: [...value.blanks, { accepted_answers: [], case_sensitive: true }] })}>新增填空</button><p className="fine">题干中请按顺序标出各空。各空等权；忽略首尾空白、标准化全半角，保留内部空格，不执行表达式或正则。</p></fieldset>;
}
const editors = { single_choice: SingleChoiceEditor, multiple_choice: MultipleChoiceEditor, true_false: TrueFalseEditor, fill_blank: FillBlankEditor };

export default function ObjectiveQuestionEditor({ course, courseTitle, kind, initial, onClose, onSaved, onDirtyChange }: {
  course: string; courseTitle: string; kind: QuestionKind; initial: PrivateQuestion | null;
  onClose: () => void; onSaved: () => void; onDirtyChange: (dirty: boolean) => void;
}) {
  const [row, setRow] = useState(initial?.id ? initial : null); const [value, setValue] = useState(() => initial?.content || emptyObjective(kind));
  const [busy, setBusy] = useState(false); const [pending, setPending] = useState(false); const [error, setError] = useState<unknown>(null); const [notice, setNotice] = useState("");
  const request = useRef(questionRequestId());
  const draft = useRef<{ value: ObjectiveContent; row: PrivateQuestion | null } | null>(null);
  const dirty = JSON.stringify(value) !== JSON.stringify(row?.content || emptyObjective(kind));
  const dirtyCallback = useRef(onDirtyChange); dirtyCallback.current = onDirtyChange;
  useEffect(() => { dirtyCallback.current(dirty); return () => dirtyCallback.current(false); }, [dirty]);
  useAuthoringLeaveProtection(dirty);
  const structure = useQuery({ queryKey: ["question-course-structure", course], queryFn: ({ signal }) => api<CourseStructure>(`/courses/${encodeURIComponent(course)}/structure`, { signal }), retry: false });
  const locked = busy || pending || row?.status === "published";
  const valid = value.title.trim() && value.prompt.trim() && value.knowledge_ids.length > 0 && (value.kind === "single_choice" ? value.correct_option_ids.length === 1 : value.kind === "multiple_choice" ? value.correct_option_ids.length > 0 : value.kind === "true_false" ? value.correct_boolean !== null : value.blanks.length && value.blanks.every(b => b.accepted_answers.length && b.accepted_answers.every(a => a.trim())));
  const write = async () => {
    setBusy(true); setError(null); setNotice(""); draft.current ??= { value: structuredClone(value), row };
    try { const result = await saveObjectiveQuestion(course, draft.current.value, request.current, draft.current.row); setRow(result); setValue(result.content); setPending(false); draft.current = null; setNotice("草稿已保存，尚未发布。"); onSaved(); }
    catch (e) { setError(e); const unknown = e instanceof ApiError && e.outcomeUnknown; setPending(unknown); if (!unknown) draft.current = null; }
    finally { setBusy(false); }
  };
  const publish = async () => {
    if (!row || !window.confirm(`确认将“${value.title}”发布到 ${courseTitle} 的课程题库？已选课学生即可作答，课程正文版本不会改变。`)) return;
    setBusy(true); setError(null);
    try { const result = await publishObjectiveQuestion(row); setRow(result); setValue(result.content); setNotice("题目已发布；标准答案仅在学生提交后展示。"); onSaved(); }
    catch (e) { setError(e); } finally { setBusy(false); }
  };
  const reread = async () => {
    if (!row || (dirty && !window.confirm("确认读取服务器版本并放弃本页未保存修改？"))) return;
    setBusy(true); try { const result = await readPrivateQuestion(row.id); setRow(result); setValue(result.content); setPending(false); setError(null); draft.current = null; } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const TypeEditor = editors[value.kind];
  return <Panel className="objective-editor" title={`${QUESTION_KINDS[value.kind]} · ${courseTitle}`} action={<button className="secondary" disabled={busy || pending} onClick={() => { if (!dirty || window.confirm("存在未保存题目，确认返回列表？")) onClose(); }}>返回题库</button>}>
    <div className="question-editor-status"><Badge tone={row?.status === "published" ? "mint" : "amber"}>{row?.status === "published" ? "已发布，只读" : "教师私有草稿"}</Badge><span>{row ? `修订 r${row.revision}` : "尚未保存"}</span>{dirty && <Badge tone="amber">未保存修改</Badge>}<div className="spacer" />{row && <button className="secondary" disabled={busy || pending} onClick={() => void reread()}>重新读取服务器</button>}<button className="secondary" disabled={locked || !valid} onClick={() => void write()}>保存客观题草稿</button><button className="primary" disabled={busy || pending || !row || row.status === "published" || dirty} onClick={() => void publish()}>确认发布到课程题库</button></div>
    {!!error && <ErrorBox error={error} />}{notice && <p className="notice" role="status">{notice}</p>}{pending && <p className="notice" role="status">保存结果待确认。输入和原请求已保留。<button className="secondary" disabled={busy} onClick={() => void write()}>核对原保存请求</button></p>}
    <div className="question-author-grid"><div><fieldset disabled={locked}><label>题目标题<input aria-label="客观题标题" value={value.title} maxLength={200} onChange={e => setValue({ ...value, title: e.target.value })} /></label><label>题干<textarea aria-label="客观题题干" value={value.prompt} maxLength={10000} rows={6} onChange={e => setValue({ ...value, prompt: e.target.value })} /></label></fieldset><TypeEditor value={value} disabled={locked} onChange={setValue} /><label>解析（学生提交后可见）<textarea aria-label="客观题解析" disabled={locked} value={value.explanation} maxLength={6000} rows={4} onChange={e => setValue({ ...value, explanation: e.target.value })} /></label></div>
    <aside><h3>题目属性与课程关联</h3><fieldset disabled={locked}><label>分值<input aria-label="客观题分值" type="number" min={1} max={1000} value={value.points} onChange={e => setValue({ ...value, points: Number(e.target.value) })} /></label><label>难度<select aria-label="客观题难度" value={value.difficulty} onChange={e => setValue({ ...value, difficulty: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}/5</option>)}</select></label><label>关联小节<select aria-label="客观题所属小节" value={value.section_id || ""} onChange={e => setValue({ ...value, section_id: e.target.value || null })}><option value="">全课通用</option>{structure.data?.nodes.filter(n => n.kind === "Section").map(n => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label></fieldset>{structure.error && <ErrorBox error={structure.error} />}
    <KnowledgePicker compact role="teacher" requirePersisted courses={[{ id: course, title: courseTitle }]} initialCourseId={course} allowCourseChange={false} maxSelection={30} disabled={locked} selection={value.knowledge_ids.map(id => ({ id }))} onChange={items => setValue({ ...value, knowledge_ids: items.map(i => i.id) })} searchLabel="客观题关联知识点" />
    <p className="fine">发布到课程题库后，已选课学生可从统一练习入口作答。已发布题目不可原位修改，可返回列表复制为新草稿。</p><p className="fine">客观练习记录独立保存；不计入编程评测掌握度和学习路径证据。</p></aside></div>
  </Panel>;
}
