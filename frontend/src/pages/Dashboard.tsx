import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpen,
  CheckCheck,
  Code2,
  Compass,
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
  PathItem,
  Problem,
  State,
  Submission,
  User,
} from "../types";
import LearningCourses from "./courses/LearningCourseCard";

function pathItemUrl(item: PathItem) {
  return `/path#item-${encodeURIComponent(item.id)}`;
}

function taskUrl(item: PathItem) {
  if (item.task_type === "knowledge")
    return item.evidence.course_source
      ? pathItemUrl(item)
      : `/graph?center=${item.target_id}`;
  if (item.task_type === "project") return `/projects/${item.target_id}`;
  return `/practice/${item.target_id}`;
}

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
  // 各 Panel 独立降级：单个查询失败只影响对应板块，不再整页只剩一个错误框。
  const statesList = states.data ?? [];
  const submissionsList = submissions.data ?? [];
  const problemList = problems.data ?? [];
  const observed = statesList.filter((s) => s.observations > 0),
    accepted = submissionsList.filter((s) => s.status === "accepted").length;
  const chapters = Array.from(new Set(statesList.map((s) => s.chapter))).map(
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
  const items = path.data?.items ?? [];
  const upcoming = items.filter((item) => !item.completed);
  const next = upcoming[0];
  const completed = items.length - upcoming.length;
  const gapWarning = path.data?.planning?.warnings.find((warning) =>
    next?.knowledge_ids.includes(warning.knowledge_id),
  );
  const hasGap = next?.evidence.resource_gap === true;
  const isBlocked = next?.admission?.ready === false;
  const isMissingPrerequisites =
    isBlocked && Boolean(next?.admission?.missing_knowledge_ids.length);
  const nextUrl = !next
    ? "/path"
    : hasGap || isBlocked
      ? pathItemUrl(next)
      : taskUrl(next);
  const nextLabel = !path.data
    ? "建立学习路径"
    : !next
      ? "规划下一步"
      : hasGap
        ? "查看资源缺口"
        : isBlocked
          ? isMissingPrerequisites
            ? "查看先修要求"
            : "查看资源状态"
          : next.task_type === "knowledge"
            ? next.evidence.course_source
              ? "阅读课程片段"
              : "查看知识内容"
            : next.task_type === "project"
              ? "查看实践项目"
              : "开始这道练习";
  const nextTitle = !path.data
    ? "先确定一个学习目标"
    : !next
      ? items.length
        ? "这一轮任务已完成"
        : "路径还没有可执行任务"
      : hasGap
        ? `课程资源待补充：${next.title}`
        : isBlocked
          ? isMissingPrerequisites
            ? `先完成必要准备：${next.title}`
            : `课程资源暂不可用：${next.title}`
          : next.task_type === "knowledge"
            ? `接下来了解：${next.title}`
            : `接下来完成：${next.title}`;
  const nextDescription = !path.data
    ? "选择学习目标后，系统会给出有依据的阅读、练习和项目顺序。"
    : !next
      ? items.length
        ? "已完成当前路径的全部任务，可以调整目标并规划下一阶段。"
        : "当前规划只有概念或资源建议，请到路径页查看原因与可用资料。"
      : hasGap
        ? `${gapWarning?.message ?? "这一步缺少可执行的课程资源。"} ${gapWarning?.suggestion ?? "请查看路径中的建议。"}`
        : isBlocked
          ? next.admission?.message ||
            "先修条件尚未满足，请查看路径中的具体要求。"
          : next.reason;
  const recommended = upcoming
    .filter(
      (item) =>
        (item.task_type === "exercise" || item.task_type === "diagnostic") &&
        item.admission?.ready !== false,
    )
    .map((item) =>
      problemList.find((problem) => problem.id === item.target_id),
    )
    .filter((problem): problem is Problem => Boolean(problem))
    .slice(0, 3);
  return (
    <>
      <PageTitle
        eyebrow="我的学习空间"
        title={`${user.display_name}，开始今天的探索`}
        description="每一次尝试，都在连接知识与实践。"
        action={<span className="date-chip">C 语言 · 学习空间</span>}
      />
      <LearningCourses compact />
      <section className="welcome-banner">
        <div className="welcome-content">
          <Badge tone="mint">
            <Sparkles size={13} />{" "}
            {path.data ? "当前路径的下一步" : "从目标开始"}
          </Badge>
          <h2>{nextTitle}</h2>
          <p>{nextDescription}</p>
          {next && !hasGap && !isBlocked && (
            <p className="next-task-kind">
              {
                {
                  knowledge: "知识学习",
                  diagnostic: "诊断任务",
                  exercise: "专项练习",
                  project: "综合项目",
                }[next.task_type]
              }
            </p>
          )}
          <Link className="primary" to={nextUrl}>
            {nextLabel}
            <ArrowRight size={16} />
          </Link>
        </div>
        <div className="next-progress">
          <span>当前学习路径</span>
          <strong>
            {path.data ? `${completed} / ${items.length}` : "待建立"}
          </strong>
          <small>{path.data ? "项任务已完成" : "确定目标后显示进度"}</small>
          {items.length > 0 && (
            <div
              className="next-progress-track"
              role="progressbar"
              aria-label="当前学习路径完成进度"
              aria-valuenow={completed}
              aria-valuemin={0}
              aria-valuemax={items.length}
            >
              <i style={{ width: `${(completed / items.length) * 100}%` }} />
            </div>
          )}
          <Link to="/path">
            查看完整路径 <ArrowRight size={14} />
          </Link>
        </div>
      </section>
      <div className="stats-grid">
        {[
          [
            BookOpen,
            "已观测知识点",
            `${observed.length}`,
            `课程共 ${statesList.length} 个知识点`,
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
            String(submissionsList.length),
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
          {states.error ? (
            <ErrorBox error={states.error} />
          ) : (
            <>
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
            </>
          )}
        </Panel>
        <Panel title="我的下一步" action={<More to="/path">完整路径</More>}>
          {path.error ? (
            <ErrorBox error={path.error} />
          ) : (
            <div className="path-preview">
            {upcoming.length ? (
              upcoming.slice(0, 4).map((item, i) => (
                <Link
                  key={item.id}
                  to={
                    item.evidence.resource_gap === true ||
                    item.admission?.ready === false
                      ? pathItemUrl(item)
                      : taskUrl(item)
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
                    {(item.evidence.resource_gap === true ||
                      item.admission?.ready === false) && (
                      <small className="path-item-state">
                        {item.evidence.resource_gap === true
                          ? "课程资源待补充 · 查看路径建议"
                          : item.admission?.missing_knowledge_ids.length
                            ? "先修条件尚未满足 · 查看具体要求"
                            : "课程资源暂不可用 · 查看路径详情"}
                      </small>
                    )}
                  </div>
                  <ArrowRight size={16} />
                </Link>
              ))
            ) : path.data && items.length > 0 ? (
              <Empty>
                <CheckCheck size={32} />
                <h3>这一轮任务已完成</h3>
                <p>调整目标或重新规划，继续下一阶段。</p>
                <Link className="primary" to="/path">
                  查看学习路径
                  <ArrowRight size={15} />
                </Link>
              </Empty>
            ) : (
              <Empty>
                <Compass size={32} />
                <h3>
                  {path.data ? "当前没有可执行任务" : "建立你的第一条学习路径"}
                </h3>
                <p>
                  {path.data
                    ? "查看已有概念规划、资源缺口和下一步建议。"
                    : "选择学习目标，系统会先安排必要的基础知识。"}
                </p>
                <Link className="primary" to="/path">
                  {path.data ? "查看规划详情" : "生成学习路径"}
                  <ArrowRight size={15} />
                </Link>
              </Empty>
            )}
            </div>
          )}
          <div className="small-note">
            <Sparkles size={18} />
            <span>
              推荐理由可追溯
              <br />
              <small>由先修关系、目标和实际评测证据共同决定</small>
            </span>
          </div>
        </Panel>
        <Panel
          title={recommended.length ? "路径中的练习" : "练习题库"}
          action={<More to="/practice">全部题目</More>}
        >
          {problems.error ? (
            <ErrorBox error={problems.error} />
          ) : (
            <div className="practice-cards">
            {(recommended.length
              ? recommended
              : path.data
                ? []
                : problemList.slice(0, 3)
            ).map((p, i) => (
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
            {path.data && !recommended.length && (
              <Empty>
                {upcoming.length ? (
                  <Code2 size={30} />
                ) : (
                  <CheckCheck size={30} />
                )}
                <h3>
                  {upcoming.length
                    ? "当前路径暂无可直接开始的练习"
                    : items.length
                      ? "当前路径任务已完成"
                      : "当前路径还没有练习任务"}
                </h3>
                <p>
                  {upcoming.length
                    ? "可在学习路径中查看阅读任务、先修要求或资源缺口。"
                    : items.length
                      ? "调整目标并规划下一阶段的学习任务。"
                      : "查看概念规划、课程资源和下一步建议。"}
                </p>
                <More to="/path">查看学习路径</More>
              </Empty>
            )}
            </div>
          )}
        </Panel>
        <Panel title="最近提交" action={<More to="/report">学习报告</More>}>
          {submissions.error ? (
            <ErrorBox error={submissions.error} />
          ) : submissionsList.length ? (
            <div className="recent-list">
              {submissionsList.slice(0, 5).map((s) => (
                <Link
                  key={s.id}
                  to={`/practice/${s.problem_id}?submission=${s.id}`}
                >
                  <span
                    className={`result-dot ${s.status === "accepted" ? "success" : "pending"}`}
                  />
                  <div>
                    <h3>
                      {problemList.find((p) => p.id === s.problem_id)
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
