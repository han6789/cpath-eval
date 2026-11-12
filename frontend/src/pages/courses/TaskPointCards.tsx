import type { ReactNode } from "react";
import { BookOpen, Code2, ListChecks, Lock, RefreshCw, Target } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "../../components";
import { QUESTION_KINDS } from "../../questions";
import { OBJECTIVE_RECORD_WINDOW } from "../../studentLearning";
import {
  OBJECTIVE_STATE_LABEL,
  difficultyLabel,
  objectivePracticeHref,
  objectiveProgress,
  problemStatus,
  programmingProgress,
  type CourseTaskBoard,
  type ObjectiveState,
  type ObjectiveTask,
  type SectionTasks,
} from "./taskPoints";
import type { CourseTasks } from "./useCourseTasks";

const KIND_ICON = { read: BookOpen, objective: ListChecks, code: Code2 } as const;

export function DifficultyPill({ level }: { level: number }) {
  const value = Math.min(Math.max(Math.round(level) || 1, 1), 5);
  return (
    <span className={`task-difficulty d${value}`} aria-label={`难度 ${value}/5`}>
      <span className="task-difficulty-ticks" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((tick) => (
          <i key={tick} className={tick <= value ? "on" : ""} />
        ))}
      </span>
      {difficultyLabel(value)}
    </span>
  );
}

export function TaskMeter({
  kind,
  name,
  done,
  total,
  note,
  unavailable = false,
}: {
  kind: keyof typeof KIND_ICON;
  name: string;
  done: number;
  total: number;
  note: ReactNode;
  unavailable?: boolean;
}) {
  const Icon = KIND_ICON[kind];
  const segments = !unavailable && total > 0 && total <= 20 ? total : 0;
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className={`task-meter ${kind}${unavailable ? " unknown" : ""}`}>
      <div className="task-meter-head">
        <Icon size={14} aria-hidden="true" />
        <span>{name}</span>
        <strong>
          {unavailable ? "—" : done}
          <small>/{unavailable ? "—" : total}</small>
        </strong>
      </div>
      <div className="task-meter-track" aria-hidden="true">
        {segments ? (
          Array.from({ length: segments }, (_, index) => (
            <i key={index} className={index < done ? "on" : ""} />
          ))
        ) : (
          <i className="fill" style={{ width: `${unavailable ? 0 : percent}%` }} />
        )}
      </div>
      <p className="task-meter-note">{note}</p>
    </div>
  );
}

export function TaskPointLegend() {
  return (
    <p className="task-legend">
      任务点只记录读过、做过、通过过；不合成成绩，也不代表知识点掌握度。
    </p>
  );
}

export function TaskBoardSummary({
  tasks,
  layout = "stack",
}: {
  tasks: CourseTasks;
  layout?: "stack" | "row";
}) {
  const { totals, catalogError, attemptsError } = tasks;
  const objectiveNote = catalogError
    ? "题目列表暂不可用。"
    : attemptsError
      ? "作答记录暂不可用，这里只统计题量。"
      : `${totals.objective.recorded} 题有作答记录（取最近 ${OBJECTIVE_RECORD_WINDOW} 条）。`;
  return (
    <div className={`task-board ${layout}`}>
      <TaskMeter
        kind="read"
        name="阅读任务点"
        done={totals.reading.read}
        total={totals.reading.total}
        note={`${totals.reading.blocksDone}/${totals.reading.blocksTotal} 个正文块已确认阅读。`}
      />
      <TaskMeter
        kind="objective"
        name="客观题答对"
        done={totals.objective.correct}
        total={totals.objective.total}
        note={objectiveNote}
        unavailable={!!catalogError || tasks.loading}
      />
      <TaskMeter
        kind="code"
        name="编程题通过"
        done={totals.programming.accepted}
        total={totals.programming.total}
        note={
          catalogError
            ? "题库暂不可用。"
            : `${totals.programming.attempted} 题有评测记录，${totals.programming.accepted} 题全部测试通过。`
        }
        unavailable={!!catalogError || tasks.loading}
      />
      {(catalogError || attemptsError) && (
        <p className="task-board-warning" role="status">
          {catalogError ? "课程题目读取失败，题量可能不完整。" : "客观题作答记录读取失败。"}
          <button type="button" className="text-link" onClick={tasks.retry}>
            <RefreshCw size={12} aria-hidden="true" /> 重新读取
          </button>
        </p>
      )}
      {(tasks.questionsTruncated || tasks.problemsTruncated) && (
        <p className="task-board-warning" role="status">
          题目较多，任务点只统计前 100 条；完整列表请在练习页查看。
        </p>
      )}
      <TaskPointLegend />
    </div>
  );
}

