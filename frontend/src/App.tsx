import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  ChartNoAxesCombined,
  Code2,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  MessagesSquare,
  Network,
  Route as RouteIcon,
  Settings2,
  Layers,
  ArrowRight,
} from "lucide-react";
import { api, post, token } from "./api";
import { ErrorBox, Loading } from "./components";
import ErrorBoundary from "./ErrorBoundary";
import type { Health, User } from "./types";
import Dashboard from "./pages/Dashboard";
import Login from "./pages/Login";
const Practice = lazy(() => import("./pages/Practice"));
const Graph = lazy(() => import("./pages/Graph"));
const Path = lazy(() => import("./pages/Path"));
const Report = lazy(() => import("./pages/Report"));
const Chat = lazy(() => import("./pages/Chat"));
const Teacher = lazy(() => import("./pages/Teacher"));
const Projects = lazy(() => import("./pages/Projects"));
const Settings = lazy(() => import("./pages/Settings"));
const Courses = lazy(() => import("./pages/courses/Courses"));
const CourseHome = lazy(() => import("./pages/courses/CourseHome"));
const CourseChapters = lazy(() => import("./pages/courses/CourseChapters"));
const SectionPage = lazy(() => import("./pages/courses/SectionPage"));

const links = [
  ["/", "学习概览", LayoutDashboard],
  ["/courses", "课程学习", BookOpen],
  ["/practice", "编程练习", Code2],
  ["/graph", "知识图谱", Network],
  ["/path", "学习路径", RouteIcon],
  ["/projects", "实践项目", Layers],
  ["/report", "学习报告", ChartNoAxesCombined],
  ["/chat", "AI 学伴", MessagesSquare],
] as const;
export default function App() {
  const location = useLocation();
  const mobileAccount = useRef<HTMLDetailsElement>(null);
  const client = useQueryClient();
  const [signedIn, setSignedIn] = useState(!!token());
  const user = useQuery({
    queryKey: ["me"],
    queryFn: () => api<User>("/auth/me"),
    enabled: signedIn,
    retry: false,
  });
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => api<Health>("/health"),
  });
  useEffect(() => {
    const expire = () => {
      setSignedIn(false);
      client.clear();
    };
    window.addEventListener("auth-expired", expire);
    return () => window.removeEventListener("auth-expired", expire);
  }, [client]);
  useEffect(() => {
    mobileAccount.current?.removeAttribute("open");
  }, [location.pathname, location.search, location.hash]);
  if (!signedIn)
    return (
      <ErrorBoundary>
        <Login
          onLogin={(u) => {
            client.clear();
            client.setQueryData(["me"], u);
            setSignedIn(true);
          }}
        />
      </ErrorBoundary>
    );
  if (user.isLoading) return <Loading />;
  if (user.error)
    return (
      <div className="login-card">
        <ErrorBox error={user.error} />
        <button
          onClick={() => {
            sessionStorage.removeItem("cpatheval-token");
            setSignedIn(false);
          }}
        >
          返回登录
        </button>
      </div>
    );
  const u = user.data!;
  const logout = async () => {
    try {
      await post("/auth/logout");
    } finally {
      sessionStorage.removeItem("cpatheval-token");
      client.clear();
      setSignedIn(false);
    }
  };
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavLink to="/" className="brand">
          <span className="brand-icon">
            <Network size={24} />
          </span>
          <span>
            CPathEval<small>知识驱动 · 自适应学习</small>
          </span>
        </NavLink>
        <details className="mobile-account" ref={mobileAccount}>
          <summary aria-label="账户菜单">
            <span className="avatar">{u.display_name.slice(0, 1)}</span>
            <Settings2 size={16} />
          </summary>
          <div className="mobile-account-menu">
            <p>
              <strong>{u.display_name}</strong>
              <span>
                {{ student: "学生", teacher: "教师", admin: "管理员" }[u.role]}
              </span>
            </p>
            <NavLink to="/settings">
              <Settings2 size={16} />
              账户设置
            </NavLink>
            <button onClick={logout}>
              <LogOut size={16} />
              退出登录
            </button>
          </div>
        </details>
        <div className="workspace-label">学习工作台</div>
        <nav>
          {links.map(([to, label, Icon]) => (
            <NavLink key={to} to={to} end={to === "/"}>
              <Icon size={19} />
              {label}
            </NavLink>
          ))}
          {u.role !== "student" && (
            <>
              <div className="workspace-label">教学工作台</div>
              <NavLink to="/teacher">
                <GraduationCap size={19} />
                教师管理
              </NavLink>
            </>
          )}
        </nav>
        <div className="sidebar-bottom">
          <div className="course-mini">
            <BookOpen size={20} />
            <div>
              C 语言程序设计<small>课程演示资源库</small>
            </div>
          </div>
          <NavLink to="/settings" className="user-block">
            <span className="avatar">{u.display_name.slice(0, 1)}</span>
            <span>
              {u.display_name}
              <small>
                {{ student: "学生", teacher: "教师", admin: "管理员" }[u.role]}
              </small>
            </span>
            <Settings2 size={17} />
          </NavLink>
          <button className="logout" onClick={logout}>
            <LogOut size={15} />
            退出登录
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <span className="breadcrumb">
            课程空间 <span>/</span> C 语言程序设计
          </span>
          <div className="system-state">
            <span className="live-dot" />{" "}
            {health.data?.feedback_mode === "llm"
              ? "模型服务已配置"
              : "规则反馈模式"}
            <span className="separator">|</span>
            <NavLink to="/chat">
              学习有疑问？
              <ArrowRight size={14} />
            </NavLink>
          </div>
        </header>
        <main>
          {/* key 让路由切换时重置边界：上一页的渲染异常不应留在下一页 */}
          <ErrorBoundary key={location.pathname}>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="/" element={<Dashboard user={u} />} />
                <Route path="/courses" element={<Courses />} />
                <Route path="/courses/:courseId" element={<CourseHome />} />
                <Route path="/courses/:courseId/chapters" element={<CourseChapters />} />
                <Route
                  path="/courses/:courseId/sections/:sectionId"
                  element={<SectionPage />}
                />
                <Route path="/practice/:id?" element={<Practice />} />
                <Route path="/graph" element={<Graph />} />
                <Route path="/path" element={<Path />} />
                <Route path="/projects/:id?" element={<Projects />} />
                <Route path="/report" element={<Report />} />
                <Route path="/chat" element={<Chat />} />
                <Route
                  path="/teacher"
                  element={
                    u.role === "student" ? <Navigate to="/" /> : <Teacher />
                  }
                />
                <Route
                  path="/settings"
                  element={
                    <Settings
                      onChanged={() => {
                        sessionStorage.removeItem("cpatheval-token");
                        setSignedIn(false);
                        client.clear();
                      }}
                    />
                  }
                />
                <Route path="*" element={<Navigate to="/" />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </main>
        <footer>
          CPATH EVAL <span>让每一次练习，都成为可解释的进步。</span>
          <span>
            {health.data?.graph_backend === "sql"
              ? "SQL 图谱开发模式"
              : "Neo4j 图谱模式"}
          </span>
        </footer>
      </div>
    </div>
  );
}
