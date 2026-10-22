import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { Badge } from "../components";
import type { SelfTest } from "../types";

export function Waiting({
  title,
  since,
  children,
}: {
  title: string;
  since: number;
  children?: React.ReactNode;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [since]);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <div className="execution-wait" role="status">
      <Clock size={17} className="spin" />
      <div>
        <strong>
          {title} · 已等待 {seconds} 秒
        </strong>
        <p>{children}</p>
        {seconds >= 30 && (
          <p>
            隔离服务可能正在排队；可继续编辑草稿，结果对应发起时的代码。请勿重复提交。
          </p>
        )}
      </div>
    </div>
  );
}

export function SelfTestResult({
  result,
  stale,
}: {
  result: SelfTest;
  stale: boolean;
}) {
  return (
    <section className="self-test-result" aria-label="自测执行结果">
      <div className="flex-row">
        <h3>自测结果</h3>
        <Badge tone={result.status === "Accepted" ? "mint" : "neutral"}>
          {result.status === "Accepted" ? "执行完成（未判题）" : result.status}
        </Badge>
      </div>
      <p className="fine">
        {result.judge_mode === "judge0"
          ? "Judge0 真实执行"
          : "test_mock（非真实执行）"}{" "}
        · {result.runtime.compiler || "C"} · 执行耗时{" "}
        {result.time === null ? "—" : `${result.time}s`} · 内存{" "}
        {result.memory === null ? "—" : `${result.memory} KB`}
      </p>
      {stale && (
        <div className="notice">
          代码或自定义输入已修改；下方结果对应上次运行的版本，请重新自测。
        </div>
      )}
      <strong>stdout · 标准输出</strong>
      <pre>{result.stdout || "（空）"}</pre>
      <strong>stderr · 标准错误</strong>
      <pre>{result.stderr || "（空）"}</pre>
      {result.compile_output && (
        <>
          <strong>编译信息</strong>
          <pre className="compiler-output">{result.compile_output}</pre>
        </>
      )}
      {result.output_truncated && (
        <p className="notice">输出较长，已截断显示。</p>
      )}
      <p className="fine">{result.message}</p>
    </section>
  );
}
