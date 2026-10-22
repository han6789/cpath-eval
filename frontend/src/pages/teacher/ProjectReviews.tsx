import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../../api";
import { Empty, ErrorBox, Loading, Panel } from "../../components";
import type { Project } from "../../types";
import type { Work } from "../Projects";
export default function ProjectReviews() {
  const client = useQueryClient(),
    [selected, setSelected] = useState<Work | null>(null),
    [scores, setScores] = useState<Record<string, number>>({}),
    [review, setReview] = useState("");
  const works = useQuery({
    queryKey: ["teacher-works"],
    queryFn: () => api<Work[]>("/teacher/project-works"),
  });
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<Project[]>("/projects"),
  });
  const save = useMutation({
    mutationFn: () =>
      post(`/teacher/project-works/${selected!.id}/review`, { scores, review }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["teacher-works"] });
      client.invalidateQueries({ queryKey: ["teacher-overview"] });
      setSelected(null);
      setReview("");
    },
  });
  if (works.isLoading) return <Loading />;
  if (works.error) return <ErrorBox error={works.error} />;
  return (
    <div className="management-layout">
      <Panel title="班级作品">
        {works.data?.length ? (
          <div className="resource-list">
            {works.data.map((w) => (
              <button
                key={w.id}
                onClick={() => {
                  setSelected(w);
                  setScores(
                    Object.fromEntries(
                      Object.keys(w.rubric_snapshot).map((k) => [k, 0]),
                    ),
                  );
                  setReview("");
                  save.reset();
                }}
              >
                <span>
                  {projects.data?.find((p) => p.id === w.project_id)?.title ||
                    w.project_id}
                  <small>
                    学生 {w.user_id} ·{" "}
                    {w.status === "reviewed" ? `${w.score}分` : "待审核"}
                  </small>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <Empty>暂无所属班级作品。</Empty>
        )}
      </Panel>
      <Panel title="按标准审核">
        {selected ? (
          <>
            <p>
              学生 {selected.user_id} · 提交于{" "}
              {new Date(selected.created_at).toLocaleString("zh-CN")}
            </p>
            <pre className="artifact-preview">{selected.artifact}</pre>
            {selected.status === "reviewed" ? (
              <>
                <p>教师得分：{selected.score}</p>
                <p>{selected.review}</p>
              </>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  save.mutate();
                }}
              >
                {Object.entries(selected.rubric_snapshot).map(([k, max]) => (
                  <label key={k}>
                    {k}（满分{max}）
                    <input
                      type="number"
                      min="0"
                      max={max}
                      step="0.5"
                      required
                      value={scores[k] ?? 0}
                      onChange={(e) =>
                        setScores({ ...scores, [k]: Number(e.target.value) })
                      }
                    />
                  </label>
                ))}
                <label>
                  审核依据与改进意见
                  <textarea
                    required
                    minLength={5}
                    value={review}
                    onChange={(e) => setReview(e.target.value)}
                  />
                </label>
                <button className="primary" disabled={save.isPending}>
                  提交审核（{Object.values(scores).reduce((a, b) => a + b, 0)}
                  分）
                </button>
                <p className="fine">
                  审核将更新相关知识的证据和学习路径。同一作品不可重复计分。
                </p>
              </form>
            )}
            {save.error && <ErrorBox error={save.error} />}
          </>
        ) : (
          <Empty>选择一份作品查看实现与提交时的评分标准。</Empty>
        )}
      </Panel>
    </div>
  );
}
