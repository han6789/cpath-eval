import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CircleHelp, AlertCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "../../api";
import { searchProblems } from "../../catalogSearch";
import { Badge, ErrorBox } from "../../components";
import type { CourseEdition } from "../../curriculumTypes";
import type { CourseDocument } from "../../types";
import { hasInferenceBlocks, lessonBlockers, readLessons } from "../../lessonTypes";
import { Link } from "react-router-dom";
import { teacherHref } from "../../app/navigation";

type SectionFix = { id: string; label: string };
type Finding = { title: string; state: "ready" | "blocked" | "unknown" | "warning"; detail: string; sections?: SectionFix[] };
type CoverageQuestion = { id: string; section_id?: string | null; knowledge_points?: { id: string }[] };
export function localPublicationFindings(edition: CourseEdition): Finding[] {
  const c = edition.curriculum, chapters = c.nodes.filter(n => n.kind === "Chapter"), sections = c.nodes.filter(n => n.kind === "Section");
  const structureReady = chapters.length > 0 && sections.length > 0 && c.nodes.some(n => n.kind === "KnowledgePoint") && sections.every(s => chapters.some(ch => ch.id === s.parent_id)) && c.nodes.filter(n => n.kind === "KnowledgePoint").every(k => c.nodes.some(n => n.id === k.parent_id && ["Chapter", "Section"].includes(n.kind)));
  const lessons = readLessons(c);
  const missing = sections.filter(s => !lessons.some(l => l.section_id === s.id && l.content_revision > 0));
  const invalid = lessons.filter(l => l.content_revision > 0 && (lessonBlockers(l.blocks, l.citations).length || hasInferenceBlocks(l.blocks)));
  const pendingLessons = sections.filter(s => lessons.some(l => l.section_id === s.id && l.generations.some(g => g.disposition === "pending")));
  const pending = (c.extraction?.nodes.filter(n => n.resolution === "pending").length || 0) + (c.extraction?.relations.filter(r => r.resolution === "pending").length || 0) + lessons.reduce((n, l) => n + l.generations.filter(g => g.disposition === "pending").length, 0);
  return [
    { title: "课程结构", state: structureReady ? "ready" : "blocked", detail: `${chapters.length} 章 / ${sections.length} 节；${structureReady ? "章、节与知识点归属已核对" : "请补齐层级与知识点归属"}。环路、来源及语义以服务端校验为准。` },
    { title: "小节正文", state: sections.length && !missing.length && !invalid.length ? "ready" : "blocked", detail: `${sections.length - missing.length}/${sections.length} 节有正文；${invalid.length} 节存在内容块、引用或待核实推测问题。`, sections: [
      ...missing.map(s => ({ id: s.id, label: `编写《${s.name}》正文` })),
      ...sections.filter(s => invalid.some(l => l.section_id === s.id)).map(s => ({ id: s.id, label: `核对《${s.name}》正文` })),
    ] },
    { title: "知识候选与正文提案", state: pending ? "blocked" : "ready", detail: pending ? `${pending} 项仍待教师处置。` : "当前版本无待处置候选或正文提案。已采纳不代表已发布。", sections: pendingLessons.map(s => ({ id: s.id, label: `处理《${s.name}》的待核对提案` })) },
    { title: "审核与发布状态", state: ["approved", "published"].includes(edition.status) ? "ready" : "warning", detail: edition.status === "approved" ? "审核通过，尚未发布；需要教师明确确认。" : edition.status === "published" ? "这是已发布版本；是否学生当前可见以正式指针为准。" : "核对课程内容并明确通过审核后，再确认正式发布。" },
  ];
}

