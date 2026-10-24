import { Link } from "react-router-dom";
import { CheckCircle2, Clock } from "lucide-react";
import { api, statusLabel } from "../api";
import { useState } from "react";
import CourseSources from "../CourseSources";
import { Badge, Empty, ErrorBox } from "../components";
import type { CourseRetrieval, Submission } from "../types";
export default function SubmissionResult({
  submission: s,
}: {
  submission: Submission;
}) {
  const [materials, setMaterials] = useState<{
    id: string;
    pending: boolean;
    data?: CourseRetrieval;
    error?: Error;
  }>();
  const currentMaterials = materials?.id === s.id ? materials : undefined;
  const publicTests = s.tests.filter((test) => !test.hidden);
  async function findMaterials() {
    const id = s.id;
    setMaterials({ id, pending: true });
    try {
      setMaterials({
        id,
        pending: false,
        data: await api<CourseRetrieval>(`/submissions/${id}/materials`),
      });
    } catch (e) {
      setMaterials({
        id,
        pending: false,
        error: e instanceof Error ? e : new Error("资料检索失败"),
      });
    }
  }
  return (
    <div className="submission-result">
      <div
        className={`result-heading ${s.status === "accepted" ? "accepted" : ""}`}
      >
        <CheckCircle2 size={27} />
        <div>
          <h2>{statusLabel[s.status] || s.status}</h2>
          <p>
            {s.judge_mode === "judge0"
              ? "Judge0 真实评测适配器"
              : "自动化测试模拟适配器（非真实执行）"}
          </p>
        </div>
        {s.score !== null && (
          <strong>
            {s.score}
            <small> / 100</small>
          </strong>
        )}
      </div>
      {s.error && <ErrorBox error={s.error} />}
      <p className="fine">
        提交编号 {s.id.slice(0, 12)} ·{" "}
        {new Date(s.created_at).toLocaleString("zh-CN")}
      </p>
      {s.feedback?.runtime?.compiler && (
        <p className="fine">实际编译器：{s.feedback.runtime.compiler}</p>
      )}
      {["queued", "judging"].includes(s.status) && (
        <Empty>
          <Clock className="spin" />
          {s.status === "queued"
            ? "提交已入队，等待评测 worker。"
            : "Judge0 正在评测，公开样例结果会逐步更新。"}
          {s.progress && (
            <p>
              公开样例已完成 {s.progress.completed}/{s.progress.total}，正式评测可能仍在继续，结果会自动刷新。
            </p>
          )}
        </Empty>
      )}
      <div className="test-results">
        <h3>公开样例结果</h3>
        <p className="fine">正式成绩由全部测试计算，其余用例不展示逐例结果。</p>
        {publicTests.map((t, i) => (
          <div className="test-case" key={t.test_case_id}>
            <header>
              <strong>样例 {i + 1}</strong>
              <Badge tone={t.passed ? "mint" : "neutral"}>{t.status}</Badge>
            </header>
            <small>
              {t.time !== null ? `${t.time}s` : "—"} ·{" "}
              {t.memory !== null ? `${t.memory} KB` : "—"}
            </small>
            {t.compile_output && (
              <pre className="compiler-output">{t.compile_output}</pre>
            )}
            {t.status !== "Processing" && (
              <details>
                <summary>公开样例执行详情</summary>
                <span>输入</span>
                <pre>{t.stdin}</pre>
                <span>期望输出</span>
                <pre>{t.expected_output}</pre>
                <span>实际输出</span>
                <pre>{t.stdout || "（空）"}</pre>
                {t.stderr && <pre>{t.stderr}</pre>}
              </details>
            )}
          </div>
        ))}
        {!publicTests.length && !["queued", "judging"].includes(s.status) && (
          <p className="fine">本次没有可展示的公开样例结果。</p>
        )}
      </div>
      {s.feedback?.message && (
        <div className="feedback-box">
          <Badge tone="mint">规则反馈</Badge>
          <p>{s.feedback.message}</p>
          <small>
            {s.feedback.mastery_updated
              ? "本次证据已更新掌握度和路径。"
              : "相同代码或已达证据上限时，不重复增加掌握度。"}
          </small>
        </div>
      )}
      {!!s.feedback?.static_signals?.length && (
        <details>
          <summary>代码静态检查信号（需人工确认）</summary>
          {s.feedback.static_signals.map((f, i) => (
            <p className="fine" key={i}>
              第 {f.line} 行：{f.message} {f.limitation}
            </p>
          ))}
        </details>
      )}
      {s.diagnostics?.length > 0 && (
        <>
          <h3>候选薄弱知识 · 有依据的推断</h3>
          {s.diagnostics.map((d) => (
            <details className="diagnostic" key={d.knowledge_id}>
              <summary>
                {d.knowledge_id} · 置信度 {Math.round(d.confidence * 100)}%
              </summary>
              <p>{d.review}</p>
              {d.evidence.map((e, i) => (
                <p key={i}>
                  {e.test_id}：{e.status}
                </p>
              ))}
              <Link
                className="text-link"
                to={`/graph?center=${d.knowledge_id}`}
              >
                查看知识与资源
              </Link>
            </details>
          ))}
        </>
      )}
      <div className="flex-row">
        {!["queued", "judging", "service_error"].includes(s.status) && (
          <button
            className="secondary"
            disabled={currentMaterials?.pending}
            onClick={() => void findMaterials()}
          >
            {currentMaterials?.pending
              ? "正在检索课程资料…"
              : "查找本题课程资料"}
          </button>
        )}
        <Link className="text-link" to="/path">
          查看更新后的路径
        </Link>
        <Link className="text-link" to={`/chat?problem=${s.problem_id}`}>
          获取分级提示
        </Link>
      </div>
      {currentMaterials?.error && <ErrorBox error={currentMaterials.error} />}
      {currentMaterials?.data && (
        <CourseSources retrieval={currentMaterials.data} />
      )}
    </div>
  );
}
