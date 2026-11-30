import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, post } from "../api";
import { ErrorBox, PageTitle, Panel } from "../components";
import type { Health } from "../types";
import "./study-atelier.css";
export default function Settings({ onChanged }: { onChanged: () => void }) {
  const [current, setCurrent] = useState(""),
    [next, setNext] = useState("");
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => api<Health>("/health"),
  });
  const change = useMutation({
    mutationFn: () =>
      post("/auth/password", { current_password: current, new_password: next }),
    onSuccess: onChanged,
  });
  return (
    <div className="study-account">
      <PageTitle
        eyebrow="账户管理"
        title="账户与运行信息"
        description="管理账户密码，了解当前服务模式。"
      />
      <div className="two-columns">
        <Panel title="修改密码" className="account-password">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              change.mutate();
            }}
          >
            <label>
              当前密码
              <input
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                required
              />
            </label>
            <label>
              新密码（至少12位）
              <input
                type="password"
                autoComplete="new-password"
                minLength={12}
                value={next}
                onChange={(e) => setNext(e.target.value)}
                required
              />
            </label>
            <button className="primary" disabled={change.isPending}>
              保存并重新登录
            </button>
            {change.error && <ErrorBox error={change.error} />}
          </form>
        </Panel>
        <Panel title="服务模式" className="account-service">
          {health.error ? (
            <ErrorBox error={health.error} />
          ) : (
            health.data && (
              <dl className="service-list">
                <dt>业务数据库</dt>
                <dd>{health.data.database}</dd>
                <dt>图谱后端</dt>
                <dd>
                  {health.data.graph_backend === "sql"
                    ? "课程知识图谱"
                    : "Neo4j"}
                </dd>
                <dt>Judge0</dt>
                <dd>
                  {health.data.judge_configured
                    ? "已配置（连通性由实际提交验证）"
                    : "未配置"}
                </dd>
                <dt>学伴反馈</dt>
                <dd>
                  {health.data.feedback_mode === "llm"
                    ? "模型已配置（故障时明确回退规则）"
                    : "规则模式"}
                </dd>
              </dl>
            )
          )}
          <p className="fine">
            外部服务地址与密钥由管理员通过环境变量配置，浏览器不接收服务密钥。
          </p>
        </Panel>
      </div>
    </div>
  );
}
