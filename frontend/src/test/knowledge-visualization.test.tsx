/** test_mock: deterministic teaching models and local interactions, no C execution. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import KnowledgeVisualization from "../components/KnowledgeVisualization";
import LessonBlocks from "../pages/courses/LessonBlocks";
import { buildVisualModel } from "../visualizationModel";
import {
  defaultVisualSpec,
  visualSpecIssues,
  type VisualizationSpec,
} from "../visualizationTypes";
import { lessonBlockers, toWriteContent, type Lesson } from "../lessonTypes";

afterEach(() => vi.useRealTimers());

it.each([
  [1, 4, 1, "le"],
  [1, 4, 2, "lt"],
  [4, 1, 1, "le"],
  [0, 0, 1, "lt"],
  [-20, 20, 1, "le"],
  [-5, 5, 3, "le"],
] as const)(
  "loop model respects boundary and sum (%s, %s, %s, %s)",
  (start, end, step, condition) => {
    const spec: VisualizationSpec = {
      version: "c-visual.v1",
      template: "loop",
      start,
      end,
      step,
      condition,
    };
    const { frames } = buildVisualModel(spec);
    const included = Array.from(
      { length: 41 },
      (_, k) => start + k * step,
    ).filter((i) => (condition === "le" ? i <= end : i < end));
    expect(frames.at(-1)?.variables.total).toBe(
      included.reduce((a, b) => a + b, 0),
    );
    expect(frames.filter((f) => f.line === 3)).toHaveLength(included.length);
    expect(frames.at(-1)?.message).toContain("假，循环结束");
    expect(frames.length).toBeLessThan(130);
  },
);

it.each([[0], [3, -1, 4, 0], Array(12).fill(99), [-99, -99]])(
  "array model never reads past its boundary: %j",
  (...values: number[]) => {
    const { frames } = buildVisualModel({
      version: "c-visual.v1",
      template: "array_sum",
      values,
    });
    expect(frames.at(-1)?.variables).toEqual({
      sum: values.reduce((a, b) => a + b, 0),
      i: values.length,
    });
    expect(frames.at(-1)?.active).toBeUndefined();
    for (const f of frames)
      if (f.active !== undefined)
        expect(f.active >= 0 && f.active < values.length).toBe(true);
    expect(frames.filter((f) => f.line === 4)).toHaveLength(values.length);
  },
);

it.each([0, 1, 2])(
  "pointer writes through the old pointer before repointing to %s",
  (move_to) => {
    const input = [10, 20, 30];
    const spec: VisualizationSpec = {
      version: "c-visual.v1",
      template: "pointer",
      values: input,
      initial_index: 0,
      move_to,
      write_value: -7,
    };
    const { frames } = buildVisualModel(spec);
    const write = frames.find((f) => f.line === 2)!,
      move = frames.find((f) => f.line === 3)!;
    expect(input).toEqual([10, 20, 30]);
    expect(frames.find((f) => f.line === 1)?.values).toEqual(input);
    expect(write.values).toEqual([-7, 20, 30]);
    expect(write.pointer).toBe(0);
    expect(move.values).toEqual(write.values);
    expect(move.pointer).toBe(move_to);
    expect(frames.at(-1)?.variables.value).toBe(
      move_to === 0 ? -7 : input[move_to],
    );
  },
);

it("invalid or executable specs cannot reach the frame builder or draft save", () => {
  for (const spec of [
    { ...defaultVisualSpec("loop"), step: 0 },
    { ...defaultVisualSpec("loop"), frames: [] },
    { ...defaultVisualSpec("pointer"), move_to: 3 },
    { ...defaultVisualSpec("array_sum"), values: [true] },
    { version: "c-visual.v1", template: "html", html: "<script>" },
  ]) {
    expect(visualSpecIssues(spec)).not.toHaveLength(0);
    expect(() => buildVisualModel(spec as VisualizationSpec)).toThrow();
  }
  const caption = {
    text: "解释",
    origin: "inference" as const,
    citation_ids: [],
    note: "待核实",
  };
  const block = {
    id: "v",
    type: "visualization" as const,
    title: "循环",
    spec: defaultVisualSpec("loop"),
    caption,
  };
  expect(
    lessonBlockers(
      [
        {
          ...block,
          spec: { ...defaultVisualSpec("loop"), step: 0 } as VisualizationSpec,
        },
      ],
      [],
    ),
  ).not.toHaveLength(0);
  const lesson = {
    blocks: [block],
    knowledge_ids: [],
    relation_refs: [],
    citations: [],
    resource_links: [],
    title: "test_mock",
  } as unknown as Lesson;
  expect(toWriteContent(lesson).blocks).toEqual([block]);
});

it("playback pauses, seeks and resets; replacing the spec stops the previous timer", async () => {
  vi.useFakeTimers();
  const view = render(
    <KnowledgeVisualization title="循环" spec={defaultVisualSpec("loop")} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "播放" }));
  await act(() => vi.advanceTimersByTimeAsync(1200));
  expect(screen.getByRole("status")).toHaveTextContent("初始化累加器");
  fireEvent.click(screen.getByRole("button", { name: "暂停" }));
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(screen.getByRole("status")).toHaveTextContent("初始化累加器");
  fireEvent.click(screen.getByRole("button", { name: "下一步" }));
  expect(screen.getByRole("status")).toHaveTextContent("初始化循环变量");
  fireEvent.click(screen.getByRole("button", { name: "上一步" }));
  expect(screen.getByRole("status")).toHaveTextContent("初始化累加器");
  fireEvent.click(screen.getByRole("button", { name: "重置" }));
  expect(screen.getByRole("button", { name: "上一步" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "播放" }));
  view.rerender(
    <KnowledgeVisualization title="指针" spec={defaultVisualSpec("pointer")} />,
  );
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(screen.getByRole("status")).toHaveTextContent("区分修改指向的值");
  expect(
    screen.getByRole("button", { name: "播放" }),
  ).toBeEnabled();
});

it("student experiments are local, validate input and never mark the block read", () => {
  const mark = vi.fn(),
    tutor = vi.fn();
  const spec = defaultVisualSpec("array_sum");
  render(
    <LessonBlocks
      blocks={[
        {
          id: "v",
          type: "visualization",
          title: "数组求和",
          spec,
          caption: {
            text: "观察下标",
            origin: "teacher",
            citation_ids: [],
            note: "",
          },
        },
      ]}
      citations={[]}
      readBlockIds={new Set()}
      canMarkRead
      onMarkRead={mark}
      onAskTutor={tutor}
      tutorBusyId={null}
    />,
  );
  fireEvent.click(screen.getByText("试一试：修改演示输入"));
  const input = screen.getByLabelText(/数组元素/);
  fireEvent.change(input, { target: { value: "100" } });
  expect(screen.getByRole("button", { name: "应用输入并重置" })).toBeDisabled();
  fireEvent.change(input, { target: { value: "-1, 2" } });
  fireEvent.click(screen.getByRole("button", { name: "应用输入并重置" }));
  for (let i = 0; i < 10; i++)
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
  const table = screen.getByRole("table");
  expect(within(table).getByRole("row", { name: "sum 1" })).toBeInTheDocument();
  expect(spec).toEqual(defaultVisualSpec("array_sum"));
  expect(mark).not.toHaveBeenCalled();
  expect(tutor).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "确认已阅读 知识可视化" }),
  );
  expect(mark).toHaveBeenCalledWith("v");
});
