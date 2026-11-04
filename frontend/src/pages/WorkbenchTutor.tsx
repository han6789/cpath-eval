import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { DiffEditor } from "@monaco-editor/react";
import { Link, useNavigate } from "react-router-dom";
import { Bot, Send, X } from "lucide-react";
import { api, post, statusLabel } from "../api";
import { Badge, ErrorBox } from "../components";
import TeachingAdvice from "./TeachingAdvice";
import TutorReplyView from "../components/tutor/TutorReplyView";
import TutorErrorNotice from "../components/tutor/TutorErrorNotice";
import { mapSendError } from "../components/tutor/displayModel";
import {
  HINT_LEVELS,
  buildTutorRequest,
  sendTutorMessage,
} from "../tutor";
import type {
  TutorReply,
  TeachingActivity,
  GuidedStep,
} from "../types";

export type TutorAnalysis = {
  sequence: number;
  focus: "submission" | "self_test";
  code: string;
  submissionId?: string;
  receipt?: string;
};
type Job = {
  action?: "start" | "answer" | "hint" | "explain";
  requestId?: string;
  activityId?: string;
  activityRevision?: number;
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
  const navigate = useNavigate();
  const [activity, setActivity] = useState<TeachingActivity | null>(null);
  const activityRef = useRef<TeachingActivity | null>(null);
  const activityDraft = useRef<string | null>(null);
  const [codeHash, setCodeHash] = useState("");
  const restore = useQuery({
    queryKey: ["guided-activity", problemId, completedSubmissionId],
    queryFn: () =>
      api<TeachingActivity | null>(
        `/teaching/activities?problem_id=${encodeURIComponent(problemId)}`,
      ),
    enabled: open,
    retry: false,
  });
  const remember = (value: TeachingActivity) => {
    if (value?.version !== "guided-activity.v1") return;
    activityRef.current = value;
    setActivity(value);
    session.current = value.session_id;
  };
  useEffect(() => {
    const value = restore.data;
    if (
      value?.version === "guided-activity.v1" &&
      (!activityRef.current ||
        (activityRef.current.id === value.id &&
          activityRef.current.revision <= value.revision))
    )
      remember(value);
  }, [restore.data]);
  useEffect(() => {
    let active = true;
    if (crypto.subtle)
      void crypto.subtle
        .digest("SHA-256", new TextEncoder().encode(code))
        .then((bytes) => {
          if (active)
            setCodeHash(
              Array.from(new Uint8Array(bytes), (b) =>
                b.toString(16).padStart(2, "0"),
              ).join(""),
            );
        });
    return () => {
      active = false;
    };
  }, [code]);
  useEffect(() => {
    if (open && window.matchMedia?.("(max-width: 1100px)").matches)
      panel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [open]);
  const send = useMutation({
    mutationFn: async (job: Job) => {
      // Preserve IDs on a network retry. A fresh deliberate action receives a fresh ID.
      job.requestId ??= crypto.randomUUID();
      const current = activityRef.current;
      const hash = crypto.subtle
        ? Array.from(
            new Uint8Array(
              await crypto.subtle.digest(
                "SHA-256",
                new TextEncoder().encode(job.code),
              ),
            ),
            (b) => b.toString(16).padStart(2, "0"),
          ).join("")
        : null;
      if (
        !job.activityId &&
        current &&
        (hash === current.code_hash || job.code === activityDraft.current)
      ) {
        job.activityId = current.id;
        job.activityRevision = current.revision;
      }
      const request = await buildTutorRequest({
        sessionId: session.current,
        problemId,
        message: job.message,
        hintLevel: job.level,
        currentCode: job.code,
        requestId: job.requestId,
        extras: {
          focus: job.focus,
          guided: true,
          teaching_action: job.activityId ? (job.action ?? "hint") : "start",
          ...(job.activityId
            ? {
                activity_id: job.activityId,
                activity_revision: job.activityRevision,
              }
            : {}),
          ...(job.selection ? { selection: job.selection } : {}),
          ...(job.submissionId
            ? { analysis_submission_id: job.submissionId }
            : {}),
          ...(job.receipt ? { self_test_receipt: job.receipt } : {}),
        },
      });
      return sendTutorMessage(request);
    },
    retry: false,
    onMutate: () => onBusy(true),
    onSuccess: (reply, job) => {
      session.current = reply.session_id;
      if (reply.evidence?.activity) {
        activityDraft.current = job.code;
        remember(reply.evidence.activity);
      }
      setTurns((previous) => [...previous, { job, reply }]);
      setMessage("");
    },
    onSettled: () => onBusy(false),
  });
  const transfer = useMutation({
    mutationFn: (problem_id: string) =>
      post<TeachingActivity>(`/teaching/activities/${activity!.id}/transfer`, {
        problem_id,
        revision: activity!.revision,
      }),
    retry: false,
    onSuccess: (value) => {
      remember(value);
      navigate(`/practice/${value.state.independent_transfer.problem_id}`);
    },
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
  const matches =
    !!activity &&
    (activity.code_hash === codeHash || activityDraft.current === code);
  const draft = (
    text: string,
    selected = false,
    action?: Job["action"],
    hint = level,
  ) =>
    send.mutate({
      code,
      message: text,
      level: hint,
      focus: "draft",
      action:
        action ?? (matches && activity?.state.question ? "answer" : "hint"),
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
      {activity && (
        <section className="tutor-turn" aria-label="持续引导式教学活动">
          <strong>引导式调试 · 第 {activity.revision} 步</strong>
          <div className="tags">
            <Badge>
              {activity.status === "resolved"
                ? "当前题理解检查与评测已完成"
                : "教学活动进行中"}
            </Badge>
            <Badge>
              理解：
              {
                {
                  not_checked: "尚未检查",
                  uncertain: "证据不足",
                  partial: "部分理解",
                  understood: "形成性检查通过",
                }[activity.state.understanding]
              }
            </Badge>
          </div>
          {activity.state.check_reason && <p>{activity.state.check_reason}</p>}
          {!matches && (
            <p className="notice">
              {activity.status === "resolved" &&
              activity.state.assessment_followups.some(
                (a) => a.code_hash === codeHash,
              )
                ? "本活动从原错误代码开始，现已关联当前版本的后续正式评测；原代码记录保留。"
                : "此活动对应旧代码版本。新代码可启动关联活动，旧记录会保留。"}
            </p>
          )}
          {activity.state.question && activity.status !== "resolved" && (
            <p className="notice">待回答：{activity.state.question}</p>
          )}
          <details className="tutor-activity-details">
            <summary>活动详情</summary>
            <p className="fine">
              已记录最高提示等级 {activity.state.max_hint_level}
              。当前题通过不代表独立迁移；理解检查不计入成绩或掌握度。
            </p>
            {activity.state.assessment_followups.map((a) => (
              <p className="fine" key={a.submission_id}>
                后续{a.role === "transfer" ? "迁移" : "正式"}评测：
                {statusLabel?.[a.status] ?? a.status} ·{" "}
                {a.assisted ? "已记录帮助" : "未记录站内帮助"}
              </p>
            ))}
            <p>
              独立迁移：
              {{
                not_checked: "尚未检查",
                pending: "已登记，等待另一道题的正式评测",
                passed: "另一题有效通过且未记录帮助",
                not_passed: "另一题尚未通过",
                assisted: "已获得帮助，不能记为独立完成",
              }[activity.state.independent_transfer.status] ?? "尚未检查"}
            </p>
            {activity.resource_gaps.map((g, i) => (
              <p className="fine" key={i}>
                {g}
              </p>
            ))}
            {!turns.length &&
              activity.steps
                .filter((s) => s.content)
                .slice(-3)
                .map((s) => (
                  <details key={s.revision}>
                    <summary>
                      恢复的第 {s.revision} 步：{s.message}
                    </summary>
                    <p className="tutor-answer">{s.content}</p>
                  </details>
                ))}
          </details>
          {activity.status === "resolved" &&
            ["not_checked", "not_passed", "assisted"].includes(
              activity.state.independent_transfer.status,
            ) &&
            activity.transfer_options.map((o) => (
              <div key={o.problem_id}>
                <button
                  className="text-link"
                  disabled={!o.ready || transfer.isPending || send.isPending}
                  onClick={() => transfer.mutate(o.problem_id)}
                >
                  独立迁移检查：{o.title}
                </button>
                {!o.ready && <p className="fine">{o.message}</p>}
              </div>
            ))}
          <button
            className="text-link"
            disabled={send.isPending}
            onClick={() => void restore.refetch()}
          >
            刷新教学活动状态
          </button>
          {transfer.error && <ErrorBox error={transfer.error} />}
        </section>
      )}
      {restore.error && <ErrorBox error={restore.error} />}
      {!turns.length && !activity && (
        <div className="tutor-hero">
          <Bot size={30} />
          <h3>有什么我能帮你的吗？</h3>
          <p className="fine">
            理解当前题目、草稿与公开评测；自测仅辅助调试。只有主动发送时才会调用模型，建议不会改变分数或学习路径。
          </p>
          <div className="tutor-suggest">
            {[
              "帮我理解这道题的思路",
              "我应该检查哪些边界？",
              "如何复习相关知识？",
            ].map((text) => (
              <button
                type="button"
                className="chip"
                key={text}
                onClick={() => setMessage(text)}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      )}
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
        <button
          className="secondary"
          disabled={send.isPending}
          onClick={() => {
            setLevel(3);
            draft(
              "请直接解释当前代码的相关问题，不必强制追问；请说明修改思路。",
              false,
              "explain",
              3,
            );
          }}
        >
          直接解释
        </button>
        {matches && activity?.status !== "resolved" && (
          <button
            className="secondary"
            disabled={send.isPending}
            onClick={() => {
              const next = Math.min(3, level + 1);
              setLevel(next);
              draft(
                "我还没理解上一条提示，请换一种讲法，用最小反例或变量跟踪帮助我。",
                false,
                "hint",
                next,
              );
            }}
          >
            没理解，换种讲法
          </button>
        )}
      </div>
      <div className="tutor-turns" aria-live="polite">
        {turns.map(({ job, reply }, index) => {
          const edit = reply.evidence?.validated_output?.code_edit;
          const stale = code !== job.code;
          return (
            <article className="tutor-turn" key={index}>
              <p className="tutor-question">{job.message}</p>
              <div className="tags">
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
              <TutorReplyView
                reply={reply}
                retryLabel="重新提问"
                onRetry={() => setMessage(job.message)}
              />
              {reply.evidence?.validated_output?.guidance && (
                <GuidanceNote
                  guidance={reply.evidence.validated_output.guidance}
                />
              )}
              {reply.evidence?.guidance_resources?.map((resource) => (
                <details key={resource.id}>
                  <summary>
                    {resource.is_demo ? "演示知识卡" : "知识卡"}：
                    {resource.title}
                  </summary>
                  <p className="tutor-answer">{resource.excerpt}</p>
                  <Link
                    className="text-link"
                    to={`/graph?center=${encodeURIComponent(resource.knowledge_id)}`}
                  >
                    查看知识与资源
                  </Link>
                </details>
              ))}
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
      <TeachingAdvice
        problemId={problemId}
        code={code}
        open={open}
        submissionId={completedSubmissionId}
        question={message.trim() || undefined}
        helpBusy={send.isPending}
        autoAssessments={
          (!analysis && !activity) || activity?.status === "resolved"
        }
        onHelp={(text, hint) => {
          setLevel(hint);
          send.mutate({ code, message: text, level: hint, focus: "draft" });
        }}
      />
      {send.error && (
        <TutorErrorNotice
          message={mapSendError(send.error).message}
          technical={mapSendError(send.error).technical}
          onRetry={send.isPending ? undefined : () => send.mutate(send.variables!)}
          retryLabel="重试这次分析"
        />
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
          placeholder={
            matches && activity?.state.question
              ? "回答上方理解检查，也可以说明哪里还不明白…"
              : selection
                ? "将同时附上当前选区…"
                : "针对当前代码提问…"
          }
          onChange={(e) => setMessage(e.target.value)}
        />
        <div className="tutor-compose-row">
          <label className="tutor-level">
            提示层级
            <select
              aria-label="OJ 学伴提示层级"
              value={level}
              onChange={(e) => setLevel(Number(e.target.value))}
            >
              {HINT_LEVELS.map((h) => (
                <option key={h.value} value={h.value}>
                  {h.label}
                </option>
              ))}
            </select>
          </label>
          <button
            className="primary tutor-send"
            disabled={!message.trim() || send.isPending}
          >
            <Send size={15} />
            {matches && activity?.state.question ? "提交理解回答" : "发送给学伴"}
          </button>
        </div>
      </form>
      <p className="fine">
        主动请求时，将当前代码与筛选后的学习上下文发送给已配置的模型服务。
      </p>
    </aside>
  );
}

function GuidanceNote({ guidance }: { guidance: GuidedStep }) {
  const labels = {
    direct_explanation: "直接解释",
    guided_question: "引导提问",
    graded_hint: "分级提示",
    targeted_review: "针对性补学",
    understanding_check: "理解检查",
  };
  return (
    <div className="fine">
      <Badge>{labels[guidance.strategy]}</Badge>
      <p>{guidance.strategy_reason}</p>
      {!!guidance.resource_ids.length && (
        <p>本条引导结合了 {guidance.resource_ids.length} 张已核验的知识卡。</p>
      )}
    </div>
  );
}
