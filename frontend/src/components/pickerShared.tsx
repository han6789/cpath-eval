import { useEffect, useState } from "react";
import type { OutlineSection } from "../catalogSearchTypes";

export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function CourseSelect({
  courses,
  value,
  onChange,
}: {
  courses: { id: string; title: string }[];
  value: string;
  onChange: (courseId: string) => void;
}) {
  return (
    <label className="picker-field">
      课程
      <select
        aria-label="选择课程"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">请选择课程</option>
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </select>
    </label>
  );
}

// 知识点搜索：契约 §3.2 支持章/节筛选，且二者须归属匹配。
export function OutlineSelects({
  outline,
  chapterId,
  sectionId,
  onChapter,
  onSection,
}: {
  outline: { chapters: { id: string; name: string }[]; sections: OutlineSection[] } | null;
  chapterId: string;
  sectionId: string;
  onChapter: (chapterId: string) => void;
  onSection: (sectionId: string) => void;
}) {
  const visibleSections = outline
    ? chapterId
      ? outline.sections.filter((s) => s.chapter_id === chapterId)
      : outline.sections
    : [];
  return (
    <>
      <label className="picker-field">
        章节
        <select
          aria-label="按章节筛选"
          value={chapterId}
          onChange={(e) => onChapter(e.target.value)}
          disabled={!outline}
        >
          <option value="">全部章节</option>
          {outline?.chapters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="picker-field">
        小节
        <select
          aria-label="按小节筛选"
          value={sectionId}
          onChange={(e) => onSection(e.target.value)}
          disabled={!outline || visibleSections.length === 0}
        >
          <option value="">全部小节</option>
          {visibleSections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

// 题目搜索：契约 §3.3 只有 section_id（含义为该节已明确关联的题），没有章节参数。
export function SectionSelect({
  outline,
  value,
  onChange,
  disabled = false,
}: {
  outline: { sections: OutlineSection[] } | null;
  value: string;
  onChange: (sectionId: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="picker-field">
      小节
      <select
        aria-label="按小节筛选"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled || !outline || !outline.sections.length}
      >
        <option value="">全部小节</option>
        {outline?.sections.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PickerPagination({
  page,
  total,
  pageSize,
  onPage,
  label,
}: {
  page: number;
  total: number;
  pageSize: number;
  onPage: (page: number) => void;
  label: string;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="picker-pagination">
      <button
        type="button"
        className="secondary"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        上一页
      </button>
      <span aria-live="polite">
        {label}第 {page} / {totalPages} 页 · 共 {total} 条
      </span>
      <button
        type="button"
        className="secondary"
        disabled={page >= totalPages}
        onClick={() => onPage(page + 1)}
      >
        下一页
      </button>
    </div>
  );
}
