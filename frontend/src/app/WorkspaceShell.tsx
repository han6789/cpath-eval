import { Suspense, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BookOpen, LogOut, Network, Settings2 } from "lucide-react";
import { api } from "../api";
import { Loading } from "../components";
import ErrorBoundary from "../ErrorBoundary";
import type { User } from "../types";
import { readCourseScope, scopedHref, teacherHref, teacherWorkspace } from "./navigation";
import type { CourseScope } from "./navigation";
import "./workspace.css";

export type LayoutProps = { user: User; onLogout: () => Promise<void> };
export function WorkspaceShell({
  user,
  onLogout,
  kind,
  navigation,
}: LayoutProps & {
  kind: "teacher" | "student";
  navigation: (scope: CourseScope) => ReactNode;
}) {
  const location = useLocation(),
    navigate = useNavigate();
  const account = useRef<HTMLDetailsElement>(null);
  const scope = readCourseScope(location.pathname, location.search);
  const courses = useQuery({
    queryKey: ["workspace-courses", user.id],
    queryFn: ({ signal }) =>
      api<{ id: string; title: string }[]>("/courses", { signal }),
    enabled: !!scope.courseId,
    retry: false,
  });
  const published = useQuery({
    queryKey: ["workspace-publication", user.id, scope.courseId],
    queryFn: ({ signal }) =>
      api<{ edition_id: string | null; number: number | null }>(
        `/courses/${encodeURIComponent(scope.courseId!)}/structure`,
        { signal },
      ),
    enabled: !!scope.courseId && !scope.editionId,
    retry: false,
  });
  const currentScope = {
    ...scope,
    editionId: scope.editionId || published.data?.edition_id || undefined,
  };
  const course = courses.data?.find((c) => c.id === scope.courseId);
  const title = kind === "teacher" ? "教师课程工作区" : "学生学习空间";
  const practice =
    kind === "student" && location.pathname.startsWith("/practice/");
  const home =
    kind === "teacher"
      ? teacherHref("home", currentScope)
      : scopedHref("/", currentScope);
  const settings = scopedHref("/settings", currentScope);
  useEffect(() => {
    account.current?.removeAttribute("open");
  }, [location.pathname, location.search, location.hash]);
  const switchCourse = (courseId: string) => {
    if (courseId === scope.courseId) return;
    // Another course must never inherit the previous edition, section or OJ source.
    if (kind === "teacher") {
      navigate(teacherHref(teacherWorkspace(location.pathname), { courseId }));
    } else navigate(`/courses/${encodeURIComponent(courseId)}`);
  };
  return (
    <div
      className={`app-shell workspace-shell ${kind}-workspace${practice ? " practice-workspace" : ""}`}
    >
      <a className="workspace-skip" href="#workspace-main">
        跳到主要内容
      </a>
      <aside className="sidebar">
        <NavLink className="brand" to={home}>
          <span className="brand-icon">
            <Network size={24} />
          </span>
          <span>
            CPathEval<small>知识驱动 · 自适应学习</small>
          </span>
        </NavLink>
        <details className="mobile-account" ref={account}>
          <summary aria-label="账户菜单">
            <span className="avatar">{user.display_name.slice(0, 1)}</span>
            <Settings2 size={16} />
          </summary>
          <div className="mobile-account-menu">
            <p>
              <strong>{user.display_name}</strong>
              <span>{kind === "teacher" ? "教师" : "学生"}</span>
            </p>
            <NavLink to={settings}>
              <Settings2 size={16} />
              账户设置
            </NavLink>
            <button onClick={onLogout}>
              <LogOut size={16} />
              退出登录
            </button>
          </div>
        </details>
        <div className="workspace-label">{title}</div>
        <nav>{navigation(currentScope)}</nav>
        <div className="sidebar-bottom">
          <div className="course-mini">
            <BookOpen size={20} />
            <div>
              {course?.title ||
                (scope.courseId ? "当前课程" : "C 语言教学与学习")}
              <small>
                {scope.courseId
                  ? "课程上下文已保留"
                  : kind === "teacher"
                    ? "备课 · 发布 · 教学"
                    : "学习 · 实践 · 成长"}
              </small>
            </div>
          </div>
          <NavLink to={settings} className="user-block">
            <span className="avatar">{user.display_name.slice(0, 1)}</span>
            <span>
              {user.display_name}
              <small>
                {user.role === "admin"
                  ? "管理员"
                  : kind === "teacher"
                    ? "教师"
                    : "学生"}
              </small>
            </span>
            <Settings2 size={17} />
          </NavLink>
          <button className="logout" onClick={onLogout}>
            <LogOut size={15} />
            退出登录
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <NavLink to={home}>{title}</NavLink>
            <span>/</span>
            {practice
              ? "OJ 编程工作台"
              : course?.title || (scope.courseId ? "课程空间" : "课程与学习")}
          </div>
          <NavLink
            className="workspace-help"
            to={
              kind === "teacher"
                ? teacherHref("curriculum", currentScope)
                : scopedHref("/chat", currentScope)
            }
          >
            {kind === "teacher" ? "AI 课程规划" : "AI 学伴"}
            <ArrowRight size={14} />
          </NavLink>
        </header>
        {scope.courseId && (
          <div className="workspace-coursebar">
            <label>
              当前课程
              <select
                aria-label="切换工作区课程"
                value={scope.courseId}
                onChange={(e) => switchCourse(e.target.value)}
              >
                {!course && (
                  <option value={scope.courseId}>
                    {courses.error ? "课程信息暂不可用" : "正在读取课程…"}
                  </option>
                )}
                {courses.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
            <span className="workspace-edition">
              {currentScope.editionId
                ? `课程版本 · ${currentScope.editionId.slice(0, 10)}`
                : "当前发布版本"}
            </span>
            {kind === "teacher" ? (
              <NavLink to={teacherHref("courses", currentScope)}>
                我的课程
              </NavLink>
            ) : (
              <NavLink
                to={scopedHref(
                  `/courses/${encodeURIComponent(scope.courseId)}/chapters`,
                  currentScope,
                )}
              >
                本课目录 →
              </NavLink>
            )}
          </div>
        )}
        <main id="workspace-main" tabIndex={-1}>
        <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<Loading />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>
        <footer>
          CPATH EVAL <span>让每一次练习，都成为可解释的进步。</span>
          <span>智能编程教学平台</span>
        </footer>
      </div>
    </div>
  );
}
