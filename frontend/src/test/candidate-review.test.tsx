/** test_mock API; resolution/merge semantics are exercised by backend test_course_extraction.py. */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { post } from "../api";
import CandidateReview from "../pages/teacher/CandidateReview";
import type { CourseEdition } from "../curriculumTypes";

vi.mock("../api", () => ({ post: vi.fn() }));

const quote = {
  kind: "document" as const,
  reference_id: "doc",
  revision: "hash-1",
  locator: "第 1 页",
  quote: "变量声明用于定义变量。",
  chunk_id: "chunk-1",
  char_start: 0,
  char_end: 4,
};
const edition: CourseEdition = {
  id: "edition-1",
  course_id: "c",
  number: 1,
  revision: 0,
  status: "draft",
  origin: "extraction_candidate",
  current: false,
  reviews: [],
  curriculum: {
    version: "course-ontology.v1",
    nodes: [
      {
        id: "old-kp",
        kind: "KnowledgePoint",
        parent_id: "chapter",
        name: "变量声明",
        description: "既有节点说明",
        position: 0,
        knowledge_type: "概念",
        is_demo: false,
        source: { kind: "manual", locator: "教师核对" },
      },
    ],
    relations: [],
    resources: [],
    extraction: {
      version: "course-extraction.v1",
      document_id: "doc",
      document_revision: "hash-1",
      event_key: "a".repeat(64),
      model: "test_mock-model",
      intent: "concepts",
      chunk_ids: ["chunk-1"],
      nodes: [
        { node_id: "n1", name: "变量声明", kind: "KnowledgePoint", source: quote, confidence: 0.9, matches: ["old-kp"], resolution: "pending", target_id: null },
        { node_id: "n2", name: "输入函数", kind: "KnowledgePoint", source: quote, confidence: 0.5, matches: [], resolution: "pending", target_id: null },
      ],
      relations: [
        { id: "relation-0", source: "n1", target: "n2", kind: "PREREQUISITE_OF", reason: "模型推测变量先于输入", provenance: quote, confidence: 0.6, resolution: "pending" },
      ],
      warnings: ["置信度不是审核结论；同名项须人工决定合并或保留。"],
    },
  },
};

function mount(row: CourseEdition) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <CandidateReview edition={row} onResolved={vi.fn()} />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.mocked(post).mockReset());

it("separates verbatim quotes from model explanations and submits the whole batch once", async () => {
  mount(edition);
  expect(screen.getAllByText(/原文逐字引文（已通过抽取校验/)).toHaveLength(3);
  expect(
    screen.getAllByText(/原文定位已通过抽取校验，待教师核对/),
  ).toHaveLength(3);
  expect(
    screen.getByText(/模型说明（未经逐字校验，需人工核实）：模型推测变量先于输入/),
  ).toBeInTheDocument();
  expect(screen.getByText(/同名候选仅为合并建议/)).toBeInTheDocument();
  expect(screen.getAllByText(/名称已校验出现在引文中/)).toHaveLength(2);

  const save = screen.getByRole("button", { name: "保存候选处理，继续课程编排" });
  expect(save).toBeDisabled();
  expect(screen.getByText(/还有 3 项未处理/)).toBeInTheDocument();
  await userEvent.selectOptions(screen.getByLabelText("处理节点 变量声明"), "keep");
  await userEvent.selectOptions(screen.getByLabelText("处理节点 输入函数"), "merge:old-kp");
  await userEvent.selectOptions(screen.getByLabelText("处理关系 relation-0"), "drop");
  vi.mocked(post).mockResolvedValueOnce(edition as never);
  await userEvent.click(save);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/teacher/course-editions/edition-1/resolve-candidates", {
      revision: 0,
      nodes: [
        { node_id: "n1", action: "keep", target_id: null },
        { node_id: "n2", action: "merge", target_id: "old-kp" },
      ],
      relations: [{ relation_id: "relation-0", action: "drop" }],
    }),
  );
});

it("keeps selections and asks for manual verification after a network timeout", async () => {
  vi.mocked(post).mockRejectedValueOnce(
    Object.assign(new Error("无法连接服务，请检查后端是否已启动。"), { status: 0 }),
  );
  mount(edition);
  await userEvent.selectOptions(screen.getByLabelText("处理节点 变量声明"), "keep");
  await userEvent.selectOptions(screen.getByLabelText("处理节点 输入函数"), "drop");
  await userEvent.selectOptions(screen.getByLabelText("处理关系 relation-0"), "keep");
  await userEvent.click(screen.getByRole("button", { name: "保存候选处理，继续课程编排" }));
  expect(await screen.findByText(/结果待确认/)).toBeVisible();
  expect(screen.getByText(/本页全部选择已保留/)).toBeInTheDocument();
  expect((screen.getByLabelText("处理节点 变量声明") as HTMLSelectElement).value).toBe("keep");
  expect(post).toHaveBeenCalledTimes(1);
});

it("keeps input on revision conflicts without resubmitting with a new revision", async () => {
  vi.mocked(post)
    .mockRejectedValueOnce(Object.assign(new Error("课程基线已变化"), { status: 409 }))
    .mockRejectedValueOnce(Object.assign(new Error("课程基线已变化"), { status: 409 }));
  mount(edition);
  await userEvent.selectOptions(screen.getByLabelText("处理节点 变量声明"), "keep");
  await userEvent.selectOptions(screen.getByLabelText("处理节点 输入函数"), "drop");
  await userEvent.selectOptions(screen.getByLabelText("处理关系 relation-0"), "drop");
  const save = screen.getByRole("button", { name: "保存候选处理，继续课程编排" });
  await userEvent.click(save);
  expect(await screen.findByText(/草稿已被修改或课程基线变化/)).toBeVisible();
  expect(screen.getByText(/不会自动套用新修订号重发/)).toBeInTheDocument();
  await userEvent.click(save);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(
    vi.mocked(post).mock.calls.every(([, payload]) => (payload as { revision: number }).revision === 0),
  ).toBe(true);
  expect((screen.getByLabelText("处理节点 变量声明") as HTMLSelectElement).value).toBe("keep");
});

it("shows derived states for resolved candidates without claiming publication", () => {
  const resolved = structuredClone(edition);
  const trace = resolved.curriculum.extraction!;
  trace.nodes[0].resolution = "keep";
  trace.nodes[1].resolution = "merge";
  trace.relations[0].resolution = "drop";
  mount(resolved);
  expect(screen.getAllByText(/教师已保留\/合并；尚未正式审核发布，学生不可见/)).toHaveLength(2);
  expect(screen.getByText(/已舍弃候选：保留审阅痕迹，不进入正式图谱/)).toBeInTheDocument();
  expect(screen.queryByLabelText(/处理节点/)).not.toBeInTheDocument();
  expect(screen.getByText(/候选处理已保存；仍需原有送审、审核与发布流程/)).toBeInTheDocument();
});

it("does not present unresolved controls once the edition is published", () => {
  const published = structuredClone(edition);
  published.status = "published";
  const trace = published.curriculum.extraction!;
  trace.nodes[0].resolution = "keep";
  trace.nodes[1].resolution = "drop";
  trace.relations[0].resolution = "keep";
  mount(published);
  expect(screen.getAllByText(/所在版本已发布；此处处置仅作审阅依据/)).toHaveLength(3);
  expect(screen.queryByRole("button", { name: /保存候选处理/ })).not.toBeInTheDocument();
});
