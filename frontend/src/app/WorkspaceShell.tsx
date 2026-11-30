import { Suspense, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BookOpen, LogOut, Settings2 } from "lucide-react";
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
          <span className="brand-icon" aria-hidden="true">
            <svg className="brand-mark" viewBox="0 0 32 32" fill="none">
              <path d="M23.8 8.2a10.8 10.8 0 1 0 .1 15.5M10 19.2l4.1-7 7.8 13M11.5 14h7.8M8 24.2h6.7" />
              <circle cx="22" cy="7.8" r="2.1" />
              <circle cx="9.2" cy="24.4" r="2.1" />
            </svg>
          </span>
          <span>
            CPathEval<small>课程 · 代码 · 理解</small>
          </span>
        </NavLink>
        <details className="mobile-account" ref={account} onKeyDown={event => {
          if (event.key === "Escape") {
            account.current?.removeAttribute("open");
            account.current?.querySelector("summary")?.focus();
          }
        }}>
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
        <nav aria-label={kind === "teacher" ? "教学工作区导航" : "学习空间导航"}>{navigation(currentScope)}</nav>
        <div className="sidebar-bottom">
          <div className="course-mini">
            <BookOpen size={20} />
            <div>
              {course?.title ||
                (scope.courseId ? "当前课程" : "C 语言教学与学习")}
              <small>
                {scope.courseId
                  ? kind === "teacher" ? "继续完善这门课程" : "按自己的节奏继续"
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
          <div className="breadcrumb" role="group" aria-label="当前位置">
            <NavLink to={home}>{title}</NavLink>
            <span className="breadcrumb-divider" aria-hidden="true">/</span>
            <span className="breadcrumb-current" aria-current="page">
              {practice
                ? "编程练习"
                : course?.title || (scope.courseId ? "课程空间" : kind === "teacher" ? "教学工作台" : "学习中心")}
            </span>
          </div>
          <NavLink
            className="workspace-help"
            to={
              kind === "teacher"
                ? teacherHref("curriculum", currentScope)
                : scopedHref("/chat", currentScope)
            }
          >
            {kind === "teacher" ? "编辑课程" : "AI 学伴"}
            <ArrowRight size={14} />
          </NavLink>
        </header>
        {scope.courseId && (
          <div className="workspace-coursebar">
            <label>
              <span className="workspace-course-label">当前课程</span>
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
              {scope.editionId ? "正在查看指定版本" : published.data?.number ? `当前第 ${published.data.number} 版` : "当前发布版本"}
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
          CPathEval <span>每一步，都在接近学会。</span>
          <span>C 语言课程与编程学习</span>
        </footer>
      </div>
    </div>
  );
}
