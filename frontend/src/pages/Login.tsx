import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowRight, ShieldCheck, Code2, Route, BookOpen, Eye, EyeOff } from "lucide-react";
import { post } from "../api";
import { ErrorBox } from "../components";
import type { User } from "../types";
import "./login-visual.css";
export default function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState<Error>(),
    [busy, setBusy] = useState(false),
    [showPassword, setShowPassword] = useState(false);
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
    <div className="login-page login-growth">
      <div className="login-story">
        <div className="brand login-brand">
          <span className="brand-icon" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path d="M23.8 8.2a10.8 10.8 0 1 0 .1 15.5M10 19.2l4.1-7 7.8 13M11.5 14h7.8M8 24.2h6.7" />
              <circle cx="22" cy="7.8" r="2.1" />
              <circle cx="9.2" cy="24.4" r="2.1" />
            </svg>
          </span>
          <span>CPathEval<small>课程 · 代码 · 理解</small></span>
        </div>
        <p className="eyebrow"><i /><span>好奇心，正在发芽</span></p>
        <h1>
          每一次尝试，
          <br />
          <span>都长出新可能。</span>
        </h1>
        <p>
          从一门课程出发，在代码中探索，
          <br />
          把一个个问题，变成自己的理解。
        </p>
        <img className="login-growth-art" src="/art/login-growth.svg" alt="" aria-hidden="true" />
        <div className="login-features">
          <span>
            <BookOpen />
            课程学习
          </span>
          <span>
            <Code2 />
            编程实践
          </span>
          <span>
            <Route />
            学习规划
          </span>
        </div>
      </div>
      <div className="login-form-wrap">
        <form className="login-card" onSubmit={submit} aria-busy={busy}>
          <span className="eyebrow">你的学习与教学空间</span>
          <h2>欢迎回来<span>。</span></h2>
          <p className="muted">登录 CPathEval，接着探索与创造。</p>
          <label>
            用户名
            <input
              autoComplete="username"
              placeholder="请输入用户名"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={busy}
              required
            />
          </label>
          <label htmlFor="login-password">
            密码
          </label>
          <div className="login-password-field">
            <input
              id="login-password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="请输入密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
              required
            />
            <button type="button" aria-label={showPassword ? "隐藏密码" : "显示密码"} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
          </div>
          {error && <ErrorBox error={error} />}
          <button className="primary" disabled={busy}>
            {busy ? "正在登录…" : "进入学习空间"}
            <ArrowRight size={17} />
          </button>
          <p className="fine">
            <ShieldCheck size={16} />
            请使用教师或管理员提供的账户。忘记密码时请联系管理员。
          </p>
        </form>
        <span className="login-note">
          C 语言课程与在线编程学习空间
        </span>
      </div>
    </div>
  );
}
