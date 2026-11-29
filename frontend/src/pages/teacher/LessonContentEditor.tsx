// I3 小节教学内容编辑器（契约 §3–§6）：生成提案、处置、正文编辑与学生视图预览。
// 送审/审核/发布复用 CurriculumManager 既有流程；本组件不另建发布状态机。
import { useEffect, useMemo, useRef, useState, type ComponentProps, type MutableRefObject } from "react";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { api, post, put } from "../../api";
import { isUncertainWrite } from "../../writeOutcome";
import { Badge, Empty, ErrorBox, Loading } from "../../components";
import KnowledgePicker from "../../components/KnowledgePicker";
import ProblemPicker from "../../components/ProblemPicker";
import LessonResourcePicker from "./LessonResourcePicker";
import { outlineFromNodes } from "../../catalogSearch";
import { authoringDraftKey } from "./authoringDrafts";
import { BookOpen, Eye, FileText, Link2, Network, Sparkles } from "lucide-react";
import LessonContentPreview, { AttributedView } from "./LessonContentPreview";
import useDraftAutosave from "./useDraftAutosave";
import KnowledgeVisualization from "../../components/KnowledgeVisualization";
import VisualizationComposer from "./VisualizationComposer";
import LessonWorkingDraftPanel, { type ApplyWorkingDraft } from "./LessonWorkingDraftPanel";
import useLessonWorkingDraft from "./useLessonWorkingDraft";
import { clearLocalLesson, localLessonKey, makeLocalDraft, readLocalLesson, snapshotOfLocal, workingFingerprint, writeLocalLesson,
  type WorkingScope, type WorkingSnapshot } from "../../lessonWorkingDraftTypes";
import type { VisualizationSpec } from "../../visualizationTypes";
import type { CourseDocument } from "../../types";
import type {
  CourseEdition,
  Curriculum,
  CurriculumNode,
} from "../../curriculumTypes";
import {
  BLOCK_LABELS,
  CODE_MAX,
  EXPLANATION_MAX,
  GAP_KIND_LABELS,
  NOTE_MAX,
  ORIGIN_LABELS,
  QUOTE_MAX,
  TEXT_MAX,
  citationFromChunk,
  hasInferenceBlocks,
  lessonBlockers,
  newStableId,
  readLessons,
  toWriteContent,
} from "../../lessonTypes";
import type {
  AttributedOrigin,
  AttributedText,
  GenerationRecord,
  LessonBlock,
  LessonCatalogItem,
  LessonCitation,
  LessonResourceRef,
  LessonWriteBlock,
  LessonWriteContent,
} from "../../lessonTypes";

type Chunks = {
  document_revision: string;
  chunks: {
    id: string;
    page?: number | null;
    chapter: string;
    locator: string;
    content: string;
  }[];
};

type WriteAttempt = {
  stage: string;
  requestId: string | null;
  uncertain: boolean;
};

const DISPOSITION_LABELS: Record<GenerationRecord["disposition"], string> = {
  pending: "待处置",
  adopted: "已采纳",
  discarded: "已舍弃",
};

const emptyText = (): AttributedText => ({
  text: "",
  origin: "teacher",
  citation_ids: [],
  note: "",
});

const statusOf = (error: unknown): number | undefined =>
  (error as { status?: number } | null)?.status;

// 对块内全部公开文本做统一变换（如移除已删引文的引用）。
function mapBlockTexts(
  block: LessonWriteBlock,
  fn: (text: AttributedText) => AttributedText,
): LessonWriteBlock {
  switch (block.type) {
    case "visualization":
      return { ...block, caption: fn(block.caption) };
    case "objective":
      return { ...block, body: fn(block.body) };
    case "explanation":
      return { ...block, body: fn(block.body) };
    case "code":
      return { ...block, code: fn(block.code), explanation: fn(block.explanation) };
    case "pitfall":
      return {
        ...block,
        mistake: fn(block.mistake),
        correction: fn(block.correction),
        counterexample: block.counterexample ? fn(block.counterexample) : null,
      };
    case "check":
      return { ...block, prompt: fn(block.prompt) };
  }
}

