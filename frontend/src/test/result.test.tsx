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
        test_case_id: "public",
        status: "Accepted",
        passed: true,
        hidden: false,
        time: 0.1,
        memory: 100,
        compile_output: "",
        stdin: "2 3",
        expected_output: "5",
        stdout: "5",
      },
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
  expect(screen.getByText(/练习模式（本次未真实运行）/)).toBeInTheDocument();
  expect(screen.getByText("样例 1")).toBeInTheDocument();
  expect(screen.queryByText("样例 2")).not.toBeInTheDocument();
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

it("labels pending progress as public samples while formal grading continues", () => {
  const data = {
    id: "s",
    problem_id: "p",
    code: "",
    status: "judging",
    score: null,
    pass_ratio: null,
    judge_mode: "judge0",
    created_at: "2026-10-22T00:00:00Z",
    progress: { completed: 1, total: 1 },
    diagnostics: [],
    feedback: { mode: "rules", message: "", mastery_updated: false },
    tests: [],
  } as Submission;
  render(
    <MemoryRouter>
      <SubmissionResult submission={data} />
    </MemoryRouter>,
  );
  expect(screen.getByText(/公开样例已完成 1\/1，正式评测可能仍在继续/)).toBeInTheDocument();
  expect(screen.queryByText(/已完成 1\/1 个测试用例/)).not.toBeInTheDocument();
});
