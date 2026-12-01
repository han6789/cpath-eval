import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ErrorBox, Loading, Panel } from "../../components";
import { isUncertainWrite } from "../../writeOutcome";
import { useAdaptiveLearner } from "../adaptive-learning/api";
import {
  classroomListKey, createClassroom, createClassroomStudent, listClassrooms, saveClassroomMembers,
} from "./classroomApi";

type EnrollmentWrite = { classId: string; payload: Parameters<typeof createClassroomStudent>[1] };

export default function ClassroomManager({ courseId }: { courseId: string }) {
  const me = useAdaptiveLearner();
  return <ClassroomEditor key={`${me?.id}:${courseId}`} courseId={courseId} actorId={me?.id} />;
}

function ClassroomEditor({ courseId, actorId }: { courseId: string; actorId?: string }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: classroomListKey(courseId, actorId), queryFn: ({ signal }) => listClassrooms(courseId, signal),
    enabled: !!actorId, retry: false, networkMode: "always", refetchOnReconnect: false });
  const [classId, setClassId] = useState("");
  const [title, setTitle] = useState("");
  const [createId, setCreateId] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState<{ classId: string; token: string; students: string[] }>();
  const [account, setAccount] = useState(() => ({ id: crypto.randomUUID(), username: "", display_name: "", initial_password: "" }));
  const [unconfirmedEnrollment, setUnconfirmedEnrollment] = useState<EnrollmentWrite>();
  const [enrollmentReconciled, setEnrollmentReconciled] = useState(false);
  const [message, setMessage] = useState("");
  const refresh = () => {
    for (const key of ["managed-classrooms", "managed-courses", "teacher-overview", "teacher-adaptive", "teaching-tasks", "courses"])
      void client.invalidateQueries({ queryKey: [key] });
  };
  const classroom = query.data?.classes.find(row => row.id === classId) ?? query.data?.classes[0];
  const editing = draft?.classId === classroom?.id ? draft : undefined;
  const selected = editing?.students ?? classroom?.members.map(row => row.id) ?? [];
  const pending = query.isFetching;
  const create = useMutation({ retry: false, networkMode: "always", mutationFn: () => createClassroom(courseId, { id: createId, title: title.trim() }),
    onSuccess: row => { setClassId(row.id); setTitle(""); setCreateId(crypto.randomUUID()); setMessage("教学班已创建。"); refresh(); } });
  const save = useMutation({ retry: false, networkMode: "always", mutationFn: () => {
    if (!classroom || !editing) throw new Error("请先读取班级名单");
    return saveClassroomMembers(classroom.id, { expected_roster_token: editing.token, student_ids: editing.students });
  }, onSuccess: () => { setDraft(undefined); setMessage("班级成员已保存，已有学习记录保留。"); refresh(); } });
  const enroll = useMutation({ retry: false, networkMode: "always", mutationFn: (request: EnrollmentWrite) =>
    createClassroomStudent(request.classId, request.payload), onSuccess: () => {
    setAccount({ id: crypto.randomUUID(), username: "", display_name: "", initial_password: "" });
    setMessage(unconfirmedEnrollment
      ? "学生账号已创建并加入本班。请交付首次提交的初始密码，重复确认不会重置密码。学生登录后可在设置中修改。"
      : "学生账号已创建并加入本班。请通过学校认可的方式交付初始密码，学生登录后可在设置中修改。");
    setUnconfirmedEnrollment(undefined); setEnrollmentReconciled(false); refresh();
  }, onError: (error, request) => {
    setEnrollmentReconciled(false);
    if (isUncertainWrite(error)) {
      setUnconfirmedEnrollment(request);
      setMessage("开户结果待确认，原始资料、目标教学班和首次密码已锁定。请先重新读取班级名单，再使用原请求确认开户。");
    } else if (unconfirmedEnrollment) {
      setMessage("原请求尚未确认开户成功，首次密码继续锁定。请重新读取班级名单后再次核对。");
    }
  } });
  const busy = create.isPending || save.isPending || enroll.isPending;
  const locked = busy || !!unconfirmedEnrollment;
  const stale = !!editing && !!classroom && editing.token !== classroom.roster_token;
  const candidates = new Map(query.data?.eligible_students.map(row => [row.id, row]) ?? []);
  for (const row of classroom?.members ?? []) candidates.set(row.id, row);
  async function rereadRoster() {
    const request = unconfirmedEnrollment;
    if (request) setEnrollmentReconciled(false);
    const result = await query.refetch();
    if (!request || result.error) return;
    if (result.data?.course_id !== courseId || !result.data.classes.some(row => row.id === request.classId && row.course_id === courseId)) {
      setMessage("尚未读取到原教学班的名单，开户结果仍待确认，首次密码继续锁定。");
      return;
    }
    setEnrollmentReconciled(true);
    setMessage("已重新读取原教学班名单。请使用原请求确认开户；确认成功后仅交付首次提交的初始密码。");
  }
  function submitEnrollment() {
    if (busy || pending) return;
    if (unconfirmedEnrollment) {
      if (!enrollmentReconciled) return;
      setEnrollmentReconciled(false); setMessage(""); enroll.mutate(unconfirmedEnrollment);
    } else if (classroom && !editing) {
      setMessage(""); enroll.mutate({ classId: classroom.id, payload: { ...account, expected_roster_token: classroom.roster_token } });
    }
  }
  return <Panel title="班级与成员管理" action={<button type="button" className="text-link" disabled={busy || pending} onClick={() => void rereadRoster()}>重新读取班级名单</button>}>
    {query.isLoading && <Loading />}{query.error && <ErrorBox error={query.error} />}
    {message && <p role="status">{message}</p>}
    <form className="course-create-form" onSubmit={event => { event.preventDefault(); create.mutate(); }}>
      <label>新教学班名称<input required maxLength={200} value={title} disabled={locked} onChange={event => setTitle(event.target.value)} /></label>
      <button className="secondary" disabled={locked || !title.trim() || !query.data}>创建教学班</button>
      {create.error && <ErrorBox error={create.error} />}
    </form>
    {query.data && !classroom && <p>本课程还没有可管理的教学班。</p>}
    {classroom && <>
      <label>管理教学班<select aria-label="管理教学班" value={classroom.id} disabled={locked} onChange={event => {
        if (editing && !window.confirm("当前名单修改尚未保存，确认切换教学班？")) return;
        setClassId(event.target.value); setDraft(undefined); setMessage(""); save.reset(); enroll.reset();
      }}>{query.data!.classes.map(row => <option value={row.id} key={row.id}>{row.title}</option>)}</select></label>
      <p>{classroom.title} · {classroom.members.length} 位学生</p>
      <p className="fine">移除成员仅撤销本班访问关系，保留账号、作答和能力证据。若仍在本课程其他班级，课程访问继续保留；重新入班不会恢复本班旧任务。</p>
      <fieldset disabled={locked || pending}><legend>班级成员</legend>
        {!candidates.size && <p>暂无可选学生，可在下方为新生开户。</p>}
        <div className="course-settings-students">{[...candidates.values()].map(student => <label key={student.id}>
          <input type="checkbox" checked={selected.includes(student.id)} onChange={event => {
            const ids = event.target.checked ? [...selected, student.id] : selected.filter(id => id !== student.id);
            setDraft({ classId: classroom.id, token: editing?.token ?? classroom.roster_token, students: ids }); setMessage("");
          }} />{student.display_name}（{student.username}）
        </label>)}</div>
      </fieldset>
      {stale && <div className="notice"><p>服务器名单已变化。请核对当前名单与勾选结果，再决定是否保留本地选择。</p>
        <button type="button" className="secondary" disabled={locked || pending} onClick={() => setDraft(editing && { ...editing, token: classroom.roster_token })}>核对后保留我的名单选择</button></div>}
      {save.error && <ErrorBox error={save.error} />}
      <div className="tags"><button type="button" className="primary" disabled={!editing || locked || pending || stale || selected.length > 200} onClick={() => save.mutate()}>保存班级成员</button>
        {editing && <button type="button" className="secondary" disabled={locked} onClick={() => { setDraft(undefined); save.reset(); }}>放弃名单修改</button>}</div>
      <details><summary>为新生创建学生账号并入班</summary>
        <form className="course-create-form" onSubmit={event => { event.preventDefault(); submitEnrollment(); }}>
          <p className="fine">仅创建全新学生账号，不接管同名账号。初始密码至少12位，不会在响应或名单中显示。</p>
          <label>学生登录名<input required maxLength={100} pattern="[A-Za-z0-9][A-Za-z0-9_.@-]*" autoComplete="off" value={account.username} disabled={locked} onChange={event => setAccount({ ...account, username: event.target.value })} /></label>
          <label>学生姓名<input required maxLength={100} value={account.display_name} disabled={locked} onChange={event => setAccount({ ...account, display_name: event.target.value })} /></label>
          <label>学生初始密码<input type="password" required minLength={12} maxLength={200} autoComplete="new-password" value={account.initial_password} disabled={locked} onChange={event => setAccount({ ...account, initial_password: event.target.value })} /></label>
          {enroll.error && <ErrorBox error={enroll.error} />}
          <button className="secondary" disabled={busy || pending || (unconfirmedEnrollment ? !enrollmentReconciled : !!editing || !account.username || !account.display_name.trim() || account.initial_password.length < 12)}>{unconfirmedEnrollment ? "使用原请求确认开户" : "创建学生并加入本班"}</button>
          {editing && <p className="fine">请先保存或放弃名单修改，再创建学生。</p>}
        </form>
      </details>
    </>}
  </Panel>;
}
