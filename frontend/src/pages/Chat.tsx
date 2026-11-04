import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, MessagesSquare, Plus, Send, Sparkles } from "lucide-react";
import { api } from "../api";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
import { HINT_LEVELS, buildTutorRequest, sendTutorMessage } from "../tutor";
import type { Problem, User, TutorReply } from "../types";
import TutorReplyView from "../components/tutor/TutorReplyView";
import TutorErrorNotice from "../components/tutor/TutorErrorNotice";
import AnswerMarkdown from "../components/tutor/AnswerMarkdown";
import { mapSendError } from "../components/tutor/displayModel";
import { streamTutorMessage } from "../tutorStream";
type Message = {
  role: string;
  content: string;
  mode: string;
  evidence?: Partial<TutorReply["evidence"]>;
};
type Session = { id: string; problem_id: string | null; course_id?: string | null; created_at: string; lesson_context?: unknown };
export default function Chat() {
  const [params, setParams] = useSearchParams(),
    client = useQueryClient(),
    [session, setSession] = useState<string | null>(params.get("session")),
    [problem, setProblem] = useState(params.get("problem") || ""),
    [message, setMessage] = useState((params.get("question") || "").slice(0, 4000)),
    [level, setLevel] = useState(1);
  const [course, setCourse] = useState(params.get("course") || "");
  const [streaming, setStreaming] = useState(true), [progress, setProgress] = useState("");
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const courses = useQuery({ queryKey: ["chat-courses"], queryFn: () => api<{ id: string; title: string }[]>("/courses") });
  const sessions = useQuery({
    queryKey: ["chat-sessions"],
    queryFn: () => api<Session[]>("/chat/sessions"),
  });
  const problems = useQuery({
    queryKey: ["problems"],
    queryFn: () => api<Problem[]>("/problems"),
  });
  const history = useQuery({
    queryKey: ["chat-history", session],
    queryFn: () => api<Message[]>(`/chat/sessions/${session}`),
    enabled: !!session,
  });
  const send = useMutation({
    mutationFn: async (text: string) => {
      const me = client.getQueryData<User>(["me"]);
      const draft =
        me && problem
          ? sessionStorage.getItem(`draft-${me.id}-${problem}`)
          : null;
      const request = await buildTutorRequest({
        sessionId: session,
        problemId: problem || null,
        message: text,
        hintLevel: level,
        currentCode: draft,
        ...(course ? { extras: { course_id: course } } : {}),
      });
      abort.current = new AbortController();
      return streaming ? streamTutorMessage(request, { signal: abort.current.signal, onProgress: setProgress }) : sendTutorMessage(request);
    },
    onSuccess: (r) => {
      setSession(r.session_id);
      setMessage("");
      client.invalidateQueries({ queryKey: ["chat-history", r.session_id] });
      client.invalidateQueries({ queryKey: ["chat-sessions"] });
    },
  });
  const newSession = () => {
    setSession(null);
    setMessage("");
    send.reset();
    const next = new URLSearchParams(params);
    next.delete("session");
    setParams(next, { replace: true });
  };
  return (
    <>
      <PageTitle
        eyebrow="一起思考 · 自主理解"
        title="AI 学伴"
        description="可以聊编程、学习方法或一般问题。关联题目时使用真实评测证据；检索到教材依据时展示可核对的引用。"
      />
      <div className="chat-layout">
        <Panel title="学习对话" className="chat-sidebar">
          <button className="secondary" onClick={newSession} disabled={send.isPending}>
            <Plus size={16} />
            新建对话
          </button>
          {sessions.error && <ErrorBox error={sessions.error} />}
          <div className="session-list">
            {sessions.data?.filter(s => !s.lesson_context).map((s) => (
              <button
                className={session === s.id ? "active" : ""}
                key={s.id}
                disabled={send.isPending}
                onClick={() => {
                  setSession(s.id);
                  setProblem(s.problem_id || "");
                  setCourse(s.course_id || "");
                  const next = new URLSearchParams(params);
                  next.set("session", s.id);
                  next.delete("question");
                  if (s.course_id) next.set("course", s.course_id); else next.delete("course");
                  if (s.problem_id) next.set("problem", s.problem_id); else next.delete("problem");
                  if (s.course_id !== course) next.delete("edition");
                  setParams(next, { replace: true });
                  send.reset();
                }}
              >
                <MessagesSquare size={16} />
                <span>
                  {problems.data?.find((p) => p.id === s.problem_id)?.title ||
                    (s.course_id ? courses.data?.find(c => c.id === s.course_id)?.title || "课程问答" : "自由问答")}
                  <small>
                    {new Date(s.created_at).toLocaleString("zh-CN")}
                  </small>
                </span>
              </button>
            ))}
          </div>
          <div className="small-note">
            <Sparkles size={18} />
            <p>
              未配置模型时使用规则提示，界面会明确标记。评分始终由客观评测决定。
            </p>
          </div>
        </Panel>
        <Panel className="chat-main">
          <div className="chat-options">
            <label>课程上下文<select aria-label="问答课程" value={course} disabled={!!session || send.isPending}
              onChange={e => {
                setCourse(e.target.value); setProblem("");
                const next = new URLSearchParams(params);
                for (const key of ["course", "edition", "problem", "session", "question"]) next.delete(key);
                if (e.target.value) next.set("course", e.target.value);
                setParams(next, { replace: true });
              }}><option value="">自由问答</option>
              {courses.data?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
            <label>
              当前题目
              <select
                aria-label="学伴当前题目"
                disabled={!!session || send.isPending}
                value={problem}
                onChange={(e) => setProblem(e.target.value)}
              >
                <option value="">自由问答（不限定题目）</option>
                {problems.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <label hidden={!problem}>
              提示层级
              <select
                aria-label="提示层级"
                value={level}
                disabled={send.isPending}
                onChange={(e) => setLevel(Number(e.target.value))}
              >
                {HINT_LEVELS.map((h) => (
                  <option key={h.value} value={h.value}>
                    {h.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {problems.error && <ErrorBox error={problems.error} />}
          {courses.error && <ErrorBox error={courses.error} />}
          <div className="messages">
            {history.isLoading ? (
              <Loading />
            ) : history.error ? (
              <ErrorBox error={history.error} />
            ) : history.data?.length ? (
              history.data.map((m, i) => (
                <article className={`message ${m.role}`} key={i}>
                  {m.role === "assistant" && <Bot size={21} />}
                  <div>
                    {m.role === "user" ? (
                      <>
                        <Badge tone="neutral">我</Badge>
                        <AnswerMarkdown text={m.content} />
                      </>
                    ) : (
                      <TutorReplyView
                        reply={m}
                        retryLabel="重新提问"
                        onRetry={
                          i === history.data!.length - 1
                            ? () => {
                                const question = history
                                  .data!.slice(0, i)
                                  .reverse()
                                  .find((x) => x.role === "user")?.content;
                                if (question) setMessage(question);
                              }
                            : undefined
                        }
                        after={
                          m.evidence?.submission_id ? (
                            <p className="fine">
                              参考了你的最近一次公开评测。
                              <Link to="/report" className="text-link">查看学习记录 →</Link>
                            </p>
                          ) : null
                        }
                      />
                    )}
                  </div>
                </article>
              ))
            ) : (
              <Empty>
                <Bot size={42} />
                <h2>{problem ? "一起拆解问题" : "从一个问题开始"}</h2>
                <p>{problem ? "告诉我你的思路，或提交后询问下一步该检查哪里。" : "无需先做题。可以问概念、要示例，也可以聊课程之外的问题。"}</p>
                <div className="tags">
                  {(problem ? ["帮我理解这道题的思路", "我应该检查哪些边界？", "如何复习相关知识？"] : ["用简单例子解释 while 循环", "如何安排一周的编程学习？", "推荐几种缓解学习疲劳的方法"]).map((text) => (
                    <button
                      className="secondary"
                      key={text}
                      onClick={() => setMessage(text)}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              </Empty>
            )}
            {send.isPending && (
              <p className="stream-progress" role="status">{progress || "正在检索可用资料并组织回答…"}</p>
            )}
          </div>
          {send.error && (
            <TutorErrorNotice
              message={mapSendError(send.error).message}
              technical={mapSendError(send.error).technical}
              onRetry={send.isPending ? undefined : () => send.mutate(send.variables!)}
            />
          )}
          <label className="stream-toggle"><input type="checkbox" checked={streaming} disabled={send.isPending} onChange={e => setStreaming(e.target.checked)} />实时显示回答进度</label>
          <form
            className="chat-compose"
            onSubmit={(e) => {
              e.preventDefault();
              if (message.trim()) send.mutate(message.trim());
            }}
          >
            <textarea
              aria-label="发送给学伴的消息"
              placeholder="描述你的思路或困惑…"
              value={message}
              maxLength={4000}
              disabled={send.isPending}
              onChange={(e) => setMessage(e.target.value)}
            />
            <button
              className="primary"
              disabled={!message.trim() || send.isPending}
            >
              <Send size={17} />
              发送
            </button>
          </form>
          <p className="fine">
            请勿提交私人信息。配置外部模型后，消息与筛选后的学习证据将发送到该服务。
            <Link to="/report">查看学习证据 →</Link>
          </p>
        </Panel>
      </div>
    </>
  );
}
