/** test_mock: resource options and safe previews; no live Judge0, indexing, or resource publication. */
import type { ComponentProps } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import type { CourseEdition, CurriculumNode } from "../curriculumTypes";
import type {
  LessonResourceOption,
  LessonResourcePage,
  LessonResourcePreview,
  LessonResourceScope,
} from "../lessonResourceTypes";
import LessonResourcePicker from "../pages/teacher/LessonResourcePicker";

vi.mock("../api", async (original) => ({
  ...(await original<object>()),
  api: vi.fn(),
}));
const node = (
  id: string,
  kind: CurriculumNode["kind"],
  parent: string | null,
): CurriculumNode => ({
  id,
  kind,
  parent_id: parent,
  name: id === "s1" ? "变量与输入" : id,
  position: 0,
  description: "",
  knowledge_type: "概念",
  is_demo: true,
  source: { kind: "manual", locator: "test_mock" },
});
const section = node("s1", "Section", "chapter");
const edition: CourseEdition = {
  id: "e1",
  course_id: "c1",
  number: 2,
  revision: 7,
  status: "draft",
  current: false,
  origin: "teacher",
  reviews: [],
  curriculum: {
    version: "course-ontology.v1",
    nodes: [
      section,
      node("s2", "Section", "chapter"),
      node("k1", "KnowledgePoint", "s1"),
      node("k2", "KnowledgePoint", "s2"),
    ],
    relations: [],
    resources: [],
  },
};
const scope: LessonResourceScope = {
  course_id: "c1",
  edition_id: "e1",
  section_id: "s1",
  edition_revision: 7,
  knowledge_ids: ["k1"],
};
function item(over: Partial<LessonResourceOption> = {}): LessonResourceOption {
  return {
    kind: "problem",
    id: "p1",
    title: "test_mock 输入两个整数",
    knowledge_ids: ["k1"],
    revision: "test_mock-r1",
    is_demo: true,
    source_type: "test_mock_fixture",
    description_excerpt: "读取两个整数并输出结果。",
    binding_visibility: null,
    in_lesson: false,
    selectable: true,
    blocked_reasons: [],
    authoring_verification: "passed_at_publish",
    ...over,
  };
}
function page(
  items = [item()],
  over: Partial<LessonResourcePage> = {},
): LessonResourcePage {
  return {
    items,
    total: items.length,
    page: 1,
    page_size: 20,
    scope: structuredClone(scope),
    ...over,
  };
}
function detail(
  row = item(),
  over: Partial<LessonResourcePreview["item"]["preview"]> = {},
): LessonResourcePreview {
  return {
    scope: structuredClone(scope),
    item: {
      ...row,
      preview: {
        sections: [
          {
            label: "公开题面",
            text: "test_mock 公开题面\n  int a = 1;\n\treturn a;",
          },
        ],
        notices: ["test_mock 仅展示公开内容。"],
        truncated: false,
        ...over,
      },
    },
  };
}
type Props = ComponentProps<typeof LessonResourcePicker>;
function mount(
  over: Partial<Props> = {},
  cache?: { key: unknown[]; value: unknown },
) {
  let props: Props = {
    edition: structuredClone(edition),
    section,
    curriculum: structuredClone(edition.curriculum),
    knowledgeIds: ["k1"],
    selection: [],
    catalog: [
      {
        kind: "problem",
        id: "p1",
        title: "test_mock 输入两个整数",
        knowledge_ids: ["k1"],
      },
    ],
    onChange: vi.fn(),
    ...over,
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  if (cache) client.setQueryData(cache.key, cache.value);
  const draw = () => (
    <QueryClientProvider client={client}>
      <LessonResourcePicker {...props} />
    </QueryClientProvider>
  );
  const view = render(draw());
  return {
    ...view,
    client,
    onChange: props.onChange,
    rerenderProps: (next: Partial<Props>) => {
      props = { ...props, ...next };
      view.rerender(draw());
    },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.mocked(api).mockReset();
});

it("reads scoped real course options and explains draft-only student bindings", async () => {
  vi.mocked(api).mockResolvedValue(page());
  mount();
  expect(
    await screen.findByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).toBeEnabled();
  expect(api).toHaveBeenCalledExactlyOnceWith(
    "/teacher/course-editions/e1/sections/s1/resource-options?expected_revision=7&knowledge_ids=k1&page=1&page_size=20",
    { signal: expect.any(AbortSignal) },
  );
  expect(screen.getByText(/新增关联会随正文保存/)).toHaveTextContent(
    "仍须明确发布课程版本",
  );
  expect(
    screen.getByText("关联并保存正文时，将把此资源加入本版课程的学生范围。"),
  ).toBeVisible();
  expect(
    screen.getByText(/发布前曾通过验证（不代表当前仍有效）/),
  ).toBeVisible();
  expect(screen.getByText("演示资源")).toBeVisible();
});

it("changes only draft selection, deduplicates existing refs, and removes locally", async () => {
  vi.mocked(api).mockResolvedValue(page());
  const { onChange, rerenderProps } = mount();
  await userEvent.click(
    await screen.findByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  );
  const selected = [{ kind: "problem" as const, target_id: "p1" }];
  expect(onChange).toHaveBeenCalledExactlyOnceWith(selected);
  rerenderProps({ selection: selected });
  expect(
    screen.getByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).toBeDisabled();
  expect(screen.getByText("已选入本节")).toBeVisible();
  expect(screen.getByText("保存时新增学生可见课程绑定")).toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: "移除关联：test_mock 输入两个整数" }),
  );
  expect(onChange).toHaveBeenLastCalledWith([]);
  expect(api).toHaveBeenCalledTimes(1);
});

