import { useEffect, useId, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ExternalLink, RefreshCw, Search } from "lucide-react";
import { api } from "../../api";
import { Badge, ErrorBox } from "../../components";
import { useDebouncedValue } from "../../components/pickerShared";
import { teacherHref } from "../../app/navigation";
import type {
  CourseEdition,
  Curriculum,
  CurriculumNode,
} from "../../curriculumTypes";
import type { LessonCatalogItem, LessonResourceRef } from "../../lessonTypes";
import {
  lessonResourceKey,
  validateLessonResourcePage,
  validateLessonResourcePreview,
} from "../../lessonResourceTypes";
import type {
  LessonResourceKind,
  LessonResourceOption,
  LessonResourceScope,
} from "../../lessonResourceTypes";
import { materialHref } from "./materialWorkbench";
import "./lessonResourcePicker.css";

const PAGE_SIZE = 20;
const MAX_SELECTION = 12;
const kindLabels: Record<LessonResourceKind, string> = {
  problem: "编程练习",
  document: "教学资料",
  project: "项目任务",
  card: "学习卡片",
};

export type LessonResourcePickerProps = {
  edition: CourseEdition;
  section: CurriculumNode;
  curriculum: Curriculum;
  knowledgeIds: string[];
  selection: LessonResourceRef[];
  catalog: LessonCatalogItem[];
  onChange: (selection: LessonResourceRef[]) => void;
  disabled?: boolean;
  active?: boolean;
};

function optionKey(item: Pick<LessonResourceOption, "kind" | "id">) {
  return `${item.kind}:${item.id}`;
}
function paramsFor(scope: LessonResourceScope) {
  const params = new URLSearchParams({
    expected_revision: String(scope.edition_revision),
  });
  scope.knowledge_ids.forEach((id) => params.append("knowledge_ids", id));
  return params;
}
function endpoint(scope: LessonResourceScope) {
  return `/teacher/course-editions/${encodeURIComponent(scope.edition_id)}/sections/${encodeURIComponent(scope.section_id)}/resource-options`;
}
function processingLink(
  item: LessonResourceOption,
  scope: LessonResourceScope,
) {
  if (item.binding_visibility === "teacher")
    return {
      href: teacherHref(
        "curriculum",
        { courseId: scope.course_id, editionId: scope.edition_id },
        new URLSearchParams({
          tool: "edit",
          editor: "resources",
          section: scope.section_id,
        }),
      ),
      label: "到课程资源核对访问范围（新标签页）",
    };
  if (item.kind === "document")
    return {
      href: materialHref(scope.course_id, scope.edition_id, "library", item.id),
      label: "到课程资料处理（新标签页）",
    };
  if (item.kind === "problem")
    return {
      href: teacherHref("problems", {
        courseId: scope.course_id,
        editionId: scope.edition_id,
      }),
      label: "到本课程题库处理（新标签页）",
    };
  return {
    href: teacherHref(
      "curriculum",
      { courseId: scope.course_id, editionId: scope.edition_id },
      new URLSearchParams({
        tool: "edit",
        editor: "resources",
        section: scope.section_id,
      }),
    ),
    label: "到课程资源管理（新标签页）",
  };
}
function BlockedReasons({ item }: { item: LessonResourceOption }) {
  const reasons = item.blocked_reasons.length
    ? item.blocked_reasons
    : item.binding_visibility === "teacher"
      ? ["此资源在课程中仅教师可见，请先到课程资源管理核对访问范围。"]
      : !item.selectable
        ? ["此资源当前不可关联，请核对后重新读取。"]
        : [];
  return reasons.length ? (
    <ul className="lesson-resource-reasons" aria-label="暂不可关联原因">
      {reasons.map((reason, index) => (
        <li key={index}>{reason}</li>
      ))}
    </ul>
  ) : null;
}

