import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post, put } from "../../api";
import { Badge, ErrorBox, Loading, Panel } from "../../components";
import type { Knowledge, Problem, Project } from "../../types";
import ProblemAuthoring from "./ProblemAuthoring";
type Case = {
  stdin: string;
  expected_output: string;
  hidden: boolean;
  weight: number;
  knowledge_ids: string[];
};
type Draft = {
  title: string;
  description: string;
  difficulty: number;
  knowledge_ids: string[];
  input_description: string;
  output_description: string;
  starter_code: string;
  tests: Case[];
  cognitive_load: number;
  skills: string[];
  problem_ids: string[];
  rubric: Record<string, number>;
  recommendation_conditions: Record<string, unknown>;
};
type SaveRequest = {
  id: string;
  draftSelection: string | null;
  version: number;
  draft: Draft;
};
const blank = (): Draft => ({
  title: "",
  description: "",
  difficulty: 1,
  knowledge_ids: [],
  input_description: "",
  output_description: "",
  starter_code: "#include <stdio.h>\nint main(void) { return 0; }\n",
  tests: [
    {
      stdin: "",
      expected_output: "",
      hidden: false,
      weight: 1,
      knowledge_ids: [],
    },
    {
      stdin: "",
      expected_output: "",
      hidden: true,
      weight: 1,
      knowledge_ids: [],
    },
    {
      stdin: "",
      expected_output: "",
      hidden: true,
      weight: 1,
      knowledge_ids: [],
    },
  ],
  cognitive_load: 3,
  skills: ["边界测试"],
  problem_ids: [],
  rubric: { 功能正确性: 60, 边界情况: 20, 结构与资源管理: 20 },
  recommendation_conditions: { min_readiness: 0.6 },
});
export default function ResourceManager({
  kind,
  initialCourseId,
  onCourseChange,
}: {
  kind: "problems" | "projects";
  initialCourseId?: string;
  onCourseChange?: (id: string) => void;
}) {
  if (kind === "problems") return <ProblemAuthoring initialCourseId={initialCourseId} onCourseChange={onCourseChange} />;
  return <LegacyResourceManager kind={kind} />;
}

