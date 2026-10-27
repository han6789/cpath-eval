import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

// 小节学伴：I4 §7 正式小节会话（lesson_context 服务端回读验证）尚未实现。
// 本轮暂停“普通文本携带定位”的临时发送入口；保留理解检查输入，待后端合同
// 实现并验收后再接入。不新增正式 lesson_context 请求，不改动现有聊天系统。
export default function LessonTutor({
  pendingPrompt,
  onConsumed,
}: {
  pendingPrompt: { blockId: string; promptText: string; answer: string } | null;
  onConsumed: () => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!pendingPrompt) return;
    const { blockId, answer } = pendingPrompt;
    setDrafts((prev) => ({ ...prev, [blockId]: prev[blockId] || answer }));
    onConsumed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrompt]);
  return (
    <div className="lesson-tutor" id="lesson-tutor">
      <p className="notice" role="status">
        小节学伴待正式接入：需后端实现 I4 §7 lesson_context（服务端回读验证本节内容）后开放。
        当前可直接到 <Link to="/chat">AI 学伴</Link> 页面提问，或先记录你的回答。
      </p>
      {Object.entries(drafts).map(([blockId, answer]) => (
        <div key={blockId} className="lesson-check">
          <label htmlFor={`check-draft-${blockId}`}>我的回答（形成性检查，暂存本页，不计分）</label>
          <textarea
            id={`check-draft-${blockId}`}
            rows={3}
            maxLength={2000}
            value={answer}
            onChange={(e) => setDrafts((prev) => ({ ...prev, [blockId]: e.target.value }))}
          />
          <button type="button" className="secondary" disabled aria-label="请学伴反馈本条理解检查（待接入）">
            请学伴反馈（待接入）
          </button>
          <p className="fine">回答仅用于形成性对话，不会自动判分或标记掌握。</p>
        </div>
      ))}
      {Object.keys(drafts).length === 0 && (
        <p className="fine muted">在上方理解检查块中输入回答后，这里会暂存你的回答。</p>
      )}
    </div>
  );
}
