import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { it, expect } from "vitest";
import SubmissionResult from "../pages/SubmissionResult";
import type { Submission } from "../types";

it("labels test mocks and keeps hidden test data outside the UI", () => {
  const data = {
    id: "s",
    problem_id: "p",
    code: "",
    status: "wrong_answer",
    score: 0,
    pass_ratio: 0,
    judge_mode: "test_mock",
    created_at: "2026-10-22T00:00:00Z",
    diagnostics: [],
    feedback: { mode: "rules", message: "请检查边界", mastery_updated: false },
    tests: [
      {
        test_case_id: "t",
        status: "Wrong Answer",
        passed: false,
        hidden: true,
        time: 0.1,
        memory: 100,
        compile_output: "",
        stdin: "SECRET",
        expected_output: "SECRET",
        stdout: "SECRET",
      },
    ],
  } as Submission;
  render(
    <MemoryRouter>
      <SubmissionResult submission={data} />
    </MemoryRouter>,
  );
  expect(screen.getByText(/自动化测试模拟适配器/)).toBeInTheDocument();
  expect(screen.queryByText("SECRET")).not.toBeInTheDocument();
  expect(screen.getByText("请检查边界")).toBeInTheDocument();
});

it("shows service failures without manufacturing scores", () => {
  const data = {
    id: "s",
    problem_id: "p",
    status: "service_error",
    score: null,
    judge_mode: "judge0",
    created_at: "2026-10-22T00:00:00Z",
    error: "Judge0 不可用",
    tests: [],
    diagnostics: [],
    feedback: {},
  } as unknown as Submission;
  render(
    <MemoryRouter>
      <SubmissionResult submission={data} />
    </MemoryRouter>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Judge0 不可用");
  expect(screen.queryByText("/ 100")).not.toBeInTheDocument();
});
