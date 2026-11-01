import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ErrorBoundary from "../ErrorBoundary";

function Bomb({ fail }: { fail: boolean }) {
  if (fail) throw new Error("模拟渲染崩溃");
  return <p>正常内容</p>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ErrorBoundary", () => {
  it("recovers on a route reset without requiring a whole page reload", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = render(<ErrorBoundary resetKey="/old"><Bomb fail /></ErrorBoundary>);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    view.rerender(<ErrorBoundary resetKey="/new"><Bomb fail={false} /></ErrorBoundary>);
    expect(screen.getByText("正常内容")).toBeInTheDocument();
  });
  it("shows a readable fallback with the error message instead of a white screen", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Bomb fail />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("页面出现意外错误");
    expect(screen.getByText("模拟渲染崩溃")).toBeInTheDocument();
  });

  it("recovers when the child is fixed and retry is clicked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    const view = render(
      <ErrorBoundary>
        <Bomb fail />
      </ErrorBoundary>,
    );
    view.rerender(
      <ErrorBoundary>
        <Bomb fail={false} />
      </ErrorBoundary>,
    );
    await user.click(screen.getByRole("button", { name: /重试渲染/ }));
    expect(screen.getByText("正常内容")).toBeInTheDocument();
  });
});
