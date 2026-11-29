/** test_mock: safe Markdown presentation; no model calls or code execution. */
import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import AnswerMarkdown from "../components/tutor/AnswerMarkdown";

it("test_mock: preserves ordinary prose, C highlighting and headings around a fenced block", () => {
  const { container } = render(<AnswerMarkdown text={"# Explanation\nBefore\n```c\nint value = 2;\n```\nAfter"} />);
  expect(screen.getByRole("heading", { name: "Explanation", level: 3 })).toBeInTheDocument();
  expect(screen.getByText("Before")).toBeInTheDocument();
  expect(screen.getByText("After")).toBeInTheDocument();
  expect(container.querySelector("pre code")?.textContent).toBe("int value = 2;");
  expect(container.querySelector(".tok-kw")?.textContent).toBe("int");
});

it.each(["~~~", "````", "~~~~~"])("test_mock: accepts %s fences without interpreting headings inside", marker => {
  const body = "# This is code\n## Still code\nint x = 1;";
  const { container } = render(<AnswerMarkdown text={`${marker}c\n${body}\n${marker}\n## Outside`} />);
  expect(container.querySelector("pre code")?.textContent).toBe(body);
  expect(screen.getAllByRole("heading")).toHaveLength(1);
  expect(screen.getByRole("heading", { name: "Outside" })).toBeInTheDocument();
});

it("test_mock: shorter or different markers and nonblank closing suffixes remain code", () => {
  const body = "```\n~~~~\n```` trailing\n## inside";
  const { container } = render(<AnswerMarkdown text={"\n````c\n" + body + "\n`````\nAfter"} />);
  expect(container.querySelector("pre code")?.textContent).toBe(body);
  expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  expect(screen.getByText("After")).toBeInTheDocument();
});

it("test_mock: normalizes CRLF and removes only the opening fence indentation", () => {
  const { container } = render(<AnswerMarkdown text={"   ~~~c\r\n   int a = 1;\r\n  short_line\r\n     indented\r\n ~~~~\r\nAfter"} />);
  expect(container.querySelector("pre code")?.textContent).toBe("int a = 1;\nshort_line\n  indented");
  expect(screen.getByText("After")).toBeInTheDocument();
});

it.each(["text ```c inline```", "```bad`info\nbody", "    ~~~c\nbody"])("test_mock: does not open an invalid or inline fence: %s", text => {
  const { container } = render(<AnswerMarkdown text={text} />);
  expect(container.querySelector("pre")).toBeNull();
});

it("test_mock: keeps incomplete streamed code and HTML inert", () => {
  const body = '<script>globalThis.test_mock = true</script>\n<img src=x onerror="globalThis.test_mock=true">';
  const { container } = render(<AnswerMarkdown text={`~~~html\n${body}`} />);
  expect(container.querySelector("pre code")?.textContent).toBe(body);
  expect(container.querySelector("script, img")).toBeNull();
});

it("test_mock: renders deeper retained lesson headings and strips closing title hashes", () => {
  render(<AnswerMarkdown text={"   ### Detail ###\n#### More\n###### Deep"} />);
  expect(screen.getByRole("heading", { name: "Detail", level: 5 })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "More", level: 6 })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Deep", level: 6 })).toBeInTheDocument();
});
