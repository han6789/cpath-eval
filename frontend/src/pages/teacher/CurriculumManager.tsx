import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put } from "../../api";
import { isUncertainWrite } from "../../writeOutcome";
import { Badge, ErrorBox, Loading, Panel } from "../../components";
import KnowledgePicker from "../../components/KnowledgePicker";
import ProblemPicker from "../../components/ProblemPicker";
import { outlineFromNodes } from "../../catalogSearch";
import CandidateReview from "./CandidateReview";
import LessonContentEditor from "./LessonContentEditor";
import LectureMarkdownImport from "./LectureMarkdownImport";
import AuthoringOutline, { canRemoveOutlineNode } from "./AuthoringOutline";
import PublicationCheck, { PublishConfirmation } from "./PublicationCheck";
import PublicationDiff from "./PublicationDiff";
import KnowledgeIndexPanel from "./KnowledgeIndexPanel";
import CoursePreview from "./CoursePreview";
import useDraftAutosave from "./useDraftAutosave";
import { readAuthoringPosition, useAuthoringPosition } from "./authoringPosition";
import { authoringDraftKey, clearAuthoringDraft, readAuthoringDraft, storeAuthoringDraft, useAuthoringLeaveProtection } from "./authoringDrafts";
import { clearLocalLesson, readLocalLesson } from "../../lessonWorkingDraftTypes";
import { CheckCircle2, FileText, Layers, Link2, ShieldCheck } from "lucide-react";
import "./authoringWorkspace.css";
import type {
  CourseEdition,
  Curriculum,
  CurriculumNode,
  CurriculumRelation,
  CurriculumResource,
} from "../../curriculumTypes";
import { blockTexts, readLessons, type LessonCatalogItem, type LessonWriteContent } from "../../lessonTypes";

type CatalogItem = {
  kind: CurriculumResource["kind"];
  id: string;
  title: string;
  knowledge_ids: string[];
};
type Recovery = {
  scope: string; course: string; id?: string; stage: string; revision?: number;
  baseline?: string | null; beforeIds?: string[]; conflict?: boolean; section?: string;
};
const labels: Record<string, string> = {
  draft: "草稿",
  in_review: "待审核",
  approved: "审核通过",
  rejected: "已驳回",
  published: "已发布",
};
const originLabels: Record<string, string> = {
  teacher: "教师编排",
  extraction_candidate: "AI 抽取候选",
  course_body_import: "已审核正文导入",
};
const kinds = {
  Chapter: "章",
  Section: "节",
  KnowledgePoint: "知识点",
  Skill: "技能",
  ErrorPattern: "错误模式",
};

