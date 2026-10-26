import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Empty, ErrorBox } from "../components";
import { loadCourseOutline, searchKnowledge } from "../catalogSearch";
import type {
  CourseOutline,
  KnowledgeSearchItem,
} from "../catalogSearchTypes";
import {
  CourseSelect,
  OutlineSelects,
  PickerPagination,
  useDebouncedValue,
} from "./pickerShared";
import "./picker.css";

const PAGE_SIZE = 20;

export type KnowledgeSelection = {
  id: string;
  name?: string;
  chapter_name?: string | null;
  section_name?: string | null;
  course_id?: string | null;
  description_excerpt?: string;
};

export type KnowledgePickerProps = {
  role?: "teacher" | "student";
  courses: { id: string; title: string }[];
  initialCourseId?: string;
  allowCourseChange?: boolean;
  // 传入 undefined 时组件自行读取结构；传入 null/对象则覆盖为外部提供的章节大纲。
  outline?: CourseOutline | null;
  draftScope?: { edition_id: string; expected_revision: number } | null;
  selection: KnowledgeSelection[];
  onChange: (selection: KnowledgeSelection[]) => void;
  searchLabel?: string;
  compact?: boolean;
  disabled?: boolean;
  maxSelection?: number;
  requirePersisted?: boolean;
};

function selectionPath(item: {
  chapter_name?: string | null;
  section_name?: string | null;
}): string {
  return [item.chapter_name, item.section_name].filter(Boolean).join(" / ");
}

