import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { DiffEditor } from "@monaco-editor/react";
import { Bot, Send, X } from "lucide-react";
import { Badge } from "../components";
import TutorReplyView from "../components/tutor/TutorReplyView";
import TutorErrorNotice from "../components/tutor/TutorErrorNotice";
import { mapSendError } from "../components/tutor/displayModel";
import { buildTutorRequest, sendTutorMessage } from "../tutor";
import type { TutorReply } from "../types";

export type TutorAnalysis = {
  sequence: number;
  focus: "submission" | "self_test";
  code: string;
  submissionId?: string;
  receipt?: string;
};
type Job = {
  problemId: string;
  requestId: string;
  code: string;
  message: string;
  focus: "draft" | "submission" | "self_test";
  selection?: { start: number; end: number };
  submissionId?: string;
  receipt?: string;
};
type Props = {
  problemId: string;
  code: string;
  selection: { start: number; end: number } | null;
  open: boolean;
  analysis: TutorAnalysis | null;
  completedSubmissionId?: string;
  onClose: () => void;
  onApply: (original: string, proposed: string) => boolean;
  onBusy: (busy: boolean) => void;
};

export default function WorkbenchTutor({ problemId, code, selection, open, analysis, onClose, onApply, onBusy }: Props) {
  const [message, setMessage] = useState("");
  const [turns, setTurns] = useState<{ job: Job; reply: TutorReply }[]>([]);
  const [applied, setApplied] = useState<string | null>(null);
  const session = useRef<string | null>(null);
  const processed = useRef<number | null>(null);
  const currentProblem = useRef(problemId);
  currentProblem.current = problemId;
  const send = useMutation({
    mutationFn: async (job: Job) => sendTutorMessage(await buildTutorRequest({
      sessionId: session.current,
      problemId: job.problemId,
      message: job.message,
      hintLevel: 3,
      currentCode: job.code,
      requestId: job.requestId,
      extras: {
        focus: job.focus,
        ...(job.selection ? { selection: job.selection } : {}),
        ...(job.submissionId ? { analysis_submission_id: job.submissionId } : {}),
        ...(job.receipt ? { self_test_receipt: job.receipt } : {}),
      },
    })),
    retry: false,
    onMutate: () => onBusy(true),
    onSuccess: (reply, job) => {
      if (job.problemId !== currentProblem.current) return;
      session.current = reply.session_id;
      setTurns(previous => [...previous, { job, reply }]);
      setMessage("");
    },
    onSettled: () => onBusy(false),
  });
  useEffect(() => {
    session.current = null;
    processed.current = null;
    setTurns([]);
    setMessage("");
    setApplied(null);
    send.reset();
  }, [problemId]);
  useEffect(() => {
    if (!analysis || processed.current === analysis.sequence) return;
    processed.current = analysis.sequence;
    send.mutate({
      ...analysis, problemId, requestId: crypto.randomUUID(),
      message: analysis.focus === "self_test"
        ? "请分析这次自定义输入的运行结果，解释错误及下一步检查方向。自测不代表正式通过。"
        : "请分析这次正式提交的公开评测反馈和对应代码，解释问题及下一步检查方向。",
    });
  }, [analysis]);
  const ask = (text: string, selected = true) => send.mutate({
    problemId, requestId: crypto.randomUUID(), code, message: text, focus: "draft",
    ...(selected && selection ? { selection } : {}),
  });
  return <aside id="workbench-tutor" className={`workbench-tutor ${open ? "open" : ""}`} hidden={!open} aria-label="AI 学伴">
    <header className="tutor-header"><h2><Bot size={20} /> AI 学伴</h2><button className="icon-button" type="button" aria-label="关闭 AI 学伴" onClick={onClose}><X size={18} /></button></header>
    {!turns.length && <div className="tutor-hero"><Bot size={30} /><h3>一起看看这道题</h3><p>可以问解题思路、解释代码，或分析自测与正式提交。只有主动提问才会调用学伴。</p></div>}
    {session.current && <Link className="text-link" to={`/chat?session=${encodeURIComponent(session.current)}`}>查看已保存的对话历史 →</Link>}
    <div className="tutor-quick-actions">
      <button className="secondary" disabled={send.isPending || !selection} onClick={() => ask("请解释当前选中代码的作用，并指出需要检查的问题。", true)}>解释选中代码</button>
      <button className="secondary" disabled={send.isPending} onClick={() => ask("请结合题目和当前草稿，解释需要检查的问题和修改思路。")}>检查当前代码</button>
    </div>
    <div className="tutor-turns" aria-live="polite">{turns.map(({ job, reply }) => {
      const edit = reply.evidence?.validated_output?.code_edit;
      const stale = code !== job.code;
      return <article className="tutor-turn" key={job.requestId}>
        <p className="tutor-question">{job.message}</p>
        <Badge>{job.focus === "self_test" ? "自测版本 · 不计成绩" : job.focus === "submission" ? "正式提交版本" : "发送时草稿"}</Badge>
        {stale && <p className="notice">当前草稿已改变；这条分析对应发送时的代码，请重新请求以分析新版本。</p>}
        <TutorReplyView reply={reply} onRetry={() => setMessage(job.message)} retryLabel="重新提问" />
        {edit && <details className="tutor-code-edit"><summary>修改建议 · 先查看差异</summary>
          <DiffEditor height="240px" language="c" original={job.code} modified={edit.proposed_code} options={{ readOnly: true, minimap: { enabled: false } }} />
          <p>{edit.explanation}</p><button className="secondary" disabled={stale || applied === job.requestId || send.isPending} onClick={() => { if (onApply(job.code, edit.proposed_code)) setApplied(job.requestId); }}>{applied === job.requestId ? "已应用" : "应用此修改为新草稿"}</button>
        </details>}
      </article>;
    })}</div>
    {send.isPending && <p role="status">正在整理回答…</p>}
    {send.error && <TutorErrorNotice {...mapSendError(send.error)} onRetry={() => { if (send.variables) send.mutate(send.variables); }} />}
    <form className="chat-compose" onSubmit={event => { event.preventDefault(); if (message.trim() && !send.isPending) ask(message.trim()); }}>
      <textarea aria-label="OJ 学伴消息" value={message} onChange={event => setMessage(event.target.value)} maxLength={4000} disabled={send.isPending} placeholder="描述你遇到的问题…" />
      <button aria-label="发送给学伴" className="primary" disabled={!message.trim() || send.isPending}><Send size={16} />发送</button>
    </form>
  </aside>;
}