export default function CurriculumManager({ initialEditionId, initialCourseId, onScopeChange, initialWorkspace, initialSectionId, studio = false, onPositionChange }: { initialEditionId?: string; initialCourseId?: string; onScopeChange?: (courseId: string, editionId?: string) => void; initialWorkspace?: string; initialSectionId?: string; studio?: boolean; onPositionChange?: (workspace: string, sectionId?: string) => void }) {
  const client = useQueryClient();
  const identity = useQuery<{ id: string }>({ queryKey: ["me"], queryFn: () => api<{ id: string }>("/auth/me"), enabled: false });
  const actor = typeof identity.data?.id === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(identity.data.id) ? identity.data.id : null;
  const mounted = useRef(true);
  const autosaveLock = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [selectedCourse, setSelectedCourse] = useState(initialCourseId || "");
  const [edition, setEdition] = useState<CourseEdition | null>(null);
  const [content, setContent] = useState<Curriculum | null>(null);
  const [reviewReason, setReviewReason] = useState("");
  const [workspace, setWorkspace] = useState(["structure", "lessons", "resources", "release"].includes(initialWorkspace || "") ? initialWorkspace! : studio ? "lessons" : "structure");
  const [reviewAcknowledged, setReviewAcknowledged] = useState(false);
  const [structureArea, setStructureArea] = useState("nodes");
  const [nodeId, setNodeId] = useState("");
  const [kind, setKind] = useState<CurriculumNode["kind"]>("Chapter");
  const [parent, setParent] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [position, setPosition] = useState(0);
  const [note, setNote] = useState("教师人工编排并核对");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [relationKind, setRelationKind] =
    useState<CurriculumRelation["kind"]>("PREREQUISITE_OF");
  const [relationReason, setRelationReason] = useState("");
  const [resourceKey, setResourceKey] = useState("");
  const [visibility, setVisibility] = useState<"student" | "teacher">(
    "student",
  );
  const [lessonSectionId, setLessonSectionId] = useState(initialSectionId || "");
  const [newSectionId, setNewSectionId] = useState("");
  const [lessonReloadKeys, setLessonReloadKeys] = useState<Record<string, number>>({});
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [lessonDirty, setLessonDirty] = useState<Record<string, boolean>>({});
  const [importDirty, setImportDirty] = useState(false);
  const [visitedSections, setVisitedSections] = useState<string[]>(initialSectionId ? [initialSectionId] : []);
  type StructureDraft = { revision: number; content: Curriculum; form?: { nodeId: string; kind: CurriculumNode["kind"]; parent: string; name: string; description: string; position: number; note: string } };
  const [restoreStructure, setRestoreStructure] = useState<StructureDraft | null>(null);
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  const structureDirty = !!edition && !!content && JSON.stringify(content) !== JSON.stringify(edition.curriculum);
  const currentFormNode = content?.nodes.find(n => n.id === nodeId);
  const nodeFormDirty = studio && (currentFormNode ? name !== currentFormNode.name || description !== currentFormNode.description || parent !== (currentFormNode.parent_id || "") || position !== currentFormNode.position || (currentFormNode.source.kind === "manual" && note !== currentFormNode.source.locator) : !!name.trim() || !!description.trim());
  const unsaved = structureDirty || nodeFormDirty || Object.values(lessonDirty).some(Boolean) || importDirty;
  const comparisonKey = JSON.stringify([edition?.course_id, edition?.id, edition?.revision, edition?.status]);
  const [comparison, setComparison] = useState<{ key: string; ready: boolean } | null>(null);
  const comparisonReady = useCallback((ready: boolean) => {
    setComparison(previous => previous?.key === comparisonKey && previous.ready === ready ? previous : { key: comparisonKey, ready });
  }, [comparisonKey]);
  const publicationChecked = comparison?.key === comparisonKey && comparison.ready && !unsaved;
  useEffect(() => { if (!publicationChecked) setReviewAcknowledged(false); }, [publicationChecked]);
  useEffect(() => { setReviewAcknowledged(false); }, [edition?.id, edition?.revision]);
  useEffect(() => { setConfirmPublish(false); }, [edition?.id, edition?.revision, edition?.status]);
  useAuthoringLeaveProtection(studio && unsaved);
  useEffect(() => { if (initialWorkspace && ["structure", "lessons", "resources", "release"].includes(initialWorkspace)) setWorkspace(initialWorkspace); }, [initialWorkspace]);
  useEffect(() => { if (initialSectionId) setLessonSectionId(initialSectionId); }, [initialSectionId]);
  useEffect(() => {
    if (studio && (structureDirty || nodeFormDirty) && edition && content) setDraftStorageFailed(!storeAuthoringDraft(authoringDraftKey(edition.course_id, edition.id), { revision: edition.revision, content, form: { nodeId, kind, parent, name, description, position, note } }));
  }, [studio, structureDirty, nodeFormDirty, edition, content, nodeId, kind, parent, name, description, position, note]);
  const confirmScopeChange = () => !studio || !unsaved || window.confirm(importDirty
    ? "Markdown 导入原文尚未保存。请先复制并保留原文；确认切换课程或版本会丢失这份导入输入。仍要切换吗？"
    : "当前有未保存内容。切换课程或版本后可恢复本标签页草稿，但仍需先核对旧修订。确认切换吗？");
  const moveWorkspace = (next: string, sectionId = lessonSectionId) => { setWorkspace(next); onPositionChange?.(next, sectionId || undefined); };
  const selectSection = (id: string) => { setLessonSectionId(id); setVisitedSections(ids => ids.includes(id) ? ids : [...ids, id]); onPositionChange?.("lessons", id); setWorkspace("lessons"); };
  const courses = useQuery({
    queryKey: ["curriculum-courses"],
    queryFn: () =>
      api<{ id: string; title: string; published_id: string | null }[]>(
        "/teacher/curriculum/courses",
      ),
  });
  const course = selectedCourse || courses.data?.[0]?.id || "";
  const scope = JSON.stringify([actor, course, initialEditionId || ""]);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const activeCourse = useRef(course);
  activeCourse.current = course;
  const activeEdition = useRef(edition?.id);
  activeEdition.current = edition?.id;
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const editions = useQuery({
    queryKey: ["course-editions", course],
    queryFn: () =>
      api<{ id: string; number: number; status: string }[]>(
        `/teacher/courses/${course}/editions`,
      ),
    enabled: !!course,
  });
  const catalog = useQuery({
    queryKey: ["curriculum-resources", course],
    queryFn: () =>
      api<CatalogItem[]>(`/teacher/courses/${course}/resource-catalog`),
    enabled: !!course,
  });
  const remember = (row: CourseEdition) => {
    if (!mounted.current || row.course_id !== activeCourse.current) return;
    setEdition(row);
    setContent(structuredClone(row.curriculum));
    onScopeChange?.(row.course_id, row.id);
    client.invalidateQueries({ queryKey: ["course-editions", course] });
    client.invalidateQueries({ queryKey: ["curriculum-courses"] });
    client.invalidateQueries({ queryKey: ["course-structure"] });
    client.invalidateQueries({ queryKey: ["knowledge-index", course] });
    client.invalidateQueries({ queryKey: ["knowledge"] });
    client.invalidateQueries({ queryKey: ["graph"] });
  };
  const write = async (context: Recovery, run: () => Promise<CourseEdition>) => {
    try {
      return { row: await run(), scope: context.scope };
    } catch (error) {
      const conflict = (error as { status?: number })?.status === 409;
      if (activeScope.current === context.scope && (isUncertainWrite(error) || conflict)) {
        verify.reset();
        setRecovery({ ...context, conflict });
      }
      throw error;
    }
  };
  const written = ({ row, scope: requestScope }: { row: CourseEdition; scope: string }) => {
    if (mounted.current && requestScope === activeScope.current) {
      clearAuthoringDraft(authoringDraftKey(row.course_id, row.id));
      remember(row);
    }
  };
  const create = useMutation({
    retry: false,
    mutationFn: () => {
      const baseline = courses.data?.find(c => c.id === course)?.published_id ?? null;
      return write({ scope, course, stage: "新建草稿", baseline, beforeIds: editions.data?.map(e => e.id) }, () =>
        post<CourseEdition>(studio && !edition ? `/teacher/course-management/${course}/editing-draft` : `/teacher/courses/${course}/editions`, { expected_edition_id: baseline }));
    },
    onSuccess: result => {
      written(result);
      if (result.scope === activeScope.current) {
        editNode(undefined, true); setLessonDirty({}); setVisitedSections([]); setRestoreStructure(null);
        setFrom(""); setTo(""); setRelationReason(""); setResourceKey("");
      }
    },
  });
  const load = useMutation({
    retry: false,
    mutationFn: async (id: string) => {
      const row = await api<CourseEdition>(`/teacher/course-editions/${id}`);
      if (row.course_id !== course) throw new Error("所选版本不属于当前课程，请重新选择课程版本。");
      return { row, scope };
    },
    onSuccess: result => {
      if (!mounted.current || result.scope !== activeScope.current) return;
      remember(result.row);
      editNode(undefined, true); setFrom(""); setTo(""); setRelationReason(""); setResourceKey(""); setVisibility("student");
      action.reset(); lessonWrite.reset(); create.reset(); setReviewReason(""); setConfirmPublish(false);
      setRecovery(null); verify.reset();
      setLessonDirty({});
      const position = studio ? readAuthoringPosition(result.row.course_id, result.row.id) : null;
      const section = initialSectionId || position?.section || "";
      setLessonSectionId(section); setVisitedSections(section ? [section] : []);
      if (!initialWorkspace && position) setWorkspace(position.workspace);
      const local = studio ? readAuthoringDraft<StructureDraft>(authoringDraftKey(result.row.course_id, result.row.id)) : null;
      setRestoreStructure(local?.content?.nodes && Number.isInteger(local.revision) && result.row.status === "draft" ? local : null);
    },
  });
  useEffect(() => {
    if (initialCourseId && initialCourseId !== selectedCourse) { setSelectedCourse(initialCourseId); setEdition(null); setContent(null); setLessonDirty({}); setVisitedSections([]); setRestoreStructure(null); editNode(undefined, true); }
  }, [initialEditionId, initialCourseId]);
  useEffect(() => {
    if (initialEditionId && initialEditionId !== edition?.id && (!initialCourseId || initialCourseId === course)) load.mutate(initialEditionId);
  }, [initialEditionId, initialCourseId, course]);
  const action = useMutation({
    retry: false,
    mutationFn: async (
      command: "save" | "submit" | "approve" | "reject" | "publish" | "prepare",
    ) => {
      if (studio && (command === "prepare" || command === "publish") && !publicationChecked) {
        throw new Error("请先保存全部编辑，并成功比较当前正式版与本版改动后再确认。");
      }
      let row = edition!;
      const context: Recovery = { scope, course, id: row.id, stage: command, revision: row.revision };
      return write(context, async () => {
      if (
        (command === "save" || command === "submit") &&
        row.status === "draft"
      ) {
        context.stage = "save";
        row = await put<CourseEdition>(`/teacher/course-editions/${row.id}`, {
          revision: row.revision,
          curriculum: content,
        });
        if (activeScope.current !== scope) return row;
        remember(row);
      }
      if (command === "save") return row;
      const endpoint =
        command === "prepare" ? "prepare-publication" : command === "approve" || command === "reject" ? "review" : command;
      context.stage = endpoint;
      context.revision = row.revision;
      return post<CourseEdition>(
        `/teacher/course-editions/${row.id}/${endpoint}`,
        {
          revision: row.revision,
          ...(endpoint === "review"
            ? { approved: command === "approve", reason: reviewReason }
            : {}),
          ...(command === "prepare" ? { acknowledge_review: reviewAcknowledged, reason: reviewReason.trim() || "教师已核对课程内容、教材来源与发布前检查，确认审核通过" } : {}),
        },
      );
      });
    },
    onSuccess: written,
  });
  const currentRecovery = recovery?.scope === scope ? recovery : null;
  const verify = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: async () => {
      const context = currentRecovery!;
      if (context.id) return [await api<CourseEdition>(`/teacher/course-editions/${context.id}`)];
      const rows = await api<{ id: string; origin: string }[]>(`/teacher/courses/${context.course}/editions`);
      if (!context.beforeIds) return [];
      const details = await Promise.all(rows.filter(r => r.origin === "teacher" && !context.beforeIds!.includes(r.id))
        .map(r => api<CourseEdition & { base_id: string | null }>(`/teacher/course-editions/${r.id}`)));
      return details.filter(r => r.course_id === context.course && r.base_id === context.baseline);
    },
  });
  // 小节内容写入与结构写入共用同一恢复通道：未知结果/冲突只回读核对，不自动重放。
  const lessonWrite = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: async ({
      stage,
      run,
      section,
    }: {
      stage: string;
      run: () => Promise<CourseEdition>;
      section?: string;
    }) =>
      write(
        { scope, course, id: edition?.id, stage, revision: edition?.revision, section },
        run,
      ),
    onSuccess: written,
  });
  const busy =
    action.isPending ||
    create.isPending ||
    load.isPending ||
    lessonWrite.isPending ||
    !!currentRecovery;
  const editable = edition?.status === "draft" && !busy;
  const structureAutosave = useDraftAutosave({
    scope: `${course}:${edition?.id}`, dirty: structureDirty, fingerprint: JSON.stringify(content),
    enabled: studio && editable && !nodeFormDirty && !restoreStructure && !Object.values(lessonDirty).some(Boolean),
    blocked: busy || !!action.error, lock: autosaveLock,
    save: () => action.mutateAsync("save"),
  });
  const provenance = () => ({ kind: "manual" as const, locator: note.trim() });
  const editNode = (n?: CurriculumNode, force = false) => {
    if (!force && nodeFormDirty && !window.confirm("节点属性尚未应用到草稿。确认放弃这些属性输入并选择其他节点吗？")) return;
    setNodeId(n?.id || "");
    setKind(n?.kind || "Chapter");
    setParent(n?.parent_id || "");
    setName(n?.name || "");
    setDescription(n?.description || "");
    setPosition(n?.position ?? content?.nodes.length ?? 0);
    setNote(
      n?.source.kind === "manual" ? n.source.locator : "教师人工编排并核对",
    );
  };
  const addNode = () => {
    if (!content) return;
    const previous = content.nodes.find((n) => n.id === nodeId);
    const n: CurriculumNode = {
      id: nodeId || crypto.randomUUID(),
      kind,
      name: name.trim(),
      description,
      parent_id:
        kind === "Chapter"
          ? course
          : kind === "Skill" || kind === "ErrorPattern"
            ? null
            : parent,
      position,
      knowledge_type: previous?.knowledge_type ?? "概念",
      is_demo: previous?.is_demo ?? false,
      source:
        previous?.source.kind === "manual"
          ? provenance()
          : (previous?.source ?? provenance()),
    };
    setContent({
      ...content,
      nodes: [...content.nodes.filter((x) => x.id !== n.id), n],
    });
    editNode(undefined, true);
  };
  const lessonSections =
    content?.nodes.filter((n) => n.kind === "Section") ?? [];
  const lessonSection =
    lessonSections.find((s) => s.id === lessonSectionId) ?? (studio ? lessonSections[0] : null) ?? null;
  useAuthoringPosition(course, edition?.id || "", workspace, lessonSection?.id || "", studio && !load.isPending && !!content);
  useEffect(() => {
    if (studio && lessonSection?.id) setVisitedSections(ids => ids.includes(lessonSection.id) ? ids : [...ids, lessonSection.id]);
  }, [studio, lessonSection?.id, edition?.id]);
  const publishedCourse = courses.data?.find(c => c.id === course);
  const publishedNumber = editions.data?.find(e => e.id === publishedCourse?.published_id)?.number;
  const selectedNode = content?.nodes.find(n => n.id === nodeId);
  const chooseNode = (node: CurriculumNode) => {
    if (nodeFormDirty && node.kind === "Section" && !window.confirm("节点属性尚未应用。确认放弃这些属性输入并打开小节吗？")) return;
    if (node.kind === "Section") editNode(undefined, true);
    if (node.kind === "Section") selectSection(node.id);
    else { editNode(node); setStructureArea("nodes"); moveWorkspace("structure"); }
  };
  const reorderNode = (id: string, targetId: string) => {
    if (!editable || !content || nodeFormDirty || Object.values(lessonDirty).some(Boolean) || id === targetId) return;
    const source = content.nodes.find(n => n.id === id), target = content.nodes.find(n => n.id === targetId);
    if (!source || !target || source.kind !== target.kind || source.parent_id !== target.parent_id) return;
    const siblings = content.nodes.filter(n => n.kind === source.kind && n.parent_id === source.parent_id).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    const from = siblings.findIndex(n => n.id === id), to = siblings.findIndex(n => n.id === targetId);
    siblings.splice(to, 0, siblings.splice(from, 1)[0]);
    const positions = new Map(siblings.map((n, i) => [n.id, i]));
    setContent({ ...content, nodes: content.nodes.map(n => positions.has(n.id) ? { ...n, position: positions.get(n.id)! } : n) });
    if (positions.has(nodeId)) setPosition(positions.get(nodeId)!);
  };
  const canChangeOutline = editable && !nodeFormDirty && !Object.values(lessonDirty).some(Boolean);
  const renameOutline = (id: string, value: string) => {
    if (!content || !canChangeOutline || !value.trim() || value.trim().length > 200) return;
    setContent({ ...content, nodes: content.nodes.map(n => n.id === id ? { ...n, name: value.trim() } : n) });
    if (nodeId === id) setName(value.trim());
  };
  const addOutline = (kind: "Chapter" | "Section", parentId: string, value: string, after?: string) => {
    if (!content || !canChangeOutline || !value.trim() || value.trim().length > 200) return;
    const siblings = content.nodes.filter(n => n.kind === kind && n.parent_id === parentId).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    const at = after ? siblings.findIndex(n => n.id === after) + 1 : siblings.length;
    const node: CurriculumNode = { id: crypto.randomUUID(), kind, parent_id: parentId, name: value.trim(),
      description: "", position: at, knowledge_type: "概念", is_demo: false,
      source: { kind: "manual", locator: "教师在课程目录中添加并核对" } };
    siblings.splice(at, 0, node);
    const positions = new Map(siblings.map((n, i) => [n.id, i]));
    setContent({ ...content, nodes: [...content.nodes.map(n => positions.has(n.id) ? { ...n, position: positions.get(n.id)! } : n), node] });
    if (positions.has(nodeId)) setPosition(positions.get(nodeId)!);
    if (kind === "Section") {
      setNewSectionId(node.id);
      selectSection(node.id);
    }
  };
  const addSectionKnowledge = async (section: CurriculumNode, name: string) => {
    if (!edition || !content || !editable || structureDirty || nodeFormDirty) throw new Error("请先保存课程目录");
    const existing = content.nodes.find(node => node.kind === "KnowledgePoint" && node.parent_id === section.id && node.name === name);
    if (existing) return existing.id;
    const node: CurriculumNode = {
      id: crypto.randomUUID(), kind: "KnowledgePoint", parent_id: section.id, name, description: "",
      position: content.nodes.filter(item => item.parent_id === section.id).length, knowledge_type: "概念", is_demo: false,
      source: { kind: "manual", locator: "教师编写小节时添加并核对" },
    };
    await lessonWrite.mutateAsync({ stage: "保存小节知识点", run: () => put<CourseEdition>(`/teacher/course-editions/${edition.id}`, {
      revision: edition.revision, curriculum: { ...content, nodes: [...content.nodes, node] },
    }) });
    return node.id;
  };
  const removeOutline = (id: string) => {
    if (!content || !canChangeOutline || !canRemoveOutlineNode(content, id) || !window.confirm("确认删除这个空目录项？删除将保存到课程草稿。")) return;
    setContent({ ...content, nodes: content.nodes.filter(n => n.id !== id) });
    if (nodeId === id) editNode(undefined, true);
  };
  const transitions = <>{edition && (!studio || workspace === "release") && (
          <div className={studio ? "author-transition-actions" : undefined}>
            <div hidden={studio}><Badge>
              第 {edition.number} 版 · {labels[edition.status]}
              {edition.current ? " · 当前有效" : ""}
            </Badge>
            <p className="fine">
              来源：
              {edition.origin === "extraction_candidate"
                ? "外部抽取候选，必须教师核对"
                : "教师编排"}{" "}
              · 修订号 {edition.revision}
            </p>
            </div>{edition.status === "draft" && (
              <>
                <button
                  className="secondary"
                  disabled={busy || (studio && (nodeFormDirty || Object.values(lessonDirty).some(Boolean)))}
                  onClick={() => action.mutate("save")}
                >
                  保存草稿
                </button>
                {!studio && <button
                  className="primary"
                  disabled={busy || (studio && (nodeFormDirty || Object.values(lessonDirty).some(Boolean)))}
                  onClick={() => action.mutate("submit")}
                >
                  保存并送审
                </button>}
              </>
            )}
            {edition.status === "in_review" && !studio && (
              <>
                <label>
                  审核意见
                  <textarea
                    aria-label="课程审核意见"
                    value={reviewReason}
                    disabled={busy}
                    onChange={(e) => setReviewReason(e.target.value)}
                  />
                </label>
                <button
                  className="primary"
                  disabled={busy || !reviewReason.trim()}
                  onClick={() => action.mutate("approve")}
                >
                  确认审核通过
                </button>
                <button
                  className="secondary"
                  disabled={busy || !reviewReason.trim()}
                  onClick={() => action.mutate("reject")}
                >
                  驳回此版本
                </button>
              </>
            )}
            {studio && ["draft", "in_review"].includes(edition.status) && <div className="author-review-confirm">
              <h3>确认课程审核</h3><p className="fine">核对本页内容后，一次完成送审与审核。正式发布仍需最后确认。</p>
              {!publicationChecked && <p className="notice">请先保存全部编辑，并完成本页的版本比较；读取失败或正式版已变化时需要重新核对。</p>}
              <label className="author-checkbox"><input type="checkbox" checked={reviewAcknowledged} disabled={busy || !publicationChecked} onChange={e => setReviewAcknowledged(e.target.checked)} />我已核对目录、正文、教材来源和检查提示，确认本课程审核通过。</label>
              <label>审核备注（可选）<textarea aria-label="课程审核意见" maxLength={1500} value={reviewReason} disabled={busy} onChange={e => setReviewReason(e.target.value)} /></label>
              <button className="primary" disabled={busy || !publicationChecked || !reviewAcknowledged} onClick={() => action.mutate("prepare")}>确认审核并准备发布</button>
              {edition.status === "in_review" && <button className="secondary" disabled={busy || !reviewReason.trim()} onClick={() => action.mutate("reject")}>驳回此版本</button>}
            </div>}
            {edition.status === "approved" && (
              <>
                <details hidden={studio} className="author-release-explanation" open={!studio}><summary>发布保护与资料可见性说明</summary><p className="fine">
                  发布是显式动作：确认当前目录、来源与资源指纹一致后才会写入当前指针；审核通过不会自动发布，旧发布版与学习记录保留。涉及原件对学生可见时，请先在资料工作台完成索引并“发布资料”，再以新草稿把资源访问范围改为“课程学生”并重新送审发布（两层发布）。
                </p>
                </details><button
                  className="primary"
                  disabled={busy || (studio && !publicationChecked)}
                  onClick={() => studio ? setConfirmPublish(true) : action.mutate("publish")}
                >
                  发布审核通过的版本
                </button>
              </>
            )}
            {edition.status === "rejected" && (
              <div className="notice">
                <p>
                  此版本已驳回并保持只读：没有原位重开或撤销送审，驳回意见与抽取处置记录只保留在本版本。
                </p>
                <p className="fine">
                  请基于当前发布目录新建普通草稿（尚无发布版时基于旧目录），人工迁入仍需保留的节点、关系与资源并修订，再重新送审、审核、发布。新草稿需要全新审批，不会继承本版的审核记录；节点稳定
                  ID 与真实来源可沿用，但须通过当前来源校验。
                </p>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => create.mutate()}
                >
                  基于当前课程新建草稿重新编排
                </button>
              </div>
            )}
            {edition.status === "published" && (
              <p className="fine">
                {edition.current ? "已写入当前发布指针：学生与 AI 学伴读取本版结构。" : "历史发布版，当前指针未指向本版；学生与 AI 学伴读取当前有效版。"}
                旧版本与学习记录保留。若要把新原件开放给学生，请按资料工作台的两层发布步骤操作。
              </p>
            )}
            <div hidden={studio}>{edition.reviews.map((r, i) => (
              <p className="fine" key={i}>
                {r.approved ? "通过" : "驳回"}：{r.reason}
              </p>
            ))}</div>
          </div>
        )}</>;
  return (
    <div className={studio ? "authoring-workbench" : undefined}>
      <Panel title={studio ? undefined : "课程编排 · 草稿、审核与版本化发布"} className={studio ? "author-topbar" : ""}>
        {studio && <div className="author-top-heading"><div><h2>{workspace === "release" ? "预览与发布" : "编排与完善"}</h2><p>学生当前看到：{publishedNumber ? `第 ${publishedNumber} 版` : publishedCourse?.published_id ? "已发布" : "尚未发布"} · 正在查看：{edition ? `第 ${edition.number} 版（${labels[edition.status]}）` : "请选择版本"}</p></div><div className="author-top-actions">{!edition && <button className="primary" disabled={!course || busy || courses.isLoading || !!courses.error || editions.isLoading || !!editions.error} onClick={() => create.mutate()}>开始编写课程</button>}<span className={`author-save-state ${unsaved ? "dirty" : ""}`} role="status">{currentRecovery ? "保存或发布结果待核对" : action.isPending && action.variables === "save" || lessonWrite.isPending ? "正在保存…" : busy ? "正在处理…" : structureAutosave.failed || (action.error && action.variables === "save") ? "保存失败，请核对后手动保存" : unsaved ? "正文修改尚未应用或目录尚未保存" : restoreStructure ? "有本标签页草稿待恢复" : edition ? "已保存到服务器" : "尚未打开版本"}</span>{edition && workspace !== "release" && <>{edition.status === "draft" && <button className="secondary" disabled={busy || nodeFormDirty || Object.values(lessonDirty).some(Boolean)} onClick={() => action.mutate("save")}>保存草稿</button>}<button className="primary" disabled={busy} onClick={() => moveWorkspace("release")}>预览与发布</button></>}</div></div>}
        <details className="author-version-history" open={!studio}><summary>课程与版本历史</summary>
        <div className={studio ? "author-version-selectors" : undefined}>
        <p className="muted" hidden={studio}>
          编排和候选只保存在草稿。送审后锁定内容；审核通过后再明确发布，学生与
          AI 才读取新结构。旧版本和评测记录保留。
        </p>
        {courses.isLoading && <Loading />}
        <label>
          编排课程
          <select
            aria-label="编排课程"
            value={course}
            disabled={busy}
            onChange={(e) => {
              if (!confirmScopeChange()) return;
              setLessonDirty({}); setVisitedSections([]); setRestoreStructure(null);
              setSelectedCourse(e.target.value);
              onScopeChange?.(e.target.value);
              setEdition(null);
              setContent(null);
              editNode(undefined, true);
              setLessonSectionId("");
              setRecovery(null);
              verify.reset();
              create.reset();
              action.reset();
              lessonWrite.reset();
            }}
          >
            {courses.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <button
          className="primary"
          disabled={!course || busy}
          onClick={() => { if (confirmScopeChange()) create.mutate(); }}
        >
          基于当前课程新建草稿
        </button>
        <label>
          版本与历史
          <select
            aria-label="课程版本与历史"
            value={edition?.id || ""}
            disabled={busy}
            onChange={(e) => { if (e.target.value && confirmScopeChange()) { setRestoreStructure(null); load.mutate(e.target.value); } }}
          >
            <option value="">选择版本</option>
            {editions.data?.map((v) => (
              <option key={v.id} value={v.id}>
                第 {v.number} 版 · {labels[v.status]}
              </option>
            ))}
          </select>
        </label>
        </div>
        </details>
        {restoreStructure && <div className="notice"><p>发现本标签页未保存的课程结构，基线修订 r{restoreStructure.revision}。恢复后仍按旧修订保存，不会绕过版本冲突。</p><button className="secondary" onClick={() => { setContent(restoreStructure.content); setEdition(row => row ? { ...row, revision: restoreStructure.revision } : row); const f = restoreStructure.form; if (f) { setNodeId(f.nodeId); setKind(f.kind); setParent(f.parent); setName(f.name); setDescription(f.description); setPosition(f.position); setNote(f.note); } setRestoreStructure(null); }}>恢复本地课程结构</button><button className="secondary" onClick={() => { clearAuthoringDraft(authoringDraftKey(course, edition!.id)); setRestoreStructure(null); }}>舍弃结构恢复副本</button></div>}
        {draftStorageFailed && <p className="notice" role="alert">浏览器无法保留刷新恢复副本，请先保存服务器草稿再离开。</p>}
        {[
          courses.error,
          editions.error,
          catalog.error,
          create.error,
          load.error,
          action.error,
          lessonWrite.error && !lessonWrite.variables?.section ? lessonWrite.error : null,
        ]
          .filter(Boolean)
          .map((error, i) => (
            <ErrorBox key={i} error={error} />
          ))}
        {currentRecovery && <div className="notice" role="status">
          <p><strong>{currentRecovery.conflict ? "版本冲突" : "结果待确认"}：</strong>
            {currentRecovery.stage}请求未得到可确认结果；课程、版本、本地草稿和审核意见已保留。页面不会自动重发或套用新修订号。</p>
          <button className="secondary" disabled={verify.isPending} onClick={() => { verify.reset(); verify.mutate(); }}>
            核对服务器版本
          </button>
          {verify.error && <ErrorBox error={verify.error} />}
          {verify.data && <>
            <p className="fine">只读取服务器当前状态，不代表上次请求一定成功；不会自动覆盖本地输入。
              {!verify.data.length && " 未找到可核对版本不代表未保存，请稍后再查。"}
              {verify.data.length > 1 && " 存在多个可能版本，无法唯一确认，请逐一人工核对。"}</p>
            {verify.data.map(row => {
              const conflictSection = currentRecovery.section
                ? row.curriculum.nodes.find(n => n.id === currentRecovery.section)
                : undefined;
              const conflictLesson = currentRecovery.section
                ? readLessons(row.curriculum).find(l => l.section_id === currentRecovery.section)
                : undefined;
              const localLesson = currentRecovery.section && actor
                ? readLocalLesson({ course_id: row.course_id, edition_id: row.id, section_id: currentRecovery.section, author_id: actor })?.draft
                : undefined;
              const chapters = row.curriculum.nodes.filter(n => n.kind === "Chapter").length;
              const sections = row.curriculum.nodes.filter(n => n.kind === "Section").length;
              const writtenSections = readLessons(row.curriculum).filter(l => l.content_revision > 0).length;
              const scopeLabel = conflictSection ? `《${conflictSection.name}》这一节的本地草稿` : "本地课程结构草稿";
              return <div key={row.id}>
                <p>服务器第 {row.number} 版 · {labels[row.status]} · 修订号 {row.revision} · {row.current ? "当前有效" : "非当前指针"}</p>
                <p className="fine">
                  服务器内容：{chapters} 章 · {sections} 节 · {writtenSections} 节已有正文。
                  {conflictSection && ` 本次冲突的小节《${conflictSection.name}》在服务器上是第 ${conflictLesson?.content_revision ?? 0} 次内容修订${conflictLesson ? `，共 ${conflictLesson.blocks.length} 个内容块` : "，尚无正文"}。`}
                </p>
                <p className="fine">下一步只会替换{scopeLabel}，其它小节的未保存修改保留。</p>
                {localLesson && <details open={currentRecovery.conflict}>
                  <summary>比较本地与服务器正文</summary>
                  {[["本地正文", localLesson.blocks], ["服务器正文", conflictLesson?.blocks]].map(([title, blocks]) => <div key={String(title)}>
                    <strong>{String(title)}</strong>
                    <p style={{ whiteSpace: "pre-wrap" }}>{Array.isArray(blocks) && blocks.flatMap(blockTexts).map(text => text.text).filter(Boolean).join("\n\n") || "暂无正文文本"}</p>
                  </div>)}
                </details>}
                <button className="secondary" disabled={verify.data.length !== 1} onClick={() => {
                  if (currentRecovery.section && actor) clearLocalLesson({ course_id: row.course_id, edition_id: row.id, section_id: currentRecovery.section, author_id: actor });
                  else if (!currentRecovery.section) clearAuthoringDraft(authoringDraftKey(row.course_id, row.id));
                  remember(row); setRecovery(null); verify.reset(); action.reset(); create.reset(); lessonWrite.reset();
                  if (currentRecovery.section) {
                    const id = currentRecovery.section;
                    setLessonReloadKeys(previous => ({ ...previous, [id]: (previous[id] ?? 0) + 1 }));
                  }
                }}>采用服务器版本（替换本地草稿）</button>
              </div>;
            })}
          </>}
          <button className="secondary" disabled={verify.isPending} onClick={() => {
            setRecovery(null); verify.reset(); action.reset(); create.reset();
          }}>保留本地输入，结束核对</button>
        </div>}
        {!studio && transitions}
      </Panel>
      {studio && nodeFormDirty && <p className="notice">节点属性尚未应用到草稿。请先点击“更新草稿节点”或“添加到草稿”，再保存课程。</p>}
      {action.isSuccess && action.data.row.id === edition?.id && action.data.row.revision === edition.revision && <div className="notice" role="status">上次操作已保存到服务器：第 {action.data.row.number} 版 · {labels[action.data.row.status]} · 修订 {action.data.row.revision}。本地后续编辑仍需保存。</div>}
      {edition?.curriculum.extraction && <details hidden={studio && workspace !== "release"} className={studio ? "author-candidates" : undefined} open={!studio && edition.status === "draft" && edition.curriculum.extraction.nodes.some(n => n.resolution === "pending")}>
        <summary>AI 候选 · 原文核对与处理记录</summary><CandidateReview key={edition.id + ":" + edition.revision} edition={edition} onResolved={row => {
        if (row.id === activeEdition.current) remember(row);
      }} /></details>}
      {content && edition?.course_id === course && (
        <>
          <div className="tabs page-tabs author-workspace-tabs" aria-label="课程编辑区域">
            {(studio ? [["lessons", "课程内容"], ["resources", "练习与资料"], ["release", "预览发布"]] : [["structure", "目录与知识关系"], ["lessons", "AI 小节教学内容"], ["resources", "练习与资料关联"]]).map(([id, label]) =>
              <button key={id} className={workspace === id || studio && id === "lessons" && workspace === "structure" ? "active" : ""} onClick={() => moveWorkspace(id)}>{label}</button>)}
            {studio && ["lessons", "structure"].includes(workspace) && <button className="author-outline-toggle" onClick={() => moveWorkspace(workspace === "structure" ? "lessons" : "structure")}>{workspace === "structure" ? "返回正文" : "编辑目录"}</button>}
          </div>
          {!studio && <p className="fine">当前版本：{content.nodes.filter(n => n.kind === "Chapter").length} 章 · {content.nodes.filter(n => n.kind === "Section").length} 节 · {content.nodes.filter(n => n.kind === "KnowledgePoint").length} 个知识点 · {content.relations.length} 条关系。切换编辑区域保留本地输入；离开教师工作台前请保存。</p>}
          {studio && <div className="author-context-strip"><span><Layers size={14} />{content.nodes.filter(n => n.kind === "Chapter").length} 章</span><span><FileText size={14} />{lessonSections.length} 小节</span><span><Link2 size={14} />{content.resources.length} 资源绑定</span><span><ShieldCheck size={14} />{edition?.status === "published" ? "发布版只读" : edition?.status === "draft" ? "草稿编辑后需要重新审核" : "内容锁定，等待审核 / 发布"}</span></div>}
          {studio && <LectureMarkdownImport key={`${actor}:${edition.course_id}:${edition.id}`} edition={edition} actor={actor}
            applyBlocked={busy || structureDirty || nodeFormDirty || Object.values(lessonDirty).some(Boolean) || !!restoreStructure || edition.status !== "draft"}
            onDirtyChange={setImportDirty} onWrite={(stage, run) => lessonWrite.mutateAsync({ stage, run })}
            onImported={selectSection} onCreateKnowledge={() => { editNode(undefined, true); setKind("KnowledgePoint"); moveWorkspace("structure"); }} />}
          <div className={studio ? "author-workspace-grid" : undefined}>
          {studio && <AuthoringOutline key={edition.id} curriculum={content} courseId={course} sectionId={workspace === "lessons" ? lessonSection?.id || "" : ""} nodeId={workspace === "structure" ? nodeId : ""} disabled={busy} onSelect={chooseNode} onNew={() => { editNode(); moveWorkspace("structure"); }} onReorder={canChangeOutline ? reorderNode : undefined} onRename={canChangeOutline ? renameOutline : undefined} onAdd={canChangeOutline ? addOutline : undefined} onRemove={canChangeOutline ? removeOutline : undefined} />}
          <div className={studio ? "author-workspace-main" : undefined}>
          <div hidden={workspace !== "structure"}>
          {studio && <nav className="tabs author-structure-tabs"><button className={structureArea === "nodes" ? "active" : ""} onClick={() => setStructureArea("nodes")}>章节与知识点属性</button><button className={structureArea === "relations" ? "active" : ""} onClick={() => setStructureArea("relations")}>先修与知识关系</button></nav>}
          <div className={studio ? "author-structure-columns" : "two-columns"}>
            <div hidden={studio && structureArea !== "nodes"}>
            <Panel title="章、节与知识点">
              <label>
                选择节点
                <select
                  aria-label="选择课程节点"
                  value={kind === "KnowledgePoint" ? "" : nodeId}
                  onChange={(e) =>
                    editNode(content.nodes.find((n) => n.id === e.target.value))
                  }
                >
                  <option value="">新建节点</option>
                  {content.nodes.filter(n => n.kind !== "KnowledgePoint").map((n) => (
                    <option key={n.id} value={n.id}>
                      {kinds[n.kind]} · {n.name}
                    </option>
                  ))}
                </select>
              </label>
              <details className="author-node-search" open={!studio}><summary>跨章节搜索知识点</summary><KnowledgePicker key={`${edition!.id}:node`} role="teacher"
                courses={[{ id: course, title: "当前课程" }]} initialCourseId={course} allowCourseChange={false}
                outline={outlineFromNodes(content.nodes)} draftScope={{ edition_id: edition!.id, expected_revision: edition!.revision }}
                disabled={busy} maxSelection={1} searchLabel="搜索课程知识点"
                selection={nodeId && kind === "KnowledgePoint" ? [{ id: nodeId, name }] : []}
                onChange={items => editNode(content.nodes.find(n => n.id === items[0]?.id))} />
              <p className="fine">搜索读取服务器草稿；新增或修改本地节点后请先保存草稿。</p></details>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addNode();
                }}
              >
                <fieldset disabled={!editable}>
                  <label>
                    节点类型
                    <select
                      aria-label="课程节点类型"
                      disabled={!!nodeId || !editable}
                      value={kind}
                      onChange={(e) => {
                        setKind(e.target.value as CurriculumNode["kind"]);
                        setParent("");
                      }}
                    >
                      {Object.entries(kinds).map(([k, text]) => (
                        <option key={k} value={k}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </label>
                  {kind === "Section" || kind === "KnowledgePoint" ? (
                    <label>
                      所属章或节
                      <select
                        aria-label="课程节点父级"
                        required
                        value={parent}
                        onChange={(e) => setParent(e.target.value)}
                      >
                        <option value="">请选择归属</option>
                        {content.nodes
                          .filter(
                            (n) =>
                              n.kind === "Chapter" ||
                              (kind === "KnowledgePoint" &&
                                n.kind === "Section"),
                          )
                          .map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  ) : null}
                  <label>
                    名称
                    <input
                      aria-label="课程节点名称"
                      required
                      maxLength={200}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label>
                    目录顺序
                    <input
                      aria-label="课程节点顺序"
                      type="number"
                      min={0}
                      max={10000}
                      required
                      value={position}
                      onChange={(e) => setPosition(Number(e.target.value))}
                    />
                  </label>
                  <label>
                    说明
                    <textarea
                      aria-label="课程节点说明"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </label>
                  <label>
                    人工来源说明
                    <input
                      aria-label="课程人工来源说明"
                      required
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  <button className="secondary" type="submit">
                    {nodeId ? "更新草稿节点" : "添加到草稿"}
                  </button>
                  {nodeId && (
                    <button
                      className="secondary"
                      type="button"
                      onClick={() => {
                        setContent({
                          ...content,
                          nodes: content.nodes.filter((n) => n.id !== nodeId),
                        });
                        editNode();
                      }}
                    >
                      移除草稿节点
                    </button>
                  )}
                </fieldset>
              </form>
              <p className="fine">
                稳定 ID：{nodeId || "新建时生成，不随改名变化"}
                。移除节点后须处理其子节点、关系和资源引用；送审会核验。
              </p>
            </Panel>
            </div><div hidden={studio && structureArea !== "relations"}><Panel title="类型化关系与必要先修">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setContent({
                    ...content,
                    relations: [
                      ...content.relations,
                      {
                        source: from,
                        target: to,
                        kind: relationKind,
                        reason: relationReason,
                        provenance: provenance(),
                      },
                    ],
                  });
                  setRelationReason("");
                }}
              >
                <fieldset disabled={!editable}>
                  <label>
                    关系类型
                    <select
                      value={relationKind}
                      onChange={(e) =>
                        setRelationKind(
                          e.target.value as CurriculumRelation["kind"],
                        )
                      }
                    >
                      <option value="PREREQUISITE_OF">必要先修</option>
                      <option value="SIMILAR_TO">相关知识</option>
                      <option value="INDICATES_GAP_IN">错误候选关联</option>
                    </select>
                  </label>
                  <label>
                    起点
                    <select
                      aria-label="课程关系起点"
                      required
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                    >
                      <option value="">请选择</option>
                      {content.nodes
                        .filter(
                          (n) =>
                            n.kind ===
                            (relationKind === "INDICATES_GAP_IN"
                              ? "ErrorPattern"
                              : "KnowledgePoint"),
                        )
                        .map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    终点
                    <select
                      aria-label="课程关系终点"
                      required
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                    >
                      <option value="">请选择</option>
                      {content.nodes
                        .filter((n) => n.kind === "KnowledgePoint")
                        .map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    关系依据
                    <input
                      aria-label="课程关系依据"
                      required
                      value={relationReason}
                      onChange={(e) => setRelationReason(e.target.value)}
                    />
                  </label>
                  <button className="secondary">添加候选关系</button>
                </fieldset>
              </form>
              <ul>
                {content.relations.map((r, i) => (
                  <li key={`${r.source}-${r.target}-${r.kind}`}>
                    <span>
                      {content.nodes.find((n) => n.id === r.source)?.name} →{" "}
                      {content.nodes.find((n) => n.id === r.target)?.name} ·{" "}
                      {r.kind} · {r.reason}
                    </span>
                    {editable && (
                      <button
                        className="secondary"
                        onClick={() =>
                          setContent({
                            ...content,
                            relations: content.relations.filter(
                              (_, index) => i !== index,
                            ),
                          })
                        }
                      >
                        移除
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </Panel>
          </div></div>
          </div>
          <div hidden={workspace !== "resources"}>
          <Panel title="关联真实资源与访问权限" className="author-resources-panel">
            <p className="fine">
              练习、项目、知识卡和资料必须真实存在，并与本版知识点对应。私有答案请选择仅教师；课程文档仍需先在资料工作台索引。此处不会生成题目或用例。
            </p>
            <ProblemPicker key={`${edition!.id}:resources`} role="teacher"
              courses={[{ id: course, title: "当前课程" }]} initialCourseId={course} allowCourseChange={false}
              outline={outlineFromNodes(content.nodes)} draftScope={{ edition_id: edition!.id, expected_revision: edition!.revision }}
              disabled={!editable} searchLabel="搜索课程练习"
              selection={content.resources.filter(r => r.kind === "problem").map(r => ({ id: r.target_id,
                title: catalog.data?.find(c => c.kind === "problem" && c.id === r.target_id)?.title }))}
              onChange={items => setContent({ ...content, resources: [
                ...content.resources.filter(r => r.kind !== "problem"),
                ...items.flatMap(item => {
                  const existing = content.resources.find(r => r.kind === "problem" && r.target_id === item.id);
                  if (existing) return [existing];
                  const resource = item.knowledge_ids ? { id: item.id, knowledge_ids: item.knowledge_ids }
                    : catalog.data?.find(r => r.kind === "problem" && r.id === item.id);
                  return resource ? [{ kind: "problem" as const, target_id: resource.id,
                    knowledge_ids: resource.knowledge_ids, visibility, source: provenance() }] : [];
                }),
              ] })} />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const r = catalog.data?.find(
                  (r) => `${r.kind}:${r.id}` === resourceKey,
                );
                if (r)
                  setContent({
                    ...content,
                    resources: [
                      ...content.resources,
                      {
                        kind: r.kind,
                        target_id: r.id,
                        knowledge_ids: r.knowledge_ids,
                        visibility,
                        source: provenance(),
                      },
                    ],
                  });
              }}
            >
              <fieldset disabled={!editable}>
                <label>
                  真实资源
                  <select
                    aria-label="课程真实资源"
                    required
                    value={resourceKey}
                    onChange={(e) => setResourceKey(e.target.value)}
                  >
                    <option value="">请选择</option>
                    {catalog.data
                      ?.filter(
                        (r) =>
                          r.kind !== "problem" && !content.resources.some(
                            (b) => b.kind === r.kind && b.target_id === r.id,
                          ),
                      )
                      .map((r) => (
                        <option
                          key={`${r.kind}:${r.id}`}
                          value={`${r.kind}:${r.id}`}
                        >
                          {r.kind} · {r.title}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  访问范围
                  <select
                    aria-label="课程资源访问范围"
                    value={visibility}
                    onChange={(e) =>
                      setVisibility(e.target.value as "student" | "teacher")
                    }
                  >
                    <option value="student">课程学生</option>
                    <option value="teacher">仅教师</option>
                  </select>
                </label>
                <button className="secondary">关联到草稿</button>
              </fieldset>
            </form>
            <ul>
              {content.resources.map((r, i) => (
                <li key={`${r.kind}:${r.target_id}`}>
                  {catalog.data?.find(
                    (c) => c.kind === r.kind && c.id === r.target_id,
                  )?.title || r.target_id}{" "}
                  · {r.visibility === "student" ? "学生可见" : "仅教师"}
                  {editable && (
                    <select
                      aria-label={`资源访问范围 ${catalog.data?.find(c => c.kind === r.kind && c.id === r.target_id)?.title || r.target_id}`}
                      value={r.visibility}
                      onChange={e => setContent({ ...content, resources: content.resources.map((binding, index) =>
                        index === i ? { ...binding, visibility: e.target.value as "student" | "teacher" } : binding) })}
                    >
                      <option value="teacher">仅教师</option>
                      <option value="student">课程学生</option>
                    </select>
                  )}
                  {editable && (
                    <button
                      className="secondary"
                      onClick={() =>
                        setContent({
                          ...content,
                          resources: content.resources.filter(
                            (_, index) => i !== index,
                          ),
                        })
                      }
                    >
                      移除关联
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </Panel>
          </div>
          <div hidden={workspace !== "lessons"}>
          <Panel title={studio ? undefined : "小节教学内容 · 生成、编辑与学生视图预览"} className={studio ? "author-lessons-panel" : ""}>
            <p className="fine" hidden={studio}>
              为单个 Section 生成 AI 教学提案（依据真实教材选块），教师采纳并编辑后，
              随整版课程走既有送审/审核/发布流程；本面板不单独发布小节，生成结果不会直接覆盖已发布版本。
            </p>
            {!lessonSections.length ? (
              <p className="fine">
                {studio ? "先在左侧添加章节和第一节，然后就能写正文。" : "请先在“章、节与知识点”中创建小节，再选择小节编写正文。"}
              </p>
            ) : (
              <>
                <label hidden={studio}>
                  选择小节
                  <select
                    aria-label="选择小节"
                    value={lessonSection?.id ?? ""}
                    disabled={busy}
                    onChange={(e) => studio ? selectSection(e.target.value) : setLessonSectionId(e.target.value)}
                  >
                    <option value="">请选择小节</option>
                    {lessonSections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                {studio && structureDirty && <p className="notice">{structureAutosave.failed || action.error ? "目录保存失败，请核对后点击“保存草稿”。" : "目录正在准备保存，保存后即可编辑正文。"}</p>}
                {(studio ? lessonSections.filter(s => visitedSections.includes(s.id) || s.id === lessonSection?.id) : lessonSection ? [lessonSection] : []).map(section => <div key={`${edition!.id}:${section.id}:${lessonReloadKeys[section.id] ?? 0}`} hidden={section.id !== lessonSection?.id}><LessonContentEditor
                    key={`${edition!.id}:${section.id}:${lessonReloadKeys[section.id] ?? 0}`}
                    edition={edition!}
                    curriculum={content}
                    section={section}
                    studio={studio}
                    active={workspace === "lessons" && section.id === lessonSection?.id}
                    autoStart={studio && section.id === newSectionId && section.id === lessonSection?.id && workspace === "lessons"}
                    onAddKnowledge={studio ? name => addSectionKnowledge(section, name) : undefined}
                    autosaveLock={autosaveLock}
                    onDirtyChange={dirty => setLessonDirty(previous => previous[section.id] === dirty ? previous : { ...previous, [section.id]: dirty })}
                    catalog={catalog.data ?? []}
                    editable={editable && (!studio || (!structureDirty && !nodeFormDirty))}
                    busy={busy || (studio && (structureDirty || nodeFormDirty))}
                    onEdition={row => { if (row.id === activeEdition.current) remember(row); }}
                    onRecovered={() => { setRecovery(null); verify.reset(); lessonWrite.reset(); }}
                    onWrite={async (stage, run, sectionId) =>
                      (await lessonWrite.mutateAsync({ stage, run, section: sectionId })).row
                    }
                  /></div>)}
              </>
            )}
          </Panel>
          </div>
          {studio && workspace === "release" && edition && <><PublicationDiff edition={edition} dirty={unsaved} onReadinessChange={comparisonReady} onFix={(area, sectionId) => sectionId ? selectSection(sectionId) : moveWorkspace(area)} /><details className="author-preview-panel"><summary>查看学生视角预览</summary><CoursePreview key={edition.id} edition={edition} catalog={catalog.data || []} /></details><PublicationCheck edition={edition} dirty={unsaved} onFix={(area, sectionId) => sectionId ? selectSection(sectionId) : moveWorkspace(area)} />{transitions}<details className="author-candidates"><summary>审核意见与版本历史</summary><p>版本来源：{originLabels[edition.origin] || edition.origin} · 基于 {edition.base_id || "初始目录"} · 修订 r{edition.revision}{edition.source_body_id ? ` · 正文工作区 ${edition.source_body_id.slice(0, 8)}` : ""}</p>{edition.reviews.map((r, i) => <p key={i}>{r.approved ? "审核通过" : "驳回"}：{r.reason}</p>)}<p className="fine">学生资料需要索引、发布资料及课程学生资源绑定分别通过；当前版本的正式来源与资源指纹由发布 API 再次校验。</p></details></>}
          </div>
          {studio && workspace === "structure" && <aside className="author-properties"><span className="studio-overline">节点属性</span><h3>{selectedNode?.name || "课程编排"}</h3><p className="fine">{selectedNode?.description || "从目录选择章或知识点编辑属性；选择小节进入正文工作台。"}</p><h4>来源依据</h4><p className="fine">{selectedNode ? `${selectedNode.source.kind} · ${selectedNode.source.locator}` : "节点和关系保留原始来源，不因改名自动改写。"}</p>{selectedNode?.source.quote && <blockquote>{selectedNode.source.quote}</blockquote>}<h4>保存与审核</h4><p className="fine">{structureDirty ? "当前结构有未保存修改。" : "结构与服务器读取版本一致。"} 保存不等于审核通过，审核通过不等于正式发布。</p><button className="secondary" onClick={() => moveWorkspace("release")}><CheckCircle2 size={15} />查看发布核对</button></aside>}
          </div>
        </>
      )}
      {course && (!studio || workspace === "release") && <KnowledgeIndexPanel key={`index:${course}`} course={course} />}
      {studio && confirmPublish && edition && <PublishConfirmation edition={edition} busy={busy} canConfirm={publicationChecked} onCancel={() => setConfirmPublish(false)} onConfirm={() => { setConfirmPublish(false); action.mutate("publish"); }} />}
    </div>
  );
}
