import { useEffect, useMemo, useState } from "react";
import { buildVisualModel } from "../visualizationModel";
import {
  visualSpecIssues,
  type VisualizationSpec,
} from "../visualizationTypes";
import "./knowledgeVisualization.css";

const rawFields = (s: VisualizationSpec): Record<string, string> =>
  Object.fromEntries(
    Object.entries(s)
      .filter(([k]) => !["version", "template"].includes(k))
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v)]),
  );

/** Keep incomplete input as text; never silently clamp or apply an invalid model. */
export function VisualParameters({
  initial,
  onChange,
}: {
  initial: VisualizationSpec;
  onChange: (spec: VisualizationSpec | null) => void;
}) {
  const [raw, setRaw] = useState(() => rawFields(initial));
  const [invalid, setInvalid] = useState(false);
  const update = (name: string, value: string) => {
    const next = { ...raw, [name]: value };
    setRaw(next);
    const candidate: Record<string, unknown> = {
      version: initial.version,
      template: initial.template,
    };
    for (const [key, text] of Object.entries(next)) {
      candidate[key] =
        key === "condition"
          ? text
          : key === "values"
            ? text
                .split(/[,，\s]+/)
                .filter(Boolean)
                .map((v) => (/^-?\d+$/.test(v) ? Number(v) : NaN))
            : /^-?\d+$/.test(text)
              ? Number(text)
              : NaN;
    }
    const valid = !visualSpecIssues(candidate).length;
    setInvalid(!valid);
    onChange(valid ? (candidate as VisualizationSpec) : null);
  };
  const numberField = (
    name: string,
    label: string,
    min: number,
    max: number,
  ) => (
    <label>
      {label}
      <input
        type="number"
        value={raw[name]}
        min={min}
        max={max}
        step={1}
        onChange={(e) => update(name, e.target.value)}
      />
    </label>
  );
  return (
    <div className="kv-parameters">
      {initial.template === "loop" ? (
        <>
          {numberField("start", "起始值（−20～20）", -20, 20)}
          {numberField("end", "边界值（−20～20）", -20, 20)}
          {numberField("step", "递增步长（1～5）", 1, 5)}
          <label>
            循环条件
            <select
              value={raw.condition}
              onChange={(e) => update("condition", e.target.value)}
            >
              <option value="lt">i &lt; 边界值</option>
              <option value="le">i ≤ 边界值</option>
            </select>
          </label>
        </>
      ) : (
        <>
          <label className="kv-wide">
            数组元素（{initial.template === "pointer" ? "2～8" : "1～12"}{" "}
            个整数，每个 −99～99）
            <input
              value={raw.values}
              onChange={(e) => update("values", e.target.value)}
              placeholder="用逗号或空格分隔"
            />
          </label>
          {initial.template === "pointer" && (
            <>
              {numberField("initial_index", "初始指向下标", 0, 7)}
              {numberField("write_value", "通过 *p 写入的值", -99, 99)}
              {numberField("move_to", "随后改指向下标", 0, 7)}
            </>
          )}
        </>
      )}
      {invalid && (
        <p className="kv-wide notice" role="alert">
          请按标注范围填写整数；指针下标必须小于数组长度。补全后才能预览或应用。
        </p>
      )}
    </div>
  );
}

export default function KnowledgeVisualization({
  spec,
  title,
  allowExperiment = true,
}: {
  spec: VisualizationSpec;
  title: string;
  allowExperiment?: boolean;
}) {
  if (visualSpecIssues(spec).length)
    return <p role="alert">此教学示意参数无效，请联系教师重新配置。</p>;
  return (
    <VisualizationSession
      key={JSON.stringify(spec)}
      spec={spec}
      title={title}
      allowExperiment={allowExperiment}
    />
  );
}

function VisualizationSession({
  spec,
  title,
  allowExperiment,
}: {
  spec: VisualizationSpec;
  title: string;
  allowExperiment: boolean;
}) {
  const [applied, setApplied] = useState(spec);
  const [candidate, setCandidate] = useState<VisualizationSpec | null>(spec);
  const [generation, setGeneration] = useState(0);
  return (
    <section className="knowledge-visualization" aria-label={title}>
      <header className="kv-header">
        <div>
          <span className="kv-badge">教学示意</span>
          <h4>{title}</h4>
        </div>
        <span className="fine">C 语言 · 可逐步观察</span>
      </header>
      <p className="kv-disclaimer">
        按模板规则演示所示代码片段，未执行或编译 C
        程序。真实运行与验证请进入编程练习。
      </p>
      <VisualPlayer
        key={`${JSON.stringify(applied)}:${generation}`}
        spec={applied}
      />
      {allowExperiment && (
        <details className="kv-experiment">
          <summary>试一试：修改演示输入</summary>
          <p className="fine">
            只影响本次演示，不修改课程内容或学习记录。点击应用后从头演示。
          </p>
          <VisualParameters initial={spec} onChange={setCandidate} />
          <button
            type="button"
            className="secondary"
            disabled={!candidate}
            onClick={() => {
              if (candidate) {
                setApplied(candidate);
                setGeneration((v) => v + 1);
              }
            }}
          >
            应用输入并重置
          </button>
        </details>
      )}
    </section>
  );
}

