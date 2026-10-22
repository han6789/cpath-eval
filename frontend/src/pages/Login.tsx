import { useState } from "react";
import type { FormEvent } from "react";
import { Network, ArrowRight, ShieldCheck, Code2, Route } from "lucide-react";
import { post } from "../api";
import { ErrorBox } from "../components";
import type { User } from "../types";
export default function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [username, setUsername] = useState("student"),
    [password, setPassword] = useState(""),
    [error, setError] = useState<Error>(),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const data = await post<{ token: string; user: User }>("/auth/login", {
        username,
        password,
      });
      sessionStorage.setItem("cpatheval-token", data.token);
      onLogin(data.user);
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login-page">
      <div className="login-story">
        <div className="brand">
          <span className="brand-icon">
            <Network />
          </span>
          CPathEval
        </div>
        <p className="eyebrow">KNOWLEDGE → PRACTICE → GROWTH</p>
        <h1>
          看见知识的连接，
          <br />
          找到你的编程路径。
        </h1>
        <p>
          以知识图谱理解课程，以评测证据认识自己。
          <br />
          从第一行 C 代码开始，一步一步建立解决问题的能力。
        </p>
        <div className="login-features">
          <span>
            <Network />
            细粒度知识图谱
          </span>
          <span>
            <Code2 />
            客观代码评测
          </span>
          <span>
            <Route />
            自适应学习路径
          </span>
        </div>
        <div className="orbit-art">
          <i />
          <i />
          <i />
          <b>C</b>
          <span className="orb o1">函数</span>
          <span className="orb o2">指针</span>
          <span className="orb o3">算法</span>
          <span className="orb o4">数组</span>
        </div>
      </div>
      <div className="login-form-wrap">
        <form className="login-card" onSubmit={submit}>
          <span className="eyebrow">欢迎回到学习空间</span>
          <h2>登录 CPathEval</h2>
          <p className="muted">继续你的 C 语言学习之旅</p>
          <label>
            用户名
            <input
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </label>
          <label>
            密码
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {error && <ErrorBox error={error} />}
          <button className="primary" disabled={busy}>
            {busy ? "正在登录…" : "进入学习空间"}
            <ArrowRight size={17} />
          </button>
          <p className="fine">
            <ShieldCheck size={16} />
            本地演示账号：student / teacher / admin
            <br />
            密码由本地 DEMO_PASSWORD 配置，参见 README。
          </p>
        </form>
        <span className="login-note">
          Knowledge Graph-Driven Adaptive Programming Assessment
        </span>
      </div>
    </div>
  );
}
