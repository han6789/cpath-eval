import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, BookOpen, FileText, Network, Plus, Search } from "lucide-react";
import { api, post } from "../../api";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { isUncertainWrite } from "../../writeOutcome";
import { courseWorkspace, type ManagedCourse } from "./TeachingHome";
import { continuePreparationHref } from "../../app/navigation";

export default function CourseManagement() {
  const client = useQueryClient();
  const [creating, setCreating] = useState(false), [search, setSearch] = useState("");
  const [title, setTitle] = useState(""), [description, setDescription] = useState("");
  const [created, setCreated] = useState<ManagedCourse | null>(null);
  const [students, setStudents] = useState<string[]>([]), [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const courses = useQuery({ queryKey: ["managed-courses"], queryFn: () => api<ManagedCourse[]>("/teacher/course-management") });
  const overview = useQuery({ queryKey: ["teacher-overview"], queryFn: () => api<{ students: { id: string; display_name: string }[] }>("/teacher/overview"), enabled: creating });
  const create = useMutation({ retry: false,
    mutationFn: () => post<ManagedCourse>("/teacher/course-management", { id: requestId, title: title.trim(), description, student_ids: students }),
    onSuccess: (row) => { setCreated(row); setCreating(false); setTitle(""); setDescription(""); setStudents([]); setRequestId(crypto.randomUUID());
      for (const key of ["managed-courses", "curriculum-courses", "material-courses", "teacher-overview"]) client.invalidateQueries({ queryKey: [key] });
    },
  });
  const unknown = create.error && isUncertainWrite(create.error);
  const rows = courses.data?.filter(c => `${c.title} ${c.description}`.includes(search.trim())) || [];
  return <>
    {created && <div className="notice" role="status">课程“{created.title}”已创建。下一步上传教材或讲义，再分析课程知识。 <Link className="text-link" to={courseWorkspace("materials", created.id)}>上传教学资料 →</Link></div>}
    <div className="workspace-toolbar"><label className="search-field"><Search size={17} /><input aria-label="搜索我的课程" value={search} onChange={e => setSearch(e.target.value)} placeholder="搜索课程名称或介绍" /></label>
      <button className="primary" onClick={() => setCreating(!creating)} disabled={create.isPending || !!unknown}><Plus size={17} />创建课程</button></div>
    {creating && <Panel title="创建课程">
      <form className="course-create-form" onSubmit={e => { e.preventDefault(); create.mutate(); }}>
        <label>课程名称<input aria-label="课程名称" required maxLength={200} value={title} disabled={create.isPending || !!unknown} onChange={e => setTitle(e.target.value)} placeholder="例如：C 语言程序设计" /></label>
        <label>课程介绍与学习目标<textarea aria-label="课程介绍与学习目标" maxLength={6000} value={description} disabled={create.isPending || !!unknown} onChange={e => setDescription(e.target.value)} /></label>
        <label>添加现有班级学生（可选）<select aria-label="课程学生" multiple value={students} disabled={create.isPending || !!unknown} onChange={e => setStudents(Array.from(e.target.selectedOptions, o => o.value))}>
          {overview.data?.students.map(s => <option key={s.id} value={s.id}>{s.display_name}</option>)}</select></label>
        <p className="fine">学生选课后可以进入课程；正文和资料将在教师审核发布后开放。</p>
        {overview.error && <ErrorBox error={overview.error} />}
        {create.error && <ErrorBox error={create.error} />}
        {unknown && <p className="notice">创建结果待确认。请刷新课程列表核对；再次提交将使用同一个创建标识，避免重复课程。</p>}
        <div className="tags"><button className="primary" disabled={!title.trim() || create.isPending}>{create.isPending ? "正在创建…" : "保存课程"}</button>
          <button type="button" className="secondary" disabled={create.isPending} onClick={() => { create.reset(); setCreating(false); }}>收起表单</button></div>
      </form>
    </Panel>}
    {courses.isLoading ? <Loading /> : courses.error ? <ErrorBox error={courses.error} /> : !rows.length ? <Empty><BookOpen size={35} /><p>{search ? "没有匹配的课程。" : "还没有课程，点击右上角创建课程。"}</p></Empty> :
      <div className="course-management-grid">{rows.map(c => <article className="managed-course" key={c.id}>
        <div className="managed-course-cover"><BookOpen size={37} strokeWidth={1.3} /><span>C / 学习与实践</span><Badge tone={c.published_id ? "mint" : "amber"}>{c.published_id ? "已发布" : "准备中"}</Badge></div>
        <div className="managed-course-body"><h2>{c.title}</h2><p>{c.description || "尚未填写课程介绍。"}</p>
          <div className="course-meta"><span>{c.section_count} 节 · {c.lesson_count} 节正文</span><span>{c.student_count} 位学生</span></div>
          <div className="course-meta"><span>{c.document_count} 份资料 · {c.indexed_count} 份已索引</span><span>{c.problem_count} 道题目</span></div>
          <div className="course-actions"><Link className="secondary" to={courseWorkspace("materials", c.id)}><FileText size={15} />教学资料</Link><Link className="primary" to={continuePreparationHref(c.id)}>{c.published_id && !c.draft_count ? "查看与修改" : "继续备课"} →</Link><Link className="text-link" to={courseWorkspace("problems", c.id)}><BookOpen size={14} />题目管理</Link><Link className="text-link" to={courseWorkspace("graph", c.id)}><Network size={14} />知识图谱</Link><Link className="text-link" to={courseWorkspace("overview", c.id)}><BarChart3 size={14} />查看学情</Link></div>
          {c.draft_count > 0 && <small>{c.draft_count} 个版本正在编写或审核</small>}
        </div>
      </article>)}</div>}
  </>;
}
