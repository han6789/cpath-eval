import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Clock,
  LockKeyhole,
  Play,
  RotateCcw,
  Terminal,
  Bot,
} from "lucide-react";
import { api, ApiError, post, statusLabel } from "../api";
import { scopedHref } from "../app/navigation";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
import {
  buildCourseSourceQuery,
  courseSourceSectionHref,
  parseCourseSourceParams,
} from "../studentLearningTypes";
import { getStudentLesson } from "../studentLearning";
import type {
  JudgeRuntime,
  Knowledge,
  Problem,
  SelfTest,
  Submission,
  User,
} from "../types";
import SubmissionResult from "./SubmissionResult";
import { SelfTestResult, Waiting } from "./ExecutionStatus";
import WorkbenchTutor from "./WorkbenchTutor";
import "./practice-atelier.css";
import ProblemPicker from "../components/ProblemPicker";
import QuestionTypeNav from "../components/QuestionTypeNav";
import ObjectivePractice from "./ObjectivePractice";
import { QUESTION_KINDS, type ExerciseKind, type QuestionKind } from "../questions";
import type { TutorAnalysis } from "./WorkbenchTutor";
import { planHref } from "../features/adaptive-learning/api";
import {
  pollAssessment,
  recordAssessmentRender,
  submitAssessment,
} from "../ojTiming";
const CodeEditor = lazy(() => import("../components/CodeEditor"));

