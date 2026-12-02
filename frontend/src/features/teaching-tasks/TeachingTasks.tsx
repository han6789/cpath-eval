import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../../api";
import { isUncertainWrite } from "../../writeOutcome";
import { Badge, Empty, ErrorBox, Loading, PageTitle, Panel } from "../../components";
import { useAdaptiveLearner, useTeacherLearnerPlan } from "../adaptive-learning/api";
import type { KnowledgeMapData } from "../knowledge-map/model";
import { teacherHref } from "../../app/navigation";
import ClassroomManager from "./ClassroomManager";
import TaskFollowUps from "./TaskFollowUps";
import { classroomListKey } from "./classroomApi";
import { readTasks, taskStateLabel } from "./api";
import type { TeachingTask, TaskProgress, TaskWrite } from "./api";
import "./teaching-tasks.css";

type CourseOption = { id: string; title: string; published_id?: string | null };
type Member = { id: string; display_name: string; username: string };
type ClassroomSnapshot = {
  course_id: string; classes: { id: string; title: string; members: Member[]; roster_token: string }[];
  eligible_students: Member[];
};
const date = (value: string) => new Date(value).toLocaleString("zh-CN");
const taskCourseDraftScope = (accountId: string | undefined, teacher: boolean, courseId: string, params: URLSearchParams) => [
  accountId || "", teacher ? "teacher" : "student", courseId,
  params.get("class") || "", params.get("student") || "", params.get("knowledge") || "",
  params.get("follow_up_kind") || "", params.get("follow_up_id") || "", params.get("edition") || "",
].join("|");

function Progress({ progress, student, task }: { progress: TaskProgress; student?: boolean; task: TeachingTask }) {
  const active = task.status === "active";
  return <section className="teaching-task-progress" aria-label={`${progress.display_name}任务进展`}>
    <p><strong>{student ? "我的执行进展" : progress.display_name}</strong> <Badge>{taskStateLabel[progress.status] || progress.status}</Badge> <span>{progress.completed_count} / {progress.total_count} 个知识点</span></p>
    <ul>{progress.knowledge.map(point => <li key={point.knowledge_id}>
      <span>{point.name} · {taskStateLabel[point.status] || point.status}</span>
      {point.reason && <small>{point.reason}</small>}
      {point.evidence && <small>依据：{point.evidence.kind === "objective" ? "客观题作答" : "正式编程评测"} · {date(point.evidence.at)}</small>}
      {student && active && progress.status !== "withdrawn" && point.href && point.status !== "completed" && <Link className="text-link" to={point.href}>按学习路线完成练习</Link>}
    </li>)}</ul>
    {!!progress.follow_up_summary?.total && <TaskFollowUps task={task} progress={progress} teacher={!student} />}
  </section>;
}

function TaskCard({ task, teacher, onCancel, cancelling }: { task: TeachingTask; teacher: boolean; onCancel?: () => void; cancelling?: boolean }) {
  const active = task.status === "active";
  return <article className="teaching-task-card" aria-label={`教学任务：${task.title}`}>
    <header><h3>{task.title}</h3><Badge tone={active ? "mint" : "neutral"}>{taskStateLabel[task.status] || task.status}</Badge>{active && task.overdue && <Badge tone="orange">已到期·仍可完成</Badge>}</header>
    <p className="teaching-task-instruction">{task.instruction || "完成所列知识点的新练习，系统根据实际作答更新进展。"}</p>
    <p className="fine">发布于 {date(task.created_at)} · {task.due_at ? `截止 ${date(task.due_at)}` : "未设截止时间"}</p>
    {!active && <p className="notice">{task.status === "cancelled" ? "任务已取消，原有学习记录和学习路线继续保留。" : "任务保留发布时的版本与名单，请教师核对后另行安排。"}</p>}
    {task.activity_note && <p className="fine">{task.activity_note}</p>}
    {teacher ? (task.recipients || []).map(progress => <Progress key={progress.student_id} progress={progress} task={task} />) : task.progress && <Progress progress={task.progress} student task={task} />}
    <footer><Link className="text-link" to={teacher ? teacherHref("overview", { courseId: task.course_id, editionId: task.edition_id }, new URLSearchParams({ class: task.class_id })) : `/courses/${encodeURIComponent(task.course_id)}/plan?edition=${encodeURIComponent(task.edition_id)}`}>{teacher ? "查看班级学习证据" : "查看对应学习路线"}</Link>
      {teacher && task.status !== "cancelled" && <button type="button" className="secondary" disabled={cancelling} onClick={onCancel}>取消任务</button>}</footer>
  </article>;
}

