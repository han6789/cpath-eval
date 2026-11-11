import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../../api";
import { Badge, ErrorBox, Panel } from "../../components";
import { Link } from "react-router-dom";
import { teacherHref } from "../../app/navigation";

type IndexState = {
  state: "ready" | "missing" | "stale" | "waiting";
  chunks: number;
  message: string;
  key?: string;
};

type IndexStatus = {
  enabled: boolean;
  message?: string;
  student?: IndexState;
  staff?: IndexState;
};

const labels: Record<IndexState["state"], string> = {
  ready: "已就绪",
  missing: "尚未建立",
  stale: "需重建",
  waiting: "等待发布",
};

function State({ title, row }: { title: string; row?: IndexState }) {
  if (!row) return null;
  const tone = row.state === "ready" ? "mint" : row.state === "waiting" ? "neutral" : "orange";
  return (
    <div className="index-state">
      <span>{title}</span>
      <Badge tone={tone}>{labels[row.state]}</Badge>
      <small>{row.chunks ? `${row.chunks} 个文本块` : ""} {row.message}</small>
    </div>
  );
}

export default function KnowledgeIndexPanel({ course }: { course: string }) {
  const cache = useQueryClient();
  const status = useQuery({
    queryKey: ["knowledge-index", course],
    enabled: !!course,
    retry: false,
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
    queryFn: () => api<IndexStatus>(`/teacher/courses/${encodeURIComponent(course)}/knowledge-index`),
  });
  const build = useMutation({
    retry: false,
    mutationFn: () => post<{ status?: IndexState }>(`/teacher/courses/${encodeURIComponent(course)}/knowledge-index`, {}),
    onSuccess: () => cache.invalidateQueries({ queryKey: ["knowledge-index", course] }),
  });
  if (status.isLoading) return <Panel title="课程检索索引"><p className="muted">正在读取索引状态…</p></Panel>;
  if (status.error) return <Panel title="课程检索索引"><ErrorBox error={status.error} /></Panel>;
  const data = status.data;
  if (!data) return null;
  if (!data.enabled) {
    return (
      <Panel title="课程检索索引">
        <p className="muted">{data.message || "当前部署未启用正式知识引擎。"}</p>
      </Panel>
    );
  }
  const ready = data.student?.state === "ready" && data.staff?.state === "ready";
  const needsUpdate = [data.student, data.staff].some(row => row?.state === "missing" || row?.state === "stale");
  return (
    <Panel title="课程检索索引">
      <p className="muted">
        学生问答只检索已发布课程版绑定的学生可见资料。资料或发布版本变化后，请检查并更新检索索引。
      </p>
      <State title="学生检索" row={data.student} />
      <State title="教师备课检索" row={data.staff} />
      {needsUpdate && <p className="notice">课程检索索引需要更新。点击下方按钮建立当前资料和发布版本的索引。</p>}
      {data.student?.state === "waiting" && (
        <p className="notice">学生索引等待课程发布：先在“检查与发布”发布课程版本，再回到这里建立索引。</p>
      )}
      <div className="inline-actions">
        <Link className="secondary" to={teacherHref("graph", { courseId: course }, new URLSearchParams({ map_view: "engine" }))}>查看 / 构建引擎实体关系图</Link>
        <button className="primary" disabled={build.isPending} onClick={() => build.mutate()}>
          {build.isPending ? "正在建立索引…" : ready ? "检查 / 更新索引" : "建立课程检索索引"}
        </button>
        {ready && build.isSuccess && <span className="fine">当前学生和教师检索索引均已就绪。</span>}
      </div>
      {build.error && <ErrorBox error={build.error} />}
    </Panel>
  );
}
