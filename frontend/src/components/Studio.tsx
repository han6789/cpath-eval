import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { BookOpen, Check, ChevronRight, ListTree } from "lucide-react";
import { sectionHref, type CourseStructure } from "../studentLearningTypes";

/** Decorative course identity, never a preview of generated content or progress. */
export function CourseCover({ compact = false }: { compact?: boolean }) {
  return <div className={`studio-course-cover${compact ? " compact" : ""}`} aria-hidden="true">
    <span className="cover-bracket">&#123;</span><span className="cover-c">C<span>LANGUAGE</span></span><span className="cover-bracket">&#125;</span>
    <div className="cover-caption"><span>知识连接实践</span><span>CPATH / LEARN</span></div>
  </div>;
}

export function StudioHeading({ label, title, children, action }: { label: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return <header className="studio-section-heading"><div><span className="studio-overline">{label}</span><h2>{title}</h2>{children && <p>{children}</p>}</div>{action}</header>;
}

export function LearningOutline({ structure, courseId, sectionId, readSectionIds = [] }: {
  structure: CourseStructure; courseId: string; sectionId: string; readSectionIds?: string[];
}) {
  const [open, setOpen] = useState(() => typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1180px)").matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(min-width: 1180px)");
    const change = () => setOpen(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  const chapters = structure.nodes.filter(n => n.kind === "Chapter").sort((a, b) => a.position - b.position);
  const sections = structure.nodes.filter(n => n.kind === "Section").sort((a, b) => a.position - b.position);
  return <details className="studio-learning-outline" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><ListTree size={17} /><strong>课程目录</strong><span>{sections.length} 小节</span></summary>
    <nav aria-label="小节学习目录">{chapters.map((chapter, i) => <div className="outline-chapter" key={chapter.id}>
      <p><span>{String(i + 1).padStart(2, "0")}</span>{chapter.name}</p>
      {sections.filter(s => s.parent_id === chapter.id).map(s => <Link key={s.id} aria-current={s.id === sectionId ? "page" : undefined} to={sectionHref(courseId, s.id, structure.edition_id)}>
        {readSectionIds.includes(s.id) ? <Check size={14} /> : <BookOpen size={14} />}<span>{s.name}</span><ChevronRight size={13} />
      </Link>)}
    </div>)}</nav>
  </details>;
}