export default function PublicationCheck({ edition, dirty, onFix }: { edition: CourseEdition; dirty: boolean; onFix?: (area: string, sectionId?: string) => void }) {
  const docs = useQuery({ queryKey: ["publication-documents", edition.course_id, edition.revision], queryFn: ({ signal }) => api<CourseDocument[]>(`/teacher/materials?course_id=${encodeURIComponent(edition.course_id)}`, { signal }), retry: false });
  const management = useQuery({ queryKey: ["publication-access", edition.course_id, edition.revision], queryFn: ({ signal }) => api<{ id: string; student_count: number; published_id: string | null; number: number | null }[]>("/teacher/course-management", { signal }), retry: false });
  const catalog = useQuery({ queryKey: ["publication-resources", edition.course_id, edition.revision], queryFn: ({ signal }) => api<{ kind: string; id: string; title?: string; knowledge_ids: string[] }[]>(`/teacher/courses/${edition.course_id}/resource-catalog`, { signal }), retry: false });
  const questions = useQuery({
    queryKey: ["publication-questions", edition.course_id, edition.revision],
    queryFn: async ({ signal }) => {
      const items: CoverageQuestion[] = [];
      let total = 0;
      for (let page = 1; ; page++) {
        const result = await api<{ items: CoverageQuestion[]; total: number }>(`/teacher/courses/${encodeURIComponent(edition.course_id)}/questions?status=published&page_size=100&page=${page}`, { signal });
        if (page > 1 && total !== result.total) throw new Error("题库正在变化，请重新检查练习覆盖。");
        total = result.total;
        items.push(...result.items);
        if (items.length >= total) return items;
        if (!result.items.length) throw new Error("题库读取不完整，请重新检查。");
      }
    },
    retry: false,
  });
  const documents = !docs.isFetching && !docs.isError ? docs.data : undefined;
  const resourceCatalog = !catalog.isFetching && !catalog.isError ? catalog.data : undefined;
  const publishedQuestions = !questions.isFetching && !questions.isError ? questions.data : undefined;
  const bindings = edition.curriculum.resources;
  const docBindings = bindings.filter(r => r.kind === "document" && r.visibility === "student");
  const badDocs = documents ? docBindings.filter(b => { const d = documents.find(d => d.id === b.target_id); return !d || !d.published || d.error || d.status !== "indexed" || d.processing?.index !== "complete"; }) : [];
  const problems = bindings.filter(r => r.kind === "problem");
  const problemIds = problems.map(p => p.target_id);
  const problemFacts = useQuery({
    queryKey: ["publication-problem-facts", edition.course_id, edition.id, edition.revision, problemIds], retry: false,
    queryFn: async ({ signal }) => {
      const groups = Array.from({ length: Math.ceil(problemIds.length / 100) }, (_, i) => problemIds.slice(i * 100, (i + 1) * 100));
      const pages = await Promise.all(groups.map(ids => searchProblems({ page: 1, page_size: 100, ids, course_id: edition.course_id, edition_id: edition.id, expected_revision: edition.revision }, { signal })));
      return pages.flatMap(p => p.items);
    },
  });
  const verifiedProblems = !problemFacts.isFetching && !problemFacts.isError ? problemFacts.data : undefined;
  const historicalVerified = verifiedProblems?.filter(p => p.authoring_verification === "passed_at_publish").length ?? 0;
  const mismatched = resourceCatalog ? bindings.filter(b => { const real = resourceCatalog.find(r => r.kind === b.kind && r.id === b.target_id); return !real || (["problem", "project", "card"].includes(b.kind) && [...b.knowledge_ids].sort().join() !== [...real.knowledge_ids].sort().join()); }) : [];
  const managed = !management.isFetching && !management.isError ? management.data?.find(c => c.id === edition.course_id) : undefined;
  const refreshing = docs.isFetching || management.isFetching || catalog.isFetching || questions.isFetching || problemFacts.isFetching;
  const currentPublication = management.isFetching ? "正在读取，暂时无法确认" : !managed || (managed.published_id && managed.number === null) ? "无法确认" : managed.published_id ? `第 ${managed.number} 版` : "尚无正式发布版";
  const sections = edition.curriculum.nodes.filter(n => n.kind === "Section");
  const sectionOf = (nodeId: string): string | null => {
    let cur = edition.curriculum.nodes.find(n => n.id === nodeId);
    const seen = new Set<string>();
    while (cur && cur.kind !== "Section" && cur.parent_id && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = edition.curriculum.nodes.find(n => n.id === cur!.parent_id);
    }
    return cur?.kind === "Section" ? cur.id : null;
  };
  const problemSections = new Set<string>();
  for (const p of problems.filter(p => p.visibility === "student")) {
    const real = resourceCatalog?.find(r => r.kind === "problem" && r.id === p.target_id);
    if (!real || mismatched.includes(p)) continue;
    for (const k of p.knowledge_ids) {
      const s = sectionOf(k);
      if (s) problemSections.add(s);
    }
  }
  const questionSections = new Set<string>();
  for (const q of publishedQuestions ?? []) {
    const knowledge = q.knowledge_points ?? [];
    if (!knowledge.length || knowledge.some(k => !edition.curriculum.nodes.some(n => n.id === k.id && n.kind === "KnowledgePoint"))) continue;
    if (q.section_id) {
      if (sections.some(s => s.id === q.section_id) && knowledge.every(k => sectionOf(k.id) === q.section_id)) questionSections.add(q.section_id);
    } else {
      for (const k of knowledge) {
        const s = sectionOf(k.id);
        if (s) questionSections.add(s);
      }
    }
  }
  const uncovered = sections.filter(s => !problemSections.has(s.id) && !questionSections.has(s.id));
  const coverageUnknown = !sections.length || !resourceCatalog || !publishedQuestions;
  const findings: Finding[] = [
    { title: "保存状态", state: dirty ? "blocked" : "ready", detail: dirty ? "存在本地未保存内容；以下检查以服务器已保存版本为准。" : `服务器已保存（第 ${edition.revision} 次修订）；未发现本地未保存输入。` },
    ...localPublicationFindings(edition),
    {
      title: "练习覆盖",
      state: coverageUnknown ? "unknown" : uncovered.length ? "warning" : "ready",
      detail: !sections.length
        ? "当前版本没有小节，无法统计练习覆盖。"
        : coverageUnknown
          ? catalog.isFetching || questions.isFetching ? "正在读取题目目录与客观题列表，暂时无法确认练习覆盖。" : "无法确认：题目目录或客观题列表尚未成功读取。"
          : `${sections.length} 节中 ${sections.length - uncovered.length} 节至少有一道关联练习（客观题覆盖 ${questionSections.size} 节，编程题覆盖 ${problemSections.size} 节）。${uncovered.length ? `${uncovered.length} 节暂无练习：${uncovered.slice(0, 5).map(s => s.name).join("、")}${uncovered.length > 5 ? " 等" : ""}。建议按教学需要补充，不强制每节配题。` : "每节都有练习。"} 按当前查看版本统计已发布题目及学生可见绑定，不替代学生端访问检查。`,
    },
    { title: "学生资料可用性", state: !documents || badDocs.some(b => !documents.find(d => d.id === b.target_id)?.processing) ? "unknown" : badDocs.length ? "blocked" : "ready", detail: !documents ? docs.isFetching ? "正在读取学生资料，暂时无法确认资料可用性。" : "无法确认：资料接口尚未成功返回。" : badDocs.length ? `${badDocs.length} 份绑定资料未满足发布/索引条件，或未提供当前处理状态。` : `${docBindings.length} 份学生资料绑定已发布且当前索引完成；最终来源指纹由发布 API 复核。` },
    { title: "资源绑定与知识映射", state: !resourceCatalog ? "unknown" : mismatched.length ? "blocked" : "ready", detail: !resourceCatalog ? catalog.isFetching ? "正在读取真实资源目录，暂时无法确认资源绑定与知识映射。" : "无法确认：真实资源目录尚未成功读取。" : `${bindings.length} 条资源绑定；${mismatched.length} 条不存在或知识映射不一致。` },
    { title: "题目真实评测验证", state: problems.length ? "unknown" : "ready", detail: !problems.length ? "当前版本没有编程题绑定。" : !verifiedProblems ? problemFacts.isFetching ? "正在读取题目验证标记，暂时无法确认题目验证情况。" : "无法确认：题目验证标记尚未成功读取。" : `${problems.length} 道关联题中，${historicalVerified} 道有发布时验证标记，${problems.length - historicalVerified} 道未提供该标记。接口不提供当前内容与验证记录的可比对指纹，当前评测验证无法确认；学生曾通过不等于题目当前已验证。` },
    { title: "学生访问权限", state: !managed || managed.student_count > 0 ? "unknown" : "warning", detail: !managed ? management.isFetching ? "正在读取课程及选课统计，暂时无法确认学生访问权限。" : "无法确认：课程及选课统计尚未成功读取。" : managed.student_count === 0 ? "目前没有已选课学生。学生加入教学班后才能访问课程。" : `本教师管理范围内 ${managed.student_count} 位已选课学生。选课统计不能确认每位学生对本版全部原件及练习的实际准入，仍需学生读取接口实时判定。` },
  ];
  const fixAreas: Record<string, string> = { "保存状态": "lessons", "课程结构": "structure", "小节正文": "lessons", "资源绑定与知识映射": "resources" };
  const renderFinding = (f: Finding) => <li key={f.title} className={f.state}>{f.state === "ready" ? <CheckCircle2 size={19} /> : f.state === "blocked" || f.state === "warning" ? <AlertCircle size={19} /> : <CircleHelp size={19} />}<div><h3>{f.title}</h3><p>{f.detail}</p>
    {onFix && !!f.sections?.length && <ul>{f.sections.map(s => <li key={s.id}><button type="button" className="text-link" onClick={() => onFix("lessons", s.id)}>{s.label} →</button></li>)}</ul>}
    {onFix && f.state === "blocked" && !f.sections?.length && fixAreas[f.title] && <button type="button" className="text-link" onClick={() => onFix(fixAreas[f.title])}>去处理 →</button>}
    {f.title === "学生资料可用性" && f.state !== "ready" && (badDocs.length ? <ul>{badDocs.map(binding => <li key={binding.target_id}><Link to={teacherHref("materials", { courseId: edition.course_id, editionId: edition.id }, new URLSearchParams({ document: binding.target_id }))}>检查资料《{documents?.find(doc => doc.id === binding.target_id)?.filename ?? binding.target_id}》 →</Link></li>)}</ul> : <Link to={teacherHref("materials", { courseId: edition.course_id })}>检查教学资料 →</Link>)}
    {f.title === "练习覆盖" && <Link to={teacherHref("problems", { courseId: edition.course_id })}>管理本课题目 →</Link>}
    </div><Badge tone={f.state === "ready" ? "mint" : "amber"}>{f.state === "ready" ? "已核对" : f.state === "blocked" ? "需处理" : f.state === "warning" ? "建议补充" : "无法确认"}</Badge></li>;
  return <section className="author-publication-check" aria-label="发布前核对" aria-busy={refreshing}><header><div><span className="studio-overline">课程发布</span><h2>发布前核对</h2><p className="fine">来自当前服务器版本及实时接口。前端核对不能替代服务端版本、来源、正文上下文与发布指纹校验。</p></div><button className="secondary" disabled={refreshing} onClick={() => { void docs.refetch(); void management.refetch(); void catalog.refetch(); void questions.refetch(); void problemFacts.refetch(); }}><RefreshCw size={15} />{refreshing ? "正在检查…" : "重新检查"}</button></header>
    <p className="author-publication-current" role="status"><ShieldCheck size={17} />学生当前可见：{currentPublication}；当前查看：第 {edition.number} 版。</p>
    {[docs, catalog, management, problemFacts, questions].filter(q => !q.isFetching && q.error).map((q, i) => <ErrorBox key={i} error={q.error} />)}
    <ul className="publication-findings">{(onFix ? findings.filter(f => f.state !== "ready") : findings).map(renderFinding)}</ul>
    {onFix && <details className="publication-ready"><summary>已核对项目（{findings.filter(f => f.state === "ready").length}）</summary><ul className="publication-findings">{findings.filter(f => f.state === "ready").map(renderFinding)}</ul></details>}
    {!!verifiedProblems?.length && <details><summary>查看关联题目的真实验证标记</summary><ul>{verifiedProblems.map(p => <li key={p.id}>{p.title} · {p.authoring_verification === "passed_at_publish" ? "有历史发布验证标记" : "未提供发布验证记录"} · {p.publication_scope === "published" ? "已绑定当前正式课程" : "非当前正式课程绑定"}</li>)}</ul></details>}
  </section>;
}

