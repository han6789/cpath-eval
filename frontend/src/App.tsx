import { lazy, useEffect, useState } from "react";
import {
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useParams,
} from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import StudentLayout from "./app/StudentLayout";
import TeacherLayout from "./app/TeacherLayout";
import {
  readCourseScope,
  teacherHref,
  teacherWorkspaces,
} from "./app/navigation";
import type { TeacherWorkspace } from "./app/navigation";
import { api, post, token } from "./api";
import { ErrorBox, Loading } from "./components";
import ErrorBoundary from "./ErrorBoundary";
import type { User } from "./types";
import Dashboard from "./pages/Dashboard";
import Login from "./pages/Login";
const Practice = lazy(() => import("./pages/Practice"));
const Graph = lazy(() => import("./pages/Graph"));
const Report = lazy(() => import("./pages/Report"));
const Chat = lazy(() => import("./pages/Chat"));
const Teacher = lazy(() => import("./pages/Teacher"));
const Settings = lazy(() => import("./pages/Settings"));
const Courses = lazy(() => import("./pages/courses/Courses"));
const CourseHome = lazy(() => import("./pages/courses/CourseHome"));
const CourseChapters = lazy(() => import("./pages/courses/CourseChapters"));
const SectionPage = lazy(() => import("./pages/courses/SectionPage"));
const LearningPlan = lazy(() => import("./features/adaptive-learning/LearningPlan"));
const TeachingTasks = lazy(() => import("./features/teaching-tasks/TeachingTasks"));

export default function App() {
  const client = useQueryClient();
  const [signedIn, setSignedIn] = useState(!!token());
  const user = useQuery({
    queryKey: ["me"],
    queryFn: () => api<User>("/auth/me"),
    enabled: signedIn,
    retry: false,
  });
  useEffect(() => {
    const expire = () => {
      setSignedIn(false);
      client.clear();
    };
    window.addEventListener("auth-expired", expire);
    return () => window.removeEventListener("auth-expired", expire);
  }, [client]);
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
  const layoutProps = { user: u, onLogout: logout };
  const settings = (
    <Settings
      onChanged={() => {
        sessionStorage.removeItem("cpatheval-token");
        setSignedIn(false);
        client.clear();
      }}
    />
  );
  return (
    <Routes>
      <Route
        element={
          u.role === "student" ? (
            <StudentLayout {...layoutProps} />
          ) : (
            <Navigate to="/teacher" replace />
          )
        }
      >
        <Route index element={<Dashboard user={u} />} />
        <Route path="courses" element={<Courses />} />
        <Route path="plan" element={<LearningPlan />} />
        <Route path="tasks" element={<TeachingTasks />} />
        <Route path="courses/:courseId" element={<CourseRouteOutlet />}>
          <Route index element={<CourseHome />} />
          <Route path="chapters" element={<CourseChapters />} />
          <Route path="plan" element={<LearningPlan />} />
          <Route path="sections/:sectionId" element={<SectionPage />} />
        </Route>
        <Route
          path="practice/:id?"
          element={<ScopedStudentPage kind="practice" />}
        />
        <Route path="graph" element={<Graph />} />
        <Route path="path" element={<Navigate to="/courses" replace />} />
        <Route path="projects/:id?" element={<Navigate to="/courses" replace />} />
        <Route path="report" element={<Report />} />
        <Route path="chat" element={<ScopedStudentPage kind="chat" />} />
      </Route>
      <Route
        path="teacher"
        element={
          u.role !== "student" ? (
            <TeacherLayout {...layoutProps} />
          ) : (
            <Navigate to="/" replace />
          )
        }
      >
        <Route index element={<TeacherEntry />} />
        <Route path="courses" element={<Teacher workspace="courses" />} />
        <Route path="courses/:courseId" element={<CourseRouteOutlet />}>
          <Route index element={<TeacherCourseEntry />} />
          <Route path=":workspace" element={<TeacherPage />} />
        </Route>
        <Route
          path="maintenance/graph"
          element={<Navigate to="/teacher/courses" replace />}
        />
        <Route path=":workspace" element={<TeacherPage />} />
      </Route>
      <Route
        element={
          u.role === "student" ? (
            <StudentLayout {...layoutProps} />
          ) : (
            <TeacherLayout {...layoutProps} />
          )
        }
      >
        <Route path="settings" element={settings} />
      </Route>
      <Route
        path="*"
        element={
          <Navigate to={u.role === "student" ? "/" : "/teacher"} replace />
        }
      />
    </Routes>
  );
}

function CourseRouteOutlet() {
  const { courseId } = useParams();
  return <Outlet key={courseId} />;
}

function TeacherEntry() {
  const location = useLocation(),
    params = new URLSearchParams(location.search);
  if (params.has("workspace"))
    return (
      <Navigate
        replace
        to={teacherHref(
          params.get("workspace")!,
          readCourseScope(location.pathname, location.search),
          params,
        )}
      />
    );
  return <Teacher workspace="home" />;
}

function TeacherCourseEntry() {
  const location = useLocation();
  return (
    <Navigate
      replace
      to={teacherHref(
        "curriculum",
        readCourseScope(location.pathname, location.search),
      )}
    />
  );
}

function TeacherPage() {
  const { workspace = "home", courseId } = useParams();
  const location = useLocation();
  const value = workspace === "analytics" ? "overview" : workspace;
  const scope = readCourseScope(location.pathname, location.search);
  const courses = useQuery({
    queryKey: ["curriculum-courses"],
    queryFn: () =>
      api<{ id: string; title: string; published_id?: string | null }[]>("/teacher/curriculum/courses"),
    enabled:
      !scope.courseId &&
      ["materials", "curriculum", "graph", "problems"].includes(value),
    retry: false,
  });
  if (!teacherWorkspaces.includes(value as TeacherWorkspace))
    return <Navigate to={teacherHref("home", scope)} replace />;
  if (
    !courseId &&
    scope.courseId &&
    ["materials", "curriculum", "graph", "problems"].includes(value)
  )
    return (
      <Navigate
        to={teacherHref(value, scope, new URLSearchParams(location.search))}
        replace
      />
    );
  if (!scope.courseId && courses.data?.length && ["materials", "curriculum", "graph", "problems"].includes(value))
    return (
      <Navigate
        to={teacherHref(value, { courseId: (courses.data.find(item => item.published_id) || courses.data[0]).id })}
        replace
      />
    );
  return (
    <Teacher
      key={scope.courseId || "all-courses"}
      workspace={value as TeacherWorkspace}
    />
  );
}

function ScopedStudentPage({ kind }: { kind: "practice" | "chat" }) {
  const location = useLocation();
  const scope = readCourseScope(location.pathname, location.search);
  // Scope changes discard the previous course's local selectors and conversations.
  return kind === "practice" ? (
    <Practice key={scope.courseId || "all-courses"} />
  ) : (
    <Chat key={scope.courseId || "free-chat"} />
  );
}
