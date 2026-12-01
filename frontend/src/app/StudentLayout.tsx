import { NavLink, useLocation } from "react-router-dom";
import {
  BookOpen,
  ChartNoAxesCombined,
  Code2,
  LayoutDashboard,
  MessagesSquare,
  Route,
  ListChecks,
} from "lucide-react";
import { WorkspaceShell } from "./WorkspaceShell";
import type { LayoutProps } from "./WorkspaceShell";
import { scopedHref } from "./navigation";

const links = [
  ["/", "学习首页", LayoutDashboard],
  ["/courses", "我的课程", BookOpen],
  ["/plan", "学习规划", Route],
  ["/tasks", "学习待办", ListChecks],
  ["/practice", "编程练习", Code2],
  ["/chat", "AI学伴", MessagesSquare],
  ["/report", "学习记录", ChartNoAxesCombined],
] as const;
export default function StudentLayout(props: LayoutProps) {
  const location = useLocation();
  return (
    <WorkspaceShell
      {...props}
      kind="student"
      navigation={(scope) => (
        <>
          {links.map(([to, label, Icon]) => (
            <NavLink
              key={to}
              to={scopedHref(to === "/plan" && scope.courseId ? `/courses/${encodeURIComponent(scope.courseId)}/plan` : to, scope)}
              end={to === "/" || to === "/courses" && location.pathname.endsWith("/plan")}
            >
              <Icon size={19} />
              {label}
            </NavLink>
          ))}
        </>
      )}
    />
  );
}
