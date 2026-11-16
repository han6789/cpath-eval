import { visualSpecIssues, type VisualizationSpec } from "./visualizationTypes";

export type VisualFrame = {
  line: number | null; // zero based; null means no code statement has been reached yet
  message: string;
  variables: Record<string, number | string>;
  values?: number[];
  active?: number;
  pointer?: number;
  changed?: number;
};
export type VisualModel = { code: string[]; frames: VisualFrame[] };

/** Deterministic teaching rules, not an interpreter or a C execution receipt. */
export function buildVisualModel(spec: VisualizationSpec): VisualModel {
  if (visualSpecIssues(spec).length)
    throw new Error("Invalid visualization spec");
  const frames: VisualFrame[] = [];
  if (spec.template === "loop") {
    const op = spec.condition === "lt" ? "<" : "<=";
    const code = [
      "int total = 0;",
      `int i = ${spec.start};`,
      `while (i ${op} ${spec.end}) {`,
      "    total += i;",
      `    i += ${spec.step};`,
      "}",
    ];
    frames.push({
      line: null,
      message: "先观察循环边界与步长，再逐步查看变量变化。",
      variables: {},
    });
    let total = 0,
      i = spec.start;
    frames.push({
      line: 0,
      message: "初始化累加器 total。",
      variables: { total },
    });
    frames.push({
      line: 1,
      message: "初始化循环变量 i。",
      variables: { total, i },
    });
    while (true) {
      const pass = spec.condition === "lt" ? i < spec.end : i <= spec.end;
      frames.push({
        line: 2,
        message: `${i} ${op} ${spec.end} 为${pass ? "真，进入循环体" : "假，循环结束"}。`,
        variables: { total, i },
      });
      if (!pass) break;
      const before = total;
      total += i;
      frames.push({
        line: 3,
        message: `total = ${before} + (${i}) = ${total}。`,
        variables: { total, i },
      });
      i += spec.step;
      frames.push({
        line: 4,
        message: `i 增加 ${spec.step}，回到条件判断。`,
        variables: { total, i },
      });
    }
    return { code, frames };
  }
  if (spec.template === "array_sum") {
    const values = [...spec.values];
    const n = values.length;
    const code = [
      `int a[${n}] = {${values.join(", ")}};`,
      "int sum = 0;",
      "int i = 0;",
      `while (i < ${n}) {`,
      "    sum += a[i];",
      "    i += 1;",
      "}",
    ];
    frames.push({
      line: null,
      message: "数组下标从 0 开始；逐格读取并累加。",
      variables: {},
    });
    frames.push({
      line: 0,
      message: `创建 ${n} 个元素的数组 a。`,
      values,
      variables: {},
    });
    let sum = 0,
      i = 0;
    frames.push({
      line: 1,
      message: "初始化 sum = 0。",
      values,
      variables: { sum },
    });
    frames.push({
      line: 2,
      message: "从下标 0 开始遍历。",
      values,
      active: i,
      variables: { sum, i },
    });
    while (true) {
      const pass = i < n;
      frames.push({
        line: 3,
        message: `${i} < ${n} 为${pass ? "真，可以读取当前元素" : "假，结束遍历；不再访问 a[i]"}。`,
        values,
        active: pass ? i : undefined,
        variables: { sum, i },
      });
      if (!pass) break;
      const before = sum;
      sum += values[i];
      frames.push({
        line: 4,
        message: `读取 a[${i}] = ${values[i]}；sum = ${before} + (${values[i]}) = ${sum}。`,
        values,
        active: i,
        variables: { sum, i },
      });
      i++;
      frames.push({
        line: 5,
        message: "下标增加 1，再检查是否仍在数组范围内。",
        values,
        variables: { sum, i },
      });
    }
    return { code, frames };
  }
  const { initial_index: from, move_to: to, write_value: write } = spec;
  const original = [...spec.values],
    updated = [...original];
  updated[from] = write;
  const address = (i: number) => `&a[${i}]`;
  return {
    code: [
      `int a[${original.length}] = {${original.join(", ")}};`,
      `int *p = &a[${from}];`,
      `*p = ${write};`,
      `p = &a[${to}];`,
      "int value = *p;",
    ],
    frames: [
      {
        line: null,
        message:
          "区分修改指向的值（*p）与修改指针本身（p）。地址使用符号表示。",
        variables: {},
      },
      {
        line: 0,
        message: "创建数组 a，每格代表一个 int 元素。",
        values: original,
        variables: {},
      },
      {
        line: 1,
        message: `p 保存 ${address(from)}，指向 a[${from}]。`,
        values: original,
        pointer: from,
        variables: { p: address(from), "*p": original[from] },
      },
      {
        line: 2,
        message: `通过 *p 写入 ${write}：a[${from}] 改变，p 的指向不变。`,
        values: updated,
        pointer: from,
        changed: from,
        variables: { p: address(from), "*p": updated[from] },
      },
      {
        line: 3,
        message: `p 改为保存 ${address(to)}：数组值不变，指针现在指向 a[${to}]。`,
        values: updated,
        pointer: to,
        variables: { p: address(to), "*p": updated[to] },
      },
      {
        line: 4,
        message: `解引用读取当前指向元素，value = ${updated[to]}。`,
        values: updated,
        pointer: to,
        variables: { p: address(to), "*p": updated[to], value: updated[to] },
      },
    ],
  };
}
