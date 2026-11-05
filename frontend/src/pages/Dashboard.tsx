import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Code2 } from "lucide-react";
import { api, statusLabel } from "../api";
import { Badge, Empty, ErrorBox, Loading, More, PageTitle, Panel } from "../components";
import type { Health, Problem, Submission, User } from "../types";
import LearningCourses from "./courses/LearningCourseCard";

export default function Dashboard({ user }: { user: User }) {
  const submissions = useQuery({ queryKey: ["submissions"], queryFn: () => api<Submission[]>("/submissions") });
  const problems = useQuery({ queryKey: ["problems"], queryFn: () => api<Problem[]>("/problems") });
  const health = useQuery({ queryKey: ["health"], queryFn: () => api<Health>("/health") });
  if (submissions.isLoading || problems.isLoading) return <Loading />;
  const submissionsList = submissions.data ?? [];
  const problemList = problems.data ?? [];
  return (
    <>
      <PageTitle
        eyebrow="我的学习"
        title={`${user.display_name}，继续学习吧`}
        description="选择课程继续阅读，也可以直接进入编程练习。"
      />
      <LearningCourses compact />
      <Panel title="最近提交" action={<More to="/practice">全部题目</More>}>
        {submissions.error ? (
          <ErrorBox error={submissions.error} />
        ) : submissionsList.length ? (
          <div className="recent-list">
            {submissionsList.slice(0, 4).map((s) => (
              <Link key={s.id} to={`/practice/${s.problem_id}?submission=${s.id}`}>
                <span className={`result-dot ${s.status === "accepted" ? "success" : "pending"}`} />
                <div>
                  <h3>{problemList.find((p) => p.id === s.problem_id)?.title || "练习记录"}</h3>
                  <small>{new Date(s.created_at).toLocaleString("zh-CN")}</small>
                </div>
                <Badge tone={s.status === "accepted" ? "mint" : "neutral"}>
                  {statusLabel[s.status]}
                </Badge>
              </Link>
            ))}
          </div>
        ) : (
          <Empty>
            <Code2 size={30} />
            <h3>还没有提交记录</h3>
            <p>完成第一道练习，开始积累学习记录。</p>
            <More to="/practice">去做第一题</More>
          </Empty>
        )}
      </Panel>
      {health.data && !health.data.judge_configured && (
        <div className="notice">
          在线评测暂未配置：可以阅读和写代码，提交时会明确提示。
        </div>
      )}
    </>
  );
}