function TextEditor({
  label,
  value,
  limit,
  citations,
  onChange,
  autoFocus,
}: {
  label: string;
  value: AttributedText;
  limit: number;
  citations: LessonCitation[];
  onChange: (next: AttributedText) => void;
  autoFocus?: boolean;
}) {
  return (
    <div className="lesson-text-editor">
      <label>
        {label}文本（{value.text.length}/{limit}）
        <textarea
          aria-label={`${label}文本`}
          autoFocus={autoFocus}
          rows={label === "讲解" ? 12 : 5}
          placeholder={label === "讲解" ? "像写讲义一样直接输入，可使用 Markdown 标题、列表、重点和代码围栏。" : undefined}
          value={value.text}
          onChange={e => onChange({ ...value, text: e.target.value, origin: "teacher" })}
        />
      </label>
      <details className="lesson-text-metadata" open={value.origin === "inference" || ((value.origin === "textbook_quote" || value.origin === "textbook_based") && !value.citation_ids.length)}>
        <summary>来源与引用 · {ORIGIN_LABELS[value.origin]}{value.citation_ids.length ? ` · ${value.citation_ids.length} 处引用` : ""}</summary>
      <p className="fine">直接改写会标记为教师编写，并保留原引用供复核。</p>
      <label>
        {label}来源标注
        <select
          aria-label={`${label}来源标注`}
          value={value.origin}
          onChange={e =>
            onChange({ ...value, origin: e.target.value as AttributedOrigin })
          }
        >
          {(Object.keys(ORIGIN_LABELS) as AttributedOrigin[]).map(o => (
            <option key={o} value={o}>
              {ORIGIN_LABELS[o]}
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend className="fine">
          引用来源（教材原文与据教材转述必须至少 1 条；逐字引用文本须与所引原文完全相等）
        </legend>
        {!citations.length && (
          <p className="fine">本节还没有引文；请先在下方“引文”中添加真实原文。</p>
        )}
        {citations.map(c => (
          <label key={c.id} className="fine">
            <input
              type="checkbox"
              aria-label={`${label}引用 ${c.source.locator} ${c.id}`}
              checked={value.citation_ids.includes(c.id)}
              onChange={e =>
                onChange({
                  ...value,
                  citation_ids: e.target.checked
                    ? [...value.citation_ids, c.id]
                    : value.citation_ids.filter(id => id !== c.id),
                })
              }
            />
            {c.source.reference_id} · {c.source.locator} ·{" "}
            {(c.source.quote || "").slice(0, 40)}
          </label>
        ))}
      </fieldset>
      <label>
        {label}标注说明（推测必填）
        <input
          aria-label={`${label}标注说明`}
          value={value.note}
          maxLength={NOTE_MAX}
          onChange={e => onChange({ ...value, note: e.target.value })}
        />
      </label>
      </details>
    </div>
  );
}

function TeacherBlockView({
  block,
  citations,
}: {
  block: LessonBlock;
  citations: LessonCitation[];
}) {
  return (
    <section className="lesson-block">
      <h4>
        {BLOCK_LABELS[block.type]}
        <span className="fine"> · 块 ID {block.id}</span>
      </h4>
      {block.type === "objective" && (
        <AttributedView field="" text={block.body} citations={citations} />
      )}
      {block.type === "visualization" && <><KnowledgeVisualization title={block.title} spec={block.spec} /><AttributedView field="演示说明" text={block.caption} citations={citations} /></>}
      {block.type === "explanation" && (
        <AttributedView field="" text={block.body} citations={citations} />
      )}
      {block.type === "code" && (
        <>
          <p className="fine">
            C 语言示例仅展示，不声称编译或评测通过，运行结果请在编程练习中核对。
          </p>
          <AttributedView field="代码" text={block.code} citations={citations} />
          <AttributedView field="解释" text={block.explanation} citations={citations} />
        </>
      )}
      {block.type === "pitfall" && (
        <>
          <AttributedView field="常见错误" text={block.mistake} citations={citations} />
          <AttributedView field="更正" text={block.correction} citations={citations} />
          {block.counterexample && (
            <AttributedView
              field="反例（仅展示，不执行）"
              text={block.counterexample}
              citations={citations}
            />
          )}
        </>
      )}
      {block.type === "check" && (
        <>
          <AttributedView
            field="开放式作答（open_response）"
            text={block.prompt}
            citations={citations}
          />
          <p className="fine">
            教师批注（仅教师可见，不进入学生视图与预览）：
            {block.teacher_notes || "（无）"}
          </p>
        </>
      )}
    </section>
  );
}

export default function ScopedLessonContentEditor(props: Omit<ComponentProps<typeof LessonContentEditor>, "actor">) {
  const identity = useQuery<{ id: string }>({ queryKey: ["me"], queryFn: () => api<{ id: string }>("/auth/me"), enabled: false });
  const actor = typeof identity.data?.id === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(identity.data.id) ? identity.data.id : null;
  return <LessonContentEditor {...props} actor={actor} key={JSON.stringify([actor, props.edition.course_id, props.edition.id, props.section.id])} />;
}

function LessonContentEditor({
  edition,
  curriculum,
  section,
  catalog,
  editable,
  busy,
  onEdition,
  onWrite,
  onRecovered,
  studio = false,
  active = true,
  actor,
  onDirtyChange,
  autosaveLock,
  autoStart,
  onAddKnowledge,
}: {
  edition: CourseEdition;
  curriculum: Curriculum;
  section: CurriculumNode;
  catalog: LessonCatalogItem[];
  editable: boolean;
  busy: boolean;
  onEdition: (row: CourseEdition) => void;
  onWrite: (
    stage: string,
    run: () => Promise<CourseEdition>,
    section?: string,
  ) => Promise<CourseEdition>;
  onRecovered?: () => void;
  studio?: boolean;
  active?: boolean;
  actor: string | null;
  onDirtyChange?: (dirty: boolean) => void;
  autosaveLock?: MutableRefObject<boolean>;
  autoStart?: boolean;
  onAddKnowledge?: (name: string) => Promise<string>;
}) {
  const instanceActive = useRef(true);
  useEffect(() => { instanceActive.current = true; return () => { instanceActive.current = false; }; }, []);
  const lesson =
    readLessons(curriculum).find(l => l.section_id === section.id) ?? null;
  const pending =
    lesson?.generations.find(g => g.disposition === "pending") ?? null;
  const candidate = pending?.candidate ?? null;
  const hasContent = !!lesson && lesson.content_revision > 0;

  const [mode, setMode] = useState<"view" | "edit">("view");
  const [draft, setDraft] = useState<LessonWriteContent | null>(null);
  const [draftVersion, setDraftVersion] = useState<{ edition: number; content: number } | null>(null);
  const [saveReason, setSaveReason] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [resolveReason, setResolveReason] = useState("");
  const [attempt, setAttempt] = useState<WriteAttempt | null>(null);
  const [area, setArea] = useState<"body" | "ai">("body");
  const [editArea, setEditArea] = useState("blocks");
  const [activeBlock, setActiveBlock] = useState(0);
  const [continuous, setContinuous] = useState(true);
  const [knowledgeName, setKnowledgeName] = useState("");
  const startedAutomatically = useRef(false);
  const [visualComposer, setVisualComposer] = useState<{ editId?: string; afterId?: string; initial?: { title: string; spec: VisualizationSpec } } | null>(null);
  const workingScope: WorkingScope | null = actor ? { course_id: edition.course_id, edition_id: edition.id, section_id: section.id, author_id: actor } : null;
  const localKey = workingScope ? localLessonKey(workingScope) : "";
  const [restorable, setRestorable] = useState(() => studio && workingScope ? readLocalLesson(workingScope) : null);
  const [requiresReview, setRequiresReview] = useState(false);
  const [selectedServerRevision, setSelectedServerRevision] = useState<number | null>(restorable?.server_revision ?? null);
  const [legacy] = useState(() => { try { return sessionStorage.getItem(authoringDraftKey(edition.course_id, edition.id, section.id)) !== null; } catch { return false; } });
  const [invalidLocal] = useState(() => { try { return !!workingScope && sessionStorage.getItem(localKey) !== null && !readLocalLesson(workingScope); } catch { return false; } });
  const [storageFailed, setStorageFailed] = useState(false);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const draftFingerprint = JSON.stringify(draft);
  const liveDraft = useRef(draft); liveDraft.current = draft;
  const dirty = mode === "edit" && !!draft && draftFingerprint !== savedSnapshot;
  const ownAutosaveLock = useRef(false);
  const dirtyCallback = useRef(onDirtyChange); dirtyCallback.current = onDirtyChange;
  useEffect(() => { dirtyCallback.current?.(dirty); }, [dirty]);
  useEffect(() => () => dirtyCallback.current?.(false), []);
  useEffect(() => {
    if (!workingScope || !studio) return;
    if (draft && draftVersion && dirty) setStorageFailed(!writeLocalLesson(workingScope, makeLocalDraft(workingScope, {
      base_edition_revision: draftVersion.edition, base_content_revision: draftVersion.content,
      editor_state: { version: "lesson-working-draft.v1", content: draft, reason: saveReason },
    }, selectedServerRevision, requiresReview)));
    else if (mode === "edit") clearLocalLesson(workingScope);
  }, [studio, localKey, draft, draftVersion, mode, saveReason, dirty, selectedServerRevision, requiresReview]);
  const workingCandidate: WorkingSnapshot | null = draft && draftVersion ? { base_edition_revision: draftVersion.edition, base_content_revision: draftVersion.content,
    editor_state: { version: "lesson-working-draft.v1", content: draft, reason: saveReason } } : restorable ? snapshotOfLocal(restorable) : null;
  const liveWorkingCandidate = useRef(workingCandidate); liveWorkingCandidate.current = workingCandidate;
  const working = useLessonWorkingDraft({ scope: studio ? workingScope : null, active: studio && active, candidate: workingCandidate,
    onRestore: (snapshot, revision) => {
      setSavedSnapshot(null); setDraft(snapshot.editor_state.content);
      setDraftVersion({ edition: snapshot.base_edition_revision, content: snapshot.base_content_revision });
      setSaveReason(snapshot.editor_state.reason); setRequiresReview(true); setSelectedServerRevision(revision);
      setRestorable(null); setMode("edit"); setArea("body"); setEditArea("blocks"); setShowPreview(false);
    },
    onSaved: (snapshot, revision) => {
      if (workingFingerprint(liveWorkingCandidate.current) !== workingFingerprint(snapshot)) return;
      setSelectedServerRevision(revision);
      setRestorable(previous => previous && workingFingerprint(snapshotOfLocal(previous)) === workingFingerprint(snapshot)
        ? { ...previous, server_revision: revision } : previous);
    },
  });

  // —— 生成输入 ——
  const [docIds, setDocIds] = useState<string[]>([]);
  const [chunkSel, setChunkSel] = useState<Record<string, string[]>>({});
  const [genKpIds, setGenKpIds] = useState<string[]>([]);
  const [genResourceKeys, setGenResourceKeys] = useState<string[]>([]);
  const [focus, setFocus] = useState("");
  const [chunkFilter, setChunkFilter] = useState("");

  // —— 引文新增 ——
  const [citeDocId, setCiteDocId] = useState("");
  const [citeChunkId, setCiteChunkId] = useState("");

  const knowledgePoints = useMemo(
    () => curriculum.nodes.filter(n => n.kind === "KnowledgePoint"),
    [curriculum],
  );
  const documents = useQuery({
    queryKey: ["lesson-materials", edition.course_id],
    enabled: editable || studio,
    queryFn: () =>
      api<CourseDocument[]>(
        `/teacher/materials?course_id=${encodeURIComponent(edition.course_id)}`,
      ),
  });
  const usableDocs = (documents.data ?? []).filter(
    d => !d.error && d.chunk_count > 0,
  );
  const chunkDocIds = [
    ...new Set([
      ...docIds,
      ...(mode === "edit" && citeDocId ? [citeDocId] : []),
    ]),
  ];
  const chunkQueries = useQueries({
    queries: chunkDocIds.map(id => ({
      queryKey: ["lesson-chunks", id],
      queryFn: () => api<Chunks>(`/teacher/materials/${id}/curriculum-chunks`),
      enabled: !!id,
    })),
  });
  const chunkDocKey = chunkDocIds.join(",");
  const chunkData = useMemo(() => {
    const data: Record<string, Chunks> = {};
    chunkQueries.forEach((q, i) => {
      const id = chunkDocKey.split(",")[i];
      if (id && q.data) data[id] = q.data;
    });
    return data;
  }, [chunkQueries, chunkDocKey]);

  const materials = docIds
    .map(id => ({ id, chunks: chunkSel[id] ?? [] }))
    .filter(m => m.chunks.length > 0);
  const selectedChunks = materials.flatMap(m =>
    (chunkData[m.id]?.chunks ?? [])
      .filter(c => m.chunks.includes(c.id))
      .map(c => ({ doc: m.id, chunk: c })),
  );
  const selectedChars = selectedChunks.reduce(
    (n, x) => n + x.chunk.content.length,
    0,
  );
  const genReady =
    !!edition.base_id &&
    materials.length >= 1 &&
    materials.length <= 2 &&
    selectedChunks.length >= 1 &&
    selectedChunks.length <= 8 &&
    selectedChars <= 8000 &&
    genKpIds.length >= 1 &&
    genKpIds.length <= 10 &&
    materials.every(m => !!chunkData[m.id]?.document_revision);

  // onError 参数保持 Error 类型，避免 react-query 将 TError 推断为 unknown。
  const markUncertain = (error: Error) =>
    setAttempt(a =>
      a
        ? { ...a, uncertain: isUncertainWrite(error) || statusOf(error) === 409 }
        : a,
    );

  const generate = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!genReady) throw new Error("请先完整选择材料、原文片段和知识点。");
      const requestId = newStableId();
      const payloadMaterials = materials.map(m => ({
        document_id: m.id,
        document_revision: chunkData[m.id].document_revision,
        chunk_ids: [...m.chunks],
      }));
      setAttempt({ stage: "生成教学内容提案", requestId, uncertain: false });
      return onWrite("生成教学内容提案", () =>
        post<CourseEdition>(
          `/teacher/course-editions/${edition.id}/sections/${section.id}/generate-lesson`,
          {
            revision: edition.revision,
            expected_edition_id: edition.base_id,
            request_id: requestId,
            materials: payloadMaterials,
            knowledge_ids: [...genKpIds],
            resource_refs: genResourceKeys.map(key => {
              const [kind] = key.split(":");
              const target_id = key.slice(key.indexOf(":") + 1);
              return { kind, target_id } as LessonResourceRef;
            }),
            ...(focus.trim() ? { teaching_focus: focus.trim() } : {}),
          },
        ),
        section.id,
      );
    },
    onSuccess: row => {
      setAttempt(null);
      onEdition(row);
    },
    onError: markUncertain,
  });

  const resolve = useMutation({
    retry: false,
    mutationFn: async (action: "adopt" | "discard") => {
      if (!pending) throw new Error("当前没有待处置提案。");
      const reason = resolveReason.trim();
      if (!reason) throw new Error("处置提案前请填写理由（1..1000 字）。");
      setAttempt({
        stage: action === "adopt" ? "采纳教学提案" : "舍弃教学提案",
        requestId: pending.request_id,
        uncertain: false,
      });
      return onWrite(
        action === "adopt" ? "采纳教学提案" : "舍弃教学提案",
        () =>
          post<CourseEdition>(
            `/teacher/course-editions/${edition.id}/sections/${section.id}/lesson-generations/${pending.id}/resolve`,
            { revision: edition.revision, action, reason },
          ),
        section.id,
      );
    },
    onSuccess: row => {
      setAttempt(null);
      setResolveReason("");
      onEdition(row);
    },
    onError: markUncertain,
  });

  const save = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: async (command: boolean | ApplyWorkingDraft = false) => {
      if (!draft || !draftVersion) throw new Error("没有可保存的正文。");
      const application = typeof command === "object" ? command : null;
      const automatic = typeof command === "boolean" && command;
      if (requiresReview && !application) throw new Error("恢复的工作稿须先核对当前正文，再明确确认应用。");
      const snapshot = structuredClone(application?.snapshot.editor_state.content ?? draft);
      const targetLesson = application ? readLessons(application.target.curriculum).find(item => item.section_id === section.id) : lesson;
      const targetCurriculum = application?.target.curriculum ?? curriculum;
      const base = application ? { edition: application.target.revision, content: targetLesson?.content_revision ?? 0 } : draftVersion;
      const additions = studio ? snapshot.resource_links.filter(ref => !targetCurriculum.resources.some(
        binding => binding.kind === ref.kind && binding.target_id === ref.target_id,
      )) : [];
      const reason = (application?.snapshot.editor_state.reason ?? saveReason).trim() || (studio ? automatic ? "教师编辑草稿自动保存" : application ? "教师核对并应用工作稿" : "教师手动保存小节正文" : "");
      if (!reason) throw new Error("保存正文前请填写修改理由（1..1000 字）。");
      setAttempt({ stage: "保存小节内容", requestId: null, uncertain: false });
      const row = await onWrite("保存小节内容", () =>
        (targetLesson ? put<CourseEdition> : post<CourseEdition>)(
          `/teacher/course-editions/${edition.id}/sections/${section.id}/${targetLesson ? "lesson" : "teacher-lesson"}`,
          {
            revision: base.edition,
            content_revision: base.content,
            reason,
            content: snapshot,
            ...(additions.length ? { add_resources: additions } : {}),
          },
        ),
        section.id,
      );
      return { row, snapshot, automatic, application };
    },
    onSuccess: ({ row, snapshot, automatic, application }) => {
      if (!instanceActive.current) return;
      setAttempt(null);
      if (automatic || (studio && JSON.stringify(liveDraft.current) !== JSON.stringify(snapshot))) {
        const saved = readLessons(row.curriculum).find(l => l.section_id === section.id)!;
        setSavedSnapshot(JSON.stringify(snapshot));
        if (!application) setDraftVersion({ edition: row.revision, content: saved.content_revision });
      } else {
        setMode("view"); setDraft(null); setDraftVersion(null); setSaveReason("");
        if (workingScope) clearLocalLesson(workingScope, application?.snapshot ?? { base_edition_revision: draftVersion!.edition, base_content_revision: draftVersion!.content,
          editor_state: { version: "lesson-working-draft.v1", content: snapshot, reason: saveReason } });
      }
      if (application) void working.cleanupApplied(application.cleanupRevision);
      setRestorable(null);
      onEdition(row);
    },
    onError: markUncertain,
  });

  // 结果待确认时的定向回读：按 section_id/request_id 查实际处置，不自动重放（契约 §4.7/§6.4）。
  const check = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: () => api<CourseEdition>(`/teacher/course-editions/${edition.id}`),
  });

  // 保存任意一节都会推进整版 revision。只跟进本次编辑期间亲眼看到的整版推进
  // （例如刚保存了上一节），否则"先保存上一节"会让本节保存误报 409 并诱发丢稿。
  // 两种情况不跟进：本节 content_revision 变了（真冲突）；会话恢复的旧草稿一开始就落后
  // （没见证过推进，不能静默套用新修订号）。
  const seenEditionRevision = useRef<number | null>(null);
  useEffect(() => {
    const previous = seenEditionRevision.current;
    seenEditionRevision.current = edition.revision;
    if (requiresReview || !draftVersion || previous === null || previous !== draftVersion.edition) return;
    if ((lesson?.content_revision ?? 0) !== draftVersion.content) return;
    if (edition.revision !== draftVersion.edition)
      setDraftVersion({ edition: edition.revision, content: draftVersion.content });
  }, [edition.revision, lesson?.content_revision, draftVersion, requiresReview]);

  const writing =
    busy || generate.isPending || resolve.isPending || save.isPending || !!attempt?.uncertain;
  const canEdit = editable && !pending && hasContent && !writing && !restorable;

  const startEdit = () => {
    if (!lesson) return;
    setDraft(toWriteContent(lesson));
    setSavedSnapshot(JSON.stringify(toWriteContent(lesson)));
    setDraftVersion({ edition: edition.revision, content: lesson.content_revision });
    setSaveReason("");
    setRequiresReview(false);
    setMode("edit"); setShowPreview(false); setActiveBlock(0); setEditArea("blocks");
  };
  const startManual = () => {
    const initial: LessonWriteContent = { title: section.name, knowledge_ids: knowledgePoints.filter(n => n.parent_id === section.id).slice(0, 10).map(n => n.id),
      relation_refs: [], citations: [], blocks: [{ id: newStableId(), type: "explanation", body: emptyText() }], resource_links: [] };
    setSavedSnapshot(studio ? JSON.stringify(initial) : null);
    setDraft(initial);
    setRequiresReview(false);
    setDraftVersion({ edition: edition.revision, content: 0 });
    setSaveReason("教师自编小节正文"); setMode("edit"); setArea("body"); setEditArea("blocks"); setShowPreview(false);
  };
  const openResources = () => {
    if (mode !== "edit") {
      if (lesson) startEdit(); else startManual();
    }
    setArea("body"); setShowPreview(false); setEditArea("resources");
  };
  useEffect(() => {
    if (!autoStart || startedAutomatically.current || !editable || writing || lesson || restorable || mode !== "view") return;
    startedAutomatically.current = true;
    startManual();
  }, [autoStart, editable, writing, lesson, restorable, mode]);

  const draftIssues = useMemo(() => {
    if (!draft) return [];
    const issues: string[] = [];
    if (!draft.title.trim() || draft.title.length > 200)
      issues.push("标题必须为 1..200 字符。");
    if (
      draft.knowledge_ids.length < 1 ||
      draft.knowledge_ids.length > 10 ||
      new Set(draft.knowledge_ids).size !== draft.knowledge_ids.length
    )
      issues.push("必须选择 1..10 个互不重复的知识点。");
    issues.push(...lessonBlockers(draft.blocks, draft.citations));
    if (draft.resource_links.length > 12) issues.push("资源关联超过 12 条上限。");
    return issues;
  }, [draft]);

  const autosave = useDraftAutosave({
    scope: `${edition.id}:${section.id}`, dirty, fingerprint: draftFingerprint,
    enabled: studio && editable && mode === "edit" && !requiresReview && !pending && !restorable && !draftIssues.length && draftVersion?.edition === edition.revision && draftVersion.content === (lesson?.content_revision ?? 0),
    blocked: writing || !!save.error, lock: autosaveLock || ownAutosaveLock,
    save: () => save.mutateAsync(true),
  });
  const saveStatus = save.isPending ? "正在保存正文…" : attempt?.uncertain ? "保存结果待核对" : autosave.failed || save.error ? "保存失败，已暂停自动保存，请核对后手动保存"
    : requiresReview ? "工作稿待核对，应用前不会自动写入正文" : dirty ? draftVersion?.edition !== edition.revision ? "草稿基线已变化，请核对后手动保存" : draftIssues.length ? storageFailed ? "仅在当前页面，无法创建恢复副本" : "正文尚未完成，可另存跨设备工作稿" : "等待自动保存…" : hasContent ? "已保存到服务器" : "等待编写正文";

  const submitBlockers = hasContent
    ? [
        ...(pending ? ["本节仍有待处置的生成提案，必须先采纳或舍弃。"] : []),
        ...lessonBlockers(lesson.blocks, lesson.citations),
        ...(hasInferenceBlocks(lesson.blocks)
          ? ["正文仍包含“待核实推测”；须核实修订为有依据内容或删除后才能送审。"]
          : []),
      ]
    : [];

  // —— 正文草稿操作 ——
  const addBlock = (type: LessonBlock["type"]) => {
    if (type === "visualization") { setVisualComposer({}); return; }
    const id = newStableId();
    const block =
      type === "objective"
        ? { id, type, body: emptyText() }
        : type === "explanation"
          ? { id, type, body: emptyText() }
          : type === "code"
            ? {
                id,
                type,
                language: "c" as const,
                code: emptyText(),
                explanation: emptyText(),
              }
            : type === "pitfall"
              ? {
                  id,
                  type,
                  mistake: emptyText(),
                  correction: emptyText(),
                  counterexample: null,
                }
              : {
                  id,
                  type,
                  activity_id: newStableId(),
                  mode: "open_response" as const,
                  prompt: emptyText(),
                  teacher_notes: "",
                };
    setDraft(d =>
      d ? { ...d, blocks: [...d.blocks, block as LessonWriteBlock] } : d,
    );
  };
  const moveBlock = (index: number, dir: -1 | 1) => {
    setDraft(d => {
      if (!d) return d;
      const target = index + dir;
      if (target < 0 || target >= d.blocks.length) return d;
      const blocks = [...d.blocks];
      [blocks[index], blocks[target]] = [blocks[target], blocks[index]];
      return { ...d, blocks };
    });
  };
  const removeBlock = (id: string) => {
    setDraft(d => (d ? { ...d, blocks: d.blocks.filter(b => b.id !== id) } : d));
  };
  const removeCitation = (id: string) => {
    setDraft(d =>
      d
        ? {
            ...d,
            citations: d.citations.filter(c => c.id !== id),
            blocks: d.blocks.map(b =>
              mapBlockTexts(b, t => ({
                ...t,
                citation_ids: t.citation_ids.filter(x => x !== id),
              })),
            ),
          }
        : d,
    );
  };
  const updateBlock = (id: string, patch: (b: LessonWriteBlock) => LessonWriteBlock) => {
    setDraft(d =>
      d ? { ...d, blocks: d.blocks.map(b => (b.id === id ? patch(b) : b)) } : d,
    );
  };

  const eligibleRelations = draft
    ? curriculum.relations.filter(
        r =>
          draft.knowledge_ids.includes(r.source) &&
          draft.knowledge_ids.includes(r.target),
      )
    : [];
  const hasRelationRef = (r: { source: string; target: string; kind: string }) =>
    !!draft?.relation_refs.some(
      x => x.source === r.source && x.target === r.target && x.kind === r.kind,
    );

  const nameOf = (id: string) =>
    curriculum.nodes.find(n => n.id === id)?.name || id;
  const resourceTitle = (r: LessonResourceRef) =>
    catalog.find(c => c.kind === r.kind && c.id === r.target_id)?.title ||
    r.target_id;

  const citeChunk =
    citeDocId && citeChunkId
      ? chunkData[citeDocId]?.chunks.find(c => c.id === citeChunkId)
      : undefined;
  const citeAdded =
    draft?.citations.find(
      c => c.source.chunk_id === citeChunkId && c.source.reference_id === citeDocId,
    ) ?? null;
  const citeQuoteInvalid = !!(
    citeAdded &&
    (!citeAdded.source.quote ||
      !citeChunk ||
      !citeChunk.content.includes(citeAdded.source.quote))
  );

  const serverLesson = check.data
    ? readLessons(check.data.curriculum).find(l => l.section_id === section.id) ??
      null
    : null;
  const matchedRecords =
    serverLesson && attempt?.requestId
      ? serverLesson.generations.filter(g => g.edition_id === edition.id && g.request_id === attempt.requestId)
      : [];

  return (
    <div className={`lesson-editor${studio ? " author-lesson-editor" : ""}`}>
      {visualComposer && <VisualizationComposer initial={visualComposer.initial} fromCode={!!visualComposer.afterId} onCancel={() => setVisualComposer(null)} onConfirm={value => {
        if (!visualComposer.editId && draft) setActiveBlock(visualComposer.afterId ? Math.max(0, draft.blocks.findIndex(b => b.id === visualComposer.afterId) + 1) : draft.blocks.length);
        setDraft(d => {
          if (!d) return d;
          if (visualComposer.editId) return { ...d, blocks: d.blocks.map(b => b.id === visualComposer.editId && b.type === "visualization" ? { ...b, ...value } : b) };
          if (d.blocks.length >= 18) return d;
          const block: LessonWriteBlock = { id: newStableId(), type: "visualization", ...value, caption: { ...emptyText(), text: "观察配套代码与变量的逐步变化，尝试解释每一步发生了什么。" } };
          const after = visualComposer.afterId ? d.blocks.findIndex(b => b.id === visualComposer.afterId) : d.blocks.length - 1;
          const index = after < 0 ? d.blocks.length : after + 1;
          return { ...d, blocks: [...d.blocks.slice(0, index), block, ...d.blocks.slice(index)] };
        });
        setVisualComposer(null);
      }} />}
      {studio && <header className="author-lesson-toolbar"><div><span className="studio-overline">小节内容</span><h2>{section.name}</h2><p className="fine">第 {edition.number} 版 · {lesson ? `正文第 ${lesson.content_revision} 次修订` : "尚未编写"} · {mode === "edit" ? saveStatus : edition.status === "published" ? "正式版本，只读" : "当前版本已保存内容"}</p></div><div className="author-lesson-actions"><button className="secondary" disabled={!editable || writing || !!restorable || !!pending || (!!lesson && !hasContent)} onClick={openResources}><Link2 size={15} />添加练习或资料</button>{mode === "edit" && <><label className="author-toolbar-reason">修改说明（可选）<input aria-label="正文保存理由" value={saveReason} maxLength={1000} disabled={writing} onChange={e => setSaveReason(e.target.value)} placeholder="留空时记录为教师编辑草稿" /></label><button className="primary" disabled={!!draftIssues.length || (!studio && !saveReason.trim()) || writing || requiresReview || !editable} onClick={() => save.mutate(false)}>{save.isPending ? "正在保存正文…" : "保存本节正文"}</button></>}<button className="secondary" disabled={!hasContent && !draft} onClick={() => { setArea("body"); setShowPreview(v => !v); }}><Eye size={15} />{showPreview ? "返回正文" : "学生视角预览"}</button>{mode === "view" && <button className="primary" disabled={!canEdit} onClick={() => { setArea("body"); startEdit(); }}>编辑小节正文</button>}</div><nav className="tabs"><button className={area === "body" ? "active" : ""} onClick={() => setArea("body")}><BookOpen size={15} />正文内容</button><button className={area === "ai" ? "active" : ""} onClick={() => setArea("ai")}><Sparkles size={15} />AI 提案与历史{pending ? " · 待处置" : ""}</button></nav></header>}
      {studio && restorable && <div className="notice"><p>发现此教师账户在本标签页未完成的正文。原基线：课程 r{restorable.draftVersion.edition} / 正文 r{restorable.draftVersion.content}。恢复只进入编辑，不会自动应用正文。</p><button className="secondary" disabled={writing} onClick={() => { setSavedSnapshot(null); setDraft(restorable.draft); setDraftVersion(restorable.draftVersion); setSaveReason(restorable.reason); setRequiresReview(true); setSelectedServerRevision(restorable.server_revision); setMode("edit"); setRestorable(null); setArea("body"); }}>恢复本地正文</button><button className="secondary" onClick={() => { if (workingScope && window.confirm("确认删除此账户在本标签页的正文恢复副本？")) { clearLocalLesson(workingScope); setRestorable(null); } }}>舍弃正文恢复副本</button></div>}
      {studio && <LessonWorkingDraftPanel scope={workingScope} edition={edition} sectionId={section.id} working={working}
        candidate={workingCandidate} editing={mode === "edit"} requiresReview={requiresReview} legacy={legacy} invalidLocal={invalidLocal}
        storageFailed={storageFailed} catalog={catalog} applying={save.isPending} applyBlocked={!editable || writing || !!pending || !!draftIssues.length}
        onApply={value => save.mutate(value)} />}
      {studio && storageFailed && <p className="notice" role="alert">本地恢复副本保存失败，请先保存正文再离开。</p>}
      <div className="author-editor-center">
      <p className="fine">
        小节：<strong>{section.name}</strong>（{section.id}）
        {!hasContent &&
          !pending &&
          " · 本节尚无已采纳正文，也没有待处置提案。"}
      </p>
      {(curriculum.version as string) !== "course-ontology.v2" && (
        <p className="fine">
          当前草稿为 v1 结构，尚无小节内容字段；首次成功生成提案后服务器会将其升级为
          v2 并新增 lessons，生成失败时不改变版本。
        </p>
      )}

      {!lesson && !editable && <Empty>本节暂无教学内容，且仅草稿可生成。</Empty>}

      <div hidden={studio && area !== "ai"}>
      {/* —— 生成提案 —— */}
      {editable && !pending && (
        <section className="lesson-generate">
          <h4>生成教学内容提案（AI 依据真实教材选块）</h4>
          {!edition.base_id && <p className="notice" role="status">首次建课请先审核发布知识目录，再基于正式版本新建草稿生成正文。当前草稿尚无正式版本基线，因此暂不能调用 AI 生成。</p>}
          {studio && mode === "edit" && <p className="notice">请先保存或舍弃本地正文，再生成新提案。</p>}
          <p className="fine">
            每次选择 1..2 份已解析教材与 1..8 个原文片段（合计 ≤8000 字符）、1..10
            个本课知识点、0..12 个资源引用，发送给当前配置的 DeepSeek，可能按量计费。
            生成只产生待处置提案，
            {hasContent
              ? "不会覆盖当前已采纳正文；采纳时整节替换并产生新块 ID。"
              : "不会直接成为正文。"}
            每节至多保留一个待处置提案。
          </p>
          <fieldset disabled={writing}>
            <legend className="fine">教材材料（1..2 份）与原文片段（共 1..8 块）</legend>
            {documents.isLoading && <Loading />}
            {documents.error && <ErrorBox error={documents.error} />}
            {usableDocs.map(doc => {
              const checked = docIds.includes(doc.id);
              return (
                <div key={doc.id}>
                  <label className="fine">
                    <input
                      type="checkbox"
                      aria-label={`生成材料 ${doc.filename}`}
                      checked={checked}
                      disabled={!checked && docIds.length >= 2}
                      onChange={() => {
                        setDocIds(ids =>
                          checked
                            ? ids.filter(x => x !== doc.id)
                            : [...ids, doc.id],
                        );
                        setChunkSel(sel => {
                          const next = { ...sel };
                          if (checked) delete next[doc.id];
                          else next[doc.id] = [];
                          return next;
                        });
                        setAttempt(null);
                      }}
                    />
                    {doc.filename}（{doc.chunk_count} 块 ·{" "}
                    {doc.published ? "已发布" : "未发布"} · {doc.status}）
                  </label>
                  {checked && (
                    <div className="lesson-chunk-list">
                      <input aria-label={`筛选生成片段 ${doc.filename}`} placeholder="搜索小节名称或原文…" value={chunkFilter} onChange={e => setChunkFilter(e.target.value)} />
                      <div className="extraction-chunks">
                      {!chunkData[doc.id] && <Loading />}
                      {chunkData[doc.id]?.chunks.filter(c => !chunkFilter || `${c.chapter} ${c.locator} ${c.content}`.toLowerCase().includes(chunkFilter.toLowerCase())).map(c => {
                        const picked = (chunkSel[doc.id] ?? []).includes(c.id);
                        return (
                          <label key={c.id} className="fine">
                            <input
                              type="checkbox"
                              aria-label={`生成片段 ${doc.filename} ${c.locator} ${c.id}`}
                              checked={picked}
                              disabled={!picked && selectedChunks.length >= 8}
                              onChange={e => {
                                setChunkSel(sel => ({
                                  ...sel,
                                  [doc.id]: e.target.checked
                                    ? [...(sel[doc.id] ?? []), c.id]
                                    : (sel[doc.id] ?? []).filter(x => x !== c.id),
                                }));
                                setAttempt(null);
                              }}
                            />
                            {c.locator} · {c.chapter || "章节未知"}
                          </label>
                        );
                      })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            <KnowledgePicker role="teacher" key={`${edition.id}:${section.id}:generate`}
              courses={[{ id: edition.course_id, title: "当前课程" }]} initialCourseId={edition.course_id} allowCourseChange={false}
              outline={outlineFromNodes(curriculum.nodes)} draftScope={{ edition_id: edition.id, expected_revision: edition.revision }}
              disabled={!editable || writing || !!pending} maxSelection={10} searchLabel="生成知识点"
              selection={genKpIds.map(id => ({ id, name: knowledgePoints.find(k => k.id === id)?.name }))}
              onChange={items => setGenKpIds(items.map(item => item.id))} />
            <ProblemPicker role="teacher" key={`${edition.id}:${section.id}:generate-problems`}
              courses={[{ id: edition.course_id, title: "当前课程" }]} initialCourseId={edition.course_id} allowCourseChange={false}
              outline={outlineFromNodes(curriculum.nodes)} draftScope={{ edition_id: edition.id, expected_revision: edition.revision }}
              disabled={!editable || writing || !!pending} searchLabel="生成练习引用"
              maxSelection={12 - genResourceKeys.filter(key => !key.startsWith("problem:")).length}
              allowedIds={curriculum.resources.filter(r => r.kind === "problem" && r.visibility === "student").map(r => r.target_id)}
              selection={genResourceKeys.filter(key => key.startsWith("problem:")).map(key => ({ id: key.slice(8) }))}
              onChange={items => setGenResourceKeys(keys => [...keys.filter(key => !key.startsWith("problem:")), ...items.map(item => `problem:${item.id}`)])} />
            <label>
              关联资源引用（0..12 个，仅限本课真实资源）
              <select
                aria-label="生成资源引用"
                multiple
                value={genResourceKeys.filter(key => !key.startsWith("problem:"))}
                onChange={e => {
                  const keys = Array.from(e.target.selectedOptions, o => o.value);
                  setGenResourceKeys(previous => [...previous.filter(key => key.startsWith("problem:")), ...keys]);
                }}
              >
                {catalog.filter(r => r.kind !== "problem").map(r => (
                  <option key={`${r.kind}:${r.id}`} value={`${r.kind}:${r.id}`}>
                    {r.kind} · {r.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              教学重点（可选，≤500 字）
              <textarea
                aria-label="生成教学重点"
                maxLength={500}
                value={focus}
                onChange={e => setFocus(e.target.value)}
              />
            </label>
            <p className="fine">
              已选 {materials.length} 份材料 / {selectedChunks.length} 块 /{" "}
              {selectedChars} 字符。
              {selectedChars > 8000 &&
                " 已超过 8000 字符上限，请先取消部分片段；服务端不会自动截断。"}
            </p>
            <button
              className="primary"
              disabled={!genReady || selectedChars > 8000 || writing || (studio && mode === "edit")}
              onClick={() => generate.mutate()}
            >
              {generate.isPending ? "正在生成并校验提案…" : "生成内容提案"}
            </button>
          </fieldset>
          {generate.error && <ErrorBox error={generate.error} />}
        </section>
      )}
      {!editable && (
        <p className="fine">
          仅课程草稿可以生成或编辑小节内容；当前版本
          {edition.status === "draft" ? "操作进行中，暂不可用" : "非草稿，内容只读"}。
        </p>
      )}

      {/* —— 待处置提案 —— */}
      {candidate && pending && (
        <div className="notice" role="status">
          <p>
            <strong>待处置生成提案</strong> · 模型 {pending.model} ·{" "}
            {pending.created_at} · request_id {pending.request_id}
          </p>
          <p className="fine">
            输入材料：
            {pending.inputs
              .map(i => `${i.document_id}（${i.chunk_ids.length} 块）`)
              .join("、")}
            ；关联知识点：{candidate.knowledge_ids.map(nameOf).join("、")}
          </p>
          {!!candidate.warnings.length && (
            <ul className="fine">
              {candidate.warnings.map((w, i) => (
                <li key={i}>模型提示：{w}</li>
              ))}
            </ul>
          )}
          {candidate.blocks.map(block => (
            <TeacherBlockView key={block.id} block={block} citations={candidate.citations} />
          ))}
          <label>
            处置理由（必填，1..1000 字）
            <textarea
              aria-label="提案处置理由"
              value={resolveReason}
              maxLength={1000}
              disabled={writing}
              onChange={e => setResolveReason(e.target.value)}
            />
          </label>
          <button
            className="primary"
            disabled={writing || !resolveReason.trim()}
            onClick={() => resolve.mutate("adopt")}
          >
            采纳为正式正文（整节替换，产生新块 ID）
          </button>
          <button
            className="secondary"
            disabled={writing || !resolveReason.trim()}
            onClick={() => resolve.mutate("discard")}
          >
            舍弃提案
          </button>
          <p className="fine">
            存在待处置提案时本节正文编辑禁用；提案正文不可改写，教师修改在采纳后进行。
            {hasContent && " 采纳将以提案整节替换当前正文，当前正文版本记录保留。"}
          </p>
          {resolve.error && <ErrorBox error={resolve.error} />}
        </div>
      )}

      {studio && <section className="author-generation-history"><h3>真实生成记录</h3><p className="fine">历史提案与当前正文分别保留；展开仅查看，不会再次调用模型或覆盖正文。</p>{!lesson?.generations.length && <Empty>本节没有生成记录。</Empty>}{lesson?.generations.filter(g => g.disposition !== "pending").map(g => <details key={g.id}><summary><Badge tone={g.disposition === "adopted" ? "mint" : undefined}>{DISPOSITION_LABELS[g.disposition]}</Badge> {g.model} · {g.created_at}</summary><p className="fine">request_id {g.request_id} · {g.reason || "未提供处置理由"}</p><p className="fine">输入来源：{g.inputs.map(i => `${documents.data?.find(d => d.id === i.document_id)?.filename || i.document_id}（${i.chunk_ids.length} 块）`).join("、")}</p>{g.candidate ? g.candidate.blocks.map(b => <TeacherBlockView key={b.id} block={b} citations={g.candidate!.citations} />) : <p className="fine">接口未保留此历史提案的内容，只能查看生成与处置记录。</p>}</details>)}</section>}
      </div>
      {/* —— 结果待确认（定向回读） —— */}
      {attempt?.uncertain && (
        <div className="notice" role="status">
          <p>
            <strong>结果待确认：</strong>
            {attempt.stage}请求未得到可确认结果
            {attempt.requestId ? `；request_id ${attempt.requestId}` : ""}
            。本地输入已保留，页面不会自动重试或重放。
          </p>
          <button
            className="secondary"
            disabled={check.isPending}
            onClick={() => check.mutate()}
          >
            {check.isPending ? "正在读取服务器内容…" : "核对服务器内容"}
          </button>
          {check.error && <ErrorBox error={check.error} />}
          {check.data && (
            <>
              <p className="fine">
                服务器该节 content_revision：
                {serverLesson?.content_revision ?? "无记录"}
                ；匹配 request_id 的生成记录 {matchedRecords.length}{" "}
                条。未找到不代表请求未成功。
              </p>
              {matchedRecords.map(g => (
                <p className="fine" key={g.id}>
                  {g.request_id} · {DISPOSITION_LABELS[g.disposition]}
                  {g.decided_at ? ` · 处置于 ${g.decided_at}` : ""}
                  {g.reason ? ` · 理由：${g.reason}` : ""}
                </p>
              ))}
              <button
                className="secondary"
                onClick={() => {
                  if (workingScope) clearLocalLesson(workingScope); setRestorable(null);
                  onEdition(check.data);
                  setDraft(null);
                  setDraftVersion(null);
                  setMode("view");
                  setSaveReason("");
                  setAttempt(null);
                  check.reset();
                  onRecovered?.();
                }}
              >
                采用服务器内容（刷新本节）
              </button>
            </>
          )}
          <button
            className="secondary"
            onClick={() => {
              setAttempt(null);
              check.reset();
              onRecovered?.();
            }}
          >
            结束核对
          </button>
        </div>
      )}

      <div hidden={studio && area !== "body"}>
      {/* —— 活动正文（教师查看） —— */}
      {hasContent && lesson && mode === "view" && (
        <div className="lesson-active">
          <p>
            <strong>{lesson.title}</strong> · 内容版本 {lesson.content_revision}
            {lesson.active_generation_id
              ? ` · 依据生成记录 ${lesson.active_generation_id}`
              : ""}
          </p>
          {lesson.last_edit && (
            <p className="fine">
              最后编辑：{lesson.last_edit.at} · 理由：{lesson.last_edit.reason} ·
              课程修订号 {lesson.last_edit.edition_revision}
            </p>
          )}
          <p className="fine">
            关联知识点：{lesson.knowledge_ids.map(nameOf).join("、") || "（无）"}
          </p>
          {(!studio || !showPreview) && lesson.blocks.map(block => (
            <TeacherBlockView
              key={block.id}
              block={block}
              citations={lesson.citations}
            />
          ))}
          <div hidden={studio}><h4>正文来源与缺口</h4>
          <ul className="fine">
            {lesson.citations.map(c => (
              <li key={c.id}>
                {c.source.reference_id} · 定位 {c.source.locator} · 片段{" "}
                {c.source.chunk_id} · 版本 {(c.source.revision ?? "").slice(0, 12)}：
                {c.source.quote}
              </li>
            ))}
            {!lesson.citations.length && <li>本节正文暂无引文。</li>}
          </ul>
          {!!lesson.resource_gaps.length && (
            <ul className="fine">
              {lesson.resource_gaps.map((g, i) => (
                <li key={i}>
                  {GAP_KIND_LABELS[g.kind]}缺口：{g.reason}
                </li>
              ))}
            </ul>
          )}
          <h4>送审前检查（程序可校验项）</h4>
          {submitBlockers.length ? (
            <ul className="fine" role="alert">
              {submitBlockers.map((issue, i) => (
                <li key={i}>{issue}</li>
              ))}
            </ul>
          ) : (
            <p className="fine">
              程序可校验项均满足；教学正确性、解释深度、例子范围与先修语义仍由教师与审核把关。
            </p>
          )}
          <h4>生成记录历史（教师专用）</h4>
          {!lesson.generations.length && <p className="fine">本节还没有生成记录。</p>}
          <ul className="fine">
            {lesson.generations.map(g => (
              <li key={g.id}>
                <Badge tone={g.disposition === "adopted" ? "mint" : undefined}>
                  {DISPOSITION_LABELS[g.disposition]}
                </Badge>{" "}
                {g.model} · {g.created_at} · request_id {g.request_id}
                {g.decided_at ? ` · 处置于 ${g.decided_at}` : ""}
                {g.reason ? ` · 理由：${g.reason}` : ""}
              </li>
            ))}
          </ul>
          </div><div hidden={studio}><button
            className="secondary"
            disabled={!canEdit}
            title={
              pending
                ? "存在待处置提案，先采纳或舍弃"
                : !hasContent
                  ? "尚无已采纳正文"
                  : editable
                    ? undefined
                    : "仅草稿可编辑"
            }
            onClick={startEdit}
          >
            编辑正文（两层版本保护）
          </button>
          <button className="secondary" onClick={() => setShowPreview(v => !v)}>
            {showPreview ? "收起学生视图预览" : "预览学生视图"}
          </button>
          </div>{showPreview && (
            <LessonContentPreview
              title={lesson.title}
              blocks={lesson.blocks}
              citations={lesson.citations}
              knowledgeIds={lesson.knowledge_ids}
              relationRefs={lesson.relation_refs}
              resourceLinks={lesson.resource_links}
              resourceGaps={lesson.resource_gaps}
              nodes={curriculum.nodes}
              catalog={catalog}
              variant="active"
            />
          )}
        </div>
      )}

      {!lesson && mode === "view" && <div className="notice"><p>也可以直接编写教师正文。内容将明确标注来源，并随课程审核发布。</p>
        <button className="secondary" disabled={!editable || writing || !!restorable} onClick={startManual}>从空白编写小节</button></div>}
      {/* —— 正文编辑（写 DTO，本地草稿） —— */}
      {mode === "edit" && draft && (
        <div className="lesson-edit">
          <p className="fine">
            {studio ? requiresReview ? "恢复工作稿后须先核对并明确应用；当前不会自动写入正文。" : "暂停输入后自动保存有效正文；未完成内容可另存跨设备工作稿。" : "正在编辑本地草稿；保存时校验课程与正文修订。"}
          </p>
          {studio && <nav className="author-edit-tabs tabs">{[["blocks", "正文内容块"], ["knowledge", "知识与关系"], ["citations", "引用来源"], ["resources", "关联资源"]].map(([id, label]) => <button key={id} className={editArea === id ? "active" : ""} onClick={() => { setEditArea(id); setShowPreview(false); }}>{label}</button>)}</nav>}
          <div hidden={studio && (editArea !== "blocks" || showPreview)}><label>
            小节标题
            <input
              aria-label="小节标题"
              value={draft.title}
              maxLength={200}
              onChange={e => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          </div><div hidden={studio && (editArea !== "knowledge" || showPreview)}><KnowledgePicker role="teacher" key={`${edition.id}:${section.id}:content`}
            courses={[{ id: edition.course_id, title: "当前课程" }]} initialCourseId={edition.course_id} allowCourseChange={false}
            outline={outlineFromNodes(curriculum.nodes)} draftScope={{ edition_id: edition.id, expected_revision: edition.revision }}
            disabled={!editable || writing} maxSelection={10} searchLabel="正文关联知识点"
            selection={draft.knowledge_ids.map(id => ({ id, name: knowledgePoints.find(k => k.id === id)?.name }))}
            onChange={items => {
              const ids = items.map(item => item.id);
              setDraft(d => d ? { ...d, knowledge_ids: ids,
                relation_refs: d.relation_refs.filter(r => ids.includes(r.source) && ids.includes(r.target)) } : d);
            }} />
          <fieldset>
            <legend className="fine">
              本节知识关系（只能引用本版已有关系，端点须在所选知识点内）
            </legend>
            {eligibleRelations.map(r => (
              <label key={`${r.source}-${r.target}-${r.kind}`} className="fine">
                <input
                  type="checkbox"
                  aria-label={`关系 ${nameOf(r.source)} ${r.kind} ${nameOf(r.target)}`}
                  checked={hasRelationRef(r)}
                  onChange={e =>
                    setDraft(d => {
                      if (!d) return d;
                      return {
                        ...d,
                        relation_refs: e.target.checked
                          ? [
                              ...d.relation_refs,
                              { source: r.source, target: r.target, kind: r.kind },
                            ]
                          : d.relation_refs.filter(
                              x =>
                                !(
                                  x.source === r.source &&
                                  x.target === r.target &&
                                  x.kind === r.kind
                                ),
                            ),
                      };
                    })
                  }
                />
                {nameOf(r.source)} → {nameOf(r.target)} · {r.kind}
              </label>
            ))}
            {!eligibleRelations.length && (
              <p className="fine">
                所选知识点之间暂无已有关系；如需先修关系请回到目录与关系面板编辑。
              </p>
            )}
          </fieldset>

          </div><div hidden={studio && (editArea !== "blocks" || showPreview)}>
          {studio && <div className="tabs" aria-label="正文编辑方式"><button type="button" className={continuous ? "active" : ""} onClick={() => setContinuous(true)}>连续写作</button><button type="button" className={!continuous ? "active" : ""} onClick={() => setContinuous(false)}>逐块编辑</button></div>}
          <p className="fine">按自己的教学顺序组织正文；目标、代码、易错点和检查题都可选，无需凑齐固定栏目。文字讲解支持 Markdown，最多6000字。</p>
          {studio && !continuous && <nav className="author-block-tabs" aria-label="正文内容块">{draft.blocks.map((b, i) => <button key={b.id} className={activeBlock === i ? "active" : ""} onClick={() => setActiveBlock(i)}>{i + 1} · {BLOCK_LABELS[b.type]}</button>)}</nav>}
          {draft.blocks.map((block, index) => (
            <fieldset key={block.id} className="lesson-block-editor" hidden={studio && !continuous && index !== Math.min(activeBlock, draft.blocks.length - 1)}>
              <legend>
                {BLOCK_LABELS[block.type]}
                <span className="fine"> · 块 ID {block.id}</span>
              </legend>
              {block.type === "check" && (
                <p className="fine">
                  活动 ID（服务器保留）：{block.activity_id} · 模式 open_response
                </p>
              )}
              {block.type === "visualization" && <>
                <button type="button" className="secondary" onClick={() => setVisualComposer({ editId: block.id, initial: { title: block.title, spec: block.spec } })}>编辑演示参数</button>
                <KnowledgeVisualization title={block.title} spec={block.spec} allowExperiment={false} />
                <TextEditor label="演示说明" value={block.caption} limit={TEXT_MAX} citations={draft.citations} onChange={caption => updateBlock(block.id, b => ({ ...b, caption }))} />
              </>}
              {block.type === "objective" && (
                <TextEditor
                  label="学习目标"
                  value={block.body}
                  limit={TEXT_MAX}
                  citations={draft.citations}
                  onChange={body => updateBlock(block.id, b => ({ ...b, body }))}
                />
              )}
              {block.type === "explanation" && (
                <TextEditor
                  label="讲解"
                  autoFocus={studio && !hasContent && index === 0}
                  value={block.body}
                  limit={EXPLANATION_MAX}
                  citations={draft.citations}
                  onChange={body => updateBlock(block.id, b => ({ ...b, body }))}
                />
              )}
              {block.type === "code" && (
                <>
                  <p className="fine">
                    语言 C（示例保存后由服务器补 execution_status=not_run）
                  </p>
                  <button type="button" className="secondary" disabled={draft.blocks.length >= 18} onClick={() => setVisualComposer({ afterId: block.id })}>添加可视化示意</button>
                  <TextEditor
                    label="代码"
                    value={block.code}
                    limit={CODE_MAX}
                    citations={draft.citations}
                    onChange={code => updateBlock(block.id, b => ({ ...b, code }))}
                  />
                  <TextEditor
                    label="代码解释"
                    value={block.explanation}
                    limit={TEXT_MAX}
                    citations={draft.citations}
                    onChange={explanation =>
                      updateBlock(block.id, b => ({ ...b, explanation }))
                    }
                  />
                </>
              )}
              {block.type === "pitfall" && (
                <>
                  <TextEditor
                    label="常见错误"
                    value={block.mistake}
                    limit={TEXT_MAX}
                    citations={draft.citations}
                    onChange={mistake =>
                      updateBlock(block.id, b => ({ ...b, mistake }))
                    }
                  />
                  <TextEditor
                    label="更正"
                    value={block.correction}
                    limit={TEXT_MAX}
                    citations={draft.citations}
                    onChange={correction =>
                      updateBlock(block.id, b => ({ ...b, correction }))
                    }
                  />
                  <p className="fine">
                    反例（可选；仅展示，不执行）
                    {!block.counterexample && (
                      <button
                        className="secondary"
                        type="button"
                        onClick={() =>
                          updateBlock(block.id, b => ({
                            ...(b as Extract<LessonWriteBlock, { type: "pitfall" }>),
                            counterexample: emptyText(),
                          }))
                        }
                      >
                        添加反例
                      </button>
                    )}
                  </p>
                  {block.counterexample && (
                    <TextEditor
                      label="反例"
                      value={block.counterexample}
                      limit={TEXT_MAX}
                      citations={draft.citations}
                      onChange={counterexample =>
                        updateBlock(
                          block.id,
                          b =>
                            ({
                              ...b,
                              counterexample,
                            }) as LessonWriteBlock,
                        )
                      }
                    />
                  )}
                </>
              )}
              {block.type === "check" && (
                <>
                  <TextEditor
                    label="理解检查"
                    value={block.prompt}
                    limit={TEXT_MAX}
                    citations={draft.citations}
                    onChange={prompt =>
                      updateBlock(block.id, b => ({ ...b, prompt }))
                    }
                  />
                  <label>
                    教师批注（仅教师可见，≤2000 字）
                    <textarea
                      aria-label="教师批注"
                      maxLength={2000}
                      value={block.teacher_notes}
                      onChange={e =>
                        updateBlock(
                          block.id,
                          b =>
                            ({
                              ...b,
                              teacher_notes: e.target.value,
                            }) as LessonWriteBlock,
                        )
                      }
                    />
                  </label>
                </>
              )}
              <button
                className="secondary"
                type="button"
                disabled={index === 0}
                onClick={() => moveBlock(index, -1)}
              >
                上移
              </button>
              <button
                className="secondary"
                type="button"
                disabled={index === draft.blocks.length - 1}
                onClick={() => moveBlock(index, 1)}
              >
                下移
              </button>
              <button
                className="secondary"
                type="button"
                onClick={() => removeBlock(block.id)}
              >
                移除此块
              </button>
            </fieldset>
          ))}
          <p className="fine">
            按需添加内容（可自由组合、调整顺序）：
            {(Object.keys(BLOCK_LABELS) as LessonBlock["type"][]).map(type => (
              <button
                key={type}
                className="secondary"
                type="button"
                disabled={draft.blocks.length >= 18}
                onClick={() => addBlock(type)}
              >
                + {BLOCK_LABELS[type]}
              </button>
            ))}
          </p>

          </div><div hidden={studio && (editArea !== "citations" || showPreview)}><fieldset>
            <legend className="fine">
              引文（新增引文必须来自本课真实原文片段；quote 为逐字子串，区间由服务器复核）
            </legend>
            <ul className="fine">
              {draft.citations.map(c => (
                <li key={c.id}>
                  {c.source.reference_id} · 定位 {c.source.locator} · 片段{" "}
                  {c.source.chunk_id} · “{c.source.quote}”
                  <button
                    className="secondary"
                    type="button"
                    onClick={() => removeCitation(c.id)}
                  >
                    移除引文
                  </button>
                </li>
              ))}
              {!draft.citations.length && <li>暂无引文。</li>}
            </ul>
            <label>
              引文来源文档
              <select
                aria-label="引文来源文档"
                value={citeDocId}
                disabled={writing}
                onChange={e => {
                  setCiteDocId(e.target.value);
                  setCiteChunkId("");
                }}
              >
                <option value="">请选择已解析资料</option>
                {usableDocs.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.filename}
                  </option>
                ))}
              </select>
            </label>
            {citeDocId && (
              <label>
                引文片段
                <select
                  aria-label="引文片段"
                  value={citeChunkId}
                  disabled={writing}
                  onChange={e => setCiteChunkId(e.target.value)}
                >
                  <option value="">请选择片段</option>
                  {chunkData[citeDocId]?.chunks.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.locator} · {c.chapter || "章节未知"}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {citeDocId && citeChunkId && chunkData[citeDocId] && (
              <button
                className="secondary"
                type="button"
                disabled={
                  writing ||
                  !citeChunk ||
                  draft.citations.length >= 32 ||
                  !!citeAdded
                }
                onClick={() => {
                  if (!citeChunk || !draft) return;
                  setDraft({
                    ...draft,
                    citations: [
                      ...draft.citations,
                      citationFromChunk(
                        citeDocId,
                        chunkData[citeDocId].document_revision,
                        citeChunk,
                      ),
                    ],
                  });
                }}
              >
                {citeAdded ? "该片段已有引文（可直接编辑文本）" : "添加该片段引文"}
              </button>
            )}
            {citeAdded && citeChunk && (
              <label>
                引文文本（≤{QUOTE_MAX} 字符，必须为片段逐字子串）
                <textarea
                  aria-label="引文文本"
                  value={citeAdded.source.quote}
                  maxLength={QUOTE_MAX}
                  onChange={e => {
                    const quote = e.target.value;
                    const start = citeChunk.content.indexOf(quote);
                    setDraft(d =>
                      d
                        ? {
                            ...d,
                            citations: d.citations.map(c =>
                              c.id === citeAdded.id
                                ? {
                                    ...c,
                                    source: {
                                      ...c.source,
                                      quote,
                                      ...(start >= 0
                                        ? {
                                            char_start: start,
                                            char_end: start + quote.length,
                                          }
                                        : {}),
                                    },
                                  }
                                : c,
                            ),
                          }
                        : d,
                    );
                  }}
                />
              </label>
            )}
            {citeQuoteInvalid && (
              <p className="fine" role="alert">
                引文文本不是该片段的逐字子串；保存会被服务器拒绝，请改回原文内容。
              </p>
            )}
          </fieldset>

          </div><div hidden={studio && (editArea !== "resources" || showPreview)}>{studio ? <LessonResourcePicker
            edition={edition} section={section} curriculum={curriculum} knowledgeIds={draft.knowledge_ids}
            selection={draft.resource_links} catalog={catalog} onChange={resource_links => setDraft(d => d ? { ...d, resource_links } : d)}
            disabled={!editable || writing} active={active && area === "body" && editArea === "resources" && !showPreview}
          /> : <fieldset>
            <legend className="fine">关联资源（0..12 条，引用本版真实资源）</legend>
            <ul className="fine">
              {draft.resource_links.map(r => (
                <li key={`${r.kind}:${r.target_id}`}>
                  {r.kind} · {resourceTitle(r)}
                  <button
                    className="secondary"
                    type="button"
                    onClick={() =>
                      setDraft(d =>
                        d
                          ? {
                              ...d,
                              resource_links: d.resource_links.filter(
                                x =>
                                  !(
                                    x.kind === r.kind && x.target_id === r.target_id
                                  ),
                              ),
                            }
                          : d,
                      )
                    }
                  >
                    移除
                  </button>
                </li>
              ))}
              {!draft.resource_links.length && <li>暂无关联资源。</li>}
            </ul>
            <ProblemPicker role="teacher" key={`${edition.id}:${section.id}:content-problems`}
              courses={[{ id: edition.course_id, title: "当前课程" }]} initialCourseId={edition.course_id} allowCourseChange={false}
              outline={outlineFromNodes(curriculum.nodes)} draftScope={{ edition_id: edition.id, expected_revision: edition.revision }}
              disabled={!editable || writing} searchLabel="正文练习关联"
              maxSelection={12 - draft.resource_links.filter(r => r.kind !== "problem").length}
              allowedIds={curriculum.resources.filter(r => r.kind === "problem" && r.visibility === "student").map(r => r.target_id)}
              selection={draft.resource_links.filter(r => r.kind === "problem").map(r => ({ id: r.target_id }))}
              onChange={items => setDraft(d => d ? { ...d, resource_links: [
                ...d.resource_links.filter(r => r.kind !== "problem"),
                ...items.map(item => ({ kind: "problem" as const, target_id: item.id })),
              ] } : d)} />
            <label>
              添加资源
              <select
                aria-label="添加正文资源"
                value=""
                disabled={writing}
                onChange={e => {
                  const separator = e.target.value.indexOf(":");
                  const kind = e.target.value.slice(0, separator);
                  const target_id = e.target.value.slice(separator + 1);
                  if (!kind || !target_id) return;
                  setDraft(d =>
                    d &&
                    !d.resource_links.some(
                      x => x.kind === kind && x.target_id === target_id,
                    )
                      ? {
                          ...d,
                          resource_links: [
                            ...d.resource_links,
                            { kind, target_id } as LessonResourceRef,
                          ],
                        }
                      : d,
                  );
                }}
              >
                <option value="">请选择</option>
                {catalog
                  .filter(
                    r =>
                      r.kind !== "problem" && !draft.resource_links.some(
                        x => x.kind === r.kind && x.target_id === r.id,
                      ),
                  )
                  .map(r => (
                    <option key={`${r.kind}:${r.id}`} value={`${r.kind}:${r.id}`}>
                      {r.kind} · {r.title}
                    </option>
                  ))}
              </select>
            </label>
          </fieldset>}

          </div><div className={studio ? "author-save-bar" : undefined}><p className="fine">
            已编辑 {draft.blocks.length} 块；代码文本上限 {CODE_MAX}
            字符，普通文本上限 {TEXT_MAX} 字符。
          </p>
          <button className="secondary" onClick={() => setShowPreview(v => !v)}>
            {showPreview ? "收起草稿预览" : "预览本地草稿（学生视图投影）"}
          </button>
          {showPreview && (
            <LessonContentPreview
              title={draft.title}
              blocks={draft.blocks as LessonBlock[]}
              citations={draft.citations}
              knowledgeIds={draft.knowledge_ids}
              relationRefs={draft.relation_refs}
              resourceLinks={draft.resource_links}
              resourceGaps={lesson?.resource_gaps ?? []}
              nodes={curriculum.nodes}
              catalog={catalog}
              variant="draft"
            />
          )}
          {hasInferenceBlocks(draft.blocks) && (
            <div className="notice" role="status">
              草稿仍包含“待核实推测”：可以保存草稿，但送审会被拒绝；请核实后改为有依据的转述/补充或删除。
            </div>
          )}
          {!!draftIssues.length && (
            <ul className="fine" role="alert">
              {draftIssues.map((issue, i) => (
                <li key={i}>保存将被拒绝：{issue}</li>
              ))}
            </ul>
          )}
          {studio && !draft.knowledge_ids.length && <div className="notice">
            <p>为本节选一个已有知识点，或添加一个本节实际讲授的知识点。</p>
            {knowledgePoints.length > 0 && <button type="button" className="text-link" onClick={() => { setShowPreview(false); setEditArea("knowledge"); }}>选择已有知识点</button>}
            {onAddKnowledge && <form onSubmit={async e => {
              e.preventDefault();
              if (!editable || writing || !knowledgeName.trim() || draftVersion?.edition !== edition.revision) return;
              try {
                const id = await onAddKnowledge(knowledgeName.trim());
                setDraft(current => current ? { ...current, knowledge_ids: [...new Set([...current.knowledge_ids, id])] } : current);
                setKnowledgeName("");
              } catch { /* The workbench displays the write error and keeps the text. */ }
            }}>
              <label>本节知识点<input value={knowledgeName} maxLength={200} onChange={e => setKnowledgeName(e.target.value)} disabled={writing} /></label>
              <button className="secondary" disabled={!editable || writing || !knowledgeName.trim() || draftVersion?.edition !== edition.revision}>添加并关联知识点</button>
            </form>}
          </div>}
          {!studio && <label>
            保存理由（必填，1..1000 字，写入内容历史）
            <textarea
              aria-label="正文保存理由"
              value={saveReason}
              maxLength={1000}
              disabled={writing}
              onChange={e => setSaveReason(e.target.value)}
            />
          </label>}
          <button
            className="primary"
            disabled={!!draftIssues.length || (!studio && !saveReason.trim()) || writing || requiresReview || !editable}
            onClick={() => save.mutate(false)}
          >
            {save.isPending ? "正在保存正文…" : "保存正文"}
          </button>
          <button
            className="secondary"
            disabled={writing}
            onClick={() => {
              if (studio && !window.confirm("确认放弃本节未保存修改？")) return;
              setMode("view");
              setDraft(null);
              setSaveReason("");
              if (workingScope) clearLocalLesson(workingScope); setRestorable(null);
            }}
          >
            放弃本地修改
          </button>
          {save.error && <ErrorBox error={save.error} />}</div>
        </div>
      )}
      </div></div>
      {studio && <aside className="author-lesson-properties"><span className="studio-overline">CONTEXT / 小节属性</span><h3><Network size={16} />关联知识点</h3><ul>{(draft?.knowledge_ids || lesson?.knowledge_ids || knowledgePoints.filter(k => k.parent_id === section.id).map(k => k.id)).map(id => <li key={id}>{nameOf(id)}</li>)}</ul><h3><Link2 size={16} />知识关系</h3><ul>{(draft?.relation_refs || lesson?.relation_refs || []).map(r => <li key={`${r.source}:${r.target}:${r.kind}`}>{nameOf(r.source)} → {nameOf(r.target)}<small>{curriculum.relations.find(x => x.source === r.source && x.target === r.target && x.kind === r.kind)?.reason || r.kind}</small></li>)}</ul><h3><FileText size={16} />资料来源</h3>{(draft?.citations || lesson?.citations || []).map(c => <details key={c.id}><summary>{documents.data?.find(d => d.id === c.source.reference_id)?.filename || c.source.reference_id} · {c.source.locator}</summary><blockquote>{c.source.quote}</blockquote><small>资料版本 {(c.source.revision || "").slice(0, 12)} · 引用 ID {c.id}</small></details>)}{!(draft?.citations || lesson?.citations || []).length && <p className="fine">当前正文暂无引文。</p>}<h3><BookOpen size={16} />关联资源</h3><ul>{(draft?.resource_links || lesson?.resource_links || []).map(r => <li key={`${r.kind}:${r.target_id}`}>{resourceTitle(r)}<small>{curriculum.resources.find(x => x.kind === r.kind && x.target_id === r.target_id)?.visibility === "student" ? "课程学生范围" : "未绑定或仅教师范围"}</small></li>)}</ul>{lesson?.resource_gaps.map((g, i) => <p className="fine" key={i}>{GAP_KIND_LABELS[g.kind]}缺口：{g.reason}</p>)}<details><summary>正文程序检查</summary>{submitBlockers.length ? <ul>{submitBlockers.map((s, i) => <li key={i}>{s}</li>)}</ul> : <p className="fine">{hasContent ? "本地可校验项满足；发布时仍由服务器复核。" : "尚无已采纳正文。"}</p>}</details><p className="fine">AI 只生成提案；教师明确采纳才会替换本节正文。当前正式课程保持不变。</p></aside>}
    </div>
  );
}
