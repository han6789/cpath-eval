import { NavLink } from "react-router-dom";
import {
  BookOpen,
  ChartNoAxesCombined,
  Code2,
  Layers,
  LayoutDashboard,
  MessagesSquare,
  Network,
  Route,
} from "lucide-react";
import { WorkspaceShell } from "./WorkspaceShell";
import type { LayoutProps } from "./WorkspaceShell";
import { scopedHref } from "./navigation";

const links = [
  ["/", "学习首页", LayoutDashboard],
  ["/courses", "我的课程", BookOpen],
  ["/practice", "编程练习", Code2],
  ["/chat", "AI学伴", MessagesSquare],
  ["/path", "学习路径", Route],
  ["/report", "学习报告", ChartNoAxesCombined],
] as const;
export default function StudentLayout(props: LayoutProps) {
  return (
    <WorkspaceShell
      {...props}
      kind="student"
      navigation={(scope) => (
        <>
          {links.map(([to, label, Icon]) => (
            <NavLink key={to} to={scopedHref(to, scope)} end={to === "/"}>
              <Icon size={19} />
              {label}
            </NavLink>
          ))}
          <details className="nav-extras">
            <summary>更多学习工具</summary>
            <NavLink to={scopedHref("/graph", scope)}>
              <Network size={18} />
              知识图谱浏览
            </NavLink>
            <NavLink to={scopedHref("/projects", scope)}>
              <Layers size={18} />
              实践项目
            </NavLink>
          </details>
        </>
      )}
    />
  );
}
