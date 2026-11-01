import { NavLink, useLocation } from "react-router-dom";
import {
  BookOpen,
  ChartNoAxesCombined,
  Code2,
  GraduationCap,
  Layers,
  LayoutDashboard,
  MessagesSquare,
  Network,
} from "lucide-react";
import { WorkspaceShell } from "./WorkspaceShell";
import type { LayoutProps } from "./WorkspaceShell";
import { teacherHref, teacherWorkspace } from "./navigation";

const links = [
  ["home", "教学首页", LayoutDashboard],
  ["courses", "我的课程", GraduationCap],
  ["materials", "教学资料", BookOpen],
  ["curriculum", "AI课程规划", MessagesSquare],
  ["graph", "知识图谱", Network],
  ["problems", "题目管理", Code2],
  ["overview", "班级学情", ChartNoAxesCombined],
] as const;
export default function TeacherLayout(props: LayoutProps) {
  const location = useLocation(),
    active = teacherWorkspace(location.pathname);
  return (
    <WorkspaceShell
      {...props}
      kind="teacher"
      navigation={(scope) => (
        <>
          {links.map(([id, label, Icon]) => (
            <NavLink
              key={id}
              to={teacherHref(id, scope)}
              className={() =>
                location.pathname !== "/settings" && active === id
                  ? "active"
                  : ""
              }
            >
              <Icon size={19} />
              {label}
            </NavLink>
          ))}
          <details className="nav-extras">
            <summary>其他教学工具</summary>
            <NavLink to={teacherHref("projects", scope)}>
              <Layers size={18} />
              实践项目管理
            </NavLink>
            <NavLink to={teacherHref("reviews", scope)}>
              <GraduationCap size={18} />
              项目审核
            </NavLink>
            <NavLink to={teacherHref("legacy-graph", scope)}>
              <Network size={18} />
              旧知识库维护
            </NavLink>
          </details>
        </>
      )}
    />
  );
}
