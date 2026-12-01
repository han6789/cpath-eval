import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Route } from "lucide-react";
import { api } from "../../api";
import { Badge, Empty, ErrorBox, Loading } from "../../components";
import { LEVEL_LABEL, MODE_LABEL, useAdaptiveLearner, type AdaptiveOverview } from "./api";
import "./adaptive-learning.css";

export default function TeacherAdaptiveOverview({ courseId, studentId, classId, editionId }: {
  courseId?: string; studentId?: string; classId?: string; editionId?: string;
}) {
  const me = useAdaptiveLearner();
  const query = useQuery({ queryKey: ["adaptive-overview", me?.id, courseId, classId || null, studentId || null, editionId || null], queryFn: async ({ signal }) => {
    const params = new URLSearchParams();
    if (classId) params.set("class_id", classId);
    if (editionId) params.set("expected_edition_id", editionId);
    const overview = await api<AdaptiveOverview>(`/teacher/courses/${encodeURIComponent(courseId!)}/adaptive-overview${params.size ? `?${params}` : ""}`, { signal });
    if (!overview || overview.course_id !== courseId) throw new Error("学习路线返回的课程范围与当前选择不一致，请重新读取。");
    if (overview.class_id !== (classId || null)) throw new Error("学习路线返回的班级范围与当前选择不一致，请重新读取。");
    if (editionId && overview.edition_id !== editionId) throw new Error("学习路线返回的课程版本与当前选择不一致，请重新读取。");
    return overview;
  }, enabled: !!courseId && !!me?.id, retry: false, refetchOnWindowFocus: true, staleTime: 0,
    refetchInterval: () => document.hidden ? false : 15000 });
  if (!courseId) return null;
  const students = (query.data?.students ?? []).filter(student => !studentId || student.id === studentId);
  const summary = studentId ? { students: students.length, started: students.filter(student => student.status === "active").length,
    needs_support: students.filter(student => student.needs_support).length,
    needs_attention: students.filter(student => student.needs_attention ?? (student.needs_support || !!student.pending_reassessment_count)).length,
    pending_reassessment: students.filter(student => !!student.pending_reassessment_count).length } : query.data?.summary;
  return <section className="adaptive-teacher-overview"><header className="adaptive-teacher-heading"><Route size={24} /><div><h2>{studentId ? "看看这位学生学到哪一步" : "看看每个人学到哪一步"}</h2><p>区分学习困难、到期复习和课程内容缺口，选择相应的教学动作。</p></div></header>
    {query.isLoading ? <Loading /> : query.error ? <><ErrorBox error={query.error} /><button className="secondary" onClick={() => void query.refetch()}>重新读取学习路线</button></> : query.data ? <>
      <div className="adaptive-teacher-counts"><div><strong>{summary!.students}</strong><span>{studentId ? "当前筛选学生" : classId ? "当前班级学生" : "本课程学生"}</span></div><div><strong>{summary!.started}</strong><span>已开始学习</span></div><div><strong>{summary!.needs_attention ?? summary!.needs_support}</strong><span>建议关注</span></div></div>
      {!!summary?.pending_reassessment && <p>{summary.pending_reassessment} 位学生有已订正、待独立复评的知识点。</p>}
      {!studentId && query.data.gaps.length > 0 && <section className="adaptive-interventions" aria-label="需要教学支持的知识点"><h3>这些知识点需要跟进</h3>{query.data.gaps.map(gap => <article key={gap.knowledge_id}><strong>{gap.title} · {gap.students} 人</strong><p>{gap.support_students ?? gap.students} 人需要支持 · {gap.pending_reassessment_students ?? 0} 人待独立复评 · {gap.review_due_students ?? 0} 人到了复习时间 · {gap.code_support_students ?? 0} 人需要代码订正{gap.available_difficulties?.length ? ` · 现有题目难度 ${gap.available_difficulties.join("、")}` : ""}</p><nav>{gap.actions?.map(action => <Link className="text-link" key={`${action.href}:${action.label}`} to={action.href}>{action.label} →</Link>)}</nav></article>)}</section>}
      {!!query.data.content_gaps?.length && <section className="adaptive-content-gaps" aria-label="课程内容待补齐"><h3>先补齐课程内容</h3><p className="fine">这些缺口属于课程，与当前筛选的学生无关。</p>{query.data.content_gaps.map(gap => <article key={gap.id}><strong>{gap.title}</strong><p>{gap.reason}</p><Link className="text-link" to={gap.action.href}>{gap.action.label} →</Link></article>)}</section>}
      {!students.length ? <Empty>{studentId ? "该学生在本课程中暂无可查看的选课记录。" : "本课程还没有可查看的选课学生。"}</Empty> : <div className="table-scroll"><table><thead><tr><th>学生</th><th>学习方式</th><th>当前节奏</th><th>本轮进度</th><th>独立证据覆盖</th><th>当前知识点</th><th>教学动作</th></tr></thead><tbody>{students.map(student => <tr key={student.id}><td>{student.display_name}</td><td>{student.mode ? MODE_LABEL[student.mode] : "尚未开始"}</td><td>{student.level ? LEVEL_LABEL[student.level] : "等待真实检查"}</td><td>{student.completed} / {student.total}</td><td>{student.observed_concepts === undefined ? "等待独立检查" : `${student.observed_concepts} / ${student.total} 个知识点`}</td><td>{student.current_title || "—"}</td><td>{student.data_available === false ? <Badge tone="amber">课程内容待修复，暂不能汇总能力</Badge> : <>{student.needs_support && (student.support_concepts === undefined ? !student.execution_support_count : student.support_concepts > 0) && <Badge tone="amber">建议给予基础支持</Badge>}{!!student.execution_support_count && <p>{student.execution_support_count} 项代码订正待跟进</p>}{!!student.pending_reassessment_count && <p>{student.pending_reassessment_count} 个知识点已订正，待独立复评</p>}{!!student.review_due_count && <p>{student.review_due_count} 个知识点待复习</p>}{!student.needs_support && !student.pending_reassessment_count && !student.review_due_count && !student.execution_support_count && <p>{student.status === "not_started" ? "尚无学习记录" : "按当前安排继续"}</p>}</>}{student.detail_href && <Link className="text-link" to={student.detail_href}>查看个人证据 →</Link>}{student.actions?.filter(action => action.href !== student.detail_href).map(action => <Link className="text-link" key={`${action.href}:${action.label}`} to={action.href}>{action.label} →</Link>)}</td></tr>)}</tbody></table></div>}
      <p className="fine">{query.data.notices.join(" ") || "学习路线进度用于教学支持，不合成为成绩，不给学生贴固定能力标签。"}</p>
    </> : null}
  </section>;
}
