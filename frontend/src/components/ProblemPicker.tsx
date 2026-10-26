import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Badge, Empty, ErrorBox } from "../components";
import { statusLabel } from "../api";
import { loadCourseOutline, searchProblems } from "../catalogSearch";
import type {
  CourseOutline,
  ProblemSearchItem,
} from "../catalogSearchTypes";
import KnowledgePicker, { type KnowledgeSelection } from "./KnowledgePicker";
import {
  CourseSelect,
  SectionSelect,
  PickerPagination,
  useDebouncedValue,
} from "./pickerShared";
import "./picker.css";

const PAGE_SIZE = 20;

export type ProblemSelection = { id: string; title?: string };

export type ProblemPickerProps = {
  role?: "teacher" | "student";
  courses: { id: string; title: string }[];
  initialCourseId?: string;
  allowCourseChange?: boolean;
  outline?: CourseOutline | null;
  draftScope?: { edition_id: string; expected_revision: number } | null;
  // 教师按小节筛选的含义是“当前课程版已明确关联该节的题”，与知识点筛选相互独立。
  showSectionFilter?: boolean;
  selection: ProblemSelection[];
  onChange: (selection: ProblemSelection[]) => void;
  searchLabel?: string;
  compact?: boolean;
};

const SCOPE_LABELS: Record<ProblemSearchItem["publication_scope"], string> = {
  published: "已发布",
  teacher_only: "未入课程版",
  legacy_compatibility: "legacy 兼容",
};
const VERIFICATION_LABELS: Record<
  ProblemSearchItem["authoring_verification"],
  string
> = {
  passed_at_publish: "发布前已验证",
  legacy_unverified: "历史题未验证",
};

function studentStatus(item: ProblemSearchItem): string {
  if (item.has_accepted) return "已通过（历史正式评测）";
  if (item.latest_status)
    return `最近评测：${statusLabel[item.latest_status] ?? item.latest_status}`;
  return "暂无评测记录";
}

