import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { Badge, ErrorBox, Loading, Panel } from "./components";
import type { CurriculumNode, CurriculumResource } from "./curriculumTypes";
import { downloadMaterial } from "./CourseSources";

type Structure = {
  course_id: string;
  status: string;
  number: number | null;
  edition_id: string | null;
  nodes: CurriculumNode[];
  message: string;
  resources: (CurriculumResource & {
    title: string;
    available: boolean;
    content?: string;
  })[];
};

export default function CourseStructure() {
  const [selected, setSelected] = useState("");
  const [downloadError, setDownloadError] = useState<Error | null>(null);
  const [downloading, setDownloading] = useState(false);
  const courses = useQuery({
    queryKey: ["curriculum-student-courses"],
    queryFn: () => api<{ id: string; title: string }[]>("/courses"),
  });
  const course = selected || courses.data?.[0]?.id || "";
  const structure = useQuery({
    queryKey: ["course-structure", course],
    queryFn: () => api<Structure>(`/courses/${course}/structure`),
    enabled: !!course,
  });
  const data = structure.data;
  const tree = (parent: string) => (
    <ul>
      {data?.nodes
        .filter((n) => n.parent_id === parent)
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
        .map((n) => (
          <li key={n.id}>
            {n.kind === "KnowledgePoint" ? (
              <Link to={`/graph?center=${encodeURIComponent(n.id)}`}>
                {n.name}
              </Link>
            ) : (
              <strong>{n.name}</strong>
            )}
            {n.is_demo && <Badge>演示资源</Badge>}
            {n.description && <p className="fine">{n.description}</p>}
            <small className="muted">来源：{n.source.locator}</small>
            {tree(n.id)}
          </li>
        ))}
    </ul>
  );
  if (!course && !courses.error && !courses.isLoading) return null;
  return (
    <Panel title="已发布课程结构">
      {courses.error && <ErrorBox error={courses.error} />}
      <label>
        课程
        <select
          aria-label="查看课程结构"
          value={course}
          onChange={(e) => setSelected(e.target.value)}
        >
          {courses.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </label>
      {structure.isLoading && <Loading />}
      {structure.error && <ErrorBox error={structure.error} />}
      {downloadError && <ErrorBox error={downloadError} />}
      {data && (
        <>
          <p className="fine">{data.message}</p>
          {data.status === "published" && (
            <details open>
              <summary>
                课程第 {data.number} 版 ·{" "}
                {data.nodes.filter((n) => n.kind === "KnowledgePoint").length}{" "}
                个知识点
              </summary>
              {tree(data.course_id)}
              <h3>可用课程资源</h3>
              {!data.resources.length && (
                <p className="muted">
                  本版尚未关联可用练习或资料，请教师补充。
                </p>
              )}
              {data.resources.map((r) => (
                <div key={`${r.kind}:${r.target_id}`}>
                  {!r.available ? (
                    <p>{r.title} · 资源已撤回或不可用</p>
                  ) : r.kind === "card" ? (
                    <details>
                      <summary>{r.title}</summary>
                      <p>{r.content}</p>
                    </details>
                  ) : r.kind === "document" ? (
                    <button
                      className="text-link"
                      disabled={downloading}
                      onClick={async () => {
                        setDownloading(true);
                        setDownloadError(null);
                        try {
                          await downloadMaterial(r.target_id, r.title);
                        } catch (e) {
                          setDownloadError(
                            e instanceof Error ? e : new Error("下载失败"),
                          );
                        } finally {
                          setDownloading(false);
                        }
                      }}
                    >
                      {r.title} · 下载原资料
                    </button>
                  ) : (
                    <Link
                      className="resource-link"
                      to={
                        r.kind === "problem"
                          ? `/practice/${r.target_id}`
                          : `/projects/${r.target_id}`
                      }
                    >
                      {r.title} →
                    </Link>
                  )}
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </Panel>
  );
}
