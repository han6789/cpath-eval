import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Plus, Send } from "lucide-react";
import { api } from "../../api";
import { Badge, ErrorBox, Loading } from "../../components";
import TutorReplyView from "../../components/tutor/TutorReplyView";
import TutorErrorNotice from "../../components/tutor/TutorErrorNotice";
import AnswerMarkdown from "../../components/tutor/AnswerMarkdown";
import { mapSendError } from "../../components/tutor/displayModel";
import { buildTutorRequest } from "../../tutor";
import { streamTutorMessage } from "../../tutorStream";
import type { LessonTutorContext, TutorReply } from "../../types";
import type { StudentLessonBlock } from "../../studentLearningTypes";
import { BLOCK_LABELS } from "../../lessonTypes";

type Message = { role: string; content: string; mode: string; evidence?: Partial<TutorReply["evidence"]> };
type BoundSession = { id: string; lesson_context: LessonTutorContext | null; created_at: string };

export default function LessonTutor({ context, blocks, pendingPrompt, onConsumed }: {
  context: Omit<LessonTutorContext, "block_id">;
  blocks: StudentLessonBlock[];
  pendingPrompt: { blockId: string; promptText: string; answer: string } | null;
  onConsumed: () => void;
}) {
  const client = useQueryClient();
  const [blockId, setBlockId] = useState(blocks.find(b => b.type === "explanation")?.id || blocks[0]?.id || "");
  const [message, setMessage] = useState(""), [session, setSession] = useState<string | null>(null);
  const [progress, setProgress] = useState("");
  const requestIdentity = useRef({ text: "", id: crypto.randomUUID() });
  const abort = useRef<AbortController | null>(null), generation = useRef(0);
  useEffect(() => () => { generation.current++; abort.current?.abort(); }, []);
  const sessions = useQuery({ queryKey: ["chat-sessions"], queryFn: () => api<BoundSession[]>("/chat/sessions") });
  const matching = sessions.data?.filter(s => s.lesson_context &&
    Object.entries({ ...context, block_id: blockId }).every(([k, v]) => s.lesson_context?.[k as keyof LessonTutorContext] === v)) || [];
  const history = useQuery({ queryKey: ["lesson-chat-history", session, context, blockId], enabled: !!session,
    retry: false, queryFn: () => api<Message[]>(`/chat/sessions/${session}`) });
  const send = useMutation({ retry: false,
    mutationFn: async () => {
      const turn = ++generation.current;
      abort.current = new AbortController();
      setProgress("正在核对本节正文与课程资料…");
      if (requestIdentity.current.text !== message.trim()) requestIdentity.current = { text: message.trim(), id: crypto.randomUUID() };
      const request = await buildTutorRequest({ sessionId: session, problemId: null, message: message.trim(), hintLevel: 3, requestId: requestIdentity.current.id,
        extras: { lesson_context: { ...context, block_id: blockId } } });
      if (turn !== generation.current) throw new Error("学习内容已切换，请重新提问。");
      const reply = await streamTutorMessage(request, { signal: abort.current.signal,
        onProgress: text => { if (turn === generation.current) setProgress(text); } });
      return { reply, turn };
    },
    onSuccess: ({ reply, turn }) => {
      if (turn !== generation.current) return;
      requestIdentity.current = { text: "", id: crypto.randomUUID() };
      setSession(reply.session_id); setMessage("");
      client.invalidateQueries({ queryKey: ["lesson-chat-history", reply.session_id] });
      client.invalidateQueries({ queryKey: ["chat-sessions"] });
    },
  });
  const reset = (id: string) => {
    requestIdentity.current = { text: "", id: crypto.randomUUID() };
    generation.current++; abort.current?.abort(); setBlockId(id); setSession(null); setMessage(""); send.reset();
  };
  useEffect(() => {
    if (!pendingPrompt) return;
    reset(pendingPrompt.blockId);
    setMessage(pendingPrompt.answer ? `关于“${pendingPrompt.promptText}”，我的回答是：${pendingPrompt.answer}`.slice(0, 4000) : pendingPrompt.promptText);
    onConsumed();
  }, [pendingPrompt]);
  return <section className="lesson-tutor" id="lesson-tutor" aria-label="本节 AI 学伴">
    <div className="workspace-heading"><h2><Bot size={21} />本节 AI 学伴</h2><button className="secondary" disabled={send.isPending} onClick={() => reset(blockId)}><Plus size={15} />新对话</button></div>
    <p className="fine">围绕当前小节提问，回答结合选中正文和有权限的课程资料。理解检查用于学习反馈，不自动计分。</p>
    <div className="lesson-chat-context"><label>当前内容块<select aria-label="学伴当前内容块" value={blockId} disabled={send.isPending} onChange={e => reset(e.target.value)}>
      {blocks.map((b, i) => <option key={b.id} value={b.id}>{i + 1} · {BLOCK_LABELS[b.type]}</option>)}</select></label>
      <label>本节对话历史<select aria-label="本节对话历史" disabled={send.isPending} value={session || ""} onChange={e => { setSession(e.target.value || null); send.reset(); }}>
        <option value="">新对话</option>{matching.map(s => <option key={s.id} value={s.id}>{new Date(s.created_at).toLocaleString("zh-CN")}</option>)}</select></label></div>
    {sessions.error && <ErrorBox error={sessions.error} />}
    {history.isLoading ? <Loading /> : history.error ? <ErrorBox error={history.error} /> :
      <div className="lesson-chat-messages">{history.data?.map((m, i) => <article className={`message ${m.role}`} key={i}>
        <div>{m.role === "user"
          ? <><Badge tone="neutral">我</Badge><AnswerMarkdown text={m.content} /></>
          : <TutorReplyView
              reply={m}
              retryLabel="重新提问"
              onRetry={i === (history.data?.length ?? 0) - 1
                ? () => {
                    const question = history.data!.slice(0, i).reverse().find((x) => x.role === "user")?.content;
                    if (question) setMessage(question);
                  }
                : undefined} />}</div>
      </article>)}</div>}
    {send.isPending && <p className="stream-progress" role="status">{progress}</p>}
    {send.error && (
      <TutorErrorNotice
        message={mapSendError(send.error).message}
        technical={mapSendError(send.error).technical}
        onRetry={send.isPending ? undefined : () => send.mutate()}
      />
    )}
    <form className="chat-compose" onSubmit={e => { e.preventDefault(); if (message.trim() && !send.isPending) send.mutate(); }}>
      <textarea aria-label="发送给本节学伴的消息" value={message} maxLength={4000} placeholder="例如：这段循环为什么会结束？" disabled={send.isPending} onChange={e => setMessage(e.target.value)} />
      <button className="primary" disabled={!message.trim() || !blockId || send.isPending}><Send size={16} />发送</button>
    </form>
    <p className="fine">回答会标注是否依据教材。切换小节会开始新对话，不会携带旧内容。</p>
  </section>;
}