it("retains selected titles across filters and clears the title cache when the scope changes", async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    const params = new URL(path, "https://test.invalid").searchParams;
    const revision = Number(params.get("expected_revision"));
    return page(
      params.get("kind") === "document"
        ? [item({ kind: "document", id: "d1", title: "test_mock 资料" })]
        : [item()],
      { scope: { ...scope, edition_revision: revision } },
    );
  });
  const { rerenderProps } = mount({ catalog: [] });
  await userEvent.click(
    await screen.findByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  );
  rerenderProps({ selection: [{ kind: "problem", target_id: "p1" }] });
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: "资源类型" }),
    "document",
  );
  await screen.findByRole("button", { name: "关联教学资料：test_mock 资料" });
  expect(
    within(screen.getByRole("region", { name: "本节已选资源" })).getByText(
      "test_mock 输入两个整数",
    ),
  ).toBeVisible();
  rerenderProps({ edition: { ...edition, revision: 8 } });
  await screen.findByRole("button", { name: "关联教学资料：test_mock 资料" });
  expect(
    within(screen.getByRole("region", { name: "本节已选资源" })).getByText(
      "资源 ID：p1",
    ),
  ).toBeVisible();
});

it("sends each current knowledge ID and validates the scope as a set", async () => {
  vi.mocked(api).mockResolvedValue(
    page([item()], { scope: { ...scope, knowledge_ids: ["k2", "k1"] } }),
  );
  mount({ knowledgeIds: ["k2", "k1"] });
  await screen.findByRole("button", {
    name: "关联编程练习：test_mock 输入两个整数",
  });
  const params = new URL(
    vi.mocked(api).mock.calls[0][0],
    "https://test.invalid",
  ).searchParams;
  expect(params.getAll("knowledge_ids")).toEqual(["k1", "k2"]);
});

it("shows actual blocked reasons and keeps teacher-only bindings unchanged", async () => {
  vi.mocked(api).mockResolvedValue(
    page([
      item({
        selectable: false,
        authoring_verification: "legacy_unverified",
        blocked_reasons: ["test_mock 题目未通过当前版本真实 Judge0 验证"],
      }),
      item({
        kind: "document",
        id: "d1",
        title: "test_mock 未公开资料",
        is_demo: null,
        source_type: null,
        authoring_verification: null,
        selectable: false,
        blocked_reasons: ["test_mock 资料未公开", "test_mock 缺少当前模型索引"],
      }),
      item({
        id: "teacher",
        title: "test_mock 教师题",
        binding_visibility: "teacher",
        selectable: false,
        blocked_reasons: ["test_mock 仅教师可见，请先核对课程访问范围"],
      }),
    ]),
  );
  const { onChange } = mount();
  expect(
    await screen.findByText("test_mock 题目未通过当前版本真实 Judge0 验证"),
  ).toBeVisible();
  expect(screen.getByText("test_mock 资料未公开")).toBeVisible();
  expect(screen.getByText("test_mock 缺少当前模型索引")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "关联教学资料：test_mock 未公开资料" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "关联编程练习：test_mock 教师题" }),
  ).toBeDisabled();
  const accessLink = screen.getByRole("link", {
    name: "到课程资源核对访问范围（新标签页）",
  });
  expect(accessLink).toHaveAttribute(
    "href",
    "/teacher/courses/c1/curriculum?tool=edit&editor=resources&section=s1&edition=e1",
  );
  expect(onChange).not.toHaveBeenCalled();
});

