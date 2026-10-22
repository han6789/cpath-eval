import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpen,
  CheckCheck,
  Code2,
  Compass,
  Network,
  Sparkles,
  Target,
} from "lucide-react";
import { api, statusLabel } from "../api";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  More,
  PageTitle,
  Panel,
} from "../components";
import type {
  Health,
  LearningPath,
  Problem,
  State,
  Submission,
  User,
} from "../types";
export default function Dashboard({ user }: { user: User }) {
  const states = useQuery({
    queryKey: ["states"],
    queryFn: () => api<State[]>("/learning/states"),
  });
  const submissions = useQuery({
    queryKey: ["submissions"],
    queryFn: () => api<Submission[]>("/submissions"),
  });
  const path = useQuery({
    queryKey: ["path"],
    queryFn: () => api<LearningPath | null>("/learning/path"),
  });
  const problems = useQuery({
    queryKey: ["problems"],
    queryFn: () => api<Problem[]>("/problems"),
  });
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => api<Health>("/health"),
  });
  if (
    states.isLoading ||
    submissions.isLoading ||
    path.isLoading ||
    problems.isLoading
  )
    return <Loading />;
  const error =
    states.error || submissions.error || path.error || problems.error;
  if (error) return <ErrorBox error={error} />;
  const observed = states.data!.filter((s) => s.observations > 0),
    accepted = submissions.data!.filter((s) => s.status === "accepted").length;
  const chapters = Array.from(new Set(states.data!.map((s) => s.chapter))).map(
    (name) => {
      const list = observed.filter((s) => s.chapter === name);
      return {
        name,
        value: list.length
          ? Math.round(
              (100 * list.reduce((a, s) => a + s.mastery, 0)) / list.length,
            )
          : null,
      };
    },
  );
  const recommended =
    path.data?.items
      .filter((i) => i.task_type === "exercise" || i.task_type === "diagnostic")
      .slice(0, 3) || [];
  return (
    <>
      <PageTitle
        eyebrow="YOUR LEARNING, CONNECTED"
        title={`${user.display_name}，开始今天的探索`}
        description="每一次尝试，都在连接知识与实践。"
        action={<span className="date-chip">C 语言 · 学习空间</span>}
      />
      <section className="welcome-banner">
        <div>
          <Badge tone="mint">
            <Sparkles size={13} /> 自适应学习
          </Badge>
          <h2>
            从理解一个知识点，
            <br />
            到独立解决一个问题。
          </h2>
          <p>
            沿着知识间的联系，循序渐进地练习。系统会根据你的提交证据调整后续路径。
          </p>
          <Link
            className="primary"
            to={
              recommended[0] ? `/practice/${recommended[0].target_id}` : "/path"
            }
          >
            继续我的学习
            <ArrowRight size={16} />
          </Link>
        </div>
        <div className="banner-graph">
          <span className="bg-node n1">数据类型</span>
          <span className="bg-node n2">流程控制</span>
          <span className="bg-node n3">数组</span>
          <span className="bg-node n4">函数</span>
          <span className="bg-node n5">指针</span>
          <Network size={135} strokeWidth={0.65} />
          <span className="graph-caption">每一个知识点，都有下一步</span>
        </div>
      </section>
      <div className="stats-grid">
        {[
          [
            BookOpen,
            "已观测知识点",
            `${observed.length}`,
            `课程共 ${states.data!.length} 个知识点`,
          ],
          [
            Target,
            "证据掌握度",
            observed.length
              ? `${Math.round((observed.reduce((a, s) => a + s.mastery, 0) / observed.length) * 100)}%`
              : "待观测",
            "仅统计有有效提交的知识点",
          ],
          [
            Code2,
            "近期提交",
            String(submissions.data!.length),
            "最近 50 次提交",
          ],
          [CheckCheck, "全部通过", String(accepted), "最近提交的功能测试结果"],
        ].map(([Icon, label, value, note]) => {
          const I = Icon as typeof BookOpen;
          return (
            <div className="stat-card" key={String(label)}>
              <div>
                <span>{String(label)}</span>
                <I size={19} />
              </div>
              <strong>{String(value)}</strong>
              <small>{String(note)}</small>
            </div>
          );
        })}
      </div>
      <div className="dashboard-grid">
        <Panel title="知识掌握概览" action={<More to="/graph">探索图谱</More>}>
          <div className="legend">
            <i className="dot teal" />
            有提交证据
            <i className="dot gray" />
            未观测
          </div>
          <div className="chapter-bars">
            {chapters.map((c) => (
              <div key={c.name}>
                <span>{c.name}</span>
                <div className="progress-track">
                  <i style={{ width: `${c.value ?? 0}%` }} />
                </div>
                <small>{c.value === null ? "未观测" : `${c.value}%`}</small>
              </div>
            ))}
          </div>
          <p className="fine">
            未观测不等于未掌握；掌握度是基于提交证据的推断。
          </p>
        </Panel>
        <Panel title="我的下一步" action={<More to="/path">完整路径</More>}>
          <div className="path-preview">
            {path.data?.items.length ? (
              path.data.items.slice(0, 4).map((item, i) => (
                <Link
                  key={item.id}
                  to={
                    item.task_type === "exercise" ||
                    item.task_type === "diagnostic"
                      ? `/practice/${item.target_id}`
                      : item.task_type === "project"
                        ? `/projects/${item.target_id}`
                        : `/graph?center=${item.target_id}`
                  }
                >
                  <span className="step-number">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <div>
                    <Badge>
                      {item.task_type === "knowledge"
                        ? "知识复习"
                        : item.task_type === "diagnostic"
                          ? "诊断任务"
                          : item.task_type === "exercise"
                            ? "专项练习"
                            : "综合项目"}
                    </Badge>
                    <h3>{item.title}</h3>
                    <p>{item.reason}</p>
                  </div>
                  <ArrowRight size={16} />
                </Link>
              ))
            ) : (
              <Empty>
                <Compass size={32} />
                <h3>建立你的第一条学习路径</h3>
                <p>选择学习目标，系统会先安排必要的基础知识。</p>
                <Link className="primary" to="/path">
                  生成学习路径
                  <ArrowRight size={15} />
                </Link>
              </Empty>
            )}
          </div>
          <div className="small-note">
            <Sparkles size={18} />
            <span>
              推荐理由可追溯
              <br />
              <small>由先修关系、目标和实际评测证据共同决定</small>
            </span>
          </div>
        </Panel>
        <Panel title="推荐练习" action={<More to="/practice">全部题目</More>}>
          <div className="practice-cards">
            {(recommended.length
              ? recommended.map((i) =>
                  problems.data!.find((p) => p.id === i.target_id)!,
                )
              : problems.data!.slice(0, 3)
            )
              .filter(Boolean)
              .map((p, i) => (
                <Link to={`/practice/${p.id}`} key={p.id}>
                  <span className="problem-index">0{i + 1}</span>
                  <div>
                    <h3>{p.title}</h3>
                    <p>{p.description}</p>
                    <Badge tone="mint">难度 {p.difficulty}/5</Badge>
                  </div>
                  <ArrowRight size={17} />
                </Link>
              ))}
          </div>
        </Panel>
        <Panel title="最近提交" action={<More to="/report">学习报告</More>}>
          {submissions.data!.length ? (
            <div className="recent-list">
              {submissions.data!.slice(0, 5).map((s) => (
                <Link
                  key={s.id}
                  to={`/practice/${s.problem_id}?submission=${s.id}`}
                >
                  <span
                    className={`result-dot ${s.status === "accepted" ? "success" : "pending"}`}
                  />
                  <div>
                    <h3>
                      {problems.data!.find((p) => p.id === s.problem_id)
                        ?.title || s.problem_id}
                    </h3>
                    <small>
                      {new Date(s.created_at).toLocaleString("zh-CN")}
                    </small>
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
              <p>完成第一道练习，开始积累你的学习证据。</p>
              <More to="/practice">去做第一题</More>
            </Empty>
          )}
        </Panel>
      </div>
      {health.data && !health.data.judge_configured && (
        <div className="notice">
          Judge0 尚未配置。你可以浏览资源和编写代码；评测将明确提示服务未配置。
        </div>
      )}
    </>
  );
}
