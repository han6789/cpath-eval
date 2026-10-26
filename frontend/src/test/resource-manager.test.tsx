/** test_mock: legacy project editor still protects late reads and writes; problem writes now use authoring. */
import { beforeEach, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ResourceManager from "../pages/teacher/ResourceManager";
import { api, put } from "../api";

vi.mock("../api", () => ({
  api: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(put).mockReset();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("keeps the selected resource in the editor when detail responses arrive out of order", async () => {
  const a = deferred<{
    title: string;
    description: string;
    knowledge_ids: string[];
    input_description: string;
    output_description: string;
  }>();
  const b = deferred<{
    title: string;
    description: string;
    knowledge_ids: string[];
    input_description: string;
    output_description: string;
  }>();
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/problems" || path === "/projects")
      return [
        { id: "A", title: "题目 A", difficulty: 1 },
        { id: "B", title: "题目 B", difficulty: 1 },
      ] as never;
    if (path === "/knowledge")
      return [{ id: "k", name: "变量", chapter: "基础" }] as never;
    if (path === "/projects/A") return a.promise as never;
    if (path === "/projects/B") return b.promise as never;
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.mocked(put).mockResolvedValue({} as never);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ResourceManager kind="projects" />
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: /题目 A/ }));
  await userEvent.click(screen.getByRole("button", { name: /题目 B/ }));
  b.resolve({
    title: "B 的内容",
    description: "B 描述",
    knowledge_ids: ["k"],
    input_description: "输入",
    output_description: "输出",
  });
  expect(await screen.findByRole("textbox", { name: "名称" })).toHaveValue(
    "B 的内容",
  );
  a.resolve({
    title: "A 的内容",
    description: "A 描述",
    knowledge_ids: ["k"],
    input_description: "输入",
    output_description: "输出",
  });
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "名称" })).toHaveValue(
      "B 的内容",
    ),
  );
  await userEvent.click(screen.getByRole("button", { name: "保存资源" }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      "/teacher/projects/B",
      expect.objectContaining({ title: "B 的内容" }),
    ),
  );
});

it("does not show an earlier resource's save success after switching selection", async () => {
  const saveA = deferred<object>();
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/problems" || path === "/projects")
      return [
        { id: "A", title: "题目 A", difficulty: 1 },
        { id: "B", title: "题目 B", difficulty: 1 },
      ] as never;
    if (path === "/knowledge")
      return [{ id: "k", name: "变量", chapter: "基础" }] as never;
    if (path === "/projects/A" || path === "/projects/B")
      return {
        title: path.endsWith("A") ? "A 的内容" : "B 的内容",
        description: "任务说明",
        knowledge_ids: ["k"],
        input_description: "输入",
        output_description: "输出",
      } as never;
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.mocked(put).mockImplementation(async (path) => {
    if (path === "/teacher/projects/A") return saveA.promise as never;
    return {} as never;
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ResourceManager kind="projects" />
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: /题目 A/ }));
  expect(await screen.findByRole("textbox", { name: "名称" })).toHaveValue(
    "A 的内容",
  );
  await userEvent.click(screen.getByRole("button", { name: "保存资源" }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      "/teacher/projects/A",
      expect.objectContaining({ title: "A 的内容" }),
    ),
  );
  await userEvent.click(screen.getByRole("button", { name: /题目 B/ }));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "名称" })).toHaveValue(
      "B 的内容",
    ),
  );
  await act(async () => {
    saveA.resolve({});
    await saveA.promise;
  });
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(screen.queryByText(/保存成功/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "保存资源" }));
  expect(await screen.findByText(/保存成功/)).toBeInTheDocument();
  expect(put).toHaveBeenCalledWith(
    "/teacher/projects/B",
    expect.objectContaining({ title: "B 的内容" }),
  );
});

it("shows a failed detail request only once", async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/problems" || path === "/projects")
      return [{ id: "A", title: "题目 A", difficulty: 1 }] as never;
    if (path === "/knowledge") return [] as never;
    if (path === "/projects/A") throw new Error("详情加载失败");
    throw new Error(`Unexpected request: ${path}`);
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ResourceManager kind="projects" />
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: /题目 A/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("详情加载失败");
  expect(screen.getAllByRole("alert")).toHaveLength(1);
});