export default function KnowledgePicker({
  role = "teacher",
  courses,
  initialCourseId = "",
  allowCourseChange = true,
  outline,
  draftScope = null,
  selection,
  onChange,
  searchLabel = "搜索知识点（名称、ID、描述）",
  compact = false,
  disabled = false,
  maxSelection,
  // 题目/资料等 SQL 外键只允许本课已发布/legacy 范围内且 persisted 的知识点（契约 §3.2）。
  requirePersisted = false,
}: KnowledgePickerProps) {
  const actor = useQueryClient().getQueryData<{id: string}>(["me"])?.id ?? "anonymous";
  const [courseId, setCourseId] = useState(
    initialCourseId || (courses.length === 1 ? courses[0].id : ""),
  );
  const [q, setQ] = useState("");
  const keyword = useDebouncedValue(q, 300);
  const [chapterId, setChapterId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [page, setPage] = useState(1);
  const [scopeNotice, setScopeNotice] = useState<string | null>(null);

  const requireCourse = courses.length > 0;
  const courseReady = !requireCourse || !!courseId;

  useEffect(() => {
    if (!courseId && courses.length === 1) setCourseId(courses[0].id);
  }, [courseId, courses]);

  const outlineQuery = useQuery({
    queryKey: ["catalog-outline", actor, courseId],
    queryFn: ({ signal }) => loadCourseOutline(courseId, { signal }),
    enabled: !disabled && courseReady && !!courseId && outline === undefined,
    retry: false,
  });
  const activeOutline = outline !== undefined ? outline : (outlineQuery.data ?? null);

  const listQuery = useQuery({
    queryKey: [
      "catalog-search",
      actor,
      "knowledge",
      courseId,
      keyword,
      chapterId,
      sectionId,
      page,
      draftScope?.edition_id ?? null,
      draftScope?.expected_revision ?? null,
      activeOutline?.edition_id ?? null,
    ],
    queryFn: ({ signal }) =>
      searchKnowledge(
        {
          page,
          page_size: PAGE_SIZE,
          q: keyword,
          course_id: courseId || undefined,
          chapter_id: chapterId || undefined,
          section_id: sectionId || undefined,
          edition_id: draftScope?.edition_id,
          expected_revision: draftScope?.expected_revision,
          expected_edition_id: !draftScope ? activeOutline?.edition_id ?? undefined : undefined,
        },
        { signal },
      ),
    enabled: !disabled && courseReady,
    retry: false,
  });

  // 契约：分页翻页若 scope 版本变化回第 1 页提示更新。
  const scopeRevision = listQuery.data ? JSON.stringify(listQuery.data.scope) : null;
  const lastScopeRevision = useRef<string | null | undefined>(undefined);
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
    setChapterId("");
    setSectionId("");
    setPage(1);
    setScopeNotice(null);
  };
  const changeChapter = (id: string) => {
    setChapterId(id);
    if (id && sectionId) {
      const section = activeOutline?.sections.find((s) => s.id === sectionId);
      if (section && section.chapter_id !== id) setSectionId("");
    }
    setPage(1);
  };
  const changeSection = (id: string) => {
    setSectionId(id);
    setPage(1);
  };
  const changeKeyword = (value: string) => {
    setQ(value);
    setPage(1);
    setScopeNotice(null);
  };

  const selectedIds = useMemo(() => new Set(selection.map((s) => s.id)), [selection]);

  // 已选项精确回读（ids）：父组件只给 ID 时补齐名称/归属；回读无结果显示已失效。
  const unresolvedIds = useMemo(
    () =>
      Array.from(new Set(selection.map((s) => s.id))),
    [selection],
  );
  const resolveQuery = useQuery({
    queryKey: ["catalog-search", "knowledge-resolve", actor, courseId, draftScope?.edition_id, draftScope?.expected_revision, activeOutline?.edition_id, unresolvedIds.join("|")],
    queryFn: async ({ signal }) => {
      const pages = [];
      for (let start = 0; start < unresolvedIds.length; start += 100) {
        pages.push(await searchKnowledge({
          page: 1, page_size: 100, ids: unresolvedIds.slice(start, start + 100), course_id: courseId || undefined,
          edition_id: draftScope?.edition_id, expected_revision: draftScope?.expected_revision,
          expected_edition_id: !draftScope ? activeOutline?.edition_id ?? undefined : undefined,
        }, { signal }));
      }
      return { ...pages[0], items: pages.flatMap(page => page.items) };
    },
    enabled: !disabled && courseReady && unresolvedIds.length > 0,
    retry: false,
  });
  const resolvedById = useMemo(() => {
    const map = new Map<string, KnowledgeSearchItem>();
    resolveQuery.data?.items.forEach((item) => map.set(item.id, item));
    return map;
  }, [resolveQuery.data]);

  const toggle = (item: KnowledgeSearchItem) => {
    if (selectedIds.has(item.id)) {
      onChange(selection.filter((s) => s.id !== item.id));
      return;
    }
    onChange([
      ...selection,
      {
        id: item.id,
        name: item.name,
        chapter_name: item.chapter_name,
        section_name: item.section_name,
        course_id: item.course_id,
        description_excerpt: item.description_excerpt,
      },
    ]);
  };
  const remove = (id: string) => onChange(selection.filter((s) => s.id !== id));

  const items = listQuery.data?.items ?? [];
  return (
    <fieldset disabled={disabled} className={`picker${compact ? " picker-compact" : ""}`}>
      <div className="picker-toolbar">
        {allowCourseChange && (
          <CourseSelect courses={courses} value={courseId} onChange={changeCourse} />
        )}
        <OutlineSelects
          outline={activeOutline}
          chapterId={chapterId}
          sectionId={sectionId}
          onChapter={changeChapter}
          onSection={changeSection}
        />
      </div>
      {outline !== undefined && !activeOutline && courseReady && courseId && (
        <p className="fine muted">当前课程没有可用的章节结构，仅支持关键词搜索。</p>
      )}
      {outline === undefined && outlineQuery.isError && (
        <p className="fine muted">章节结构读取失败，仍可按关键词搜索。</p>
      )}
      <div className="picker-search">
        <input
          type="search"
          aria-label={searchLabel}
          placeholder="搜索名称、ID 或描述关键词"
          value={q}
          disabled={!courseReady}
          onChange={(e) => changeKeyword(e.target.value)}
        />
        {q && (
          <button
            type="button"
            className="text-link"
            onClick={() => changeKeyword("")}
          >
            清空
          </button>
        )}
      </div>
      {selection.length > 0 && (
        <ul className="picker-tags" aria-label="已选知识点">
          {selection.map((s) => {
            const found = resolveQuery.isSuccess ? resolvedById.get(s.id) : disabled && s.name ? s : null;
            return (
              <li key={s.id} className={found ? "picker-tag" : "picker-tag missing"}>
                {found ? (
                  <>
                    <span>{found.name}</span>
                    {(found.chapter_name || found.section_name) && (
                      <small>{selectionPath(found)}</small>
                    )}
                  </>
                ) : (
                  <>
                    <span>{resolveQuery.isSuccess ? "已失效/无权限" : "正在核对/尚未确认"}</span>
                    <small>{s.id}</small>
                  </>
                )}
                <button
                  type="button"
                  aria-label={`移除知识点 ${found?.name ?? s.id}`}
                  onClick={() => remove(s.id)}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {resolveQuery.error && <ErrorBox error={resolveQuery.error} />}
      {outlineQuery.error && <ErrorBox error={outlineQuery.error} />}
      {scopeNotice && (
        <p className="notice" role="status">
          {scopeNotice}
        </p>
      )}
      {!courseReady ? (
        <Empty>请先选择课程，再搜索知识点。</Empty>
      ) : listQuery.isLoading ? (
        <p className="picker-state" role="status">
          正在搜索知识点…
        </p>
      ) : listQuery.isError ? (
        <div className="picker-retry">
          <ErrorBox error={listQuery.error} />
          <button type="button" className="secondary" onClick={() => listQuery.refetch()}>
            重试
          </button>
        </div>
      ) : items.length === 0 ? (
        <Empty>没有匹配的知识点，请调整关键词或筛选条件。</Empty>
      ) : (
        <ul className="picker-results">
          {items.map((item) => {
            const isSelected = selectedIds.has(item.id);
            const blocked =
              requirePersisted && role === "teacher" && !item.persisted;
            return (
              <li key={item.id} className="picker-result">
                <div className="picker-result-main">
                  <p>
                    <strong>{item.name}</strong>{" "}
                    <small className="muted">{item.id}</small>{" "}
                    {item.is_demo && <Badge>演示</Badge>}
                    {role === "teacher" && !item.persisted && (
                      <Badge tone="amber">草稿节点</Badge>
                    )}
                  </p>
                  {(item.chapter_name || item.section_name) && (
                    <p className="fine">{selectionPath(item)}</p>
                  )}
                  {item.description_excerpt && (
                    <p className="fine">{item.description_excerpt}</p>
                  )}
                </div>
                <button
                  type="button"
                  className={isSelected ? "secondary" : "primary"}
                  aria-pressed={isSelected}
                  aria-label={`${isSelected ? "移除" : "选择"}知识点 ${item.name}`}
                  disabled={
                    (!isSelected && maxSelection !== undefined && selection.length >= maxSelection) ||
                    (blocked && !isSelected)
                  }
                  title={
                    blocked && !isSelected
                      ? "题目知识点须为本课程已发布的真实知识点，草稿节点不可关联"
                      : undefined
                  }
                  onClick={() => toggle(item)}
                >
                  {isSelected ? "移除" : "选择"}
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
          label="知识点 "
        />
      )}
    </fieldset>
  );
}
