import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, BookOpen, FileText, Network, Plus, Search } from "lucide-react";
import { api, post, put } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { isUncertainWrite } from "../../writeOutcome";
import { courseWorkspace, type ManagedCourse } from "./TeachingHome";
import { continuePreparationHref, teacherHref } from "../../app/navigation";
import type { CourseEdition } from "../../curriculumTypes";
import { readAuthoringPosition } from "./authoringPosition";

type CourseSettingsData = {
  description: string;
  classes: { id: string; title: string; student_ids: string[] }[];
  students: { id: string; display_name: string }[];
};

function CourseSettings({ course, onClose }: { course: ManagedCourse; onClose: () => void }) {
  const client = useQueryClient();
  const path = `/teacher/course-management/${encodeURIComponent(course.id)}/settings`;
  const [edit, setEdit] = useState<{ baseline: string; description: string }>();
  const [classId, setClassId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const settings = useQuery({ queryKey: ["course-settings", course.id], queryFn: ({ signal }) => api<CourseSettingsData>(path, { signal }), retry: false });
  const data = settings.data;
  const classroom = data?.classes.find(row => row.id === classId) ?? data?.classes[0];
  const available = data?.students.filter(student => !classroom?.student_ids.includes(student.id)) ?? [];
  const save = useMutation({
    retry: false,
    mutationFn: () => put<CourseSettingsData>(path, {
      description: edit?.description ?? data?.description ?? "",
      expected_description: edit?.baseline ?? data?.description ?? "",
      class_id: classroom?.id ?? null,
      add_student_ids: selected,
    }),
    onSuccess: row => {
      client.setQueryData(["course-settings", course.id], row);
      setEdit(undefined);
      setSelected([]);
      for (const key of ["managed-courses", "teacher-overview", "publication-access", "courses"])
        void client.invalidateQueries({ queryKey: [key] });
    },
  });
  const different = !!edit && data?.description !== edit.baseline && data?.description !== edit.description;
  const dirty = (!!edit && edit.description !== data?.description) || selected.length > 0;
  const canSave = dirty && !different && !save.isPending && !settings.isFetching;
  return <Panel title="课程设置" action={<button type="button" className="text-link" disabled={save.isPending} onClick={() => {
    if (!dirty || window.confirm("课程设置有未保存的修改。确认关闭？")) onClose();
  }}>关闭</button>}>
    {settings.isLoading && <Loading />}
    {settings.error && <ErrorBox error={settings.error} />}
    {settings.error && !data && <button type="button" className="secondary" disabled={settings.isFetching} onClick={() => void settings.refetch()}>重新读取课程设置</button>}
    {data && <form className="course-create-form" onSubmit={e => { e.preventDefault(); if (canSave) save.mutate(); }}>
      <label>课程介绍与学习目标<textarea value={edit?.description ?? data.description} maxLength={6000} disabled={save.isPending} onChange={e => setEdit({ baseline: edit?.baseline ?? data.description, description: e.target.value })} /></label>
      {different && <div className="notice"><p>服务器上的课程介绍已变化：</p><p>{data.description || "（空白）"}</p><button type="button" className="text-link" onClick={() => setEdit(edit && { ...edit, baseline: data.description })}>核对后保留我的输入</button></div>}
      {data.classes.length > 1 && <label>教学班<select value={classroom?.id} disabled={save.isPending} onChange={e => { setClassId(e.target.value); setSelected([]); }}>
        {data.classes.map(row => <option value={row.id} key={row.id}>{row.title}</option>)}
      </select></label>}
      {classroom && <div><p>{classroom.title} · {classroom.student_ids.length} 位已选课学生</p>
        {available.length ? <fieldset><legend>添加现有班级学生</legend><div className="course-settings-students">
          {available.map(student => <label key={student.id}><input type="checkbox" checked={selected.includes(student.id)} disabled={save.isPending || selected.length >= 200 && !selected.includes(student.id)} onChange={e => setSelected(ids => e.target.checked ? [...ids, student.id] : ids.filter(id => id !== student.id))} />{student.display_name}</label>)}
        </div></fieldset> : <p className="fine">当前没有可添加的现有班级学生。</p>}
      </div>}
      {save.error && <ErrorBox error={save.error} />}
      {save.isSuccess && !dirty && <p role="status">课程设置已保存。</p>}
      <div className="tags"><button className="primary" disabled={!canSave}>保存课程设置</button>
        {(save.error || settings.error) && <button type="button" className="secondary" disabled={save.isPending || settings.isFetching} onClick={() => void settings.refetch()}>核对服务器设置</button>}
      </div>
    </form>}
  </Panel>;
}

export default function CourseManagement() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false), [search, setSearch] = useState("");
  const [title, setTitle] = useState(""), [description, setDescription] = useState("");
  const [created, setCreated] = useState<ManagedCourse | null>(null);
  const [settingsCourse, setSettingsCourse] = useState<string>();
  const [students, setStudents] = useState<string[]>([]), [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const courses = useQuery({ queryKey: ["managed-courses"], queryFn: () => api<ManagedCourse[]>("/teacher/course-management") });
  const [showDetails, setShowDetails] = useState(false);
  const overview = useQuery({ queryKey: ["teacher-overview"], queryFn: () => api<{ students: { id: string; display_name: string }[] }>("/teacher/overview"), enabled: creating && showDetails });
  const aiDraftHref = (id: string) => teacherHref("curriculum", { courseId: id }, new URLSearchParams({ tool: "draft" }));
  const edit = useMutation({
    retry: false,
    mutationFn: (row: ManagedCourse) => post<CourseEdition>(`/teacher/course-management/${encodeURIComponent(row.id)}/editing-draft`, { expected_edition_id: row.published_id ?? null }),
    onSuccess: (row, requested) => {
      if (row.course_id !== requested.id) return;
      for (const key of ["course-editions", "curriculum-editions", "managed-courses"])
        void client.invalidateQueries({ queryKey: [key] });
      const position = readAuthoringPosition(row.course_id, row.id);
      const params = new URLSearchParams({ tool: "edit", editor: position?.workspace ?? "lessons" });
      if (position?.section) params.set("section", position.section);
      navigate(teacherHref("curriculum", { courseId: row.course_id, editionId: row.id }, params));
    },
    onError: () => void client.invalidateQueries({ queryKey: ["managed-courses"] }),
  });
  const create = useMutation({ retry: false,
    mutationFn: (_mode: "manual" | "ai") => post<ManagedCourse>("/teacher/course-management", { id: requestId, title: title.trim(), description, student_ids: students }),
    onSuccess: (row, mode) => { setCreated(row); setCreating(false); setTitle(""); setDescription(""); setStudents([]); setShowDetails(false); setRequestId(crypto.randomUUID());
      for (const key of ["managed-courses", "curriculum-courses", "material-courses", "teacher-overview"]) client.invalidateQueries({ queryKey: [key] });
      if (mode === "ai") navigate(aiDraftHref(row.id));
      else edit.mutate(row);
    },
  });
  const unknown = create.error && isUncertainWrite(create.error);
  const rows = courses.data?.filter(c => `${c.title} ${c.description}`.includes(search.trim())) || [];
  return <>
    {created && <div className="notice" role="status">课程《{created.title}》已创建。{edit.isPending ? "正在打开草稿…" : "可从课程卡片继续编写。"}</div>}
    {edit.error && <ErrorBox error={edit.error} />}
    <div className="workspace-toolbar"><label className="search-field"><Search size={17} /><input aria-label="搜索我的课程" value={search} onChange={e => setSearch(e.target.value)} placeholder="搜索课程名称或介绍" /></label>
      <button className="primary" onClick={() => setCreating(!creating)} disabled={create.isPending || !!unknown}><Plus size={17} />创建课程</button></div>
    {creating && <Panel title="创建课程">
      <form className="course-create-form" onSubmit={e => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        create.mutate(submitter?.value === "ai" ? "ai" : "manual");
      }}>
        <label>课程名称<input aria-label="课程名称" required maxLength={200} value={title} disabled={create.isPending || !!unknown} onChange={e => setTitle(e.target.value)} placeholder="例如：C 语言程序设计" /></label>
        <details onToggle={e => setShowDetails(e.currentTarget.open)}><summary>课程介绍与学生（选填）</summary>
          <label>课程介绍与学习目标<textarea aria-label="课程介绍与学习目标" maxLength={6000} value={description} disabled={create.isPending || !!unknown} onChange={e => setDescription(e.target.value)} /></label>
          <label>添加现有班级学生（可选）<select aria-label="课程学生" multiple value={students} disabled={create.isPending || !!unknown} onChange={e => setStudents(Array.from(e.target.selectedOptions, o => o.value))}>
            {overview.data?.students.map(s => <option key={s.id} value={s.id}>{s.display_name}</option>)}</select></label>
          <p className="fine">也可以稍后在课程设置中补填。</p>
          {overview.error && <ErrorBox error={overview.error} />}
        </details>
        {create.error && <ErrorBox error={create.error} />}
        {unknown && <p className="notice">创建结果待确认。请刷新课程列表核对；再次提交将使用同一个创建标识，避免重复课程。</p>}
        <div className="tags"><button className="primary" value="manual" disabled={!title.trim() || create.isPending || edit.isPending}>直接编写</button>
          <button className="secondary" value="ai" disabled={!title.trim() || create.isPending || edit.isPending}>用教材生成草稿</button>
          <button type="button" className="secondary" disabled={create.isPending} onClick={() => { create.reset(); setCreating(false); }}>收起表单</button></div>
      </form>
    </Panel>}
    {courses.isLoading ? <Loading /> : courses.error ? <ErrorBox error={courses.error} /> : !rows.length ? <Empty><BookOpen size={35} /><p>{search ? "没有匹配的课程。" : "还没有课程，点击右上角创建课程。"}</p></Empty> :
      <div className={`course-management-grid${rows.length === 1 ? " has-single-course" : ""}`}>{rows.map(c => <article className="managed-course" key={c.id}>
        <div className="managed-course-cover"><span>一门课程，一片新的生长空间。</span><img src="/art/course-growth.svg" alt="" aria-hidden="true" /><Badge tone={c.published_id ? "mint" : "amber"}>{c.published_id ? "已发布" : "准备中"}</Badge></div>
        <div className="managed-course-body"><h2>{c.title}</h2><p>{c.description || "尚未填写课程介绍。"}</p>
          <div className="course-meta"><span>{c.section_count} 节 · {c.lesson_count} 节正文</span><span>{c.student_count} 位学生</span></div>
          <div className="course-meta"><span>{c.document_count} 份资料 · {c.indexed_count} 份已索引</span><span>{c.problem_count} 道题目</span></div>
          <div className="course-actions">{c.draft_count ? <Link className="primary" to={continuePreparationHref(c.id)}>继续编辑 →</Link> : <button className="primary" disabled={edit.isPending} onClick={() => edit.mutate(c)}>{c.published_id ? "修改课程" : "直接编写"} →</button>}
            <details><summary>更多课程操作</summary><div className="tags">
              {c.published_id && <Link className="text-link" to={teacherHref("curriculum", { courseId: c.id, editionId: c.published_id }, new URLSearchParams({ tool: "edit", editor: "release" }))}>查看发布版</Link>}
              <button type="button" className="text-link" onClick={() => setSettingsCourse(c.id)}>课程设置</button>
              <Link className="text-link" to={continuePreparationHref(c.id)}>查看备课进度</Link><Link className="text-link" to={aiDraftHref(c.id)}>用教材生成草稿</Link>
              <Link className="text-link" to={courseWorkspace("materials", c.id)}><FileText size={15} />教学资料</Link><Link className="text-link" to={courseWorkspace("problems", c.id)}><BookOpen size={14} />题目管理</Link><Link className="text-link" to={courseWorkspace("graph", c.id)}><Network size={14} />知识图谱</Link><Link className="text-link" to={courseWorkspace("overview", c.id)}><BarChart3 size={14} />查看学情</Link>
            </div></details></div>
          {c.draft_count > 0 && <small>{c.draft_count} 个版本正在编写或审核</small>}
          {settingsCourse === c.id && <CourseSettings course={c} onClose={() => setSettingsCourse(undefined)} />}
        </div>
      </article>)}</div>}
  </>;
}
