import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import JsonImport from "../../components/JsonImport";
import { CourseSelect, PickerPagination, useDebouncedValue } from "../../components/pickerShared";
import { QUESTION_KINDS, readPrivateQuestion, type ObjectiveContent, type PrivateQuestion, type QuestionKind, type QuestionPage } from "../../questions";
import ObjectiveQuestionEditor from "./ObjectiveQuestionEditor";

type Preview = { preview_digest: string; version: string; questions: ObjectiveContent[]; count: number; effect: string };
export function ObjectiveImportPreview({ data }: { data: Preview }) {
  return <><p>共 {data.count} 题。{data.effect}</p><div className="table-scroll"><table><thead><tr><th>序号</th><th>题型</th><th>标题</th><th>分值</th><th>知识点</th><th>内容核对（仅教师可见）</th></tr></thead><tbody>{data.questions.map((q, i) => <tr key={i}><td>{i + 1}</td><td>{QUESTION_KINDS[q.kind]}</td><td>{q.title}</td><td>{q.points}</td><td>{q.knowledge_ids.join("、")}</td><td><details><summary>查看题干、答案与解析</summary><p className="question-preserve-lines">{q.prompt}</p>{q.options.map(o => <p key={o.id}>{o.id} · {o.text}</p>)}<strong>正确答案</strong>{q.kind === "true_false" ? <p>{q.correct_boolean ? "正确" : "错误"}</p> : q.kind === "fill_blank" ? q.blanks.map((b, index) => <p key={index}>第 {index + 1} 空：{b.accepted_answers.join(" / ")} · {b.case_sensitive ? "区分大小写" : "不区分大小写"}</p>) : <p>{q.options.filter(o => q.correct_option_ids.includes(o.id)).map(o => `${o.id} · ${o.text}`).join("；")}</p>}<p className="question-preserve-lines">解析：{q.explanation || "尚未填写"}</p></details></td></tr>)}</tbody></table></div></>;
}
export default function ObjectiveQuestionBank({ kind, courses, initialCourseId, onCourseChange, onDirtyChange }: {
  kind: QuestionKind; courses: { id: string; title: string }[]; initialCourseId: string;
  onCourseChange?: (id: string) => void; onDirtyChange: (dirty: boolean) => void;
}) {
  const client = useQueryClient(); const [course, setCourse] = useState(initialCourseId || courses[0]?.id || "");
  const [editor, setEditor] = useState<{ row: PrivateQuestion | null } | null>(null); const [search, setSearch] = useState(""); const q = useDebouncedValue(search, 300);
  const [status, setStatus] = useState(""); const [page, setPage] = useState(1); const [error, setError] = useState<unknown>(null); const [opening, setOpening] = useState(false);
  const list = useQuery({ queryKey: ["objective-bank", course, kind, status, q, page], enabled: !!course, retry: false, queryFn: ({ signal }) => api<QuestionPage>(`/teacher/courses/${encodeURIComponent(course)}/questions?${new URLSearchParams({ kind, status, q, page: String(page), page_size: "20" })}`, { signal }) });
  const refresh = () => { void client.invalidateQueries({ queryKey: ["objective-bank", course] }); };
  const open = async (id: string, copy = false) => { setOpening(true); setError(null); try { const row = await readPrivateQuestion(id); if (row.course_id !== course) throw new Error("题目不属于当前课程"); setEditor({ row: copy ? { ...row, id: "", status: "draft", revision: 0 } : row }); } catch (e) { setError(e); } finally { setOpening(false); } };
  if (editor) return <ObjectiveQuestionEditor key={editor.row?.id || "new"} course={course} courseTitle={courses.find(c => c.id === course)?.title || course} kind={kind} initial={editor.row} onClose={() => { setEditor(null); onDirtyChange(false); }} onSaved={refresh} onDirtyChange={onDirtyChange} />;
  return <div className="objective-bank"><Panel title={`${QUESTION_KINDS[kind]}题库`} action={<button className="primary" disabled={!course || opening} onClick={() => setEditor({ row: null })}>新增{QUESTION_KINDS[kind]}</button>}>
    <p className="fine">先保存教师私有草稿，核对答案和知识点后显式发布。发布题库不切换课程正文版本。</p><div className="picker-toolbar"><CourseSelect courses={courses} value={course} onChange={id => { setCourse(id); setPage(1); onCourseChange?.(id); }} /><label>状态<select aria-label="客观题状态" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">全部</option><option value="draft">草稿</option><option value="published">已发布</option></select></label><input aria-label="搜索客观题" placeholder="搜索标题或题干" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></div>
    {!!error && <ErrorBox error={error} />}{list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data?.items.length ? <Empty>当前分类没有题目。可手工新增，或在下方导入 JSON。</Empty> : <><div className="table-scroll"><table className="bounded-table"><thead><tr><th>题目</th><th>题型</th><th>状态</th><th>分值</th><th>操作</th></tr></thead><tbody>{list.data.items.map(row => <tr key={row.id}><td>{row.title}</td><td>{QUESTION_KINDS[row.kind]}</td><td><Badge tone={row.status === "published" ? "mint" : "amber"}>{row.status === "published" ? "已发布" : "草稿"}</Badge></td><td>{row.points}</td><td><button className="text-link" disabled={opening} onClick={() => void open(row.id)}>查看 / 编辑</button><button className="text-link" disabled={opening} onClick={() => void open(row.id, true)}>复制新草稿</button></td></tr>)}</tbody></table></div><PickerPagination page={page} total={list.data.total} pageSize={20} onPage={setPage} label="客观题 " /></>}
    </Panel>{course && <Panel title="客观题 JSON 批量导入"><details><summary>查看 JSON 格式示例</summary><p className="fine">以下仅为格式模板。请用课程真实知识点 ID、题干和答案替换，不会自动写入任何题目。</p><pre>{JSON.stringify({ version: "objective-bank.v1", questions: [{ kind: "single_choice", title: "示例标题", prompt: "示例题干", options: [{ id: "A", text: "选项一" }, { id: "B", text: "选项二" }], correct_option_ids: ["A"], knowledge_ids: ["替换为真实知识点ID"], explanation: "示例解析" }] }, null, 2)}</pre></details><JsonImport<Preview> key={course} title="客观题 JSON" description="使用 objective-bank.v1 格式，questions 数组可混合四种客观题；最多 100 题。导入只新增草稿，须逐题核对后发布。"
      preview={file => post(`/teacher/courses/${encodeURIComponent(course)}/question-import/preview`, file)}
      confirm={(data, requestId) => post(`/teacher/courses/${encodeURIComponent(course)}/question-import/confirm`, { version: data.version, questions: data.questions, preview_digest: data.preview_digest, request_id: requestId })}
      renderPreview={data => <ObjectiveImportPreview data={data} />}
      onSaved={() => { setPage(1); refresh(); }} /></Panel>}</div>;
}