it("previews public plain text without starting practice or fetching private problem detail", async () => {
  const preview = detail(item(), {
    sections: [
      {
        label: "公开题面",
        text: '<img src=x onerror="alert(1)">\n  int a = 1;\n\treturn a;',
      },
    ],
    truncated: true,
  });
  vi.mocked(api).mockImplementation(async (path) =>
    path.includes("/resource-options/problem/") ? preview : page(),
  );
  const { container, onChange } = mount();
  await userEvent.click(
    await screen.findByRole("button", {
      name: "预览编程练习：test_mock 输入两个整数",
    }),
  );
  const region = await screen.findByRole("region", {
    name: "资源预览：test_mock 输入两个整数",
  });
  expect(await within(region).findByText(/<img src=x/)).toBeVisible();
  expect(region.querySelector("pre")?.textContent).toBe(
    preview.item.preview.sections[0].text,
  );
  expect(
    within(region).getByText("预览已截断，仅展示部分公开内容。"),
  ).toBeVisible();
  expect(container.querySelector("img,script")).toBeNull();
  expect(api).toHaveBeenLastCalledWith(
    "/teacher/course-editions/e1/sections/s1/resource-options/problem/p1?expected_revision=7&knowledge_ids=k1",
    { signal: expect.any(AbortSignal) },
  );
  expect(
    vi
      .mocked(api)
      .mock.calls.every(([path]) => !path.includes("/teacher/problems/")),
  ).toBe(true);
  expect(screen.queryByText("开始练习")).not.toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
  await userEvent.click(
    screen.getByRole("button", {
      name: "收起编程练习：test_mock 输入两个整数",
    }),
  );
  expect(
    screen.queryByRole("region", { name: "资源预览：test_mock 输入两个整数" }),
  ).not.toBeInTheDocument();
});

it("keeps one preview expanded and uses separate add actions", async () => {
  const rows = [
    item(),
    item({ kind: "card", id: "card1", title: "test_mock 概念卡" }),
  ];
  vi.mocked(api).mockImplementation(async (path) =>
    path.includes("/card/card1?")
      ? detail(rows[1])
      : path.includes("/problem/p1?")
        ? detail(rows[0])
        : page(rows),
  );
  const { onChange } = mount();
  await userEvent.click(
    await screen.findByRole("button", {
      name: "预览编程练习：test_mock 输入两个整数",
    }),
  );
  await screen.findByText("test_mock 仅展示公开内容。");
  await userEvent.click(
    screen.getByRole("button", { name: "预览学习卡片：test_mock 概念卡" }),
  );
  expect(
    await screen.findByRole("region", { name: "资源预览：test_mock 概念卡" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("region", { name: "资源预览：test_mock 输入两个整数" }),
  ).not.toBeInTheDocument();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "关联学习卡片：test_mock 概念卡" }),
    ).toBeEnabled(),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "关联学习卡片：test_mock 概念卡" }),
  );
  expect(onChange).toHaveBeenLastCalledWith([
    { kind: "card", target_id: "card1" },
  ]);
});

it("sends debounced search, type and page filters without using lesson-only scope", async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    const url = new URL(path, "https://test.invalid");
    const isDocument = url.searchParams.get("kind") === "document";
    return page(
      [
        item(
          isDocument
            ? { kind: "document", id: "d1", title: "test_mock 讲义" }
            : {},
        ),
      ],
      { total: 21, page: Number(url.searchParams.get("page")) },
    );
  });
  mount();
  await screen.findByRole("button", {
    name: "关联编程练习：test_mock 输入两个整数",
  });
  await userEvent.click(screen.getByRole("button", { name: "下一页" }));
  await waitFor(() =>
    expect(screen.getByText("第 2 / 2 页 · 共 21 项")).toBeVisible(),
  );
  await userEvent.type(
    screen.getByRole("searchbox", { name: "搜索本课程资源" }),
    "循环",
  );
  await waitFor(() => {
    const last = new URL(
      vi.mocked(api).mock.calls.at(-1)![0],
      "https://test.invalid",
    );
    expect(last.searchParams.get("q")).toBe("循环");
    expect(last.searchParams.get("page")).toBe("1");
  });
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "关联编程练习：test_mock 输入两个整数",
      }),
    ).toBeEnabled(),
  );
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: "资源类型" }),
    "document",
  );
  expect(
    await screen.findByRole("button", { name: "关联教学资料：test_mock 讲义" }),
  ).toBeEnabled();
  const url = new URL(
    vi.mocked(api).mock.calls.at(-1)![0],
    "https://test.invalid",
  );
  expect(url.searchParams.get("kind")).toBe("document");
  expect(url.searchParams.getAll("knowledge_ids")).toEqual(["k1"]);
  expect(url.searchParams.get("section_id")).toBeNull();
});

