import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge, ErrorBox } from "../../components";
import { buildTutorRequest, sendTutorMessage } from "../../tutor";
import type { TutorReply } from "../../types";

// 小节理解检查的形成性学伴反馈：复用现有 POST /chat，不新建问答系统。
// 联调依赖（I4 §7）：后端 ChatInput.lesson_context 未实现前，本组件把块提问与学生
// 回答组合成普通消息文本发送（形成性、不计分、无小节会话绑定）；后端就绪后应改为
// 服务器回读 lesson_context 验证的正式小节会话。
type Turn = { role: "student" | "tutor"; text: string; mode?: string; warning?: string | null };

export default function LessonTutor({
  pendingPrompt,
  courseId,
  sectionId,
  contentRevision,
  onConsumed,
}: {
  pendingPrompt: { blockId: string; promptText: string; answer: string } | null;
  courseId: string;
  sectionId: string;
  contentRevision: number;
  onConsumed: () => void;
}) {
  const client = useQueryClient();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);

  const send = useMutation({
    mutationFn: async (prompt: { blockId: string; promptText: string; answer: string }) => {
      const request = await buildTutorRequest({
        sessionId,
        problemId: null,
        message: [
          `【小节理解检查 · 课程 ${courseId} · 小节 ${sectionId} · 正文修订 ${contentRevision}】`,
          `检查提问：${prompt.promptText}`,
          `我的回答：${prompt.answer}`,
          "请针对该回答给出形成性反馈与追问；不要判分，也不要声称检查已通过。",
        ].join("\n"),
        hintLevel: 1,
      });
      return sendTutorMessage(request);
    },
    onSuccess: (reply: TutorReply) => {
      setSessionId(reply.session_id);
      setTurns((prev) => [
        ...prev,
        {
          role: "tutor",
          text: reply.content,
          mode: reply.mode,
          warning: reply.warning,
        },
      ]);
    },
    onError: () => {
      // 保留输入与上下文，由界面显示错误；不自动重发收费请求。
    },
  });

  useEffect(() => {
    if (!pendingPrompt || send.isPending) return;
    const prompt = pendingPrompt;
    onConsumed();
    setTurns((prev) => [...prev, { role: "student", text: prompt.answer }]);
    send.mutate(prompt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrompt]);

  return (
    <div className="lesson-tutor" id="lesson-tutor">
      <p className="fine muted">
        复用现有 AI 学伴与课程 RAG；小节上下文服务端核验（I4 §7）联调中，当前以对话文本携带定位。
      </p>
      {turns.map((turn, i) =>
        turn.role === "student" ? (
          <p key={i} className="lesson-tutor-student">
            <Badge>我的回答</Badge> {turn.text}
          </p>
        ) : (
          <div key={i} className="lesson-tutor-reply">
            <Badge tone={turn.mode === "llm" ? "mint" : "amber"}>
              {turn.mode === "llm" ? "AI 反馈" : "规则反馈"}
            </Badge>
            <p>{turn.text}</p>
            {turn.warning && <p className="fine">注意：{turn.warning}</p>}
          </div>
        ),
      )}
      {send.isPending && <p className="picker-state" role="status">学伴反馈生成中…</p>}
      {send.error && <ErrorBox error={send.error} />}
    </div>
  );
}
