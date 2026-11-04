import { NavLink } from "react-router-dom";
import {
  BookOpen,
  ChartNoAxesCombined,
  Code2,
  LayoutDashboard,
  MessagesSquare,
} from "lucide-react";
import { WorkspaceShell } from "./WorkspaceShell";
import type { LayoutProps } from "./WorkspaceShell";
import { scopedHref } from "./navigation";

// 学生只有五件事：回首页、看课程、做练习、问学伴、看记录。
// 学习路径与知识地图收进首页和课程内部，不再单独占导航位。
const links = [
  ["/", "学习首页", LayoutDashboard],
  ["/courses", "我的课程", BookOpen],
  ["/practice", "编程练习", Code2],
  ["/chat", "AI学伴", MessagesSquare],
  ["/report", "学习记录", ChartNoAxesCombined],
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
        </>
      )}
    />
  );
}
