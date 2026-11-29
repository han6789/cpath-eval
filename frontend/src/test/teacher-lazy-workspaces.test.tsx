/** test_mock: workspace module loading and existing search-parameter navigation. */
import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter } from "react-router-dom";
import Teacher from "../pages/Teacher";

const imports = vi.hoisted(() => ({ courses: vi.fn(), graph: vi.fn(), body: vi.fn(), draft: vi.fn(), problems: vi.fn() }));
vi.mock("../api", () => ({ api: vi.fn(), apiBlob: vi.fn(), downloadBlob: vi.fn() }));
vi.mock("../pages/teacher/CourseManagement", () => { imports.courses(); return { default: () => <p>test_mock course workspace</p> }; });
vi.mock("../pages/teacher/CourseKnowledgeGraph", () => { imports.graph(); return { default: () => <p>test_mock graph workspace</p> }; });
vi.mock("../pages/teacher/BatchLessonWorkspace", () => { imports.body(); return { default: () => null }; });
vi.mock("../pages/teacher/CourseDraftWorkspace", () => { imports.draft(); return { default: () => null }; });
vi.mock("../pages/teacher/ProblemAuthoring", () => { imports.problems(); return { default: () => null }; });

it("test_mock: entering courses imports only that workspace and graph loads on navigation", async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={["/teacher?workspace=courses"]}>
      <Link to="?workspace=graph">test_mock open graph</Link><Teacher />
    </MemoryRouter>
  </QueryClientProvider>);
  expect(await screen.findByText("test_mock course workspace")).toBeVisible();
  expect(imports.courses).toHaveBeenCalledOnce();
  for (const imported of [imports.graph, imports.body, imports.draft, imports.problems]) expect(imported).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("link", { name: "test_mock open graph" }));
  expect(await screen.findByText("test_mock graph workspace")).toBeVisible();
  expect(screen.queryByText("test_mock course workspace")).not.toBeInTheDocument();
  expect(imports.graph).toHaveBeenCalledOnce();
  for (const imported of [imports.body, imports.draft, imports.problems]) expect(imported).not.toHaveBeenCalled();
});
