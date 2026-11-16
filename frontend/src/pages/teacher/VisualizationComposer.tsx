import { useEffect, useRef, useState } from "react";
import KnowledgeVisualization, {
  VisualParameters,
} from "../../components/KnowledgeVisualization";
import {
  defaultVisualSpec,
  VISUAL_TEMPLATES,
  type VisualizationSpec,
} from "../../visualizationTypes";

export default function VisualizationComposer({
  initial,
  fromCode = false,
  onConfirm,
  onCancel,
}: {
  initial?: { title: string; spec: VisualizationSpec };
  fromCode?: boolean;
  onConfirm: (value: { title: string; spec: VisualizationSpec }) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [template, setTemplate] = useState<VisualizationSpec["template"]>(
    initial?.spec.template || "loop",
  );
  const [title, setTitle] = useState(initial?.title || VISUAL_TEMPLATES.loop);
  const [baseline, setBaseline] = useState(
    initial?.spec || defaultVisualSpec("loop"),
  );
  const [spec, setSpec] = useState<VisualizationSpec | null>(baseline);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null,
      dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="kv-dialog"
      aria-labelledby="kv-composer-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <header className="kv-dialog-head">
        <div>
          <h2 id="kv-composer-title">
            {initial ? "编辑知识可视化" : "添加知识可视化"}
          </h2>
          <p className="fine">选择教学模板，配置输入并预览，再插入本节正文。</p>
        </div>
        <button type="button" className="secondary" onClick={onCancel}>
          取消
        </button>
      </header>
      {fromCode && (
        <p className="notice">
          将在此代码块之后插入独立的教学示意。请选取对应模板并核对参数；本功能不解析或执行原代码，演示使用右侧配套代码。
        </p>
      )}
      <div className="kv-dialog-grid">
        <div>
          <label>
            可视化模板
            <select
              value={template}
              onChange={(e) => {
                const t = e.target.value as VisualizationSpec["template"];
                const s = defaultVisualSpec(t);
                setTemplate(t);
                setTitle(VISUAL_TEMPLATES[t]);
                setBaseline(s);
                setSpec(s);
              }}
            >
              {Object.entries(VISUAL_TEMPLATES).map(([id, label]) => (
                <option value={id} key={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            演示标题
            <input
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <VisualParameters
            key={template}
            initial={baseline}
            onChange={setSpec}
          />
          <p className="fine">
            循环支持正步长与零次循环；指针模板演示写入、改指向和解引用。参数只用于这些固定教学模型。
          </p>
        </div>
        <div>
          {spec ? (
            <KnowledgeVisualization
              spec={spec}
              title={title.trim() || "教学示意预览"}
              allowExperiment={false}
            />
          ) : (
            <p className="notice">参数补全后显示预览。</p>
          )}
        </div>
      </div>
      <footer className="kv-dialog-foot">
        <p className="fine">
          确认后加入本地正文，沿用本节保存、审核与发布流程。
        </p>
        <button
          type="button"
          className="primary"
          disabled={!spec || !title.trim()}
          onClick={() => {
            if (spec) onConfirm({ title: title.trim(), spec });
          }}
        >
          {initial ? "确认修改" : "插入正文"}
        </button>
      </footer>
    </dialog>
  );
}