function LegacyResourceManager({ kind }: { kind: "problems" | "projects" }) {
  const client = useQueryClient(),
    [selected, setSelected] = useState(""),
    [draft, setDraft] = useState<Draft>(blank),
    [draftSelection, setDraftSelection] = useState<string | null>(""),
    [notice, setNotice] = useState("");
  const selectionVersion = useRef(0);
  const list = useQuery({
    queryKey: [kind],
    queryFn: () => api<(Problem | Project)[]>(`/${kind}`),
  });
  const knowledge = useQuery({
    queryKey: ["knowledge"],
    queryFn: () => api<Knowledge[]>("/knowledge"),
  });
  const problemList = useQuery({
    queryKey: ["problems"],
    queryFn: () => api<Problem[]>("/problems"),
  });
  const load = useMutation({
    mutationFn: async ({ id, version }: { id: string; version: number }) => {
      if (kind === "problems")
        return {
          id,
          version,
          resource: await api<Partial<Draft>>(`/teacher/problems/${id}`),
        };
      return {
        id,
        version,
        resource: await api<Partial<Draft>>(`/projects/${id}`),
      };
    },
    onSuccess: ({ id, version, resource }) => {
      if (version !== selectionVersion.current) return;
      setDraft({ ...blank(), ...resource });
      setDraftSelection(id);
      setNotice("");
    },
  });
  const save = useMutation({
    mutationFn: ({ id, draftSelection, draft }: SaveRequest) => {
      if (id && draftSelection !== id)
        throw new Error("资源详情尚未加载，请稍后重试。");
      const body =
        kind === "problems"
          ? {
              title: draft.title,
              description: draft.description,
              difficulty: draft.difficulty,
              knowledge_ids: draft.knowledge_ids,
              input_description: draft.input_description,
              output_description: draft.output_description,
              starter_code: draft.starter_code,
              tests: draft.tests,
            }
          : {
              title: draft.title,
              description: draft.description,
              difficulty: draft.difficulty,
              knowledge_ids: draft.knowledge_ids,
              cognitive_load: draft.cognitive_load,
              skills: draft.skills,
              problem_ids: draft.problem_ids,
              rubric: draft.rubric,
              recommendation_conditions: draft.recommendation_conditions,
            };
      return id
        ? put(`/teacher/${kind}/${id}`, body)
        : post(`/teacher/${kind}`, body);
    },
    onSuccess: (_result, request) => {
      client.invalidateQueries({ queryKey: [kind] });
      client.invalidateQueries({ queryKey: ["graph"] });
      if (request.version !== selectionVersion.current) return;
      setNotice("保存成功。Neo4j 模式请在图谱管理中同步投影。");
    },
  });
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  return (
    <div className="management-layout">
      <Panel title={kind === "problems" ? "题目资源" : "实践项目"}>
        <button
          className="secondary"
          onClick={() => {
            selectionVersion.current += 1;
            setSelected("");
            setDraftSelection("");
            setDraft(blank());
            setNotice("");
            load.reset();
            save.reset();
          }}
        >
          ＋ 新建{kind === "problems" ? "题目" : "项目"}
        </button>
        {list.isLoading ? (
          <Loading />
        ) : list.error ? (
          <ErrorBox error={list.error} />
        ) : (
          <div className="resource-list">
            {list.data?.map((p) => (
              <button
                className={selected === p.id ? "active" : ""}
                key={p.id}
                onClick={() => {
                  const version = ++selectionVersion.current;
                  setSelected(p.id);
                  setDraftSelection(null);
                  setDraft(blank());
                  load.mutate({ id: p.id, version });
                  save.reset();
                }}
              >
                {p.title}
                <Badge>{p.difficulty}/5</Badge>
              </button>
            ))}
          </div>
        )}
      </Panel>
      <Panel
        title={`${selected ? "编辑" : "新建"}${kind === "problems" ? "题目" : "项目"}`}
      >
        <form
          className="resource-form"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({
              id: selected,
              draftSelection,
              version: selectionVersion.current,
              draft,
            });
          }}
        >
          {selected && draftSelection !== selected ? (
            load.error ? (
              <ErrorBox error={load.error} />
            ) : (
              <Loading />
            )
          ) : (
            <>
              <label>
                名称
                <input
                  required
                  maxLength={200}
                  value={draft.title}
                  onChange={(e) => set("title", e.target.value)}
                />
              </label>
              <label>
                任务说明
                <textarea
                  required
                  value={draft.description}
                  onChange={(e) => set("description", e.target.value)}
                />
              </label>
              <div className="two-columns">
                <label>
                  难度
                  <select
                    value={draft.difficulty}
                    onChange={(e) => set("difficulty", Number(e.target.value))}
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option value={n} key={n}>
                        {n}/5
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  关联知识（多选）
                  <select
                    multiple
                    required
                    value={draft.knowledge_ids}
                    onChange={(e) =>
                      set(
                        "knowledge_ids",
                        Array.from(e.target.selectedOptions).map(
                          (o) => o.value,
                        ),
                      )
                    }
                  >
                    {knowledge.data?.map((k) => (
                      <option value={k.id} key={k.id}>
                        {k.chapter} · {k.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {kind === "problems" ? (
                <>
                  <label>
                    输入说明
                    <textarea
                      required
                      value={draft.input_description}
                      onChange={(e) => set("input_description", e.target.value)}
                    />
                  </label>
                  <label>
                    输出说明
                    <textarea
                      required
                      value={draft.output_description}
                      onChange={(e) =>
                        set("output_description", e.target.value)
                      }
                    />
                  </label>
                  <label>
                    初始代码
                    <textarea
                      className="code-input"
                      value={draft.starter_code}
                      onChange={(e) => set("starter_code", e.target.value)}
                    />
                  </label>
                  <h3>评测用例 · 教师私有</h3>
                  {draft.tests.map((t, i) => (
                    <fieldset key={i}>
                      <legend>用例 {i + 1}</legend>
                      <div className="two-columns">
                        <label>
                          输入
                          <textarea
                            value={t.stdin}
                            onChange={(e) =>
                              set(
                                "tests",
                                draft.tests.map((x, j) =>
                                  j === i ? { ...x, stdin: e.target.value } : x,
                                ),
                              )
                            }
                          />
                        </label>
                        <label>
                          期望输出
                          <textarea
                            value={t.expected_output}
                            onChange={(e) =>
                              set(
                                "tests",
                                draft.tests.map((x, j) =>
                                  j === i
                                    ? { ...x, expected_output: e.target.value }
                                    : x,
                                ),
                              )
                            }
                          />
                        </label>
                      </div>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={t.hidden}
                          onChange={(e) =>
                            set(
                              "tests",
                              draft.tests.map((x, j) =>
                                j === i
                                  ? { ...x, hidden: e.target.checked }
                                  : x,
                              ),
                            )
                          }
                        />
                        隐藏用例
                      </label>
                      {draft.tests.length > 3 && (
                        <button
                          type="button"
                          className="text-link"
                          onClick={() =>
                            set(
                              "tests",
                              draft.tests.filter((_, j) => j !== i),
                            )
                          }
                        >
                          移除此用例
                        </button>
                      )}
                    </fieldset>
                  ))}
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      set("tests", [
                        ...draft.tests,
                        {
                          stdin: "",
                          expected_output: "",
                          hidden: true,
                          weight: 1,
                          knowledge_ids: [],
                        },
                      ])
                    }
                  >
                    添加用例
                  </button>
                  <p className="fine">
                    已有提交的题目不允许修改，以保护历史证据；可以点新建复制成新版本。
                  </p>
                </>
              ) : (
                <>
                  <label>
                    认知负荷（1–10）
                    <input
                      type="number"
                      min="1"
                      max="10"
                      value={draft.cognitive_load}
                      onChange={(e) =>
                        set("cognitive_load", Number(e.target.value))
                      }
                    />
                  </label>
                  <label>
                    技能要求（逗号分隔）
                    <input
                      value={draft.skills.join(",")}
                      onChange={(e) =>
                        set(
                          "skills",
                          e.target.value.split(/[,，]/).filter(Boolean),
                        )
                      }
                    />
                  </label>
                  <label>
                    配套练习（多选）
                    <select
                      multiple
                      value={draft.problem_ids}
                      onChange={(e) =>
                        set(
                          "problem_ids",
                          Array.from(e.target.selectedOptions).map(
                            (o) => o.value,
                          ),
                        )
                      }
                    >
                      {problemList.data?.map((p) => (
                        <option value={p.id} key={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <h3>评分标准（总和100）</h3>
                  {Object.entries(draft.rubric).map(([key, value]) => (
                    <label key={key}>
                      {key}
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={value}
                        onChange={(e) =>
                          set("rubric", {
                            ...draft.rubric,
                            [key]: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                  ))}
                </>
              )}
              <button className="primary" disabled={save.isPending}>
                {save.isPending ? "保存中…" : "保存资源"}
              </button>
            </>
          )}
          {(save.error || knowledge.error) && (
            <ErrorBox error={save.error || knowledge.error} />
          )}
          {notice && <div className="notice">{notice}</div>}
        </form>
      </Panel>
    </div>
  );
}
