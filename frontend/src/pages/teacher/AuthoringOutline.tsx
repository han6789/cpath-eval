import { ArrowDown, ArrowUp, BookOpen, FileText, GripVertical, Network, Plus } from "lucide-react";
import { useState } from "react";
import type { Curriculum, CurriculumNode } from "../../curriculumTypes";
import { readLessons } from "../../lessonTypes";

export function canRemoveOutlineNode(curriculum: Curriculum, id: string) {
  return !curriculum.nodes.some(n => n.parent_id === id)
    && !curriculum.relations.some(r => r.source === id || r.target === id)
    && !curriculum.resources.some(r => r.knowledge_ids.includes(id) || r.skill_ids?.includes(id))
    && !readLessons(curriculum).some(l => l.section_id === id || l.knowledge_ids.includes(id)
      || l.relation_refs.some(r => r.source === id || r.target === id));
}

export default function AuthoringOutline({ curriculum, courseId, sectionId, nodeId, disabled, onSelect, onNew, onReorder, onRename, onAdd, onRemove }: {
  curriculum: Curriculum; sectionId: string; nodeId: string; disabled: boolean;
  courseId?: string;
  onSelect: (node: CurriculumNode) => void; onNew: () => void;
  onReorder?: (id: string, targetId: string) => void;
  onRename?: (id: string, value: string) => void;
  onAdd?: (kind: "Chapter" | "Section", parentId: string, value: string, after?: string) => void;
  onRemove?: (id: string) => void;
}) {
  const [dragged, setDragged] = useState("");
  const [openMenu, setOpenMenu] = useState("");
  const [editing, setEditing] = useState<{ id?: string; kind?: "Chapter" | "Section"; parent?: string; after?: string; value: string } | null>(null);
  const sorted = [...curriculum.nodes].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const chapters = sorted.filter(n => n.kind === "Chapter");
  const lessons = readLessons(curriculum);
  const editor = <form className="author-outline-inline" onSubmit={e => {
    e.preventDefault();
    if (!editing?.value.trim() || disabled || !onRename) return;
    if (editing.id) onRename(editing.id, editing.value);
    else if (editing.kind && editing.parent) onAdd?.(editing.kind, editing.parent, editing.value, editing.after);
    setEditing(null);
  }}>
    <input autoFocus aria-label={editing?.id ? "目录项新名称" : "新目录项名称"} maxLength={200} required
      disabled={disabled || !onRename} value={editing?.value || ""} onChange={e => setEditing(value => value ? { ...value, value: e.target.value } : value)}
      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setEditing(null); } }} />
    <button type="submit" className="secondary" disabled={disabled || !onRename || !editing?.value.trim()}>确定</button>
    <button type="button" className="text-link" onClick={() => setEditing(null)}>取消</button>
  </form>;
  const menu = (node: CurriculumNode) => onRename && <div className="author-outline-menu">
    <button type="button" aria-label={`${node.name}的目录操作`} aria-expanded={openMenu === node.id} title="目录操作"
      onClick={e => { e.preventDefault(); e.stopPropagation(); setOpenMenu(id => id === node.id ? "" : node.id); }}>···</button>
    {openMenu === node.id && <div onClick={() => setOpenMenu("")}>
      <button type="button" disabled={disabled} onClick={() => setEditing({ id: node.id, value: node.name })}>重命名</button>
      {node.kind === "Chapter" && <button type="button" disabled={disabled} onClick={() => setEditing({ kind: "Section", parent: node.id, value: "" })}>添加小节</button>}
      {node.kind === "Section" && <button type="button" disabled={disabled} onClick={() => setEditing({ kind: "Section", parent: node.parent_id!, after: node.id, value: "" })}>下方添加小节</button>}
      <button type="button" disabled={disabled || !canRemoveOutlineNode(curriculum, node.id)}
        title="仅可删除没有子节点、正文和关联的目录项" onClick={() => onRemove?.(node.id)}>删除空目录项</button>
    </div>}
  </div>;
  const controls = (node: CurriculumNode) => {
    if (!onReorder || !["Chapter", "Section"].includes(node.kind)) return null;
    const siblings = sorted.filter(n => n.kind === node.kind && n.parent_id === node.parent_id);
    const index = siblings.findIndex(n => n.id === node.id);
    return <span className="author-outline-order"><GripVertical size={12} aria-hidden="true" />{[-1, 1].map(delta => <button type="button" key={delta}
      aria-label={`${delta < 0 ? "上移" : "下移"}${node.name}`} disabled={disabled || !siblings[index + delta]}
      onClick={e => { e.preventDefault(); e.stopPropagation(); onReorder(node.id, siblings[index + delta].id); }}>
      {delta < 0 ? <ArrowUp size={12} /> : <ArrowDown size={12} />}</button>)}</span>;
  };
  const dragProps = (node: CurriculumNode) => ({
    draggable: !!onReorder && !disabled,
    onDragStart: (e: React.DragEvent) => { e.stopPropagation(); e.dataTransfer.setData("text/plain", node.id); setDragged(node.id); },
    onDragEnd: () => setDragged(""),
    onDragOver: (e: React.DragEvent) => {
      const source = sorted.find(n => n.id === dragged);
      if (source?.kind === node.kind && source.parent_id === node.parent_id) { e.preventDefault(); e.stopPropagation(); }
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); e.stopPropagation();
      const source = sorted.find(n => n.id === dragged);
      if (!disabled && source?.kind === node.kind && source.parent_id === node.parent_id) onReorder?.(source.id, node.id);
      setDragged("");
    },
  });
  const row = (node: CurriculumNode) => <button type="button" key={node.id} disabled={disabled}
    aria-current={node.id === sectionId || node.id === nodeId ? "page" : undefined}
    onClick={() => onSelect(node)} className={`author-outline-row ${node.kind === "Section" ? "section" : "knowledge"}`}>
    {node.kind === "Section" ? <FileText size={14} /> : <Network size={13} />}<span>{node.name}</span>
    {node.kind === "Section" && <small>{lessons.some(l => l.section_id === node.id && l.content_revision > 0) ? "正文" : "待编写"}</small>}
  </button>;
  return <aside className="author-outline"><div className="author-outline-heading"><BookOpen size={16} /><strong>课程目录</strong><button type="button" className="text-link" disabled={disabled} onClick={onNew} aria-label="新增课程节点"><Plus size={16} /></button></div>
    <nav aria-label="教师课程目录">{chapters.map((chapter, i) => <details key={chapter.id} open>
      <summary {...dragProps(chapter)}><span>{String(i + 1).padStart(2, "0")}</span><button type="button" disabled={disabled} onClick={() => onSelect(chapter)}>{chapter.name}</button>{controls(chapter)}{menu(chapter)}</summary>
      {editing?.id === chapter.id && editor}
      {sorted.filter(n => n.kind === "Section" && n.parent_id === chapter.id).map(section => <div key={section.id}><div className="author-outline-item" {...dragProps(section)}>{row(section)}{controls(section)}{menu(section)}</div>
        {editing?.id === section.id && editor}
        <details className="author-outline-knowledge"><summary>知识点 · {sorted.filter(n => n.parent_id === section.id).length}</summary>{sorted.filter(n => n.parent_id === section.id).map(row)}</details>
      </div>)}
      {sorted.filter(n => n.kind === "KnowledgePoint" && n.parent_id === chapter.id).map(row)}
      {onAdd && !sorted.some(n => n.kind === "Section" && n.parent_id === chapter.id) && <button type="button" className="text-link" disabled={disabled} onClick={() => setEditing({ kind: "Section", parent: chapter.id, value: "" })}>为{chapter.name}添加第一节</button>}
    </details>)}
    {sorted.filter(n => n.kind !== "Chapter" && !curriculum.nodes.some(p => p.id === n.parent_id)).map(row)}</nav>
    {onAdd && <button type="button" className="secondary author-add-chapter" disabled={disabled} onClick={() => setEditing({ kind: "Chapter", parent: courseId || chapters[0]?.parent_id || "", value: "" })}><Plus size={14} />添加章节</button>}
    {editing && !editing.id && editor}
    <p className="fine">{onReorder ? "拖动或用箭头排序，目录操作在右侧菜单中。修改后自动保存草稿。" : "目录来自当前编辑版本。正文随整版课程审核发布。"}</p>
  </aside>;
}
