import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { DiffEditor } from "@monaco-editor/react";
import { Link } from "react-router-dom";
import { Bot, Send, X } from "lucide-react";
import { api, post } from "../api";
import { Badge, ErrorBox } from "../components";
import CourseSources from "../CourseSources";
import TeachingAdvice from "./TeachingAdvice";
import { TUTOR_CONTEXT_VERSION } from "../types";
import type { TutorReply, TutorRequest } from "../types";

export type TutorAnalysis = {
  sequence: number;
  focus: "submission" | "self_test";
  code: string;
  submissionId?: string;
  receipt?: string;
};
type Job = {
  code: string;
  message: string;
  level: number;
  focus: "draft" | "submission" | "self_test";
  selection?: { start: number; end: number };
  submissionId?: string;
  receipt?: string;
};
type Turn = { job: Job; reply: TutorReply };

export default function WorkbenchTutor({
  problemId,
  code,
  selection,
  open,
  analysis,
  completedSubmissionId,
  onClose,
  onApply,
  onBusy,
}: {
  problemId: string;
  code: string;
  selection: { start: number; end: number } | null;
  open: boolean;
  analysis: TutorAnalysis | null;
  completedSubmissionId?: string;
  onClose: () => void;
  onApply: (original: string, proposed: string) => boolean;
  onBusy: (busy: boolean) => void;
}) {
  const [message, setMessage] = useState("");
  const [level, setLevel] = useState(1);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [applied, setApplied] = useState<number | null>(null);
  const session = useRef<string | null>(null);
  const processed = useRef<number | null>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open && window.matchMedia?.("(max-width: 1100px)").matches)
      panel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [open]);
  const send = useMutation({
    mutationFn: async (job: Job) => {
      const path = await api<{ id: string } | null>("/learning/path");
      const request: TutorRequest = {
        context_version: TUTOR_CONTEXT_VERSION,
        session_id: session.current,
        problem_id: problemId,
        message: job.message,
        hint_level: job.level,
        current_code: job.code,
        expected_path_id: path?.id ?? null,
        focus: job.focus,
        ...(job.selection ? { selection: job.selection } : {}),
        ...(job.submissionId
          ? { analysis_submission_id: job.submissionId }
          : {}),
        ...(job.receipt ? { self_test_receipt: job.receipt } : {}),
      };
      return post<TutorReply>("/chat", request);
    },
    retry: false,
    onMutate: () => onBusy(true),
    onSuccess: (reply, job) => {
      session.current = reply.session_id;
      setTurns((previous) => [...previous, { job, reply }]);
      setMessage("");
    },
    onSettled: () => onBusy(false),
  });
  useEffect(() => {
    if (!analysis || processed.current === analysis.sequence) return;
    processed.current = analysis.sequence;
    send.mutate({
      ...analysis,
      level,
      message:
        analysis.focus === "self_test"
          ? "请分析这次自定义输入的运行结果，解释错误及下一步检查方向。不要将自测当作正式通过证据。"
          : "请分析这次正式提交的公开评测反馈和对应代码，解释可能的问题及下一步检查方向。",
    });
  }, [analysis]); // Only an explicit analysis button creates a new sequence.
  const draft = (text: string, selected = false) =>
    send.mutate({
      code,
      message: text,
      level,
      focus: "draft",
      ...(selected && selection ? { selection } : {}),
    });
  return (
    <aside
      ref={panel}
      id="workbench-tutor"
      aria-label="OJ AI 学伴"
      className="panel workbench-tutor"
      hidden={!open}
    >
      <header className="flex-row">
        <strong>
          <Bot size={18} /> AI 学伴
        </strong>
        <button
          className="icon-button"
          aria-label="收起 AI 学伴"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <p className="fine">
        理解当前题目、草稿与公开评测。自测仅辅助调试，建议不会改变分数或学习路径。
      </p>
      <TeachingAdvice
        problemId={problemId}
        code={code}
        open={open}
        submissionId={completedSubmissionId}
        question={message.trim() || undefined}
        helpBusy={send.isPending}
        onHelp={(text, hint) => {
          setLevel(hint);
          send.mutate({ code, message: text, level: hint, focus: "draft" });
        }}
      />
      <label>
        提示层级
        <select
          aria-label="OJ 学伴提示层级"
          value={level}
          onChange={(e) => setLevel(Number(e.target.value))}
        >
          <option value="1">1 · 检查方向</option>
          <option value="2">2 · 知识引导</option>
          <option value="3">3 · 详细解释与可选修改方案</option>
        </select>
      </label>
      <div className="tutor-quick-actions">
        <button
          className="secondary"
          disabled={!selection || send.isPending}
          onClick={() =>
            draft("请解释当前选中代码的作用，并指出需要检查的潜在问题。", true)
          }
        >
          解释选中代码
        </button>
        <button
          className="secondary"
          disabled={send.isPending}
          onClick={() => draft("请结合当前题目和草稿，引导我检查下一步。")}
        >
          检查当前代码
        </button>
      </div>
      <div className="tutor-turns" aria-live="polite">
        {!turns.length && (
          <p className="muted">
            选中代码后点击解释，或直接提问。只有主动发送时才会调用学伴。
          </p>
        )}
        {turns.map(({ job, reply }, index) => {
          const edit = reply.evidence?.validated_output?.code_edit;
          const stale = code !== job.code;
          return (
            <article className="tutor-turn" key={index}>
              <p className="tutor-question">{job.message}</p>
              <div className="tags">
                <Badge tone={reply.mode === "llm" ? "mint" : "neutral"}>
                  {reply.mode === "llm" ? "模型辅助反馈" : "规则反馈"}
                </Badge>
                <Badge>
                  {job.focus === "self_test"
                    ? "自测版本 · 不计成绩"
                    : job.focus === "submission"
                      ? "正式提交版本"
                      : "发送时草稿"}
                </Badge>
              </div>
              {stale && (
                <p className="notice">
                  当前草稿已改变；这条分析对应发送时的代码，请重新请求以分析新版本。
                </p>
              )}
              <p className="tutor-answer">{reply.content}</p>
              {reply.warning && <p className="notice">{reply.warning}</p>}
              <CourseSources
                retrieval={reply.evidence?.course_materials}
                citations={reply.evidence?.course_citations}
              />
              {reply.evidence?.learning_suggestions?.map((suggestion, i) => (
                <Link
                  className="text-link"
                  key={i}
                  to={
                    suggestion.action === "request_replan"
                      ? "/path"
                      : suggestion.knowledge_id
                        ? `/graph?center=${encodeURIComponent(suggestion.knowledge_id)}`
                        : `/practice/${encodeURIComponent(problemId)}`
                  }
                >
                  {suggestion.title}
                </Link>
              ))}
              {edit && (
                <details open className="tutor-code-edit">
                  <summary>修改建议 · 先查看差异</summary>
                  <p>{edit.explanation}</p>
                  <DiffEditor
                    height="240px"
                    language="cpp"
                    original={job.code}
                    modified={edit.proposed_code}
                    options={{
                      readOnly: true,
                      originalEditable: false,
                      renderSideBySide: false,
                      minimap: { enabled: false },
                      automaticLayout: true,
                      scrollBeyondLastLine: false,
                    }}
                  />
                  <button
                    className="secondary"
                    disabled={stale || applied === index}
                    onClick={() => {
                      if (onApply(job.code, edit.proposed_code))
                        setApplied(index);
                    }}
                  >
                    {applied === index
                      ? "已应用为新草稿"
                      : "应用此修改为新草稿"}
                  </button>
                  <p className="fine">
                    应用后需重新自测或正式提交；旧结果不代表新草稿。
                  </p>
                </details>
              )}
            </article>
          );
        })}
        {send.isPending && (
          <p role="status">学伴正在分析发送时的代码…你可以继续编辑草稿。</p>
        )}
      </div>
      {send.error && <ErrorBox error={send.error} />}
      {send.error && send.variables && (
        <button
          className="text-link"
          disabled={send.isPending}
          onClick={() => send.mutate(send.variables!)}
        >
          重试这次分析
        </button>
      )}
      <form
        className="tutor-compose"
        onSubmit={(e) => {
          e.preventDefault();
          if (message.trim()) draft(message.trim(), !!selection);
        }}
      >
        <textarea
          aria-label="OJ 学伴消息"
          value={message}
          maxLength={4000}
          placeholder={selection ? "将同时附上当前选区…" : "针对当前代码提问…"}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button
          className="primary"
          disabled={!message.trim() || send.isPending}
        >
          <Send size={16} />
          发送给学伴
        </button>
      </form>
      <p className="fine">
        主动请求时，将当前代码与筛选后的学习上下文发送给已配置的模型服务。
      </p>
    </aside>
  );
}
