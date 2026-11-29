import { useState } from "react";
import type { FormEvent } from "react";
import { Network, ArrowRight, ShieldCheck, Code2, Route, BookOpen, Eye, EyeOff } from "lucide-react";
import { post } from "../api";
import { ErrorBox } from "../components";
import type { User } from "../types";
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
    <div className="login-page">
      <div className="login-story">
        <div className="brand">
          <span className="brand-icon">
            <Network />
          </span>
          CPathEval
        </div>
        <p className="eyebrow">LEARN · PRACTICE · GROW</p>
        <h1>
          从理解一个知识点，
          <br />
          到写好每一行代码。
        </h1>
        <p>
          课程、练习与 AI 学伴，在一个学习空间里连接。
          <br />
          找到适合自己的节奏，一步一步把知识变成能力。
        </p>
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
        <div className="login-learning-path" aria-label="学习体验">
          <span className="studio-overline">从这里，开启下一步</span>
          <div><span><BookOpen size={19} /></span><p><strong>学有方向</strong><small>跟着课程循序学习，随时接着上次的进度。</small></p></div>
          <div><span><Code2 size={19} /></span><p><strong>练有反馈</strong><small>动手写代码，在真实练习中检查理解。</small></p></div>
          <div><span><Route size={19} /></span><p><strong>回顾有节奏</strong><small>逐步闯关或螺旋巩固，选择适合自己的方式。</small></p></div>
        </div>
      </div>
      <div className="login-form-wrap">
        <form className="login-card" onSubmit={submit} aria-busy={busy}>
          <span className="eyebrow">欢迎回到学习空间</span>
          <h2>登录 CPathEval</h2>
          <p className="muted">教师与学生使用自己的账户登录</p>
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
