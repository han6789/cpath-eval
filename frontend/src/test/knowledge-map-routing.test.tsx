/** test_mock: preserve old learning-path deep links while new course routes use the map. */
import { it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Graph from "../pages/Graph";
vi.mock("../features/knowledge-map/CourseKnowledgeMap", () => ({ default: () => <div>课程地图</div> }));
vi.mock("../pages/LegacyKnowledgeGraph", () => ({ default: () => <div>旧知识复习</div> }));
it("test_mock: retired global-graph bookmarks open the course map", () => {
  render(<MemoryRouter initialEntries={["/graph?center=kp-01-01"]}><Graph /></MemoryRouter>);
  expect(screen.getByText("课程地图")).toBeInTheDocument();
  expect(screen.queryByText("旧知识复习")).not.toBeInTheDocument();
});
it("keeps versioned course maps separate from the old relation viewer", () => {
  render(<MemoryRouter initialEntries={["/graph?course=essential&edition=v2&map_node=k"]}><Graph /></MemoryRouter>);
  expect(screen.getByText("课程地图")).toBeInTheDocument();
});
