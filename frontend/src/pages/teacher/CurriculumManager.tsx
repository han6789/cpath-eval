import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put } from "../../api";
import { isUncertainWrite } from "../../writeOutcome";
import { Badge, ErrorBox, Loading, Panel } from "../../components";
import KnowledgePicker from "../../components/KnowledgePicker";
import ProblemPicker from "../../components/ProblemPicker";
import { outlineFromNodes } from "../../catalogSearch";
import CandidateReview from "./CandidateReview";
import LessonContentEditor from "./LessonContentEditor";
import type {
  CourseEdition,
  Curriculum,
  CurriculumNode,
  CurriculumRelation,
  CurriculumResource,
} from "../../curriculumTypes";
import type { LessonCatalogItem } from "../../lessonTypes";

type CatalogItem = {
  kind: CurriculumResource["kind"];
  id: string;
  title: string;
  knowledge_ids: string[];
};
type Recovery = {
  scope: string; course: string; id?: string; stage: string; revision?: number;
  baseline?: string | null; beforeIds?: string[]; conflict?: boolean;
};
const labels: Record<string, string> = {
  draft: "草稿",
  in_review: "待审核",
  approved: "审核通过",
  rejected: "已驳回",
  published: "已发布",
};
const kinds = {
  Chapter: "章",
  Section: "节",
  KnowledgePoint: "知识点",
  Skill: "技能",
  ErrorPattern: "错误模式",
};

