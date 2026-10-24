import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../api";
import { Badge, ErrorBox } from "../components";
import CourseSources from "../CourseSources";
import type { TeachingDecision, User } from "../types";

export default function TeachingAdvice({
  problemId,
  code,
  open,
  submissionId,
  question,
  helpBusy = false,
  autoAssessments = true,
  onHelp,
}: {
  problemId: string;
  code: string;
  open: boolean;
  submissionId?: string;
  question?: string;
  helpBusy?: boolean;
  autoAssessments?: boolean;
  onHelp: (question: string, level: number) => void;
}) {
  const client = useQueryClient();
  const storageKey = `teaching-${client.getQueryData<User>(["me"])?.id ?? "session"}-${problemId}`;
  const [id, setId] = useState<string | null>(() =>
    sessionStorage.getItem(storageKey),
  );
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [intent, setIntent] = useState("adaptive");
  const triggered = useRef<string | null>(null);
  const request = useMutation({
    mutationFn: async (event?: string) => {
      const path = await api<{ id: string } | null>("/learning/path");
      const answer = await post<TeachingDecision>("/teaching/decisions", {
        problem_id: problemId,
        expected_path_id: path?.id ?? null,
        intent: event ? "adaptive" : intent,
        ...(!event && question ? { question: question.slice(0, 1000) } : {}),
        ...(event ? { submission_id: event } : { current_code: code }),
      });
      return { answer, draft: event ? null : code };
    },
    onSuccess: ({ answer, draft }) => {
      setId(answer.id);
      setSnapshot(draft);
      sessionStorage.setItem(storageKey, answer.id);
      void client.invalidateQueries({
        queryKey: ["teaching-decision", answer.id],
      });
    },
    retry: false,
  });
  // Only a completed formal-assessment event (not each poll or keystroke) triggers inference.
  useEffect(() => {
    if (
      open &&
      autoAssessments &&
      !helpBusy &&
      submissionId &&
      triggered.current !== submissionId
    ) {
      triggered.current = submissionId;
      request.mutate(submissionId);
    }
  }, [open, submissionId, autoAssessments, helpBusy]);
  const query = useQuery({
    queryKey: ["teaching-decision", id],
    queryFn: () => api<TeachingDecision>(`/teaching/decisions/${id}`),
    enabled: open && !!id,
    refetchInterval: (q) =>
      !q.state.error &&
      ["queued", "processing"].includes(q.state.data?.status ?? "queued")
        ? 1500
        : false,
    retry: false,
  });
  const retry = useMutation({
    mutationFn: () => post<TeachingDecision>(`/teaching/decisions/${id}/retry`),
    onSuccess: (answer) => {
      client.setQueryData(["teaching-decision", answer.id], answer);
      void client.invalidateQueries({
        queryKey: ["teaching-decision", answer.id],
      });
    },
    retry: false,
  });
  const decision = query.data,
    result = decision?.result,
    output = result?.output;
  const pending =
    request.isPending ||
    retry.isPending ||
    ["queued", "processing"].includes(decision?.status ?? "");
  const [hash, setHash] = useState("");
  useEffect(() => {
    let active = true;
    if (!crypto.subtle) return;
    void crypto.subtle
      .digest("SHA-256", new TextEncoder().encode(code))
      .then((bytes) => {
        if (active)
          setHash(
            Array.from(new Uint8Array(bytes), (b) =>
              b.toString(16).padStart(2, "0"),
            ).join(""),
          );
      });
    return () => {
      active = false;
    };
  }, [code]);
  const changed =
    snapshot !== null
      ? snapshot !== code
      : !!decision && !!hash && hash !== decision.code_hash;
  return (
    <section aria-label="动态教学建议" className="tutor-turn">
      <strong>下一步学习建议</strong>
      <p className="fine">
        结合当前代码、学习状态和下方输入的问题（最多1000字）生成建议。
      </p>
      <label>
        教学意图
        <select
          aria-label="教学意图"
          value={intent}
          onChange={(e) => setIntent(e.target.value)}
        >
          <option value="adaptive">根据学习情况判断</option>
          <option value="debugging">调试代码</option>
          <option value="concept">理解概念</option>
          <option value="prerequisite_review">复习先修知识</option>
        </select>
      </label>
      <button
        className="secondary"
        disabled={pending}
        onClick={() => request.mutate(undefined)}
      >
        {pending ? "教学决策生成中…" : "获取当前教学建议"}
      </button>
      {request.error && <ErrorBox error={request.error} />}
      {query.error && <ErrorBox error={query.error} />}
      {retry.error && <ErrorBox error={retry.error} />}
      {decision?.status === "fallback" && (
        <button
          className="text-link"
          disabled={pending}
          onClick={() => retry.mutate()}
        >
          重试模型决策
        </button>
      )}
      {decision?.status === "stale" && (
        <p className="notice">学习状态或课程资料已变化，请重新获取建议。</p>
      )}
      {changed && (
        <p className="notice">草稿已修改，下方建议对应旧代码版本。</p>
      )}
      {result && (
        <>
          <Badge tone={result.mode === "llm" ? "mint" : "neutral"}>
            {result.mode === "llm"
              ? "DeepSeek 教学决策"
              : "规划器回退 · 模型未成功"}
          </Badge>
          {result.message && <p>{result.message}</p>}
          {output && (
            <>
              <p className="tutor-answer">{output.rationale}</p>
              {output.status === "insufficient_evidence" && (
                <p className="fine">
                  评测证据不足，当前建议不代表已证实知识薄弱。
                </p>
              )}
              {output.difficulty && (
                <p>
                  可能的困难：{output.difficulty.statement}（模型假设置信度{" "}
                  {Math.round(output.difficulty.confidence * 100)}%）
                </p>
              )}
              <p>
                {output.help.needed
                  ? `建议帮助 · 提示等级 ${output.help.hint_level}：`
                  : "暂不需要主动提示："}
                {output.help.reason}
              </p>
              <p>下一步：{output.next_action.reason}</p>
              <p className="fine">
                {output.path_adjustment.recommended
                  ? "建议后续调整路径："
                  : "暂不建议调整路径："}
                {output.path_adjustment.reason}（仅建议，未执行）
              </p>
              {output.evidence_ids.length > 0 && (
                <details>
                  <summary>
                    使用了 {output.evidence_ids.length} 条公开评测证据
                  </summary>
                  {output.evidence_ids.map((e) => (
                    <code key={e}>
                      {e}
                      <br />
                    </code>
                  ))}
                </details>
              )}
              {output.help.needed && (
                <button
                  className="text-link"
                  disabled={changed || helpBusy}
                  onClick={() =>
                    onHelp(
                      `请按教学建议提供帮助：${output.help.reason}。下一步：${output.next_action.reason}`,
                      output.help.hint_level,
                    )
                  }
                >
                  按建议向学伴请求帮助
                </button>
              )}
            </>
          )}
          {result.next_candidate &&
            result.next_candidate.kind !== "material" && (
              <Link className="text-link" to={result.next_candidate.url}>
                {result.next_candidate.title}
                {result.next_candidate.is_demo && <Badge>演示资源</Badge>}
              </Link>
            )}
          <CourseSources
            retrieval={result.course_materials ?? undefined}
            citations={result.course_citations}
          />
          {!!result.resource_gaps.length && (
            <details>
              <summary>
                实际可用资源缺口（{result.resource_gaps.length}）
              </summary>
              {result.resource_gaps.map((g, i) => (
                <p key={i}>
                  {g.knowledge_id}：{g.message}
                </p>
              ))}
            </details>
          )}
        </>
      )}
      <p className="fine">
        仅提供教学建议；不会修改分数、掌握度或正式学习路径。
      </p>
    </section>
  );
}
