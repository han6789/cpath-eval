// Versioned, bounded inputs only. No executable source or persisted playback state.
export type VisualizationSpec = { version: "c-visual.v1" } & (
  | {
      template: "loop";
      start: number;
      end: number;
      step: number;
      condition: "lt" | "le";
    }
  | { template: "array_sum"; values: number[] }
  | {
      template: "pointer";
      values: number[];
      initial_index: number;
      move_to: number;
      write_value: number;
    }
);

export const VISUAL_TEMPLATES = {
  loop: "循环与累加",
  array_sum: "数组遍历求和",
  pointer: "指针与数组",
};
export const defaultVisualSpec = (
  template: VisualizationSpec["template"],
): VisualizationSpec => {
  const version = "c-visual.v1";
  if (template === "loop")
    return { version, template, start: 1, end: 4, step: 1, condition: "le" };
  if (template === "array_sum")
    return { version, template, values: [3, 1, 4, 2] };
  return {
    version,
    template,
    values: [10, 20, 30],
    initial_index: 0,
    move_to: 1,
    write_value: 99,
  };
};

// Also used on cached/local drafts: invalid input must never enter the frame builder.
export function visualSpecIssues(value: unknown): string[] {
  const fail = ["演示参数无效，请重新配置知识可视化。"];
  if (!value || typeof value !== "object") return fail;
  const s = value as Record<string, unknown>;
  const integer = (v: unknown, min: number, max: number) =>
    typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
  if (s.version !== "c-visual.v1") return fail;
  const keys = ["version", "template"];
  if (s.template === "loop") {
    keys.push("start", "end", "step", "condition");
    if (
      !integer(s.start, -20, 20) ||
      !integer(s.end, -20, 20) ||
      !integer(s.step, 1, 5) ||
      typeof s.condition !== "string" || !["lt", "le"].includes(s.condition)
    )
      return fail;
  } else if (s.template === "array_sum" || s.template === "pointer") {
    keys.push("values");
    const pointer = s.template === "pointer";
    if (
      !Array.isArray(s.values) ||
      s.values.length < (pointer ? 2 : 1) ||
      s.values.length > (pointer ? 8 : 12) ||
      !s.values.every((v) => integer(v, -99, 99))
    )
      return fail;
    if (pointer) {
      keys.push("initial_index", "move_to", "write_value");
      if (
        !integer(s.initial_index, 0, s.values.length - 1) ||
        !integer(s.move_to, 0, s.values.length - 1) ||
        !integer(s.write_value, -99, 99)
      )
        return fail;
    }
  } else return fail;
  return Object.keys(s).some((k) => !keys.includes(k)) ||
    keys.some((k) => !(k in s))
    ? fail
    : [];
}