export default function CurriculumManager({ initialEditionId, initialCourseId }: { initialEditionId?: string; initialCourseId?: string }) {
  const client = useQueryClient();
  const [selectedCourse, setSelectedCourse] = useState(initialCourseId || "");
  const [edition, setEdition] = useState<CourseEdition | null>(null);
  const [content, setContent] = useState<Curriculum | null>(null);
  const [reviewReason, setReviewReason] = useState("");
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
  const [lessonSectionId, setLessonSectionId] = useState("");
  const [lessonReloadKey, setLessonReloadKey] = useState(0);
  const courses = useQuery({
    queryKey: ["curriculum-courses"],
    queryFn: () =>
      api<{ id: string; title: string; published_id: string | null }[]>(
        "/teacher/curriculum/courses",
      ),
  });
  const course = selectedCourse || courses.data?.[0]?.id || "";
  const scope = `${course}:${initialEditionId || ""}`;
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
    if (row.course_id !== activeCourse.current) return;
    setEdition(row);
    setContent(structuredClone(row.curriculum));
    client.invalidateQueries({ queryKey: ["course-editions", course] });
    client.invalidateQueries({ queryKey: ["curriculum-courses"] });
    client.invalidateQueries({ queryKey: ["course-structure"] });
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
    if (requestScope === activeScope.current) remember(row);
  };
  const create = useMutation({
    retry: false,
    mutationFn: () => {
      const baseline = courses.data?.find(c => c.id === course)?.published_id ?? null;
      return write({ scope, course, stage: "新建草稿", baseline, beforeIds: editions.data?.map(e => e.id) }, () =>
        post<CourseEdition>(`/teacher/courses/${course}/editions`, { expected_edition_id: baseline }));
    },
    onSuccess: written,
  });
  const load = useMutation({
    retry: false,
    mutationFn: async (id: string) => ({ row: await api<CourseEdition>(`/teacher/course-editions/${id}`), scope }),
    onSuccess: written,
  });
  useEffect(() => { if (initialEditionId) load.mutate(initialEditionId); }, [initialEditionId]);
  const action = useMutation({
    retry: false,
    mutationFn: async (
      command: "save" | "submit" | "approve" | "reject" | "publish",
    ) => {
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
        command === "approve" || command === "reject" ? "review" : command;
      context.stage = endpoint;
      context.revision = row.revision;
      return post<CourseEdition>(
        `/teacher/course-editions/${row.id}/${endpoint}`,
        {
          revision: row.revision,
          ...(endpoint === "review"
            ? { approved: command === "approve", reason: reviewReason }
            : {}),
        },
      );
      });
    },
    onSuccess: written,
  });
  const currentRecovery = recovery?.scope === scope ? recovery : null;
  const verify = useMutation({
    retry: false,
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
    mutationFn: async ({
      stage,
      run,
    }: {
      stage: string;
      run: () => Promise<CourseEdition>;
    }) =>
      write(
        { scope, course, id: edition?.id, stage, revision: edition?.revision },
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
  const provenance = () => ({ kind: "manual" as const, locator: note.trim() });
  const editNode = (n?: CurriculumNode) => {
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
    editNode();
  };
  const lessonSections =
    content?.nodes.filter((n) => n.kind === "Section") ?? [];
  const lessonSection =
    lessonSections.find((s) => s.id === lessonSectionId) ?? null;
  return (
    <>
      <Panel title="课程编排 · 草稿、审核与版本化发布">
        <p className="muted">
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
              setSelectedCourse(e.target.value);
              setEdition(null);
              setContent(null);
              editNode();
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
          onClick={() => create.mutate()}
        >
          基于当前课程新建草稿
        </button>
        <label>
          版本与历史
          <select
            aria-label="课程版本与历史"
            value={edition?.id || ""}
            disabled={busy}
            onChange={(e) => e.target.value && load.mutate(e.target.value)}
          >
            <option value="">选择版本</option>
            {editions.data?.map((v) => (
              <option key={v.id} value={v.id}>
                第 {v.number} 版 · {labels[v.status]}
              </option>
            ))}
          </select>
        </label>
        {[
          courses.error,
          editions.error,
          catalog.error,
          create.error,
          load.error,
          action.error,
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
            {verify.data.map(row => <div key={row.id}>
              <p>服务器第 {row.number} 版 · {labels[row.status]} · 修订号 {row.revision} · {row.current ? "当前有效" : "非当前指针"}</p>
              <details><summary>查看服务器课程内容</summary><pre>{JSON.stringify(row.curriculum, null, 2)}</pre></details>
              <button className="secondary" disabled={verify.data.length !== 1} onClick={() => {
                remember(row); setRecovery(null); verify.reset(); action.reset(); create.reset(); lessonWrite.reset();
                setLessonReloadKey(k => k + 1);
              }}>采用服务器版本（替换本地草稿）</button>
            </div>)}
          </>}
          <button className="secondary" disabled={verify.isPending} onClick={() => {
            setRecovery(null); verify.reset(); action.reset(); create.reset();
          }}>保留本地输入，结束核对</button>
        </div>}
        {edition && (
          <>
            <Badge>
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
            {edition.status === "draft" && (
              <>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => action.mutate("save")}
                >
                  保存草稿
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => action.mutate("submit")}
                >
                  保存并送审
                </button>
              </>
            )}
            {edition.status === "in_review" && (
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
            {edition.status === "approved" && (
              <>
                <p className="fine">
                  发布是显式动作：确认当前目录、来源与资源指纹一致后才会写入当前指针；审核通过不会自动发布，旧发布版与学习记录保留。涉及原件对学生可见时，请先在资料工作台完成索引并“发布资料”，再以新草稿把资源访问范围改为“课程学生”并重新送审发布（两层发布）。
                </p>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => action.mutate("publish")}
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
            {edition.reviews.map((r, i) => (
              <p className="fine" key={i}>
                {r.approved ? "通过" : "驳回"}：{r.reason}
              </p>
            ))}
          </>
        )}
      </Panel>
      {edition?.curriculum.extraction && <CandidateReview key={edition.id + ":" + edition.revision} edition={edition} onResolved={row => {
        if (row.id === activeEdition.current) remember(row);
      }} />}
      {content && (
        <>
          <div className="two-columns">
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
              <KnowledgePicker key={`${edition!.id}:node`} role="teacher"
                courses={[{ id: course, title: "当前课程" }]} initialCourseId={course} allowCourseChange={false}
                outline={outlineFromNodes(content.nodes)} draftScope={{ edition_id: edition!.id, expected_revision: edition!.revision }}
                disabled={busy} maxSelection={1} searchLabel="搜索课程知识点"
                selection={nodeId && kind === "KnowledgePoint" ? [{ id: nodeId, name }] : []}
                onChange={items => editNode(content.nodes.find(n => n.id === items[0]?.id))} />
              <p className="fine">搜索读取服务器草稿；新增或修改本地节点后请先保存草稿。</p>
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
            <Panel title="类型化关系与必要先修">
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
          </div>
          <Panel title="关联真实资源与访问权限">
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
          <Panel title="小节教学内容 · 生成、编辑与学生视图预览">
            <p className="fine">
              为单个 Section 生成 AI 教学提案（依据真实教材选块），教师采纳并编辑后，
              随整版课程走既有送审/审核/发布流程；本面板不单独发布小节，生成结果不会直接覆盖已发布版本。
            </p>
            {!lessonSections.length ? (
              <p className="fine">
                当前草稿还没有小节（Section）：请先在“章、节与知识点”中创建小节，
                再选择小节编排教学内容。
              </p>
            ) : (
              <>
                <label>
                  选择小节
                  <select
                    aria-label="选择小节"
                    value={lessonSection?.id ?? ""}
                    disabled={busy}
                    onChange={(e) => setLessonSectionId(e.target.value)}
                  >
                    <option value="">请选择小节</option>
                    {lessonSections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                {lessonSection && (
                  <LessonContentEditor
                    key={`${edition!.id}:${lessonSection.id}:${lessonReloadKey}`}
                    edition={edition!}
                    curriculum={content}
                    section={lessonSection}
                    catalog={catalog.data ?? []}
                    editable={editable}
                    busy={busy}
                    onEdition={row => { if (row.id === activeEdition.current) remember(row); }}
                    onRecovered={() => { setRecovery(null); verify.reset(); lessonWrite.reset(); }}
                    onWrite={async (stage, run) =>
                      (await lessonWrite.mutateAsync({ stage, run })).row
                    }
                  />
                )}
              </>
            )}
          </Panel>
        </>
      )}
    </>
  );
}
