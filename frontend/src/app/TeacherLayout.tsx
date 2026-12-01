import { NavLink, useLocation } from "react-router-dom";
import {
  BookOpen,
  ChartNoAxesCombined,
  Code2,
  GraduationCap,
  LayoutDashboard,
  FilePenLine,
  Network,
  ListChecks,
} from "lucide-react";
import { WorkspaceShell } from "./WorkspaceShell";
import type { LayoutProps } from "./WorkspaceShell";
import { teacherHref, teacherWorkspace } from "./navigation";

const links = [
  ["home", "教学首页", LayoutDashboard],
  ["courses", "我的课程", GraduationCap],
  ["materials", "教学资料", BookOpen],
  ["curriculum", "课程内容", FilePenLine],
  ["graph", "知识地图", Network],
  ["problems", "题目管理", Code2],
  ["overview", "班级学情", ChartNoAxesCombined],
  ["tasks", "教学任务与班级", ListChecks],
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
        </>
      )}
    />
  );
}
