import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Layers, Send } from "lucide-react";
import { api, post } from "../api";
import {
  Badge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  Panel,
} from "../components";
import type { Project } from "../types";
export type Work = {
  id: string;
  project_id: string;
  user_id: string;
  artifact: string;
  rubric_snapshot: Record<string, number>;
  status: string;
  score: number | null;
  review: string;
  created_at: string;
};
export default function Projects() {
  const { id } = useParams(),
    client = useQueryClient(),
    [search, setSearch] = useState(""),
    [artifact, setArtifact] = useState("");
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<Project[]>("/projects"),
  });
  const works = useQuery({
    queryKey: ["my-project-works"],
    queryFn: () => api<Work[]>("/project-works"),
    enabled: !!id,
  });
  const submit = useMutation({
    mutationFn: () => post<Work>(`/projects/${id}/works`, { artifact }),
    onSuccess: () => {
      setArtifact("");
      client.invalidateQueries({ queryKey: ["my-project-works"] });
    },
  });
  if (projects.isLoading) return <Loading />;
  if (projects.error) return <ErrorBox error={projects.error} />;
  const project = projects.data!.find((p) => p.id === id);
  if (id && !project)
    return (
      <Empty>
        项目不存在。<Link to="/projects">返回项目库</Link>
      </Empty>
    );
  if (!id)
    return (
      <>
        <PageTitle
          eyebrow="BUILD SOMETHING MEANINGFUL"
          title="实践项目库"
          description="在结构化项目中综合运用知识，按明确的标准提交与改进作品。"
        />
        <div className="filter-bar">
          <input
            aria-label="搜索实践项目"
            placeholder="搜索项目或技能…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <span className="muted">
            共 {projects.data!.length} 个项目 · 演示资源与教师编写资源
          </span>
        </div>
        <div className="problem-grid">
          {projects
            .data!.filter((p) => (p.title + p.skills.join("")).includes(search))
            .map((p) => (
              <Link
                className="problem-card"
                key={p.id}
                to={`/projects/${p.id}`}
              >
                <header>
                  <Layers size={23} />
                  <Badge tone="mint">难度 {p.difficulty}/5</Badge>
                </header>
                <h2>{p.title}</h2>
                <p>{p.description}</p>
                <div className="tags">
                  {p.skills.map((s) => (
                    <Badge key={s}>{s}</Badge>
                  ))}
                </div>
                <footer>
                  <span>认知负荷 {p.cognitive_load}/10</span>
                  <ArrowRight size={17} />
                </footer>
              </Link>
            ))}
        </div>
      </>
    );
  const p = project!;
  return (
    <>
      <PageTitle
        eyebrow="PROJECT STUDIO"
        title={p.title}
        description={p.description}
        action={
          <Link className="secondary" to="/projects">
            返回项目库
          </Link>
        }
      />
      <div className="two-columns">
        <Panel title="任务与验收">
          <p>{p.description}</p>
          <div className="tags">
            <Badge tone="mint">难度 {p.difficulty}/5</Badge>
            <Badge>认知负荷 {p.cognitive_load}/10</Badge>
            {p.skills.map((s) => (
              <Badge key={s}>{s}</Badge>
            ))}
          </div>
          <h3>评分标准（教师审核）</h3>
          <table>
            <tbody>
              {Object.entries(p.rubric).map(([k, v]) => (
                <tr key={k}>
                  <td>{k}</td>
                  <td>{v} 分</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>关联知识</h3>
          <div className="tags">
            {p.knowledge_ids.map((k) => (
              <Link className="badge" to={`/graph?center=${k}`} key={k}>
                {k}
              </Link>
            ))}
          </div>
          <h3>配套自动评测练习</h3>
          {p.problem_ids.length ? (
            p.problem_ids.map((k) => (
              <Link key={k} className="resource-link" to={`/practice/${k}`}>
                {k} →
              </Link>
            ))
          ) : (
            <p className="muted">
              该综合项目暂无直接配套题目，由教师按评分标准审核。
            </p>
          )}
          <p className="fine">
            配套练习通过不代表综合项目自动完成。项目作品在平台内作为文本留存，不在宿主机执行。
          </p>
        </Panel>
        <Panel title="提交项目作品">
          <p>
            粘贴实现代码、设计说明与自行运行的测试记录。请明确区分你的测试记录与平台实际评测结果。
          </p>
          <textarea
            className="artifact-editor"
            aria-label="项目作品内容"
            minLength={20}
            maxLength={30000}
            value={artifact}
            onChange={(e) => setArtifact(e.target.value)}
            placeholder="实现代码、设计与测试说明（至少20字符）…"
          />
          <button
            className="primary"
            disabled={artifact.length < 20 || submit.isPending}
            onClick={() => submit.mutate()}
          >
            <Send size={16} />
            {submit.isPending ? "正在提交…" : "提交教师审核"}
          </button>
          {submit.error && <ErrorBox error={submit.error} />}
          {submit.isSuccess && (
            <div className="notice">作品已留存，等待教师按评分标准审核。</div>
          )}
        </Panel>
      </div>
      <Panel title="我的作品与审核记录">
        {works.error ? (
          <ErrorBox error={works.error} />
        ) : works.data?.filter((w) => w.project_id === id).length ? (
          works.data
            .filter((w) => w.project_id === id)
            .map((w) => (
              <details className="work-review" key={w.id}>
                <summary>
                  {new Date(w.created_at).toLocaleString("zh-CN")} ·{" "}
                  {w.status === "reviewed" ? `已审核 ${w.score}分` : "待审核"}
                </summary>
                <pre>{w.artifact}</pre>
                <p>{w.review || "教师尚未审核"}</p>
              </details>
            ))
        ) : (
          <Empty>暂无作品记录。</Empty>
        )}
      </Panel>
    </>
  );
}