it("disables new selections at twelve resources while retaining removal", async () => {
  vi.mocked(api).mockResolvedValue(page());
  const refs = Array.from({ length: 12 }, (_, index) => ({
    kind: "problem" as const,
    target_id: `selected-${index}`,
  }));
  const { onChange } = mount({ selection: refs });
  expect(
    await screen.findByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent(
    "本节最多关联 12 项资源",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "移除关联：selected-0" }),
  );
  expect(onChange).toHaveBeenLastCalledWith(refs.slice(1));
});

it("supports read-only previews but disables adding and removing", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.includes("/problem/p1?") ? detail() : page(),
  );
  const { onChange } = mount({
    disabled: true,
    selection: [{ kind: "problem", target_id: "old" }],
  });
  expect(
    await screen.findByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: "移除关联：old" })).toBeDisabled();
  await userEvent.click(
    screen.getByRole("button", {
      name: "预览编程练习：test_mock 输入两个整数",
    }),
  );
  expect(await screen.findByText("test_mock 仅展示公开内容。")).toBeVisible();
  expect(onChange).not.toHaveBeenCalled();
});

it("pauses both rendering and resource reads in an inactive mounted section", async () => {
  vi.mocked(api).mockResolvedValue(page());
  const { rerenderProps } = mount({ active: false });
  expect(
    screen.queryByRole("region", { name: "本节练习与资料" }),
  ).not.toBeInTheDocument();
  expect(api).not.toHaveBeenCalled();
  rerenderProps({ active: true });
  expect(
    await screen.findByRole("region", { name: "本节练习与资料" }),
  ).toBeVisible();
  await screen.findByRole("button", {
    name: "关联编程练习：test_mock 输入两个整数",
  });
});

it.each([
  { knowledgeIds: [] },
  { knowledgeIds: ["other"] },
  { knowledgeIds: Array.from({ length: 11 }, (_, i) => `k${i}`) },
  { knowledgeIds: ["k1", "k1"] },
])(
  "does not query without a valid current draft knowledge selection: $knowledgeIds",
  async ({ knowledgeIds }) => {
    mount({ knowledgeIds });
    expect(screen.getByRole("status")).toHaveTextContent(
      "请先为正文选择 1–10 个本版课程知识点",
    );
    expect(screen.getByRole("button", { name: "重新读取资源" })).toBeDisabled();
    expect(api).not.toHaveBeenCalled();
  },
);

it("rejects an unrelated section before querying", () => {
  mount({ section: node("missing", "Section", "chapter") });
  expect(screen.getByRole("alert")).toHaveTextContent("当前小节不属于这份课程");
  expect(api).not.toHaveBeenCalled();
});

it("removes cached candidates during refresh and after a failed refresh", async () => {
  const refresh = deferred<LessonResourcePage>();
  vi.mocked(api)
    .mockResolvedValueOnce(page())
    .mockReturnValueOnce(refresh.promise);
  mount();
  await screen.findByRole("button", {
    name: "关联编程练习：test_mock 输入两个整数",
  });
  await userEvent.click(screen.getByRole("button", { name: "重新读取资源" }));
  expect(
    screen.queryByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("正在读取当前范围资源");
  await act(async () => refresh.reject(new Error("test_mock 读取失败")));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "test_mock 读取失败",
  );
  expect(
    screen.queryByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).not.toBeInTheDocument();
});

it("retries a failed read without changing draft selection", async () => {
  vi.mocked(api)
    .mockRejectedValueOnce(new Error("test_mock 网络失败"))
    .mockResolvedValueOnce(page());
  const { onChange } = mount();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "test_mock 网络失败",
  );
  await userEvent.click(screen.getByRole("button", { name: "重新读取资源" }));
  expect(
    await screen.findByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).toBeEnabled();
  expect(onChange).not.toHaveBeenCalled();
});