export function PublishConfirmation({ edition, busy, canConfirm = true, onCancel, onConfirm }: { edition: CourseEdition; busy: boolean; canConfirm?: boolean; onCancel: () => void; onConfirm: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [accepted, setAccepted] = useState(false);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; const dialog = ref.current; dialog?.showModal(); return () => { dialog?.close(); previous?.focus(); }; }, []);
  return <dialog ref={ref} className="author-publish-dialog" aria-labelledby="publish-confirm-title" onCancel={onCancel}><h2 id="publish-confirm-title">确认发布第 {edition.number} 版？</h2><p>发布后，学生与 AI 将读取本版。旧版本与学习记录保留。本操作仍由服务器重新校验；任何冲突都必须回读核对。</p><p className="notice">发布检查中“无法确认”的项目需要人工核实，不能当作已通过。审核通过也不表示已经发布。</p>{!canConfirm && <p role="status">版本比较尚未就绪，请取消后重新核对。</p>}<label className="author-checkbox"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} />我已核对目录、正文、资料、题目和访问权限，并确认切换正式版本。</label><div className="author-dialog-actions"><button className="secondary" disabled={busy} onClick={onCancel}>取消，保持当前正式版</button><button className="primary" disabled={!accepted || busy || !canConfirm} onClick={onConfirm}>确认发布第 {edition.number} 版</button></div></dialog>;
}