export default function ProblemPicker({
  role = "teacher",
  courses,
  initialCourseId = "",
  allowCourseChange = true,
  outline,
  draftScope = null,
  showSectionFilter = false,
  selection,
  onChange,
  searchLabel = "搜索题目（标题、ID、题面、知识点）",
  compact = false,
}: ProblemPickerProps) {
  const [courseId, setCourseId] = useState(
    initialCourseId || (courses.length === 1 ? courses[0].id : ""),
  );
  const [q, setQ] = useState("");
  const keyword = useDebouncedValue(q, 300);
  const [difficulty, setDifficulty] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [knowledgeFilter, setKnowledgeFilter] = useState<KnowledgeSelection[]>([]);
  const [page, setPage] = useState(1);
  const [scopeNotice, setScopeNotice] = useState<string | null>(null);
  const [knowledgeFilterOpen, setKnowledgeFilterOpen] = useState(false);

  const requireCourse = courses.length > 0;
  const courseReady = !requireCourse || !!courseId;

  useEffect(() => {
    if (!courseId && courses.length === 1) setCourseId(courses[0].id);
  }, [courseId, courses]);

  const outlineQuery = useQuery({
    queryKey: ["catalog-outline", courseId],
    queryFn: ({ signal }) => loadCourseOutline(courseId, { signal }),
    enabled: courseReady && !!courseId && outline === undefined,
    retry: false,
  });
  const activeOutline = outline !== undefined ? outline : (outlineQuery.data ?? null);

  const knowledgeIds = useMemo(
    () => Array.from(new Set(knowledgeFilter.map((k) => k.id))),
    [knowledgeFilter],
  );

  const listQuery = useQuery({
    queryKey: [
      "catalog-search",
      "problems",
      courseId,
      keyword,
      difficulty,
      showSectionFilter ? sectionId : "",
      knowledgeIds.join("|"),
      page,
      draftScope?.edition_id ?? null,
      draftScope?.expected_revision ?? null,
    ],
    queryFn: ({ signal }) =>
      searchProblems(
        {
          page,
          page_size: PAGE_SIZE,
          q: keyword,
          course_id: courseId || undefined,
          difficulty: difficulty ? Number(difficulty) : undefined,
          section_id: showSectionFilter ? sectionId || undefined : undefined,
          knowledge_ids: knowledgeIds,
          edition_id: draftScope?.edition_id,
          expected_revision: draftScope?.expected_revision,
        },
        { signal },
      ),
    enabled: courseReady,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const scopeRevision = listQuery.data?.scope.edition_revision ?? null;
  const lastScopeRevision = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (scopeRevision === null) return;
    if (
      lastScopeRevision.current !== undefined &&
      lastScopeRevision.current !== scopeRevision &&
      page !== 1
    ) {
      setPage(1);
      setScopeNotice("课程版本已更新，已回到第 1 页，请重新确认结果。");
    }
    lastScopeRevision.current = scopeRevision;
  }, [scopeRevision, page]);

  const changeCourse = (id: string) => {
    setCourseId(id);
    setSectionId("");
    setKnowledgeFilter([]);
    setPage(1);
    setScopeNotice(null);
  };
  const resetToFirstPage = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setPage(1);
    setScopeNotice(null);
  };

  const selectedIds = useMemo(() => new Set(selection.map((s) => s.id)), [selection]);

  const unresolvedIds = useMemo(
    () =>
      Array.from(new Set(selection.filter((s) => !s.title).map((s) => s.id))).slice(0, 100),
    [selection],
  );
  const resolveQuery = useQuery({
    queryKey: ["catalog-search", "problems-resolve", unresolvedIds.join("|")],
    queryFn: ({ signal }) =>
      searchProblems({ page: 1, page_size: 100, ids: unresolvedIds }, { signal }),
    enabled: unresolvedIds.length > 0,
    retry: false,
  });
  const resolvedById = useMemo(() => {
    const map = new Map<string, ProblemSearchItem>();
    resolveQuery.data?.items.forEach((item) => map.set(item.id, item));
    return map;
  }, [resolveQuery.data]);

  const toggle = (item: ProblemSearchItem) => {
    if (selectedIds.has(item.id)) {
      onChange(selection.filter((s) => s.id !== item.id));
      return;
    }
    onChange([...selection, { id: item.id, title: item.title }]);
  };
  const remove = (id: string) => onChange(selection.filter((s) => s.id !== id));

  const items = listQuery.data?.items ?? [];
  return (
    <div className={`picker${compact ? " picker-compact" : ""}`}>
      <div className="picker-toolbar">
        {allowCourseChange && (
          <CourseSelect courses={courses} value={courseId} onChange={changeCourse} />
        )}
        <SectionSelect
          outline={activeOutline}
          value={showSectionFilter ? sectionId : ""}
          onChange={(id) => resetToFirstPage(setSectionId)(id)}
          disabled={!showSectionFilter}
        />
        <label className="picker-field">
          难度
          <select
            aria-label="按难度筛选"
            value={difficulty}
            onChange={(e) => resetToFirstPage(setDifficulty)(e.target.value)}
          >
            <option value="">全部难度</option>
            {[1, 2, 3, 4, 5].map((d) => (
              <option key={d} value={d}>
                难度 {d}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details
        className="picker-knowledge-filter"
        onToggle={(e) => setKnowledgeFilterOpen((e.target as HTMLDetailsElement).open)}
      >
        <summary>
          按知识点筛选
          {knowledgeFilter.length > 0 ? `（已选 ${knowledgeFilter.length}）` : ""}
        </summary>
        {knowledgeFilterOpen && (
          <KnowledgePicker
            key={courseId || "global"}
            compact
            role={role}
            courses={courses}
            initialCourseId={courseId}
            allowCourseChange={false}
            outline={activeOutline ?? undefined}
            selection={knowledgeFilter}
            onChange={(next) => resetToFirstPage(setKnowledgeFilter)(next)}
            searchLabel="按知识点筛选题目"
          />
        )}
      </details>
      <div className="picker-search">
        <input
          type="search"
          aria-label={searchLabel}
          placeholder="搜索标题、ID、题面或知识点"
          value={q}
          disabled={!courseReady}
          onChange={(e) => resetToFirstPage(setQ)(e.target.value)}
        />
        {q && (
          <button
            type="button"
            className="text-link"
            onClick={() => resetToFirstPage(setQ)("")}
          >
            清空
          </button>
        )}
      </div>
      {selection.length > 0 && (
        <ul className="picker-tags" aria-label="已选题目">
          {selection.map((s) => {
            const title =
              s.title ?? resolvedById.get(s.id)?.title ?? null;
            return (
              <li key={s.id} className={title ? "picker-tag" : "picker-tag missing"}>
                {title ? <span>{title}</span> : <span>已失效/无权限</span>}
                {!title && <small>{s.id}</small>}
                <button
                  type="button"
                  aria-label={`移除题目 ${title ?? s.id}`}
                  onClick={() => remove(s.id)}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {scopeNotice && (
        <p className="notice" role="status">
          {scopeNotice}
        </p>
      )}
      {!courseReady ? (
        <Empty>请先选择课程，再搜索题目。</Empty>
      ) : listQuery.isLoading ? (
        <p className="picker-state" role="status">
          正在搜索题目…
        </p>
      ) : listQuery.isError ? (
        <div className="picker-retry">
          <ErrorBox error={listQuery.error} />
          <button type="button" className="secondary" onClick={() => listQuery.refetch()}>
            重试
          </button>
        </div>
      ) : items.length === 0 ? (
        <Empty>没有匹配的题目，请调整关键词或筛选条件。</Empty>
      ) : (
        <ul className="picker-results">
          {items.map((item) => {
            const isSelected = selectedIds.has(item.id);
            return (
              <li key={item.id} className="picker-result">
                <div className="picker-result-main">
                  <p>
                    <strong>{item.title}</strong>{" "}
                    <small className="muted">{item.id}</small>{" "}
                    <Badge tone="mint">难度 {item.difficulty}/5</Badge>{" "}
                    {item.is_demo && <Badge>演示</Badge>}
                  </p>
                  {role === "teacher" ? (
                    <p className="fine">
                      {SCOPE_LABELS[item.publication_scope]} ·{" "}
                      {VERIFICATION_LABELS[item.authoring_verification]}
                    </p>
                  ) : (
                    <p className="fine">{studentStatus(item)}</p>
                  )}
                  {item.knowledge_tags.length > 0 && (
                    <div className="tags">
                      {item.knowledge_tags.map((tag) => (
                        <Badge key={tag.id}>{tag.name}</Badge>
                      ))}
                    </div>
                  )}
                  {item.description_excerpt && (
                    <p className="fine">{item.description_excerpt}</p>
                  )}
                </div>
                <button
                  type="button"
                  className={isSelected ? "secondary" : "primary"}
                  aria-pressed={isSelected}
                  aria-label={`${isSelected ? "取消关联" : "选择"}题目 ${item.title}`}
                  onClick={() => toggle(item)}
                >
                  {isSelected ? "取消关联" : "选择"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {courseReady && !listQuery.isError && (listQuery.data?.total ?? 0) > 0 && (
        <PickerPagination
          page={page}
          total={listQuery.data?.total ?? 0}
          pageSize={PAGE_SIZE}
          onPage={setPage}
          label="题目 "
        />
      )}
    </div>
  );
}
