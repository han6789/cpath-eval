import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, MessagesSquare, Plus, Send, Sparkles } from "lucide-react";
import { api, post } from "../api";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
import { TUTOR_CONTEXT_VERSION } from "../types";
import type { Problem, User, TutorRequest, TutorReply } from "../types";
import CourseSources from "../CourseSources";
type Message = {
  role: string;
  content: string;
  mode: string;
  evidence?: Partial<TutorReply["evidence"]>;
};
type Session = { id: string; problem_id: string | null; created_at: string };
export default function Chat() {
  const [params] = useSearchParams(),
    client = useQueryClient(),
    [session, setSession] = useState<string | null>(null),
    [problem, setProblem] = useState(params.get("problem") || ""),
    [message, setMessage] = useState(""),
    [level, setLevel] = useState(1);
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
      const path = await api<{ id: string } | null>("/learning/path");
      const draft =
        me && problem
          ? sessionStorage.getItem(`draft-${me.id}-${problem}`)
          : null;
      const request: TutorRequest = {
        context_version: TUTOR_CONTEXT_VERSION,
        session_id: session,
        problem_id: problem || null,
        message: text,
        hint_level: level,
        expected_path_id: path?.id ?? null,
        ...(draft !== null ? { current_code: draft } : {}),
      };
      return post<TutorReply>("/chat", request);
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
  };
  return (
    <>
      <PageTitle
        eyebrow="THINK TOGETHER, LEARN INDEPENDENTLY"
        title="AI 学伴"
        description="结合课程资料、当前代码和评测证据给出分级提示，并展示可核对的课程来源。"
      />
      <div className="chat-layout">
        <Panel title="学习对话" className="chat-sidebar">
          <button className="secondary" onClick={newSession}>
            <Plus size={16} />
            新建对话
          </button>
          {sessions.error && <ErrorBox error={sessions.error} />}
          <div className="session-list">
            {sessions.data?.map((s) => (
              <button
                className={session === s.id ? "active" : ""}
                key={s.id}
                onClick={() => {
                  setSession(s.id);
                  setProblem(s.problem_id || "");
                  send.reset();
                }}
              >
                <MessagesSquare size={16} />
                <span>
                  {problems.data?.find((p) => p.id === s.problem_id)?.title ||
                    "课程学习"}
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
            <label>
              当前题目
              <select
                aria-label="学伴当前题目"
                disabled={!!session}
                value={problem}
                onChange={(e) => setProblem(e.target.value)}
              >
                <option value="">课程学习（不限定题目）</option>
                {problems.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              提示层级
              <select
                aria-label="提示层级"
                value={level}
                onChange={(e) => setLevel(Number(e.target.value))}
              >
                <option value="1">1 · 指出问题方向</option>
                <option value="2">2 · 知识与引导问题</option>
                <option value="3">3 · 详细解释</option>
              </select>
            </label>
          </div>
          {problems.error && <ErrorBox error={problems.error} />}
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
                      {m.role === "user"
                        ? "我"
                        : m.mode === "llm"
                          ? "模型辅助反馈"
                          : "规则反馈"}
                    </Badge>
                    <p>{m.content}</p>
                    {m.role === "assistant" && (
                      <CourseSources
                        retrieval={m.evidence?.course_materials}
                        citations={m.evidence?.course_citations}
                      />
                    )}
                    {m.role === "assistant" && m.evidence && (
                      <details>
                        <summary>本条提示参考的证据</summary>
                        <pre>{JSON.stringify(m.evidence, null, 2)}</pre>
                      </details>
                    )}
                  </div>
                </article>
              ))
            ) : (
              <Empty>
                <Bot size={42} />
                <h2>一起拆解问题</h2>
                <p>告诉我你的思路，或提交后询问“下一步该检查哪里”。</p>
                <div className="tags">
                  {[
                    "帮我理解这道题的思路",
                    "我应该检查哪些边界？",
                    "如何复习相关知识？",
                  ].map((text) => (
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
              <p className="muted">正在依据评测证据组织提示…</p>
            )}
          </div>
          {send.error && <ErrorBox error={send.error} />}
          {send.data?.warning && (
            <div className="notice">{send.data.warning}</div>
          )}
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