function TaskCourse({ courseId, teacher }: { courseId: string; teacher: boolean }) {
  const me = useAdaptiveLearner();
  const client = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [params] = useSearchParams();
  const rawKind = params.get("follow_up_kind");
  const followUpKind = rawKind === "objective" || rawKind === "programming" ? rawKind : null;
  const followUpId = params.get("follow_up_id") || "";
  const targetStudent = params.get("student") || "", targetKnowledge = params.get("knowledge") || "";
  const [followUpEnabled, setFollowUpEnabled] = useState(teacher && !!(rawKind || followUpId));
  const [followUpConfirmed, setFollowUpConfirmed] = useState(false);
  const [title, setTitle] = useState("");
  const [instruction, setInstruction] = useState("");
  const [classId, setClassId] = useState(params.get("class") || "");
  const [students, setStudents] = useState<string[]>(params.get("student") ? [params.get("student")!] : []);
  const [knowledge, setKnowledge] = useState<string[]>(params.get("knowledge") ? [params.get("knowledge")!] : []);
  const [due, setDue] = useState("");
  const [notice, setNotice] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [reconciled, setReconciled] = useState(false);
  const pending = useRef<TaskWrite | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TeachingTask | null>(null);
  const tasks = useQuery({
    queryKey: ["teaching-tasks", me?.id, teacher, courseId, offset],
    queryFn: ({ signal }) => readTasks(courseId, teacher, offset, signal), enabled: !!me?.id,
    retry: false, refetchOnReconnect: false, refetchOnWindowFocus: true,
    refetchInterval: () => document.hidden ? false : 15000,
  });
  const classes = useQuery({
    queryKey: classroomListKey(courseId, me?.id), enabled: teacher && !!me?.id,
    queryFn: async ({ signal }) => {
      const result = await api<ClassroomSnapshot>(`/teacher/courses/${encodeURIComponent(courseId)}/classes`, { signal });
      if (result.course_id !== courseId) throw new Error("班级名单返回的课程范围不一致，请重新读取。");
      return result;
    }, retry: false, refetchOnReconnect: false,
  });
  const map = useQuery({
    queryKey: ["task-knowledge-map", me?.id, courseId], enabled: teacher && !!me?.id,
    queryFn: async ({ signal }) => {
      const result = await api<KnowledgeMapData>(`/courses/${encodeURIComponent(courseId)}/knowledge-map`, { signal });
      if (result.course_id !== courseId) throw new Error("任务知识点返回的课程范围不一致，请重新读取。");
      return result;
    }, retry: false, refetchOnReconnect: false,
  });
  const classroom = classes.data?.classes.find(item => item.id === classId);
  const availableClasses = followUpEnabled ? classes.data?.classes.filter(item => item.members.some(member => member.id === targetStudent)) : classes.data?.classes;
  const points = map.data?.nodes.filter(item => item.kind === "KnowledgePoint") || [];
  const source = useTeacherLearnerPlan(courseId, targetStudent, classId || null, map.data?.edition_id,
    followUpEnabled && !!followUpKind && !!followUpId && !!targetStudent && !!targetKnowledge && !!map.data?.edition_id);
  const sourceUnit = source.data?.units.find(unit => unit.id === targetKnowledge);
  const trigger = sourceUnit?.follow_up?.trigger;
  const validFollowUp = !!followUpKind && !!trigger && trigger.kind === followUpKind && trigger.id === followUpId
    && ["needs_correction", "awaiting_independent_check"].includes(sourceUnit?.follow_up?.state || "")
    && !source.error && !source.isFetching
    && (!params.get("edition") || params.get("edition") === map.data?.edition_id)
    && students.length === 1 && students[0] === targetStudent && knowledge.length === 1 && knowledge[0] === targetKnowledge
    && !!classroom?.members.some(member => member.id === targetStudent);
  const resetPublished = (task: TeachingTask) => {
    setNotice(`已发布教学任务“${task.title}”，接收名单已固定。`);
    setTitle(""); setInstruction(""); setStudents([]); setKnowledge([]); setDue("");
    pending.current = null; setUncertain(false); setReconciled(false);
    setFollowUpEnabled(false); setFollowUpConfirmed(false);
    void client.invalidateQueries({ queryKey: ["teaching-tasks", me?.id, true, courseId] });
  };
  const publish = useMutation({
    networkMode: "always", retry: false,
    mutationFn: (value: TaskWrite) => post<TeachingTask>(`/teacher/courses/${encodeURIComponent(courseId)}/teaching-tasks`, value),
    onSuccess: resetPublished,
    onError: error => {
      setUncertain(before => before || isUncertainWrite(error));
      setReconciled(false);
      setNotice("发布未获确认，输入已保留。请重新读取任务、名单和课程版本，核对后再操作。");
    },
  });
  const cancel = useMutation({
    networkMode: "always", retry: false,
    mutationFn: (task: TeachingTask) => post(`/teacher/teaching-tasks/${encodeURIComponent(task.id)}/cancel`, { expected_revision: task.revision }),
    onSuccess: () => { setCancelTarget(null); void tasks.refetch(); },
  });
  async function refresh() {
    const results = await Promise.all([
      tasks.refetch(),
      ...(teacher ? [classes.refetch(), map.refetch()] : []),
      ...(followUpEnabled ? [source.refetch()] : []),
    ]);
    if (results.some(result => result.error)) {
      setReconciled(false);
      setFollowUpConfirmed(false);
      setNotice("至少一项任务、班级名单、课程版本或学生画像回读失败。原请求仍保留，完成全部成功回读前不能再次确认发布。");
      return;
    }
    const taskResult = results[0];
    const found = pending.current && taskResult.data?.items.find(item => item.request_id === pending.current?.request_id);
    if (found) { resetPublished(found); return; }
    if (uncertain) { setReconciled(true); setNotice("已重新读取当前列表；如未找到刚才的任务，可核对后使用原请求再次确认发布，系统会去重。"); }
    else { pending.current = null; publish.reset(); }
  }
  function submit() {
    if (pending.current && uncertain) { if (reconciled) publish.mutate(pending.current); return; }
    if (!map.data?.edition_id || !classroom || !students.length || !knowledge.length) return;
    if (followUpEnabled && (!validFollowUp || !followUpConfirmed || !followUpKind)) return;
    const value: TaskWrite = {
      request_id: crypto.randomUUID(), title: title.trim(), instruction: instruction.trim(), class_id: classId,
      student_ids: students, expected_edition_id: map.data.edition_id, knowledge_ids: knowledge,
      due_at: due ? new Date(due).toISOString() : null, kind: "knowledge_practice" as const,
      ...(followUpEnabled && followUpKind ? { follow_ups: [{ student_id: targetStudent, knowledge_id: targetKnowledge, trigger: { kind: followUpKind, id: followUpId } }] } : {}),
    };
    pending.current = value; publish.mutate(value);
  }
  const toggle = (values: string[], id: string) => values.includes(id) ? values.filter(value => value !== id) : [...values, id];
  return <div className="teaching-tasks-workspace">
    <p className="notice">教学任务与自主学习共用课程、题目和作答记录。任务活动完成、独立能力证据和课程目标达成分别评价；历史通过不抵消新发布任务。</p>
    {teacher && <>
      <ClassroomManager courseId={courseId} />
      <Panel title="发布定向练习任务">
        {classes.isLoading || map.isLoading ? <Loading /> : classes.error || map.error ? <ErrorBox error={classes.error || map.error} /> : !map.data?.edition_id ? <Empty>课程尚未发布。可以先管理班级，发布课程后再安排练习。</Empty> : <form className="teaching-task-form" onSubmit={event => { event.preventDefault(); submit(); }}>
          <fieldset disabled={publish.isPending || uncertain}>
            <label>任务名称<input required maxLength={200} value={title} onChange={event => setTitle(event.target.value)} /></label>
            <label>任务说明<textarea maxLength={6000} value={instruction} onChange={event => setInstruction(event.target.value)} /></label>
            <label>任务班级<select aria-label="任务班级" required value={classId} onChange={event => { setClassId(event.target.value); setStudents(followUpEnabled ? [targetStudent] : []); setFollowUpConfirmed(false); }}><option value="">请选择教学班</option>{availableClasses?.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
            {followUpEnabled && <section className="task-fixed-trigger" aria-label="固定跟进错误依据">
              <strong>定向订正、独立复评与教师反馈</strong>
              <p>学生与知识点已固定，仅可选择该生所在的自有教学班。URL 中的错误记录用于草稿，发布时仍由服务器核验。</p>
              {source.isLoading ? <Loading /> : source.error ? <ErrorBox error={source.error} /> : trigger && trigger.kind === followUpKind && trigger.id === followUpId
                ? <p>{source.data?.subject.display_name} · {sourceUnit?.title} · {trigger.kind === "objective" ? "客观题作答" : "正式编程评测"} · 公开记录 {trigger.id} · {date(trigger.at)}</p>
                : <p role="status">该公开错误依据已变化或不可用，请回到学生画像重新选择。</p>}
              {!validFollowUp && <p className="notice">请核对当前发布版本、在班学生与待跟进错误；已通过独立复评的错误不能再次发布为本项跟进。</p>}
              <label className="task-choice"><input type="checkbox" disabled={!validFollowUp || source.isFetching} checked={followUpConfirmed} onChange={event => setFollowUpConfirmed(event.target.checked)} />我已核对该生与知识点的公开错误依据，并安排订正和独立复评</label>
              <button type="button" className="text-link" onClick={() => { setFollowUpEnabled(false); setFollowUpConfirmed(false); }}>移除定向跟进，改为普通练习</button>
            </section>}
            <fieldset disabled={followUpEnabled}><legend>接收学生</legend>{classroom?.members.length ? classroom.members.map(member => <label className="task-choice" key={member.id}><input type="checkbox" checked={students.includes(member.id)} onChange={() => setStudents(toggle(students, member.id))} />{member.display_name}（{member.username}）</label>) : <p>请选择含学生的教学班；名单不会自动扩大到以后入班的学生。</p>}</fieldset>
            <fieldset disabled={followUpEnabled}><legend>练习知识点</legend>{points.map(point => <label className="task-choice" key={point.id}><input type="checkbox" checked={knowledge.includes(point.id)} onChange={() => setKnowledge(toggle(knowledge, point.id))} />{point.name}</label>)}</fieldset>
            <label>截止时间<input type="datetime-local" value={due} onChange={event => setDue(event.target.value)} /></label>
            <p className="fine">每个目标知识点需要发布后新的正式成功作答；到期不自动扣分。学生仍按原路线的先修门槛练习，暂无题目时等待教师补充。</p>
          </fieldset>
          <button type="submit" disabled={publish.isPending || (uncertain ? !reconciled : !title.trim() || !classroom || !students.length || !knowledge.length || followUpEnabled && (!validFollowUp || !followUpConfirmed || source.isFetching))}>{publish.isPending ? "正在发布…" : uncertain ? "使用原请求再次确认发布" : "发布教学任务"}</button>
        </form>}
        {publish.error && <ErrorBox error={publish.error} />}
      </Panel>
    </>}
    {notice && <p role="status" className="notice">{notice}</p>}
    <Panel title={teacher ? "已发布教学任务" : "教师安排的待办"} action={<button className="secondary" onClick={() => void refresh()} disabled={tasks.isFetching}>重新读取任务</button>}>
      {tasks.isLoading ? <Loading /> : tasks.error ? <ErrorBox error={tasks.error} /> : !tasks.data?.items.length ? <Empty>{teacher ? "尚未发布教学任务。" : "本课程暂时没有分配给你的教学任务。可以继续自主学习。"}</Empty> : tasks.data.items.map(task => <TaskCard key={task.id} task={task} teacher={teacher} onCancel={() => setCancelTarget(task)} cancelling={cancel.isPending} />)}
      {cancelTarget && <section className="notice" aria-label="确认取消教学任务"><p>取消“{cancelTarget.title}”？已完成的学习记录会继续保留。</p><button disabled={cancel.isPending} onClick={() => cancel.mutate(cancelTarget)}>确认取消任务</button> <button className="secondary" disabled={cancel.isPending} onClick={() => setCancelTarget(null)}>继续保留任务</button></section>}
      {cancel.error && <ErrorBox error={cancel.error} />}
      {!!tasks.data?.total && <div className="teaching-task-pagination"><button className="secondary" disabled={!offset || tasks.isFetching} onClick={() => setOffset(Math.max(0, offset - 20))}>上一页</button><span>{offset + 1}–{Math.min(offset + tasks.data.items.length, tasks.data.total)} / {tasks.data.total}</span><button className="secondary" disabled={offset + 20 >= tasks.data.total || tasks.isFetching} onClick={() => setOffset(offset + 20)}>下一页</button></div>}
    </Panel>
  </div>;
}

export default function TeachingTasks({ teacher = false }: { teacher?: boolean }) {
  const me = useAdaptiveLearner();
  const [params, setParams] = useSearchParams();
  const courseId = params.get("course") || "";
  const courses = useQuery({
    queryKey: ["task-courses", me?.id, teacher], enabled: !!me?.id, retry: false,
    queryFn: ({ signal }) => api<CourseOption[]>(teacher ? "/teacher/curriculum/courses" : "/courses", { signal }),
  });
  return <div className="teaching-tasks-page">
    {!teacher && <PageTitle eyebrow="课程学习" title="学习待办" description="查看教师安排，在原有学习路线中完成练习。" />}
    <label className="task-course-select">任务课程<select aria-label="任务课程" value={courseId} onChange={event => setParams(event.target.value ? { course: event.target.value } : {})}><option value="">请选择课程</option>{courses.data?.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}</select></label>
    {courses.isLoading ? <Loading /> : courses.error ? <ErrorBox error={courses.error} /> : courseId && courses.data?.some(item => item.id === courseId) ? <TaskCourse key={taskCourseDraftScope(me?.id, teacher, courseId, params)} courseId={courseId} teacher={teacher} /> : <Empty>{courseId ? "这门课程不在当前账号的授权范围，请重新选择。" : "选择课程后查看教学任务与班级。"}</Empty>}
  </div>;
}
