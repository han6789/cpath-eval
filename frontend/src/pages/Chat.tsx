import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, MessagesSquare, Plus, Send } from "lucide-react";
import { api } from "../api";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
import { buildTutorRequest } from "../tutor";
import type { TutorReply } from "../types";
import AnswerText from "../components/AnswerText";
import TutorReplyView from "../components/tutor/TutorReplyView";
import TutorErrorNotice from "../components/tutor/TutorErrorNotice";
import { mapSendError } from "../components/tutor/displayModel";
import { streamTutorMessage } from "../tutorStream";
import "./study-atelier.css";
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
    [message, setMessage] = useState((params.get("question") || "").slice(0, 4000)),
    [course, setCourse] = useState(params.get("course") || "");
  const [progress, setProgress] = useState("");
  const lastText = useRef("");
  const requestId = useRef(crypto.randomUUID());
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const courses = useQuery({ queryKey: ["chat-courses"], queryFn: () => api<{ id: string; title: string }[]>("/courses") });
  const sessions = useQuery({
    queryKey: ["chat-sessions"],
    queryFn: () => api<Session[]>("/chat/sessions"),
  });
  const history = useQuery({
    queryKey: ["chat-history", session],
    queryFn: () => api<Message[]>(`/chat/sessions/${session}`),
    enabled: !!session,
  });
  const send = useMutation({
    mutationFn: async (text: string) => {
      if (text !== lastText.current) requestId.current = crypto.randomUUID();
      lastText.current = text;
      // 自由问答不绑定题目，也不附代码草稿：不需要提示分级，统一按“详细解释”请求。
      const request = await buildTutorRequest({
        sessionId: session,
        problemId: null,
        message: text,
        hintLevel: 3,
        requestId: requestId.current,
        ...(course ? { extras: { course_id: course } } : {}),
      });
      abort.current = new AbortController();
      return streamTutorMessage(request, { signal: abort.current.signal, onProgress: setProgress });
    },
    onSuccess: (r) => {
      requestId.current = crypto.randomUUID();
      setSession(r.session_id);
      setParams(previous => { const next = new URLSearchParams(previous); next.set("session", r.session_id); next.delete("question"); return next; }, { replace: true });
      setMessage("");
      client.invalidateQueries({ queryKey: ["chat-history", r.session_id] });
      client.invalidateQueries({ queryKey: ["chat-sessions"] });
    },
  });
  const newSession = () => {
    requestId.current = crypto.randomUUID();
    setSession(null);
    setMessage("");
    send.reset();
    const next = new URLSearchParams(params);
    next.delete("session");
    setParams(next, { replace: true });
  };
  return (
    <div className="study-notebook">
      <PageTitle
        eyebrow="学习助手"
        title="AI 学伴"
        description="问概念、要例子、聊学习方法都可以。回答优先给出结论，教材依据折叠在下方。"
      />
      <div className="chat-layout">
        <Panel title="对话" className="chat-sidebar">
          <button className="secondary" onClick={newSession} disabled={send.isPending}>
            <Plus size={16} />
            新对话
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
                  setCourse(s.course_id || "");
                  const next = new URLSearchParams(params);
                  next.set("session", s.id);
                  next.delete("question");
                  if (s.course_id) next.set("course", s.course_id); else next.delete("course");
                  // 换到另一门课程时，上一门课程的版本上下文必须丢弃。
                  if (s.course_id !== course) next.delete("edition");
                  setParams(next, { replace: true });
                  send.reset();
                }}
              >
                <MessagesSquare size={16} />
                <span>
                  {s.problem_id ? "编程问答" : s.course_id ? courses.data?.find(c => c.id === s.course_id)?.title || "课程问答" : "自由问答"}
                  <small>
                    {new Date(s.created_at).toLocaleString("zh-CN")}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </Panel>
        <Panel className="chat-main">
          <div className="chat-options">
            <label>课程
              <select aria-label="问答课程" value={course} disabled={!!session || send.isPending}
                onChange={e => {
                  setCourse(e.target.value);
                  const next = new URLSearchParams(params);
                  for (const key of ["course", "edition", "session", "question"]) next.delete(key);
                  if (e.target.value) next.set("course", e.target.value);
                  setParams(next, { replace: true });
                }}>
                <option value="">不限定课程</option>
                {courses.data?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
            </label>
            <span className="fine">选择课程后，回答会优先引用该课程教材。</span>
          </div>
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
                    <Badge tone={m.role === "assistant" ? "mint" : "neutral"}>
                      {m.role === "user" ? "我" : "AI 学伴"}
                    </Badge>
                    {m.role === "assistant" ? (
                      <TutorReplyView reply={m} />
                    ) : (
                      <AnswerText text={m.content} />
                    )}
                  </div>
                </article>
              ))
            ) : (
              <Empty>
                <div className="chat-start-art" aria-hidden="true"><svg viewBox="0 0 250 135" fill="none"><path d="M30 15h125a14 14 0 0 1 14 14v59a14 14 0 0 1-14 14H73l-29 19v-19H30a14 14 0 0 1-14-14V29a14 14 0 0 1 14-14Z" fill="#D8ECAE" /><path d="M112 42h99a13 13 0 0 1 13 13v46a13 13 0 0 1-13 13h-11v15l-23-15h-65a13 13 0 0 1-13-13V55a13 13 0 0 1 13-13Z" fill="#A9CEDC" /><path d="m56 42-14 14 14 14m28-28 14 14-14 14m66-6h36m-36 12h49m-49 12h26" stroke="#294D3B" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /><circle cx="219" cy="20" r="12" fill="#FFBE72" /></svg></div>
                <h2>从一个问题开始</h2>
                <p>不用先做题。可以问概念、要示例，也可以聊课程之外的问题。</p>
                <div className="tags">
                  {["用简单例子解释 while 循环", "数组和指针有什么区别", "怎么安排一周的编程学习"].map((text) => (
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
              <p className="stream-progress" role="status">{progress || "正在整理回答…"}</p>
            )}
          </div>
          {send.error && (
            <TutorErrorNotice
              message={mapSendError(send.error).message}
              technical={mapSendError(send.error).technical}
              onRetry={() => send.mutate(lastText.current)}
            />
          )}
          <form
            className="chat-compose"
            onSubmit={(e) => {
              e.preventDefault();
              if (message.trim() && !send.isPending) {
                requestId.current = crypto.randomUUID();
                send.mutate(message.trim());
              }
            }}
          >
            <textarea
              aria-label="发送给学伴的消息"
              placeholder="描述你的问题…"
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
            请勿提交私人信息。<Link to="/report">查看学习记录 →</Link>
          </p>
        </Panel>
      </div>
    </div>
  );
}
