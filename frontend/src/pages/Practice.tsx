import { useEffect, useState } from "react";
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
} from "lucide-react";
import { api, post, statusLabel } from "../api";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
import type { Problem, Submission, User } from "../types";
import SubmissionResult from "./SubmissionResult";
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
    [activeTab, setActiveTab] = useState<"problem" | "result">("problem");
  const me = client.getQueryData<User>(["me"]);
  const list = useQuery({
    queryKey: ["problems"],
    queryFn: () => api<Problem[]>("/problems"),
  });
  const problem = useQuery({
    queryKey: ["problem", id],
    queryFn: () => api<Problem>(`/problems/${id}`),
    enabled: !!id,
  });
  const submissionId = params.get("submission");
  const result = useQuery({
    queryKey: ["submission", submissionId],
    queryFn: () => api<Submission>(`/submissions/${submissionId}`),
    enabled: !!submissionId,
    refetchInterval: (q) =>
      ["queued", "judging"].includes(q.state.data?.status || "") ? 1200 : false,
  });
  const submit = useMutation({
    mutationFn: () =>
      post<Submission>("/submissions", { problem_id: id, code }),
    onSuccess: (s) => {
      setParams({ submission: s.id });
      setActiveTab("result");
      client.invalidateQueries({ queryKey: ["submissions"] });
    },
  });
  useEffect(() => {
    if (problem.data) {
      const draft = sessionStorage.getItem(`draft-${me?.id}-${id}`);
      setCode(draft ?? problem.data.starter_code);
      setActiveTab(submissionId ? "result" : "problem");
    }
  }, [problem.data, id, me?.id]);
  useEffect(() => {
    if (result.data && !["queued", "judging"].includes(result.data.status)) {
      for (const key of ["states", "path", "report", "submissions"])
        client.invalidateQueries({ queryKey: [key] });
    }
  }, [result.data?.status, client]);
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
    busy =
      submit.isPending ||
      ["queued", "judging"].includes(result.data?.status || "");
  return (
    <>
      <PageTitle
        eyebrow="C PROGRAMMING LAB"
        title={p.title}
        description="独立思考、运行测试、依据证据改进。"
        action={
          <button className="secondary" onClick={() => navigate("/practice")}>
            返回题目库
          </button>
        }
      />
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
                    {k}
                  </Link>
                ))}
              </div>
              <div className="resource-limits">
                <Clock size={15} />
                {p.time_limit} 秒 · {Math.round(p.memory_limit / 1024)} MB
                <LockKeyhole size={15} />
                隐藏测试受保护
              </div>
              <Link className="text-link" to={`/chat?problem=${p.id}`}>
                需要一点提示？前往 AI 学伴
                <ArrowRight size={15} />
              </Link>
            </div>
          ) : result.isLoading ? (
            <Loading />
          ) : result.error ? (
            <ErrorBox error={result.error} />
          ) : result.data ? (
            <SubmissionResult submission={result.data} />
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
            <span>C · Judge0</span>
            <button
              aria-label="恢复当前草稿为题目初始代码"
              className="icon-button"
              onClick={() => {
                setCode(p.starter_code);
                sessionStorage.setItem(`draft-${me?.id}-${id}`, p.starter_code);
              }}
            >
              <RotateCcw size={16} />
            </button>
          </div>
          <Editor
            height="550px"
            language="c"
            theme="vs-light"
            value={code}
            loading={<Loading />}
            onChange={(value) => {
              setCode(value || "");
              sessionStorage.setItem(`draft-${me?.id}-${id}`, value || "");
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
          <div className="editor-footer">
            <small>
              <Check size={14} />
              草稿保存在当前会话
            </small>
            <button
              className="primary"
              disabled={busy || !code.trim()}
              onClick={() => submit.mutate()}
            >
              <Play size={15} />
              {busy ? "正在评测…" : "提交并评测"}
            </button>
          </div>
          {submit.error && <ErrorBox error={submit.error} />}
          <p className="fine editor-note">
            代码仅发送到配置的 Judge0
            隔离环境。评测记录将用于更新掌握度和学习路径。
          </p>
        </Panel>
      </div>
    </>
  );
}
