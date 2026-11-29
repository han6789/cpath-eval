/** test_mock: local Monaco assets and forwarded draft input; no code execution. */
import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ config: vi.fn(), worker: vi.fn(), editor: vi.fn() }));
vi.mock("@monaco-editor/react", () => ({
  loader: { config: mocks.config },
  default: (props: { value?: string; language?: string; onChange?: (value: string) => void }) => {
    mocks.editor(props);
    return <textarea aria-label="test_mock local editor" value={props.value} onChange={event => props.onChange?.(event.target.value)} />;
  },
}));
vi.mock("monaco-editor/esm/vs/editor/editor.api", () => ({ test_mock: "local Monaco runtime" }));
vi.mock("monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution", () => ({}));
vi.mock("monaco-editor/esm/vs/editor/editor.worker?worker", () => ({
  default: class { constructor() { mocks.worker(); } },
}));

it("test_mock: configures the bundled runtime and worker without a CDN path", async () => {
  await import("../components/CodeEditor");
  expect(mocks.config).toHaveBeenCalledWith({ monaco: expect.objectContaining({ test_mock: "local Monaco runtime" }) });
  const environment = (self as unknown as { MonacoEnvironment: { getWorker(): unknown } }).MonacoEnvironment;
  expect(environment.getWorker()).toBeDefined();
  expect(mocks.worker).toHaveBeenCalledOnce();
  expect(mocks.config.mock.calls.every(([options]) => !("paths" in options))).toBe(true);
});

it("test_mock: forwards C grammar, editing options and controlled draft changes", async () => {
  const { default: CodeEditor } = await import("../components/CodeEditor");
  const onChange = vi.fn();
  render(<CodeEditor value="int main(void){}" language="cpp" options={{ tabSize: 4 }} onChange={onChange} />);
  expect(mocks.editor).toHaveBeenLastCalledWith(expect.objectContaining({ language: "cpp", options: { tabSize: 4 } }));
  fireEvent.change(screen.getByLabelText("test_mock local editor"), { target: { value: "int main(void){return 0;}" } });
  expect(onChange).toHaveBeenCalledWith("int main(void){return 0;}");
});
