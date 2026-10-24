import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api";
import "monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import {
  ArrowRight,
  Check,
  Clock,
  Code2,
  LockKeyhole,
  Play,
  RotateCcw,
  Search,
  Terminal,
  Bot,
} from "lucide-react";
import { api, ApiError, post, statusLabel } from "../api";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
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
import type { TutorAnalysis } from "./WorkbenchTutor";
import {
  pollAssessment,
  recordAssessmentRender,
  submitAssessment,
} from "../ojTiming";
(self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};
loader.config({ monaco });

export default function Practice() {
  const { id } = useParams(),
    navigate = useNavigate(),
    [params, setParams] = useSearchParams(),
    client = useQueryClient();
  const [search, setSearch] = useState(""),
    [difficulty, setDifficulty] = useState(""),
    [code, setCode] = useState(""),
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
  const list = useQuery({
    queryKey: ["problems"],
    queryFn: () => api<Problem[]>("/problems"),
  });
  // 知识点名称目录：题卡关联知识显示中文名称而不是内部 ID。
  const knowledge = useQuery({
    queryKey: ["knowledge"],
    queryFn: () => api<Knowledge[]>("/knowledge"),
    staleTime: 300000,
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
      setParams({ submission: s.id });
      setActiveTab("result");
      client.invalidateQueries({ queryKey: ["submissions"] });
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
      for (const key of ["states", "path", "report", "submissions"])
        client.invalidateQueries({ queryKey: [key] });
    }
  }, [result.data?.status, result.data?.problem_id, id, client]);
  useLayoutEffect(() => {
    if (result.data?.problem_id === id && result.data)
      recordAssessmentRender(result.data.id, result.data.status);
  }, [result.data, id]);
  if (list.isLoading) return <Loading />;
  if (list.error) return <ErrorBox error={list.error} />;
  if (!id) {
    const filtered = list.data!.filter(
      (p) =>
        (!search || p.title.includes(search)) &&
        (!difficulty || p.difficulty === Number(difficulty)),
    );
    return (
      <>
        <PageTitle
          eyebrow="PRACTICE MAKES PROGRESS"
          title="编程练习"
          description="从小问题开始，在真实编译与执行中检验你的理解。"
        />
        <div className="filter-bar">
          <div className="search-field">
            <Search size={17} />
            <input
              aria-label="搜索题目"
              placeholder="搜索题目…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            aria-label="难度筛选"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
          >
            <option value="">全部难度</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option value={n} key={n}>
                难度 {n}
              </option>
            ))}
          </select>
          <span className="muted">共 {filtered.length} 道题目</span>
        </div>
        <div className="problem-grid">
          {filtered.map((p, i) => (
            <Link className="problem-card" key={p.id} to={`/practice/${p.id}`}>
              <header>
                <Code2 size={22} />
                <Badge tone="mint">难度 {p.difficulty}/5</Badge>
              </header>
              <small>EXERCISE {String(i + 1).padStart(2, "0")}</small>
              <h2>{p.title}</h2>
              <p>{p.description}</p>
              <footer>
                <span>
                  {p.knowledge_ids.length} 个知识点 ·{" "}
                  {p.is_demo ? "演示题目" : "教师题目"}
                </span>
                <ArrowRight size={18} />
              </footer>
            </Link>
          ))}
        </div>
        {!filtered.length && <Empty>没有匹配题目，请调整筛选。</Empty>}
      </>
    );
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
    <>
      <PageTitle
        eyebrow="C PROGRAMMING LAB"
        title={p.title}
        description="独立思考、运行测试、依据证据改进。"
        action={
          <div className="flex-row">
            <button
              className="secondary"
              aria-expanded={tutorOpen}
              aria-controls="workbench-tutor"
              onClick={() => setTutorOpen(!tutorOpen)}
            >
              <Bot size={17} />
              AI 学伴
            </button>
            <button className="secondary" onClick={() => navigate("/practice")}>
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
                    <Link className="badge" key={k} to={`/graph?center=${k}`}>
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
            <Editor
              height="550px"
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
                fontSize: 14,
                fontFamily: "Consolas, monospace",
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                padding: { top: 20 },
                automaticLayout: true,
                wordWrap: "on",
                tabSize: 4,
              }}
            />
            <div className="self-test-input">
              <label htmlFor="custom-stdin">自定义输入（stdin）</label>
              <textarea
                id="custom-stdin"
                maxLength={20000}
                rows={4}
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
              代码仅在配置的 Judge0
              隔离环境执行。自测不判题；只有正式提交的有效评测证据会更新掌握度和学习路径。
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
    </>
  );
}
