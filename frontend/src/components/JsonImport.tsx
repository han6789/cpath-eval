import { useRef, useState, type ReactNode } from "react";
import { ApiError } from "../api";
import { ErrorBox } from "../components";
import { FileJson, Upload } from "lucide-react";
import "../questionBank.css";

export default function JsonImport<T>({ title, description, disabled = false, preview, confirm, renderPreview, onSaved }: {
  title: string; description: string; disabled?: boolean;
  preview: (file: unknown) => Promise<T>; confirm: (data: T, requestId: string) => Promise<unknown>;
  renderPreview: (data: T) => ReactNode; onSaved: (result: unknown) => void;
}) {
  const [text, setText] = useState(""); const [fileName, setFileName] = useState("");
  const [data, setData] = useState<T | null>(null); const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false); const [unknown, setUnknown] = useState(false); const [saved, setSaved] = useState(false);
  const [reading, setReading] = useState(false); const readVersion = useRef(0);
  const request = useRef("");
  const lock = disabled || busy || unknown || reading;
  const change = (next: string) => { readVersion.current++; setReading(false); setFileName(""); setText(next); setData(null); setSaved(false); setError(null); request.current = ""; };
  const readFile = (file: File) => {
    const version = ++readVersion.current;
    setReading(false);
    setText(""); setFileName(file.name); setData(null); setError(null); setSaved(false); request.current = "";
    if (file.size > 2 * 1024 * 1024) { setError(new Error("JSON 文件不能超过 2MiB")); return; }
    setReading(true);
    const reader = new FileReader(); reader.onload = () => { if (version !== readVersion.current) return; change(String(reader.result || "")); setFileName(file.name); }; reader.onerror = () => { if (version !== readVersion.current) return; setReading(false); setError(new Error("文件读取失败，请重新选择")); }; reader.readAsText(file, "utf-8");
  };
  const runPreview = async () => {
    setBusy(true); setError(null); setData(null); setSaved(false);
    try { if (new TextEncoder().encode(text).length > 2 * 1024 * 1024) throw new Error("JSON 内容不能超过 2MiB"); const result = await preview(JSON.parse(text.replace(/^\uFEFF/, ""))); setData(result); request.current = crypto.randomUUID(); }
    catch (e) { setError(e instanceof SyntaxError ? new Error("JSON 格式错误，请检查引号、逗号和括号。") : e); } finally { setBusy(false); }
  };
  const commit = async () => {
    if (!data) return; setBusy(true); setError(null);
    try { const result = await confirm(data, request.current); setUnknown(false); setSaved(true); setData(null); onSaved(result); }
    catch (e) { const pending = e instanceof ApiError && e.outcomeUnknown; setUnknown(pending); if (!pending) setData(null); setError(e); } finally { setBusy(false); }
  };
  return <section className="question-json-import"><header><FileJson size={20} /><div><h3>{title}</h3><p className="fine">{description}</p></div></header>
    <div className="question-json-toolbar"><label className="secondary"><Upload size={15} />上传 JSON<input type="file" accept=".json,application/json" aria-label={title + "文件"} disabled={lock} onChange={e => { const f = e.target.files?.[0]; if (f) readFile(f); e.target.value = ""; }} /></label><small>{fileName || "也可以粘贴 JSON 内容"}</small></div>
    <label>JSON 内容<textarea aria-label={title + "内容"} rows={5} value={text} disabled={lock} onChange={e => change(e.target.value)} spellCheck={false} /></label>
    <button className="secondary" disabled={lock || !text.trim()} onClick={() => void runPreview()}>{busy ? "正在检查…" : "预览并检查格式"}</button>
    {reading && <p role="status">正在读取 JSON 文件…</p>}
    {!!error && <ErrorBox error={error} />}
    {data && <div className="question-json-preview" aria-label="JSON 导入预览">{renderPreview(data)}<p className="fine">核对以上内容后确认保存。原有题目或测试用例不会被覆盖。</p><button className="primary" disabled={disabled || busy} onClick={() => void commit()}>{unknown ? "核对原导入请求（不重复追加）" : "确认导入并保存"}</button></div>}
    {unknown && <p className="notice" role="status">写入结果待确认。当前预览和原请求标识已保留；请核对原请求，不要更换文件重新导入。</p>}
    {saved && <p className="notice" role="status">导入已保存；请继续核对草稿，尚未自动发布。</p>}
  </section>;
}
