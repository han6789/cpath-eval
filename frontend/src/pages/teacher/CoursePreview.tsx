import { useState } from "react";
import type { CourseEdition } from "../../curriculumTypes";
import { readLessons, type LessonCatalogItem } from "../../lessonTypes";
import LessonContentPreview from "./LessonContentPreview";

export default function CoursePreview({ edition, catalog }: { edition: CourseEdition; catalog: LessonCatalogItem[] }) {
  const [selected, setSelected] = useState("");
  const curriculum = edition.curriculum;
  const sorted = [...curriculum.nodes].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const chapters = sorted.filter(n => n.kind === "Chapter");
  const sections = chapters.flatMap(ch => sorted.filter(n => n.kind === "Section" && n.parent_id === ch.id));
  const section = sections.find(s => s.id === selected) || sections[0];
  const lesson = readLessons(curriculum).find(l => l.section_id === section?.id && l.content_revision > 0);
  const studentResources = curriculum.resources.filter(r => r.visibility === "student");
  return <section aria-label="整课学生视角预览" className="author-course-preview">
    <p className="fine">第 {edition.number} 版已保存内容的预览；学生实际访问以正式发布版及资源权限为准。</p>
    <label>预览小节<select aria-label="预览课程小节" value={section?.id || ""} onChange={e => setSelected(e.target.value)}>
      {chapters.map(ch => <optgroup key={ch.id} label={ch.name}>{sections.filter(s => s.parent_id === ch.id).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>)}
    </select></label>
    {lesson ? <LessonContentPreview title={lesson.title} blocks={lesson.blocks} citations={lesson.citations}
      knowledgeIds={lesson.knowledge_ids} relationRefs={lesson.relation_refs}
      resourceLinks={lesson.resource_links.filter(link => studentResources.some(r => r.kind === link.kind && r.target_id === link.target_id))}
      resourceGaps={lesson.resource_gaps} nodes={curriculum.nodes} catalog={catalog} variant="active" />
      : <p>{section ? "这一节尚无已保存正文，请返回课程内容补充。" : "还没有可预览的小节，请先编排课程目录。"}</p>}
  </section>;
}
