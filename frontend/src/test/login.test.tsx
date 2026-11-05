import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import Login from "../pages/Login";

describe("login", () => {
  it("submits credentials and stores the session token", async () => {
    const user = {
      id: "s",
      username: "student",
      display_name: "学生",
      role: "student",
    };
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ data: { token: "test-token", user } }),
    } as Response);
    const done = vi.fn();
    render(<Login onLogin={done} />);
    fireEvent.change(screen.getByLabelText("用户名"), { target: { value: "student" } });
    fireEvent.change(screen.getByLabelText("密码"), {
      target: { value: "a-long-test-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: /进入学习空间/ }));
    await waitFor(() => expect(done).toHaveBeenCalledWith(user));
    expect(sessionStorage.getItem("cpatheval-token")).toBe("test-token");
  });
  it("shows a failed login instead of navigating", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: "用户名或密码错误" } }),
    } as Response);
    const done = vi.fn();
    render(<Login onLogin={done} />);
    fireEvent.change(screen.getByLabelText("用户名"), { target: { value: "student" } });
    fireEvent.change(screen.getByLabelText("密码"), {
      target: { value: "bad" },
    });
    fireEvent.click(screen.getByRole("button", { name: /进入学习空间/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "用户名或密码错误",
    );
    expect(done).not.toHaveBeenCalled();
  });
});
