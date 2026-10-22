import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put } from "../../api";
import { ErrorBox, Panel } from "../../components";
import type { Knowledge } from "../../types";
export default function GraphManager() {
  const client = useQueryClient(),
    [id, setId] = useState(""),
    [name, setName] = useState(""),
    [chapter, setChapter] = useState(""),
    [description, setDescription] = useState(""),
    [type, setType] = useState("概念"),
    [source, setSource] = useState(""),
    [target, setTarget] = useState(""),
    [reason, setReason] = useState(""),
    [notice, setNotice] = useState("");
  const nodes = useQuery({
    queryKey: ["knowledge"],
    queryFn: () => api<Knowledge[]>("/knowledge"),
  });
  const edges = useQuery({
    queryKey: ["managed-edges"],
    queryFn: () =>
      api<
        {
          id: string;
          source: string;
          target: string;
          kind: string;
          description: string;
        }[]
      >("/teacher/graph/edges"),
  });
  const refresh = () => {
    client.invalidateQueries({ queryKey: ["knowledge"] });
    client.invalidateQueries({ queryKey: ["graph"] });
    client.invalidateQueries({ queryKey: ["managed-edges"] });
    setNotice("操作成功。Neo4j 模式下还需同步投影。");
  };
  const save = useMutation({
    mutationFn: () =>
      id
        ? put(`/teacher/knowledge/${id}`, {
            name,
            chapter,
            description,
            knowledge_type: type,
          })
        : post("/teacher/knowledge", {
            name,
            chapter,
            description,
            knowledge_type: type,
          }),
    onSuccess: refresh,
  });
  const add = useMutation({
    mutationFn: () =>
      post("/teacher/graph/edges", {
        source,
        target,
        kind: "PREREQUISITE_OF",
        description: reason,
      }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api(`/teacher/graph/edges/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  const sync = useMutation({
    mutationFn: () => post("/teacher/graph/sync"),
    onSuccess: () => setNotice("Neo4j 同步成功。"),
  });
  const names = new Map(nodes.data?.map((n) => [n.id, n.name]));
  return (
    <>
      <div className="two-columns">
        <Panel title="知识点管理">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <label>
              选择编辑对象
              <select
                value={id}
                onChange={(e) => {
                  setId(e.target.value);
                  const n = nodes.data?.find((n) => n.id === e.target.value);
                  setName(n?.name || "");
                  setChapter(n?.chapter || "");
                  setDescription(n?.description || "");
                  setType(n?.knowledge_type || "概念");
                }}
              >
                <option value="">新建知识点</option>
                {nodes.data?.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.chapter} · {n.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              名称
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              章节
              <input
                required
                value={chapter}
                onChange={(e) => setChapter(e.target.value)}
              />
            </label>
            <label>
              知识类型
              <select value={type} onChange={(e) => setType(e.target.value)}>
                <option>概念</option>
                <option>操作</option>
                <option>策略</option>
              </select>
            </label>
            <label>
              解释与学习目标
              <textarea
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <button className="primary" disabled={save.isPending}>
              保存知识点
            </button>
          </form>
        </Panel>
        <Panel title="先修关系管理">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <label>
              前置知识
              <select
                required
                value={source}
                onChange={(e) => setSource(e.target.value)}
              >
                <option value="">请选择</option>
                {nodes.data?.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              后续知识
              <select
                required
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              >
                <option value="">请选择</option>
                {nodes.data?.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              教学依赖理由
              <textarea
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <p className="fine">系统会检查关系端点和先修环路，拒绝无效关系。</p>
            <button className="primary" disabled={add.isPending}>
              添加先修关系
            </button>
          </form>
          <hr />
          <button
            className="secondary"
            disabled={sync.isPending}
            onClick={() => sync.mutate()}
          >
            {sync.isPending ? "正在同步…" : "同步到 Neo4j"}
          </button>
        </Panel>
      </div>
      {(save.error ||
        add.error ||
        sync.error ||
        remove.error ||
        nodes.error ||
        edges.error) && (
        <ErrorBox
          error={
            save.error ||
            add.error ||
            sync.error ||
            remove.error ||
            nodes.error ||
            edges.error
          }
        />
      )}
      {notice && <div className="notice">{notice}</div>}
      <Panel title="已配置的先修关系">
        <div className="table-scroll bounded-table">
          <table>
            <thead>
              <tr>
                <th>前置知识</th>
                <th>后续知识</th>
                <th>依据</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {edges.data
                ?.filter((e) => e.kind === "PREREQUISITE_OF")
                .map((e) => (
                  <tr key={e.id}>
                    <td>{names.get(e.source) || e.source}</td>
                    <td>{names.get(e.target) || e.target}</td>
                    <td>{e.description}</td>
                    <td>
                      <button
                        className="text-link"
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(e.id)}
                      >
                        移除关系
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