it.each([
  ["course", { course_id: "other" }],
  ["edition", { edition_id: "other" }],
  ["section", { section_id: "s2" }],
  ["revision", { edition_revision: 6 }],
  ["knowledge", { knowledge_ids: ["k2"] }],
])("rejects returned %s scope mismatch", async (_, mismatch) => {
  vi.mocked(api).mockResolvedValue(
    page([], { scope: { ...scope, ...mismatch } as LessonResourceScope }),
  );
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "资源返回的课程、版本、小节、修订或知识范围与当前编辑内容不一致",
  );
  expect(screen.queryByLabelText("课程资源搜索结果")).not.toBeInTheDocument();
});

it.each([
  [
    "invalid item",
    () => page([item({ revision: undefined as unknown as string })]),
  ],
  ["duplicate item", () => page([item(), item()])],
  [
    "contradictory eligibility",
    () => page([item({ blocked_reasons: ["test_mock 不可用"] })]),
  ],
  [
    "teacher upgrade",
    () => page([item({ binding_visibility: "teacher", selectable: true })]),
  ],
  ["wrong page", () => page([item()], { page: 2 })],
])("fails closed for %s data", async (_, response) => {
  vi.mocked(api).mockResolvedValue(response());
  mount();
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(
    screen.queryByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).not.toBeInTheDocument();
});

it("does not accept a mismatched cached response without revalidation", async () => {
  const pending = deferred<LessonResourcePage>();
  vi.mocked(api).mockReturnValue(pending.promise);
  const key = [
    "lesson-resource-options",
    "anonymous",
    JSON.stringify(scope),
    "",
    "",
    1,
  ];
  mount(
    {},
    {
      key,
      value: page([item()], { scope: { ...scope, edition_revision: 6 } }),
    },
  );
  expect(
    screen.queryByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).not.toBeInTheDocument();
  await act(async () => pending.resolve(page()));
  expect(
    await screen.findByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).toBeEnabled();
});

it("switches scopes without showing or selecting an earlier unresolved response", async () => {
  const first = deferred<LessonResourcePage>();
  vi.mocked(api)
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(
      page([item({ id: "new", title: "test_mock 新范围题" })], {
        scope: { ...scope, knowledge_ids: ["k2"] },
      }),
    );
  const { rerenderProps } = mount();
  rerenderProps({ knowledgeIds: ["k2"] });
  expect(
    await screen.findByRole("button", {
      name: "关联编程练习：test_mock 新范围题",
    }),
  ).toBeEnabled();
  await act(async () => first.resolve(page()));
  expect(
    screen.queryByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "关联编程练习：test_mock 新范围题" }),
  ).toBeEnabled();
});

it("blocks a resource whose safe preview has a newer revision and changed eligibility", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.includes("/problem/p1?")
      ? detail(
          item({
            revision: "test_mock-r2",
            selectable: false,
            blocked_reasons: ["test_mock 资源已变化，当前验证失效"],
          }),
        )
      : page(),
  );
  const { onChange } = mount();
  await userEvent.click(
    await screen.findByRole("button", {
      name: "预览编程练习：test_mock 输入两个整数",
    }),
  );
  expect(
    await screen.findByText("test_mock 资源已变化，当前验证失效"),
  ).toBeVisible();
  expect(
    screen.getByText("预览时资源已变化，请重新读取列表后再关联。"),
  ).toBeVisible();
  expect(
    screen.getByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).toBeDisabled();
  expect(onChange).not.toHaveBeenCalled();
});

it("refreshes the list when closing an invalidated preview instead of restoring stale eligibility", async () => {
  const changed = item({
    revision: "test_mock-r2",
    selectable: false,
    blocked_reasons: ["test_mock 资源当前验证失效"],
  });
  let reads = 0;
  vi.mocked(api).mockImplementation(async (path) =>
    path.includes("/problem/p1?")
      ? detail(changed)
      : page([++reads > 1 ? changed : item()]),
  );
  mount();
  await userEvent.click(
    await screen.findByRole("button", {
      name: "预览编程练习：test_mock 输入两个整数",
    }),
  );
  await screen.findByText("预览时资源已变化，请重新读取列表后再关联。");
  await userEvent.click(
    screen.getByRole("button", {
      name: "收起编程练习：test_mock 输入两个整数",
    }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "关联编程练习：test_mock 输入两个整数",
      }),
    ).toBeDisabled(),
  );
  expect(reads).toBe(2);
  expect(
    screen.queryByRole("region", { name: "资源预览：test_mock 输入两个整数" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("test_mock 资源当前验证失效")).toBeVisible();
});