export function TaskChips({
  tasks,
  catalogUnknown = false,
  readingUnknown = false,
}: {
  tasks: SectionTasks;
  catalogUnknown?: boolean;
  readingUnknown?: boolean;
}) {
  const objective = objectiveProgress(tasks.objective);
  const programming = programmingProgress(tasks.programming);
  const objectiveDone = objective.total > 0 && objective.correct === objective.total;
  const codeDone = programming.total > 0 && programming.accepted === programming.total;
  const readingClass = readingUnknown ? "unavailable" : tasks.reading.state;
  return (
    <div className="task-chips">
      <span className={`task-chip read ${readingClass}`}>
        <BookOpen size={12} aria-hidden="true" />
        {readingUnknown || tasks.reading.state === "unavailable"
          ? "阅读 —"
          : `阅读 ${tasks.reading.done}/${tasks.reading.total}`}
      </span>
      <span className={`task-chip objective${objectiveDone ? " done" : ""}`}>
        <ListChecks size={12} aria-hidden="true" />
        客观题 {catalogUnknown ? "—" : objective.total}
        {!catalogUnknown && objective.correct > 0 && <em>· {objective.correct} 答对</em>}
      </span>
      <span className={`task-chip code${codeDone ? " done" : ""}`}>
        <Code2 size={12} aria-hidden="true" />
        编程题 {catalogUnknown ? "—" : programming.total}
        {!catalogUnknown && programming.accepted > 0 && <em>· {programming.accepted} 通过</em>}
      </span>
    </div>
  );
}

export function SectionTaskBar({
  reading,
  readingUnknown = false,
  objective,
  programming,
  catalogUnknown,
  onJumpReading,
  onJumpPractice,
}: {
  reading: { done: number; total: number; state: string };
  readingUnknown?: boolean;
  objective: { total: number; correct: number };
  programming: { total: number; accepted: number };
  catalogUnknown: boolean;
  onJumpReading: () => void;
  onJumpPractice: () => void;
}) {
  return (
    <nav className="task-bar" aria-label="本节任务点">
      <span className="task-bar-label">
        <Target size={14} aria-hidden="true" />
        本节任务点
      </span>
      <button
        type="button"
        className={`task-chip read ${readingUnknown ? "unavailable" : reading.state}`}
        onClick={onJumpReading}
      >
        <BookOpen size={12} aria-hidden="true" />
        {readingUnknown ? "阅读 —" : `阅读 ${reading.done}/${reading.total}`}
      </button>
      <button
        type="button"
        className={`task-chip objective${!catalogUnknown && objective.total > 0 && objective.correct === objective.total ? " done" : ""}`}
        onClick={onJumpPractice}
      >
        <ListChecks size={12} aria-hidden="true" />
        客观题 {catalogUnknown ? "—" : objective.total}
        {!catalogUnknown && objective.correct > 0 && <em>· {objective.correct} 答对</em>}
      </button>
      <button
        type="button"
        className={`task-chip code${programming.total > 0 && programming.accepted === programming.total ? " done" : ""}`}
        onClick={onJumpPractice}
      >
        <Code2 size={12} aria-hidden="true" />
        编程题 {programming.total}
        {programming.accepted > 0 && <em>· {programming.accepted} 通过</em>}
      </button>
    </nav>
  );
}

