import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api, post } from "../api";
import App from "../App";

vi.mock("../api", () => ({
  api: vi.fn(),
  post: vi.fn(),
  token: () => "test-token",
}));
vi.mock("../pages/Dashboard", () => ({
  default: () => <p>学习首页</p>,
}));

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(post).mockReset();
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/auth/me")
      return {
        id: "student-1",
        username: "student",
        display_name: "小林",
        role: "student",
      } as never;
    if (url === "/health")
      return { feedback_mode: "rule", graph_backend: "sql" } as never;
    throw new Error(`Unexpected API: ${url}`);
  });
  vi.mocked(post).mockResolvedValue({} as never);
});

it("opens the compact account menu with settings and a working sign out", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await within(await screen.findByRole("main")).findByText("学习首页")).toBeInTheDocument();
  const menu = document.querySelector(".mobile-account") as HTMLElement;
  const trigger = within(menu).getByLabelText("账户菜单");
  await userEvent.click(trigger);
  expect(menu).toHaveAttribute("open");
  expect(within(menu).getByRole("link", { name: "账户设置" })).toHaveAttribute(
    "href",
    "/settings",
  );
  await userEvent.click(within(menu).getByRole("button", { name: "退出登录" }));
  await waitFor(() => expect(post).toHaveBeenCalledWith("/auth/logout"));
  expect(
    await screen.findByRole("button", { name: /进入学习空间/ }),
  ).toBeInTheDocument();
});