it("blocks selection while a preview is refreshing or failed and allows an explicit preview retry", async () => {
  const failure = deferred<LessonResourcePreview>();
  vi.mocked(api).mockImplementation(async (path) =>
    path.includes("/problem/p1?") ? failure.promise : page(),
  );
  const { onChange } = mount();
  await userEvent.click(
    await screen.findByRole("button", {
      name: "预览编程练习：test_mock 输入两个整数",
    }),
  );
  expect(
    screen.getByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).toBeDisabled();
  await act(async () => failure.reject(new Error("test_mock 预览失败")));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "test_mock 预览失败",
  );
  expect(
    screen.getByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).toBeDisabled();
  vi.mocked(api).mockResolvedValueOnce(detail());
  await userEvent.click(screen.getByRole("button", { name: "重新读取预览" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "关联编程练习：test_mock 输入两个整数",
      }),
    ).toBeEnabled(),
  );
  expect(onChange).not.toHaveBeenCalled();
});

it("opens processing links in a safe new tab scoped to the current course", async () => {
  const rows = [
    item(),
    item({
      kind: "document",
      id: "d1",
      title: "test_mock 资料",
      is_demo: null,
      source_type: null,
      authoring_verification: null,
    }),
    item({ kind: "project", id: "project1", title: "test_mock 项目" }),
    item({ kind: "card", id: "card1", title: "test_mock 卡片" }),
  ];
  vi.mocked(api).mockResolvedValue(page(rows));
  mount();
  const docs = await screen.findByRole("link", {
    name: "到课程资料处理（新标签页）",
  });
  expect(docs).toHaveAttribute(
    "href",
    "/teacher/courses/c1/materials?panel=library&document=d1&edition=e1",
  );
  expect(
    screen.getByRole("link", { name: "到本课程题库处理（新标签页）" }),
  ).toHaveAttribute("href", "/teacher/courses/c1/problems?edition=e1");
  for (const title of ["test_mock 项目", "test_mock 卡片"]) {
    const row = screen.getByRole("heading", { name: title }).closest("li")!;
    expect(within(row).getByRole("link", { name: "到课程资源管理（新标签页）" })).toHaveAttribute(
      "href",
      "/teacher/courses/c1/curriculum?tool=edit&editor=resources&section=s1&edition=e1",
    );
  }
  for (const link of screen.getAllByRole("link")) {
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.getAttribute("href")).not.toContain("/teacher/projects");
  }
});

it.each(["project", "card"] as const)("keeps the %s processing link scoped to a different course, edition and section", async kind => {
  const otherScope = { ...scope, course_id: "test_mock_course_2", edition_id: "test_mock_edition_2", section_id: "s2", edition_revision: 9, knowledge_ids: ["k2"] };
  const row = item({ kind, id: `test_mock_${kind}_2`, title: `test_mock ${kind}`, knowledge_ids: ["k2"], authoring_verification: null });
  vi.mocked(api).mockResolvedValue(page([row], { scope: otherScope }));
  mount({
    edition: { ...edition, id: otherScope.edition_id, course_id: otherScope.course_id, revision: otherScope.edition_revision },
    section: node("s2", "Section", "chapter"),
    knowledgeIds: ["k2"],
  });
  const link = await screen.findByRole("link", { name: "到课程资源管理（新标签页）" });
  expect(link).toHaveAttribute("href", "/teacher/courses/test_mock_course_2/curriculum?tool=edit&editor=resources&section=s2&edition=test_mock_edition_2");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(screen.queryByRole("link", { name: "到项目任务管理（新标签页）" })).not.toBeInTheDocument();
});

it.each([
  [
    "oversized",
    () =>
      detail(item(), {
        sections: [{ label: "公开题面", text: "x".repeat(6001) }],
      }),
  ],
  ["wrong object", () => detail(item({ id: "other" }))],
])("rejects %s safe previews", async (_, response) => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.includes("/problem/p1?") ? response() : page(),
  );
  mount();
  await userEvent.click(
    await screen.findByRole("button", {
      name: "预览编程练习：test_mock 输入两个整数",
    }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "资源预览数据不完整或与当前资源不一致",
  );
  expect(
    screen.getByRole("button", {
      name: "关联编程练习：test_mock 输入两个整数",
    }),
  ).toBeDisabled();
});