function Tags({ tags }: { tags: { id: string; name: string }[] }) {
  if (!tags.length) return null;
  return (
    <div className="task-tags">
      {tags.map((tag) => (
        <span key={tag.id} className="task-tag">
          {tag.name}
        </span>
      ))}
    </div>
  );
}

export function ProblemCard({
  title,
  href,
  difficulty,
  excerpt,
  tags = [],
  status,
  blocked = false,
  blockedReason,
  unavailable = false,
  demo = false,
}: {
  title: string;
  href: string | null;
  difficulty?: number | null;
  excerpt?: string;
  tags?: { id: string; name: string }[];
  status: { tone: string; label: string };
  blocked?: boolean;
  blockedReason?: string;
  unavailable?: boolean;
  demo?: boolean;
}) {
  return (
    <li className={`task-card problem${blocked ? " locked" : ""}`}>
      <div className="task-card-main">
        <div className="task-card-title">
          {difficulty != null && <DifficultyPill level={difficulty} />}
          {blocked ? (
            <button type="button" className="task-card-name locked" disabled title={blockedReason}>
              <Lock size={13} aria-hidden="true" />
              {title}（暂不可进入）
            </button>
          ) : unavailable ? (
            <span className="task-card-name muted">{title} · 资源已不可用</span>
          ) : (
            <Link className="resource-link task-card-name" to={href ?? "#"}>
              {title} →
            </Link>
          )}
          {demo && <Badge>演示</Badge>}
        </div>
        {excerpt && <p className="task-card-excerpt">{excerpt}</p>}
        <Tags tags={tags} />
        {blocked && blockedReason && <p className="fine task-card-reason">{blockedReason}</p>}
      </div>
      <div className="task-card-side">
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
    </li>
  );
}

const OBJECTIVE_TONE: Record<ObjectiveState, string> = {
  correct: "mint",
  incorrect: "amber",
  unknown: "neutral",
};

export function ObjectiveCard({ task, href }: { task: ObjectiveTask; href: string }) {
  const question = task.question;
  return (
    <li className="task-card objective">
      <div className="task-card-main">
        <div className="task-card-title">
          <span className="task-kind">{QUESTION_KINDS[question.kind]}</span>
          <Link className="task-card-name" to={href}>
            {question.title} →
          </Link>
        </div>
        <p className="task-card-meta">
          <DifficultyPill level={question.difficulty} />
          <span>{question.points} 分</span>
          {task.lastAttemptAt && (
            <span>最近作答 {new Date(task.lastAttemptAt).toLocaleDateString()}</span>
          )}
        </p>
        <Tags tags={question.knowledge_points} />
      </div>
      <div className="task-card-side">
        <Badge tone={OBJECTIVE_TONE[task.state]}>{OBJECTIVE_STATE_LABEL[task.state]}</Badge>
      </div>
    </li>
  );
}

// 已发布到本课程、但没有挂到任何小节的题目：单独列出，不猜测它属于哪一节。
export function CourseTaskShelf({
  board,
  courseId,
  editionId,
}: {
  board: CourseTaskBoard;
  courseId: string;
  editionId: string | null;
}) {
  if (!board.unassignedProblems.length && !board.unassignedQuestions.length) return null;
  return (
    <section className="task-shelf">
      <h3>课程题库（未挂到小节）</h3>
      <p>这些题目已发布到本课程，但尚未关联到具体小节，可以直接在这里进入练习。</p>
      <ul className="task-cards">
        {board.unassignedProblems.map((problem) => (
          <ProblemCard
            key={problem.id}
            title={problem.title}
            href={`/practice/${encodeURIComponent(problem.id)}`}
            difficulty={problem.difficulty}
            excerpt={problem.description_excerpt}
            tags={problem.knowledge_tags}
            status={problemStatus(problem)}
            demo={problem.is_demo}
          />
        ))}
        {board.unassignedQuestions.map((task) => (
          <ObjectiveCard
            key={task.question.id}
            task={task}
            href={objectivePracticeHref(courseId, editionId, task.question)}
          />
        ))}
      </ul>
    </section>
  );
}