export default function LessonResourcePicker({
  edition,
  section,
  curriculum,
  knowledgeIds,
  selection,
  catalog,
  onChange,
  disabled = false,
  active = true,
}: LessonResourcePickerProps) {
  const previewId = useId();
  const actor =
    useQueryClient().getQueryData<{ id: string }>(["me"])?.id ?? "anonymous";
  const [search, setSearch] = useState("");
  const keyword = useDebouncedValue(search.trim(), 300);
  const [kind, setKind] = useState<LessonResourceKind | "">("");
  const [pagination, setPagination] = useState({ scope: "", page: 1 });
  const [open, setOpen] = useState<{
    scope: string;
    ref: LessonResourceRef;
  } | null>(null);
  const [readTitles, setReadTitles] = useState<{
    scope: string;
    titles: Record<string, string>;
  }>({ scope: "", titles: {} });
  const scope = useMemo<LessonResourceScope>(
    () => ({
      course_id: edition.course_id,
      edition_id: edition.id,
      section_id: section.id,
      edition_revision: edition.revision,
      knowledge_ids: [...new Set(knowledgeIds)].sort(),
    }),
    [edition.course_id, edition.id, edition.revision, section.id, knowledgeIds],
  );
  const scopeKey = JSON.stringify(scope);
  const page = pagination.scope === scopeKey ? pagination.page : 1;
  const setPage = (next: number | ((current: number) => number)) =>
    setPagination({
      scope: scopeKey,
      page: typeof next === "function" ? next(page) : next,
    });
  const validSection =
    section.kind === "Section" &&
    curriculum.nodes.some(
      (node) => node.id === section.id && node.kind === "Section",
    );
  const validKnowledge =
    knowledgeIds.length > 0 &&
    knowledgeIds.length <= 10 &&
    new Set(knowledgeIds).size === knowledgeIds.length &&
    knowledgeIds.every((id) =>
      curriculum.nodes.some(
        (node) => node.id === id && node.kind === "KnowledgePoint",
      ),
    );
  const listQuery = useQuery({
    queryKey: ["lesson-resource-options", actor, scopeKey, keyword, kind, page],
    queryFn: async ({ signal }) => {
      const params = paramsFor(scope);
      params.set("page", String(page));
      params.set("page_size", String(PAGE_SIZE));
      if (keyword) params.set("q", keyword);
      if (kind) params.set("kind", kind);
      return validateLessonResourcePage(
        await api<unknown>(`${endpoint(scope)}?${params}`, { signal }),
        scope,
        page,
        PAGE_SIZE,
        kind,
      );
    },
    enabled: active && validSection && validKnowledge,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const checkedList = useMemo(() => {
    if (!listQuery.data) return { data: undefined, error: undefined };
    try {
      return {
        data: validateLessonResourcePage(
          listQuery.data,
          scope,
          page,
          PAGE_SIZE,
          kind,
        ),
        error: undefined,
      };
    } catch (error) {
      return { data: undefined, error };
    }
  }, [listQuery.data, scope, page, kind]);
  const listError = listQuery.error ?? checkedList.error;
  const searching = search.trim() !== keyword;
  const data =
    active && !listQuery.isFetching && !listError && !searching
      ? checkedList.data
      : undefined;
  const previewRef = open?.scope === scopeKey ? open.ref : null;
  const previewQuery = useQuery({
    queryKey: [
      "lesson-resource-preview",
      actor,
      scopeKey,
      previewRef?.kind,
      previewRef?.target_id,
    ],
    queryFn: async ({ signal }) =>
      validateLessonResourcePreview(
        await api<unknown>(
          `${endpoint(scope)}/${encodeURIComponent(previewRef!.kind)}/${encodeURIComponent(previewRef!.target_id)}?${paramsFor(scope)}`,
          { signal },
        ),
        scope,
        previewRef!,
      ),
    enabled: active && validSection && validKnowledge && !!previewRef,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const checkedPreview = useMemo(() => {
    if (!previewQuery.data || !previewRef)
      return { data: undefined, error: undefined };
    try {
      return {
        data: validateLessonResourcePreview(
          previewQuery.data,
          scope,
          previewRef,
        ),
        error: undefined,
      };
    } catch (error) {
      return { data: undefined, error };
    }
  }, [previewQuery.data, previewRef, scope]);
  const previewError = previewQuery.error ?? checkedPreview.error;
  const preview =
    !previewQuery.isFetching && !previewError ? checkedPreview.data : undefined;
  const selected = new Set(selection.map(lessonResourceKey));
  const titles = new Map(catalog.map((item) => [optionKey(item), item.title]));
  if (readTitles.scope === scopeKey)
    Object.entries(readTitles.titles).forEach(([key, title]) =>
      titles.set(key, title),
    );
  data?.items.forEach((item) => titles.set(optionKey(item), item.title));
  useEffect(() => {
    const wanted = new Set(selection.map(lessonResourceKey));
    const found =
      data?.items.filter((item) => wanted.has(optionKey(item))) ?? [];
    setReadTitles((previous) => {
      if (
        previous.scope === scopeKey &&
        found.every((item) => previous.titles[optionKey(item)] === item.title)
      )
        return previous;
      const next = previous.scope === scopeKey ? { ...previous.titles } : {};
      found.forEach((item) => {
        next[optionKey(item)] = item.title;
      });
      return { scope: scopeKey, titles: next };
    });
  }, [data, scopeKey, selection]);
  const bindings = new Map(
    curriculum.resources.map((ref) => [lessonResourceKey(ref), ref.visibility]),
  );
  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const selectItem = (item: LessonResourceOption) => {
    if (
      !data ||
      disabled ||
      !active ||
      !item.selectable ||
      item.binding_visibility === "teacher" ||
      selected.has(optionKey(item)) ||
      selected.size >= MAX_SELECTION
    )
      return;
    const latest =
      previewRef && lessonResourceKey(previewRef) === optionKey(item)
        ? preview
        : undefined;
    if (
      latest &&
      (latest.item.revision !== item.revision ||
        !latest.item.selectable ||
        latest.item.binding_visibility === "teacher")
    )
      return;
    if (
      previewRef &&
      lessonResourceKey(previewRef) === optionKey(item) &&
      (previewQuery.isFetching || previewError)
    )
      return;
    setReadTitles((previous) => ({
      scope: scopeKey,
      titles: {
        ...(previous.scope === scopeKey ? previous.titles : {}),
        [optionKey(item)]: item.title,
      },
    }));
    onChange([...selection, { kind: item.kind, target_id: item.id }]);
  };
  const togglePreview = (item: LessonResourceOption, isOpen: boolean) => {
    const previousRow = data?.items.find(
      (row) => previewRef && optionKey(row) === lessonResourceKey(previewRef),
    );
    if (
      previewRef &&
      (previewError ||
        (preview &&
          (!preview.item.selectable ||
            preview.item.binding_visibility === "teacher" ||
            (previousRow && previousRow.revision !== preview.item.revision))))
    )
      void listQuery.refetch();
    setOpen(
      isOpen
        ? null
        : { scope: scopeKey, ref: { kind: item.kind, target_id: item.id } },
    );
  };
  if (!active) return null;

  return (
    <section
      className="lesson-resource-picker"
      aria-label="本节练习与资料"
      aria-busy={listQuery.isFetching || searching}
    >
      <header className="lesson-resource-heading">
        <div>
          <h3>本节练习与资料</h3>
          <p>搜索本课程已有资源，先预览，再关联到《{section.name}》。</p>
        </div>
        <button
          type="button"
          className="secondary"
          disabled={
            !validSection ||
            !validKnowledge ||
            listQuery.isFetching ||
            searching
          }
          onClick={() => void listQuery.refetch()}
        >
          <RefreshCw size={15} aria-hidden="true" />
          {listQuery.isFetching ? "正在读取…" : "重新读取资源"}
        </button>
      </header>
      <p className="lesson-resource-notice">
        新增关联会随正文保存；尚未加入本版课程的资源将新增为学生可见绑定。保存草稿后，仍须明确发布课程版本，学生才会看到。
      </p>
      <section className="lesson-resource-selected" aria-label="本节已选资源">
        <header>
          <h4>本节已选</h4>
          <span>
            {selected.size} / {MAX_SELECTION}
          </span>
        </header>
        {selection.length ? (
          <ul>
            {selection
              .filter(
                (ref, index, all) =>
                  all.findIndex(
                    (other) =>
                      lessonResourceKey(other) === lessonResourceKey(ref),
                  ) === index,
              )
              .map((ref) => {
                const key = lessonResourceKey(ref),
                  visibility = bindings.get(key);
                return (
                  <li key={key}>
                    <div>
                      <span className="lesson-resource-kind">
                        {kindLabels[ref.kind]}
                      </span>
                      <strong>
                        {titles.get(key) || `资源 ID：${ref.target_id}`}
                      </strong>
                      <small>
                        {visibility === "student"
                          ? "已在本版课程学生范围"
                          : visibility === "teacher"
                            ? "课程中仅教师可见，需先核对访问范围"
                            : "保存时新增学生可见课程绑定"}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="text-link"
                      disabled={disabled}
                      aria-label={`移除关联：${titles.get(key) || ref.target_id}`}
                      onClick={() =>
                        onChange(
                          selection.filter(
                            (item) => lessonResourceKey(item) !== key,
                          ),
                        )
                      }
                    >
                      移除
                    </button>
                  </li>
                );
              })}
          </ul>
        ) : (
          <p className="fine">
            尚未关联资源。可在下方搜索本课程的真实练习和资料。
          </p>
        )}
      </section>
      <div className="lesson-resource-filters">
        <label>
          <span>搜索本课程资源</span>
          <div>
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label="搜索本课程资源"
              value={search}
              placeholder="标题、ID或摘要"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
        </label>
        <label>
          <span>资源类型</span>
          <select
            aria-label="资源类型"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as LessonResourceKind | "");
              setPage(1);
            }}
          >
            <option value="">全部类型</option>
            {Object.entries(kindLabels).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="fine">
        关联资格按正文当前选择的知识点核对；不匹配的资源也会显示具体原因。处理链接在新标签页打开，处理后切回本页重新读取资源，当前正文输入会保留。
      </p>
      {disabled && (
        <p className="fine">当前正文暂不可编辑，可以搜索和预览资源。</p>
      )}
      {selected.size >= MAX_SELECTION && (
        <p className="lesson-resource-warning" role="status">
          本节最多关联 {MAX_SELECTION} 项资源，请先移除一项再添加。
        </p>
      )}
      {!validSection ? (
        <p className="lesson-resource-warning" role="alert">
          当前小节不属于这份课程，请返回课程目录重新选择。
        </p>
      ) : !validKnowledge ? (
        <p className="lesson-resource-warning" role="status">
          请先为正文选择 1–10 个本版课程知识点，再核对可关联资源。
        </p>
      ) : listQuery.isFetching || searching ? (
        <p className="lesson-resource-loading" role="status">
          正在读取当前范围资源…
        </p>
      ) : listError ? (
        <>
          <ErrorBox error={listError} />
          <p className="fine">
            候选资源状态尚未确认，重新读取成功后才能新增关联。
          </p>
        </>
      ) : data ? (
        <>
          {data.items.length ? (
            <ul
              className="lesson-resource-results"
              aria-label="课程资源搜索结果"
            >
              {data.items.map((item) => {
                const key = optionKey(item),
                  isSelected = selected.has(key),
                  isOpen =
                    !!previewRef && lessonResourceKey(previewRef) === key;
                const currentPreview = isOpen ? preview : undefined;
                const changed =
                  !!currentPreview &&
                  currentPreview.item.revision !== item.revision;
                const blockedByPreview =
                  isOpen &&
                  (previewQuery.isFetching ||
                    !!previewError ||
                    (!!currentPreview &&
                      (!currentPreview.item.selectable ||
                        currentPreview.item.binding_visibility === "teacher" ||
                        changed)));
                const reasonItem = currentPreview?.item ?? item,
                  link = processingLink(reasonItem, scope);
                const addDisabled =
                  disabled ||
                  isSelected ||
                  !item.selectable ||
                  item.binding_visibility === "teacher" ||
                  selected.size >= MAX_SELECTION ||
                  blockedByPreview;
                return (
                  <li key={key} className="lesson-resource-result">
                    <div className="lesson-resource-result-top">
                      <div className="lesson-resource-result-title">
                        <div className="lesson-resource-tags">
                          <Badge>{kindLabels[item.kind]}</Badge>
                          {item.is_demo === true && <Badge>演示资源</Badge>}
                          {item.binding_visibility === "student" ? (
                            <span>已在课程学生范围</span>
                          ) : item.binding_visibility === "teacher" ? (
                            <span>仅教师可见</span>
                          ) : (
                            <span>未加入本版课程</span>
                          )}
                          {item.in_lesson && <span>服务器本节已关联</span>}
                        </div>
                        <h4>{item.title}</h4>
                        <code>{item.id}</code>
                      </div>
                      <div className="lesson-resource-actions">
                        <button
                          type="button"
                          className="secondary"
                          aria-expanded={isOpen}
                          aria-controls={
                            isOpen
                              ? `${previewId}-${encodeURIComponent(key)}`
                              : undefined
                          }
                          aria-label={`${isOpen ? "收起" : "预览"}${kindLabels[item.kind]}：${item.title}`}
                          onClick={() => togglePreview(item, isOpen)}
                        >
                          {isOpen ? "收起预览" : "预览"}
                          <ChevronDown size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="primary"
                          disabled={!!addDisabled}
                          aria-label={`关联${kindLabels[item.kind]}：${item.title}`}
                          onClick={() => selectItem(item)}
                        >
                          {isSelected ? "已选入本节" : "关联到本节"}
                        </button>
                      </div>
                    </div>
                    {item.description_excerpt && (
                      <p className="lesson-resource-excerpt">
                        {item.description_excerpt}
                      </p>
                    )}
                    <p className="lesson-resource-metadata">
                      {item.source_type
                        ? `来源类型：${item.source_type}`
                        : "来源类型未记录"}
                      {item.is_demo === null ? " · 演示标记未记录" : ""}
                      {item.authoring_verification === "passed_at_publish"
                        ? " · 发布前曾通过验证（不代表当前仍有效）"
                        : item.authoring_verification === "legacy_unverified"
                          ? " · 历史题未验证"
                          : ""}
                    </p>
                    <BlockedReasons item={reasonItem} />
                    {changed && (
                      <p className="lesson-resource-warning" role="status">
                        预览时资源已变化，请重新读取列表后再关联。
                      </p>
                    )}
                    {!isSelected &&
                      item.selectable &&
                      item.binding_visibility === null && (
                        <p className="lesson-resource-new-binding">
                          关联并保存正文时，将把此资源加入本版课程的学生范围。
                        </p>
                      )}
                    {isOpen && (
                      <section
                        className="lesson-resource-preview"
                        id={`${previewId}-${encodeURIComponent(key)}`}
                        aria-label={`资源预览：${item.title}`}
                        aria-busy={previewQuery.isFetching}
                      >
                        {previewQuery.isFetching ? (
                          <p role="status">正在读取安全预览…</p>
                        ) : previewError ? (
                          <>
                            <ErrorBox error={previewError} />
                            <button
                              type="button"
                              className="secondary"
                              onClick={() => void previewQuery.refetch()}
                            >
                              重新读取预览
                            </button>
                          </>
                        ) : currentPreview ? (
                          <>
                            {currentPreview.item.preview.sections.length ? (
                              currentPreview.item.preview.sections.map(
                                (part, index) => (
                                  <section key={index}>
                                    <h5>{part.label}</h5>
                                    <pre>{part.text}</pre>
                                  </section>
                                ),
                              )
                            ) : (
                              <p className="fine">
                                此资源没有可展示的公开预览。
                              </p>
                            )}
                            {currentPreview.item.preview.truncated && (
                              <p className="lesson-resource-warning">
                                预览已截断，仅展示部分公开内容。
                              </p>
                            )}
                            {currentPreview.item.preview.notices.length > 0 && (
                              <ul className="lesson-resource-preview-notices">
                                {currentPreview.item.preview.notices.map(
                                  (notice, index) => (
                                    <li key={index}>{notice}</li>
                                  ),
                                )}
                              </ul>
                            )}
                          </>
                        ) : null}
                      </section>
                    )}
                    <a
                      className="lesson-resource-process-link"
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {link.label}
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="lesson-resource-empty">
              本课程没有符合搜索条件的资源。可调整搜索或先到课程题库、资料工作区准备真实资源。
            </p>
          )}
          <nav className="lesson-resource-pagination" aria-label="资源分页">
            <button
              type="button"
              className="secondary"
              disabled={page <= 1}
              onClick={() => setPage((current) => current - 1)}
            >
              上一页
            </button>
            <span aria-live="polite">
              第 {page} / {totalPages} 页 · 共 {data.total} 项
            </span>
            <button
              type="button"
              className="secondary"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              下一页
            </button>
          </nav>
        </>
      ) : null}
    </section>
  );
}