export default function Practice() {
  const { id } = useParams(),
    navigate = useNavigate(),
    [params, setParams] = useSearchParams(),
    client = useQueryClient();
  const [code, setCode] = useState(""),
    [stdin, setStdin] = useState(""),
    [activeTab, setActiveTab] = useState<"problem" | "result">("problem");
  const activeProblem = useRef(id);
  const [tutorOpen, setTutorOpen] = useState(false);
  const [tutorBusy, setTutorBusy] = useState(false);
  const [selection, setSelection] = useState<{
    start: number;
    end: number;
  } | null>(null);
  const [analysis, setAnalysis] = useState<
    (TutorAnalysis & { problemId: string }) | null
  >(null);
  const analysisSequence = useRef(0);
  const editorSelection = useRef<{ dispose(): void } | null>(null);
  const liveCode = useRef(code);
  liveCode.current = code;
  useEffect(() => () => editorSelection.current?.dispose(), []);
  useEffect(() => {
    activeProblem.current = id;
    return () => {
      activeProblem.current = undefined;
    };
  }, [id]);
  const me = client.getQueryData<User>(["me"]);
  const courses = useQuery({
    queryKey: ["practice-courses", me?.id],
    queryFn: () => api<{ id: string; title: string }[]>("/courses"),
    enabled: !id,
  });
  // 知识点名称目录：题卡关联知识显示中文名称而不是内部 ID。
  const knowledge = useQuery({
    queryKey: ["knowledge"],
    queryFn: () => api<Knowledge[]>("/knowledge"),
    staleTime: 300000,
    enabled: !!id,
  });
  const knowledgeName = (id: string) =>
    (Array.isArray(knowledge.data) ? knowledge.data : []).find(
      (n) => n.id === id,
    )?.name ?? id;
  const problem = useQuery({
    queryKey: ["problem", id],
    queryFn: () => api<Problem>(`/problems/${id}`),
    enabled: !!id,
  });
  const submissionId = params.get("submission");
  // I4 §5：课程来源参数要么同时完整合法，要么视为无来源；并需核验题目与
  // 当前小节真实关联（复用 I3 学生读取），不能只信 URL 格式。
  const courseSource = parseCourseSourceParams(params);
  const sourceVerify = useQuery({
    queryKey: [
      "oj-source-verify",
      me?.id,
      courseSource?.from_course,
      courseSource?.from_section,
      courseSource?.from_edition,
      id,
    ],
    queryFn: ({ signal }) =>
      getStudentLesson(
        courseSource!.from_course,
        courseSource!.from_section,
        courseSource!.from_edition,
        { signal },
      ),
    enabled: !!courseSource && !!id,
    retry: false,
    staleTime: 60000,
  });
  const sourceAssociated =
    !!courseSource &&
    !!sourceVerify.data?.lesson &&
    sourceVerify.data.lesson.resources.some(
      (r) => r.kind === "problem" && r.id === id && r.available,
    );
  // 进入非原小节关联题时清理来源参数，保留课程目录入口（契约 §5.1）。
  useEffect(() => {
    if (!courseSource || !sourceVerify.isSuccess || sourceAssociated) return;
    const next = new URLSearchParams(params);
    for (const key of [
      "from_course",
      "from_section",
      "from_edition",
      "from_content_revision",
      "from_block",
    ])
      next.delete(key);
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceAssociated, sourceVerify.isSuccess]);
  const runtime = useQuery({
    queryKey: ["judge-runtime"],
    queryFn: () => api<JudgeRuntime>("/judge/runtime"),
    enabled: !!id,
    staleTime: 60000,
    retry: false,
  });
  const result = useQuery({
    queryKey: ["submission", submissionId],
    queryFn: () => pollAssessment(submissionId!),
    enabled: !!submissionId,
    refetchInterval: (q) =>
      q.state.error
        ? false
        : ["queued", "judging"].includes(q.state.data?.status || "")
          ? 1200
          : false,
  });
  type Request = { problem_id: string; code: string; language: "c" };
  const refreshRuntimeOnFailure = (error: Error) => {
    if (error instanceof ApiError && error.status === 503)
      client.invalidateQueries({ queryKey: ["judge-runtime"] });
  };
  const submit = useMutation({
    mutationFn: (request: Request) => submitAssessment(request),
    retry: false,
    onError: refreshRuntimeOnFailure,
    onSuccess: (s, request) => {
      if (activeProblem.current !== request.problem_id) return;
      client.setQueryData(["submission", s.id], s);
      // 仅在题目确属来源小节时保留经过验证的来源参数（I4 §5）。
      const next = new URLSearchParams();
      if (!courseSource && params.get("course")) {
        next.set("course", params.get("course")!);
        if (params.get("edition")) next.set("edition", params.get("edition")!);
      }
      if (courseSource && sourceAssociated)
        for (const [key, value] of new URLSearchParams(buildCourseSourceQuery(courseSource)))
          next.set(key, value);
      next.set("submission", s.id);
      setParams(next);
      setActiveTab("result");
      client.invalidateQueries({ queryKey: ["submissions"] });
      client.invalidateQueries({ queryKey: ["adaptive-plan"] });
    },
  });
  const selfTest = useMutation({
    mutationFn: (request: Request & { stdin: string }) =>
      post<SelfTest>("/runs", request),
    retry: false,
    onError: refreshRuntimeOnFailure,
  });
  useEffect(() => {
    if (problem.data) {
      const draft = sessionStorage.getItem(`draft-${me?.id}-${id}`);
      setCode(draft ?? problem.data.starter_code);
      setStdin("");
      setSelection(null);
      setTutorBusy(false);
      setActiveTab(submissionId ? "result" : "problem");
    }
  }, [problem.data, id, me?.id]);
  useEffect(() => {
    if (
      result.data &&
      result.data.problem_id === id &&
      !["queued", "judging"].includes(result.data.status)
    ) {
      for (const key of ["states", "path", "report", "submissions", "adaptive-plan", "course-learning"])
        client.invalidateQueries({ queryKey: [key] });
    }
  }, [result.data?.status, result.data?.problem_id, id, client]);
  useLayoutEffect(() => {
    if (result.data?.problem_id === id && result.data)
      recordAssessmentRender(result.data.id, result.data.status);
  }, [result.data, id]);
  if (!id) {
    if (courses.isLoading) return <Loading />;
    if (courses.error) return <ErrorBox error={courses.error} />;
    const selectedType = params.get("type") || "programming";
    const exerciseKind: ExerciseKind = Object.prototype.hasOwnProperty.call(QUESTION_KINDS, selectedType) ? selectedType as ExerciseKind : "programming";
    return <div className="practice-atelier practice-catalogue">
      <PageTitle eyebrow="编程练习" title={exerciseKind === "programming" ? "编程练习" : `${QUESTION_KINDS[exerciseKind]}练习`}
        description="搜索真实题目，依据知识标签、难度和自己的评测记录选择练习。" />
      <QuestionTypeNav value={exerciseKind} onChange={kind => { const next = new URLSearchParams(params); next.set("type", kind); next.delete("question"); next.delete("attempt"); navigate(`/practice?${next}`); }} />
      {exerciseKind !== "programming" ? <ObjectivePractice key={`${params.get("course")}:${exerciseKind}`} kind={exerciseKind as QuestionKind} courses={courses.data ?? []} /> : <ProblemPicker role={me?.role === "student" ? "student" : "teacher"}
        initialCourseId={params.get("course") || undefined}
        onCourseChange={courseId => navigate(scopedHref("/practice", { courseId: courseId || undefined, editionId: courseId === params.get("course") ? params.get("edition") || undefined : undefined }), { replace: true })}
        courses={courses.data ?? []} showSectionFilter
        selection={[]} onChange={() => undefined} searchLabel="搜索题目"
        onOpen={p => navigate(scopedHref(`/practice/${encodeURIComponent(p.id)}`, { courseId: p.course_id, editionId: p.course_id === params.get("course") ? params.get("edition") || undefined : undefined }))} />}
    </div>;
  }
  if (problem.isLoading) return <Loading />;
  if (problem.error) return <ErrorBox error={problem.error} />;
  const p = problem.data!,
    currentResult = result.data?.problem_id === id ? result.data : undefined,
    formalPending =
      (submit.isPending && submit.variables?.problem_id === id) ||
      ["queued", "judging"].includes(currentResult?.status || ""),
    runPending = selfTest.isPending && selfTest.variables?.problem_id === id,
    busy = formalPending || runPending,
    runtimeReady = runtime.data?.status === "ready" && !runtime.isError,
    currentRun =
      selfTest.variables?.problem_id === id ? selfTest.data : undefined,
    likelyCpp =
      /#include\s*[<"](?:iostream|vector|bits\/stdc\+\+\.h)|\busing\s+namespace\s+std\b/.test(
        code,
      );
  const analyze = (job: Omit<TutorAnalysis, "sequence">) => {
    setTutorOpen(true);
    setAnalysis({
      ...job,
      problemId: p.id,
      sequence: ++analysisSequence.current,
    });
  };
  return (
    <div className="practice-atelier practice-laboratory">
      <PageTitle
        eyebrow="代码工作台"
        title={p.title}
        description="独立思考、运行测试、依据证据改进。"
        action={
          <div className="flex-row">
            {(sourceAssociated || params.get("course")) && <Link className="secondary" to={planHref(sourceAssociated ? courseSource!.from_course : params.get("course")!, sourceAssociated ? courseSource!.from_edition : params.get("edition"))}>返回学习路线</Link>}
            {courseSource && sourceAssociated && (
              <Link
                className="secondary"
                to={courseSourceSectionHref(courseSource)}
                aria-label="返回来源小节"
              >
                返回来源小节
              </Link>
            )}
            {courseSource && sourceVerify.isError && (
              <span className="fine muted">课程来源无法核验，已按普通题目处理。</span>
            )}
            <button
              className="secondary"
              aria-expanded={tutorOpen}
              aria-controls="workbench-tutor"
              onClick={() => setTutorOpen(!tutorOpen)}
            >
              <Bot size={17} />
              AI 学伴
            </button>
            <button className="secondary" onClick={() => navigate(courseSource && sourceAssociated ? scopedHref(`/courses/${encodeURIComponent(courseSource.from_course)}/chapters`, { editionId: courseSource.from_edition }) : scopedHref("/courses", { courseId: params.get("course") || undefined, editionId: params.get("edition") || undefined }))}>
              课程目录
            </button>
            <button className="secondary" onClick={() => navigate(scopedHref("/practice", { courseId: courseSource && sourceAssociated ? courseSource.from_course : params.get("course") || undefined, editionId: courseSource && sourceAssociated ? courseSource.from_edition : params.get("edition") || undefined }))}>
              返回题目库
            </button>
          </div>
        }
      />
      <div className={tutorOpen ? "oj-layout tutor-open" : "oj-layout"}>
        <div className="coding-workspace">
          <Panel className="problem-detail">
            <div className="tabs">
              <button
                className={activeTab === "problem" ? "active" : ""}
                onClick={() => setActiveTab("problem")}
              >
                题目说明
              </button>
              <button
                className={activeTab === "result" ? "active" : ""}
                onClick={() => setActiveTab("result")}
              >
                评测结果 {result.data && <span className="live-dot" />}
              </button>
            </div>
            {activeTab === "problem" ? (
              <div className="problem-prose">
                <div className="flex-row">
                  <Badge tone="mint">难度 {p.difficulty}/5</Badge>
                  <Badge>{p.is_demo ? "通用知识演示题" : "教师编写"}</Badge>
                </div>
                <h3>问题描述与学习目标</h3>
                <p>{p.description}</p>
                <h3>输入说明</h3>
                <p>{p.input_description}</p>
                <h3>输出说明</h3>
                <p>{p.output_description}</p>
                <h3>公开样例</h3>
                {p.samples.map((s, i) => (
                  <div className="sample" key={i}>
                    <span>输入</span>
                    <pre>{s.stdin || "（空输入）"}</pre>
                    <span>输出</span>
                    <pre>{s.expected_output}</pre>
                  </div>
                ))}
                <h3>关联知识</h3>
                <div className="tags">
                  {p.knowledge_ids.map((k) => (
                    <Link className="badge" key={k} to={scopedHref(`/graph?center=${encodeURIComponent(k)}`, { courseId: courseSource?.from_course || params.get("course") || undefined, editionId: courseSource?.from_edition || params.get("edition") || undefined })}>
                      {knowledgeName(k)}
                    </Link>
                  ))}
                </div>
                <div className="resource-limits">
                  <Clock size={15} />
                  {p.time_limit} 秒 · {Math.round(p.memory_limit / 1024)} MB
                  <LockKeyhole size={15} />
                  隐藏测试受保护
                </div>
                <button
                  className="text-link"
                  onClick={() => setTutorOpen(true)}
                >
                  需要一点提示？打开同屏 AI 学伴
                  <Bot size={15} />
                </button>
              </div>
            ) : result.isLoading ? (
              <Loading />
            ) : result.error ? (
              <div className="submission-result">
                <ErrorBox error={result.error} />
                <button
                  className="secondary"
                  disabled={result.isFetching}
                  onClick={() => void result.refetch()}
                >
                  重新获取评测进度
                </button>
              </div>
            ) : currentResult ? (
              <>
                {code !== currentResult.code && (
                  <p className="notice">
                    当前草稿已修改；下方是旧提交版本的评测结果，不代表新草稿。
                  </p>
                )}
                <button
                  className="secondary analyze-result"
                  disabled={
                    tutorBusy ||
                    ["queued", "judging", "service_error"].includes(
                      currentResult.status,
                    )
                  }
                  onClick={() =>
                    analyze({
                      focus: "submission",
                      code: currentResult.code,
                      submissionId: currentResult.id,
                    })
                  }
                >
                  <Bot size={16} />
                  AI 分析正式评测
                </button>
                <SubmissionResult submission={currentResult} />
              </>
            ) : result.data ? (
              <ErrorBox error="这条评测记录不属于当前题目，请返回对应题目查看。" />
            ) : (
              <Empty>
                <Terminal size={30} />
                提交代码后，这里会展示评测结果。
              </Empty>
            )}
          </Panel>
          <Panel className="editor-panel">
            <div className="editor-toolbar">
              <span>
                <span className="dot teal" />
                main.c
              </span>
              <span>{runtime.data?.compiler || "C · Judge0"}</span>
              <button
                aria-label="恢复当前草稿为题目初始代码"
                className="icon-button"
                onClick={() => {
                  setCode(p.starter_code);
                  sessionStorage.setItem(
                    `draft-${me?.id}-${id}`,
                    p.starter_code,
                  );
                }}
              >
                <RotateCcw size={16} />
              </button>
            </div>
            <div className="editor-footer">
              <small>
                <Check size={14} />
                草稿保存在当前会话
              </small>
              <div className="execution-actions">
                <button
                  className="secondary"
                  disabled={busy || !code.trim() || !runtimeReady}
                  onClick={() =>
                    selfTest.mutate({
                      problem_id: p.id,
                      code,
                      stdin,
                      language: "c",
                    })
                  }
                >
                  <Play size={15} />
                  {runPending ? "正在自测…" : "运行自测"}
                </button>
                <button
                  className="primary"
                  disabled={busy || !code.trim() || !runtimeReady}
                  onClick={() =>
                    submit.mutate({ problem_id: p.id, code, language: "c" })
                  }
                >
                  <Play size={15} />
                  {formalPending ? "正式评测中…" : "正式提交"}
                </button>
              </div>
            </div>
            <Suspense fallback={<div style={{ height: 400 }}><Loading /></div>}>
            <CodeEditor
              height="clamp(330px, 48vh, 620px)"
              // Monaco registers the shared C/C++ syntax grammar as "cpp"; execution language remains C.
              language="cpp"
              theme="vs-light"
              value={code}
              loading={<Loading />}
              onChange={(value) => {
                setCode(value || "");
                sessionStorage.setItem(`draft-${me?.id}-${id}`, value || "");
              }}
              onMount={(editor) => {
                editorSelection.current?.dispose();
                editorSelection.current = editor.onDidChangeCursorSelection(
                  () => {
                    const range = editor.getSelection(),
                      model = editor.getModel();
                    if (!range || !model || range.isEmpty())
                      return setSelection(null);
                    setSelection({
                      start: model.getOffsetAt(range.getStartPosition()),
                      end: model.getOffsetAt(range.getEndPosition()),
                    });
                  },
                );
              }}
              options={{
                fontSize: 15,
                fontFamily: "Consolas, monospace",
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                padding: { top: 20 },
                automaticLayout: true,
                wordWrap: "on",
                tabSize: 4,
              }}
            />
            </Suspense>
            <div className="self-test-input">
              <label htmlFor="custom-stdin">自定义输入（stdin）</label>
              <textarea
                id="custom-stdin"
                maxLength={20000}
                rows={2}
                value={stdin}
                onChange={(e) => setStdin(e.target.value)}
                placeholder="输入本次自测需要的数据；留空表示空输入。"
              />
              {!!p.samples.length && (
                <button
                  className="text-link"
                  onClick={() => setStdin(p.samples[0].stdin)}
                >
                  填入第一个公开样例
                </button>
              )}
            </div>
            {runtime.isLoading && (
              <p className="fine editor-note">正在核对 C 编译器配置…</p>
            )}
            {(runtime.error || (runtime.data && !runtimeReady)) && (
              <div className="execution-error">
                <ErrorBox
                  error={
                    runtime.error || runtime.data?.message || "编译器不可用"
                  }
                />
                <button
                  className="text-link"
                  disabled={runtime.isFetching}
                  onClick={() => void runtime.refetch()}
                >
                  重新检查编译器
                </button>
              </div>
            )}
            {likelyCpp && (
              <p className="notice">
                检测到可能的 C++ 头文件或命名空间。本练习仅支持 C，请使用 C
                语法；不会自动切换编译语言。
              </p>
            )}
            {submit.error && submit.variables?.problem_id === id && (
              <ErrorBox error={submit.error} />
            )}
            {selfTest.error && selfTest.variables?.problem_id === id && (
              <ErrorBox error={selfTest.error} />
            )}
            {runPending && (
              <Waiting title="自测等待 / 执行中" since={selfTest.submittedAt}>
                仅运行你的自定义输入，不评分；可继续编辑草稿。
              </Waiting>
            )}
            {formalPending && (
              <Waiting
                title={
                  currentResult?.status === "queued"
                    ? "正式提交排队中"
                    : "正式评测中"
                }
                since={
                  currentResult
                    ? Date.parse(currentResult.created_at)
                    : submit.submittedAt
                }
              >
                {currentResult?.progress
                  ? `公开样例 ${currentResult.progress.completed}/${currentResult.progress.total}，正式评测可能继续运行。`
                  : "正在读取公开样例进度，正式评测可能继续运行。"}
                评测使用提交时的代码，可继续编辑草稿。
                {result.error && (
                  <button
                    className="text-link"
                    onClick={() => void result.refetch()}
                  >
                    重新获取评测进度
                  </button>
                )}
              </Waiting>
            )}
            {currentRun && !runPending && (
              <>
                <SelfTestResult
                  result={currentRun}
                  stale={
                    selfTest.variables?.code !== code ||
                    selfTest.variables?.stdin !== stdin
                  }
                />
                <button
                  className="secondary analyze-result"
                  disabled={tutorBusy || !currentRun.analysis_receipt}
                  onClick={() =>
                    analyze({
                      focus: "self_test",
                      code: selfTest.variables!.code,
                      receipt: currentRun.analysis_receipt,
                    })
                  }
                >
                  <Bot size={16} />
                  AI 分析本次自测
                </button>
                {!currentRun.analysis_receipt && (
                  <p className="fine">请重新自测以取得可验证的分析凭据。</p>
                )}
              </>
            )}
            <p className="fine editor-note">
              代码通过 Judge0 在隔离环境执行。自测用于调试；正式提交后记录评测结果和成绩。
            </p>
          </Panel>
        </div>
        <WorkbenchTutor
          key={`${me?.id}-${p.id}`}
          problemId={p.id}
          completedSubmissionId={
            currentResult &&
            !["queued", "judging", "service_error"].includes(
              currentResult.status,
            )
              ? currentResult.id
              : undefined
          }
          code={code}
          selection={selection}
          open={tutorOpen}
          analysis={analysis?.problemId === p.id ? analysis : null}
          onClose={() => setTutorOpen(false)}
          onBusy={(value) => {
            if (activeProblem.current === p.id) setTutorBusy(value);
          }}
          onApply={(original, proposed) => {
            if (liveCode.current !== original) return false;
            setCode(proposed);
            sessionStorage.setItem(`draft-${me?.id}-${id}`, proposed);
            setSelection(null);
            return true;
          }}
        />
      </div>
    </div>
  );
}