function VisualPlayer({ spec }: { spec: VisualizationSpec }) {
  const { code, frames } = useMemo(() => buildVisualModel(spec), [spec]);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1200);
  const last = frames.length - 1;
  const frame = frames[step];
  useEffect(() => {
    if (!playing || step === last) return;
    const timer = window.setTimeout(
      () => setStep((s) => Math.min(s + 1, last)),
      speed,
    );
    return () => window.clearTimeout(timer);
  }, [playing, step, last, speed]);
  // Browser tab changes must not advance an unseen explanation.
  useEffect(() => {
    const pause = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener("visibilitychange", pause);
    return () => document.removeEventListener("visibilitychange", pause);
  }, []);
  const seek = (s: number) => {
    setPlaying(false);
    setStep(s);
  };
  return (
    <>
      <div className="kv-stage">
        <div className="kv-code">
          <h5>配套代码片段</h5>
          <ol>
            {code.map((line, i) => (
              <li
                key={i}
                className={frame.line === i ? "kv-current" : ""}
                aria-current={frame.line === i ? "step" : undefined}
              >
                <code>{line || " "}</code>
              </li>
            ))}
          </ol>
        </div>
        <div className="kv-scene">
          <h5>{spec.template === "loop" ? "变量变化" : "数组与内存关系"}</h5>
          {spec.template === "loop" && (
            <div className="kv-flow" aria-label="循环流程">
              {[
                { line: 2, label: "判断条件" },
                { line: 3, label: "累加 total" },
                { line: 4, label: "递增 i" },
              ].map((node, i) => (
                <span
                  key={node.line}
                  className={frame.line === node.line ? "kv-flow-current" : ""}
                >
                  {i > 0 && <span aria-hidden="true"> → </span>}
                  {node.label}
                </span>
              ))}
              <small>
                {step === last
                  ? "条件为假 → 结束"
                  : "条件为真 → 执行循环体 → 回到判断"}
              </small>
            </div>
          )}
          {frame.pointer !== undefined && (
            <p className="kv-pointer">
              指针 p → <code>&amp;a[{frame.pointer}]</code>{" "}
              <span className="fine">（符号地址）</span>
            </p>
          )}
          {frame.values && (
            <div className="kv-array" aria-label="数组 a">
              {frame.values.map((value, i) => (
                <div
                  key={i}
                  className={`kv-cell${frame.active === i || frame.pointer === i ? " kv-selected" : ""}${frame.changed === i ? " kv-changed" : ""}`}
                >
                  <span>a[{i}]</span>
                  <strong>{value}</strong>
                  <small>
                    {frame.changed === i
                      ? "本步写入"
                      : frame.pointer === i
                        ? "↑ p 指向"
                        : frame.active === i
                          ? "当前下标"
                          : `&a[${i}]`}
                  </small>
                </div>
              ))}
            </div>
          )}
          {!!Object.keys(frame.variables).length ? (
            <table className="kv-variables">
              <caption>当前变量</caption>
              <thead>
                <tr>
                  <th scope="col">变量</th>
                  <th scope="col">值</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(frame.variables).map(([name, value]) => (
                  <tr key={name}>
                    <th scope="row">
                      <code>{name}</code>
                    </th>
                    <td>
                      <code>{value}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="fine">点击“下一步”，观察初始化与后续变化。</p>
          )}
        </div>
      </div>
      <p
        className="kv-narration"
        role="status"
        aria-live={playing && step < last ? "off" : "polite"}
      >
        {frame.message}
      </p>
      <div className="kv-controls" role="group" aria-label="演示播放控制">
        <button
          type="button"
          className="secondary"
          disabled={!step}
          onClick={() => seek(step - 1)}
        >
          上一步
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            if (step === last) {
              setStep(0);
              setPlaying(true);
            } else setPlaying((v) => !v);
          }}
        >
          {playing && step < last
            ? "暂停"
            : step === last
              ? "重新播放"
              : "播放"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={step === last}
          onClick={() => seek(step + 1)}
        >
          下一步
        </button>
        <button type="button" className="text-link" onClick={() => seek(0)}>
          重置
        </button>
        <span className="fine">
          {step + 1} / {frames.length} 步
        </span>
        <label>
          播放速度
          <select
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            <option value={2000}>慢速</option>
            <option value={1200}>标准</option>
            <option value={600}>快速</option>
          </select>
        </label>
      </div>
    </>
  );
}
