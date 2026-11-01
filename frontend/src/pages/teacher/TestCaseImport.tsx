import { post } from "../../api";
import JsonImport from "../../components/JsonImport";
import type { DraftContent, ProblemDraft } from "../../problemAuthoringTypes";
type Preview = { revision: number; preview_digest: string; tests: DraftContent["tests"]; existing_count: number; added_count: number; effect: string };
export default function TestCaseImport({ draft, disabled, onSaved }: { draft: ProblemDraft; disabled: boolean; onSaved: (row: ProblemDraft) => void }) {
  return <details className="question-import-details"><summary>JSON 批量追加测试用例</summary><details><summary>查看 JSON 格式示例</summary><pre>{JSON.stringify({ version: "programming-tests.v1", tests: [{ stdin: "1 2\n", expected_output: "3\n", hidden: false, weight: 1, knowledge_ids: [], explanation: "示例格式，请替换为本题真实用例" }] }, null, 2)}</pre></details><JsonImport<Preview> title="测试用例 JSON" disabled={disabled}
    description="格式：{version: programming-tests.v1, tests: [...]}。用例不携带 ID；预览会生成新 ID。请先保存其他修改，最多合计 30 条；追加后需要重新 Judge0 验证。"
    preview={file => post(`/teacher/problem-drafts/${draft.id}/test-import/preview`, { ...(file as object), revision: draft.revision })}
    confirm={data => post(`/teacher/problem-drafts/${draft.id}/test-import/confirm`, { revision: data.revision, tests: data.tests, preview_digest: data.preview_digest })}
    renderPreview={data => <><p>现有 {data.existing_count} 条，新增 {data.added_count} 条。{data.effect}</p><div className="table-scroll"><table><thead><tr><th>可见性</th><th>输入</th><th>期望输出</th><th>权重</th></tr></thead><tbody>{data.tests.map(t => <tr key={t.id}><td>{t.hidden ? "隐藏用例" : "公开样例"}</td><td><pre>{t.stdin}</pre></td><td><pre>{t.expected_output}</pre></td><td>{t.weight}</td></tr>)}</tbody></table></div></>}
    onSaved={result => onSaved(result as ProblemDraft)} /></details>;
}
