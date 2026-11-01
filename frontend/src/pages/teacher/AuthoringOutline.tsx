import { BookOpen, FileText, Network, Plus } from "lucide-react";
import type { Curriculum, CurriculumNode } from "../../curriculumTypes";
import { readLessons } from "../../lessonTypes";

export default function AuthoringOutline({ curriculum, sectionId, nodeId, disabled, onSelect, onNew }: {
  curriculum: Curriculum; sectionId: string; nodeId: string; disabled: boolean;
  onSelect: (node: CurriculumNode) => void; onNew: () => void;
}) {
  const sorted = [...curriculum.nodes].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const chapters = sorted.filter(n => n.kind === "Chapter");
  const lessons = readLessons(curriculum);
  const row = (node: CurriculumNode) => <button type="button" key={node.id} disabled={disabled}
    aria-current={node.id === sectionId || node.id === nodeId ? "page" : undefined}
    onClick={() => onSelect(node)} className={`author-outline-row ${node.kind === "Section" ? "section" : "knowledge"}`}>
    {node.kind === "Section" ? <FileText size={14} /> : <Network size={13} />}<span>{node.name}</span>
    {node.kind === "Section" && <small>{lessons.some(l => l.section_id === node.id && l.content_revision > 0) ? "正文" : "待编写"}</small>}
  </button>;
  return <aside className="author-outline"><div className="author-outline-heading"><BookOpen size={16} /><strong>课程目录</strong><button type="button" className="text-link" disabled={disabled} onClick={onNew} aria-label="新增课程节点"><Plus size={16} /></button></div>
    <nav aria-label="教师课程目录">{chapters.map((chapter, i) => <details key={chapter.id} open>
      <summary><span>{String(i + 1).padStart(2, "0")}</span><button type="button" disabled={disabled} onClick={() => onSelect(chapter)}>{chapter.name}</button></summary>
      {sorted.filter(n => n.kind === "Section" && n.parent_id === chapter.id).map(section => <div key={section.id}>{row(section)}
        <details className="author-outline-knowledge"><summary>知识点 · {sorted.filter(n => n.parent_id === section.id).length}</summary>{sorted.filter(n => n.parent_id === section.id).map(row)}</details>
      </div>)}
      {sorted.filter(n => n.kind === "KnowledgePoint" && n.parent_id === chapter.id).map(row)}
    </details>)}
    {sorted.filter(n => n.kind !== "Chapter" && !curriculum.nodes.some(p => p.id === n.parent_id)).map(row)}</nav>
    <p className="fine">目录来自当前编辑版本。正文随整版课程审核发布。</p>
  </aside>;
}
