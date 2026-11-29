/** test_mock: loading boundaries only; no Judge0 or model requests. */
import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { api } from "../api";
import Practice from "../pages/Practice";

const editor = vi.hoisted(() => ({ loaded: vi.fn() }));
vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn() }));
vi.mock("../components/CodeEditor", () => {
  editor.loaded();
  return { default: ({ value }: { value: string }) => <textarea readOnly aria-label="test_mock deferred editor" value={value} /> };
});
vi.mock("../components/ProblemPicker", () => ({ default: () => <p>test_mock programming catalog</p> }));
vi.mock("../pages/ObjectivePractice", () => ({ default: () => <p>test_mock objective catalog</p> }));
vi.mock("../pages/WorkbenchTutor", () => ({ default: () => null }));

function mount(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["me"], { id: "test_mock student", role: "student" });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes><Route path="/practice/:id?" element={<Practice />} /></Routes></MemoryRouter></QueryClientProvider>);
}

it("test_mock: a practice catalog does not import the Monaco editor module", async () => {
  vi.mocked(api).mockResolvedValue([] as never);
  mount("/practice");
  expect(await screen.findByText("test_mock programming catalog")).toBeVisible();
  expect(editor.loaded).not.toHaveBeenCalled();
});

it("test_mock: selecting a programming problem loads the editor and retains its draft", async () => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/problems/p") return {
      id: "p", title: "test_mock programming problem", starter_code: "int main(void){return 0;}",
      difficulty: 1, samples: [], knowledge_ids: [], time_limit: 1, memory_limit: 65536,
    } as never;
    if (path === "/judge/runtime") return { status: "ready", compiler: "C (test_mock)" } as never;
    return [] as never;
  });
  sessionStorage.setItem("draft-test_mock student-p", "// test_mock restored draft");
  mount("/practice/p");
  expect(await screen.findByLabelText("test_mock deferred editor")).toHaveValue("// test_mock restored draft");
  expect(editor.loaded).toHaveBeenCalledOnce();
});
