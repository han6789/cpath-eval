import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Empty, ErrorBox, Loading, Panel } from "../../components";
import { ApiError, api } from "../../api";
import { createProblemDraft, listProblemDrafts } from "../../problemAuthoring";
import {
  DRAFT_STATUS_LABELS,
  newRequestId,
  type DraftStatus,
} from "../../problemAuthoringTypes";
import ProblemPicker, {
  type ProblemSelection,
} from "../../components/ProblemPicker";
import {
  CourseSelect,
  PickerPagination,
  useDebouncedValue,
} from "../../components/pickerShared";
import ProblemDraftEditor from "./ProblemDraftEditor";
import QuestionTypeNav from "../../components/QuestionTypeNav";
import ObjectiveQuestionBank from "./ObjectiveQuestionBank";
import type { ExerciseKind } from "../../questions";
import "./problemAuthoring.css";

const PAGE_SIZE = 20;
type Course = { id: string; title: string };

function writeErrorState(e: unknown): { pending: boolean; message: string } {
  if (e instanceof ApiError && e.outcomeUnknown)
    return { pending: true, message: "" };
  return { pending: false, message: e instanceof Error ? e.message : String(e) };
}

function DraftListSection({
  courses,
  onOpen,
  initialCourseId = "",
  onCourseChange,
}: {
  courses: Course[];
  onOpen: (draftId: string) => void;
  initialCourseId?: string;
  onCourseChange?: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [courseId, setCourseId] = useState(
    initialCourseId || (courses.length === 1 ? courses[0].id : ""),
  );
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const keyword = useDebouncedValue(q, 300);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const createRequest = useRef<Parameters<typeof createProblemDraft>[0] | null>(null);

  const listQuery = useQuery({
    queryKey: ["problem-drafts-list", courseId, status, keyword, page],
    queryFn: ({ signal }) =>
      listProblemDrafts(
        {
          page,
          page_size: PAGE_SIZE,
          q: keyword,
          course_id: courseId || undefined,
          status: (status || undefined) as DraftStatus | undefined,
        },
        { signal },
      ),
    enabled: !!courseId,
    retry: false,
  });

  const createDraft = async () => {
    if (!courseId) return;
    setCreating(true);
    setActionError(null);
    setPending(false);
    try {
      createRequest.current ??= { course_id: courseId, request_id: newRequestId() };
      const draft = await createProblemDraft(createRequest.current);
      createRequest.current = null;
      queryClient.invalidateQueries({ queryKey: ["problem-drafts-list"] });
      onOpen(draft.id);
    } catch (e) {
      const state = writeErrorState(e);
      setPending(state.pending);
      if (!state.pending) createRequest.current = null;
      if (state.message) setActionError(state.message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <Panel title="题目编写草稿" className="problem-drafts-panel">
      <p className="fine muted">
        新题流程：草稿 → 补齐测试与标准解 → 真实 Judge0 验证 → 显式发布为正式题。
        保存草稿不等于已验证，更不等于学生可见。
      </p>
      <fieldset className="picker-toolbar authoring-controls" disabled={creating || pending}>
        <CourseSelect
          courses={courses}
          value={courseId}
          onChange={(id) => {
            setCourseId(id);
            setPage(1);
            onCourseChange?.(id);
          }}
        />
        <label className="picker-field">
          状态
          <select
            aria-label="按状态筛选"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">全部状态</option>
            {Object.entries(DRAFT_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="picker-search authoring-grow">
          <input
            type="search"
            aria-label="搜索草稿（标题、ID、题面、知识点）"
            placeholder="搜索标题、草稿 ID 或题面关键词"
            value={q}
            disabled={!courseId}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <button
          type="button"
          className="primary"
          disabled={!courseId || creating}
          onClick={createDraft}
        >
          {creating ? "创建中…" : "新建题目草稿"}
        </button>
      </fieldset>
      {actionError && <ErrorBox error={actionError} />}
      {pending && (
        <div className="notice" role="status">
          创建结果待确认：服务器处理结果未知，请沿用原请求ID核对结果后再操作。
          <button
            type="button"
            className="secondary"
            disabled={creating}
            onClick={createDraft}
          >
            核对创建请求
          </button>
        </div>
      )}
      {!courseId ? (
        <Empty>请先选择课程，再查看或创建题目草稿。</Empty>
      ) : listQuery.isLoading ? (
        <Loading />
      ) : listQuery.error ? (
        <ErrorBox error={listQuery.error} />
      ) : (listQuery.data?.items.length ?? 0) === 0 ? (
        <Empty>当前课程还没有题目草稿。点击“新建题目草稿”开始编写，或到“正式题库”复制旧题。</Empty>
      ) : (
        <div className="table-scroll">
          <table className="bounded-table">
            <thead>
              <tr>
                <th>标题</th>
                <th>状态</th>
                <th>难度</th>
                <th>修订</th>
                <th>来源</th>
                <th>更新时间</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {listQuery.data!.items.map((d) => (
                <tr key={d.id}>
                  <td>{d.title || "（未命名）"}</td>
                  <td>
                    <Badge
                      tone={
                        d.status === "validated"
                          ? "mint"
                          : d.status === "draft"
                            ? undefined
                            : "amber"
                      }
                    >
                      {DRAFT_STATUS_LABELS[d.status]}
                    </Badge>
                  </td>
                  <td>{d.difficulty}/5</td>
                  <td>r{d.revision}</td>
                  <td>{d.base_problem_id ? `复制自 ${d.base_problem_id}` : "新建"}</td>
                  <td>{d.updated_at}</td>
                  <td>
                    <button type="button" className="text-link" onClick={() => onOpen(d.id)}>
                      编辑 →
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!!courseId && (listQuery.data?.total ?? 0) > 0 && (
        <PickerPagination
          page={page}
          total={listQuery.data?.total ?? 0}
          pageSize={PAGE_SIZE}
          onPage={setPage}
          label="草稿 "
        />
      )}
    </Panel>
  );
}

function CatalogSection({
  courses,
  onCreated,
  onCheckDrafts,
  initialCourseId = "",
  onCourseChange,
}: {
  courses: Course[];
  onCreated: (draftId: string) => void;
  onCheckDrafts: () => void;
  initialCourseId?: string;
  onCourseChange?: (id: string) => void;
}) {
  const [courseId, setCourseId] = useState(
    initialCourseId || (courses.length === 1 ? courses[0].id : ""),
  );
  const [selection, setSelection] = useState<ProblemSelection[]>([]);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const createRequest = useRef<Parameters<typeof createProblemDraft>[0] | null>(null);
  const selected = selection[0] ?? null;

  const copyToDraft = async () => {
    if (!courseId || !selected) return;
    setCreating(true);
    setActionError(null);
    setPending(false);
    try {
      createRequest.current ??= { course_id: courseId, request_id: newRequestId(), base_problem_id: selected.id };
      const draft = await createProblemDraft(createRequest.current);
      createRequest.current = null;
      onCreated(draft.id);
    } catch (e) {
      const state = writeErrorState(e);
      setPending(state.pending);
      if (!state.pending) createRequest.current = null;
      if (state.message) setActionError(state.message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <Panel title="正式题库">
      <p className="fine muted">
        搜索可管理课程中的正式题并复制为新草稿；正式题本身不可原位覆盖，已有提交与发布引用受保护。
      </p>
      <fieldset className="authoring-controls" disabled={creating || pending}>
      <CourseSelect
        courses={courses}
        value={courseId}
        onChange={(id) => {
          setCourseId(id);
          setSelection([]);
          onCourseChange?.(id);
        }}
      />
      <ProblemPicker
        key={courseId || "choose-course"}
        disabled={!courseId || creating || pending}
        role="teacher"
        courses={courses}
        initialCourseId={courseId}
        allowCourseChange={false}
        maxSelection={1}
        selection={selection}
        onChange={setSelection}
      />
      {selected && (
        <div className="notice authoring-publish">
          <span>
            已选题目 {selected.title ?? selected.id}，将复制为新草稿（保留来源标记）。
          </span>
          <button
            type="button"
            className="primary"
            disabled={creating || !courseId}
            onClick={copyToDraft}
          >
            {creating ? "复制中…" : "复制为新草稿"}
          </button>
        </div>
      )}
      </fieldset>
      {actionError && <ErrorBox error={actionError} />}
      {pending && (
        <div className="notice" role="status">
          创建结果待确认：服务器处理结果未知，请到「编写草稿」列表核对是否已生成新草稿。
          <button type="button" className="secondary" disabled={creating} onClick={copyToDraft}>
            核对复制请求
          </button>
          <button type="button" className="text-link" onClick={onCheckDrafts}>查看草稿列表</button>
        </div>
      )}
    </Panel>
  );
}

export default function ProblemAuthoring({ initialCourseId = "", onCourseChange }: { initialCourseId?: string; onCourseChange?: (id: string) => void } = {}) {
  const [kind, setKind] = useState<ExerciseKind>("programming");
  const [objectiveDirty, setObjectiveDirty] = useState(false);
  const [view, setView] = useState<"drafts" | "catalog">("drafts");
  const [openDraftId, setOpenDraftId] = useState<string | null>(null);
  const coursesQuery = useQuery({
    queryKey: ["authoring-courses"],
    queryFn: () =>
      api<{ id: string; title: string; published_id: string | null }[]>(
        "/teacher/curriculum/courses",
      ),
    retry: false,
  });

  if (coursesQuery.isLoading) return <Loading />;
  if (coursesQuery.error) return <ErrorBox error={coursesQuery.error} />;
  const courses: Course[] = (coursesQuery.data ?? []).map((c) => ({
    id: c.id,
    title: c.title,
  }));

  return (
    <section className="teacher-problem-tools">
      <p className="fine">选择题型后进入对应编辑器。编程题保留标准解和真实 Judge0 验证；客观题由服务器确定性判分。</p>
      <QuestionTypeNav value={kind} onChange={next => { if (objectiveDirty && !window.confirm("存在未保存的客观题，确认切换题型？")) return; setObjectiveDirty(false); setKind(next); }} />
      {kind !== "programming" && <ObjectiveQuestionBank key={`${initialCourseId}:${kind}`} kind={kind} courses={courses} initialCourseId={initialCourseId} onCourseChange={onCourseChange} onDirtyChange={setObjectiveDirty} />}
      <div hidden={kind !== "programming"}>
      <div className="tabs page-tabs">
        <button
          type="button"
          className={view === "drafts" ? "active" : ""}
          onClick={() => setView("drafts")}
        >
          编写草稿
        </button>
        <button
          type="button"
          className={view === "catalog" ? "active" : ""}
          onClick={() => setView("catalog")}
        >
          正式题库
        </button>
      </div>
      {openDraftId ? (
        <ProblemDraftEditor
          key={openDraftId}
          draftId={openDraftId}
          courses={courses}
          onClose={() => setOpenDraftId(null)}
        />
      ) : view === "drafts" ? (
        <DraftListSection courses={courses} onOpen={setOpenDraftId} initialCourseId={initialCourseId} onCourseChange={onCourseChange} />
      ) : (
        <CatalogSection
          courses={courses}
          initialCourseId={initialCourseId}
          onCourseChange={onCourseChange}
          onCreated={(draftId) => setOpenDraftId(draftId)}
          onCheckDrafts={() => setView("drafts")}
        />
      )}
      </div>
    </section>
  );
}
