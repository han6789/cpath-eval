import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import TutorReplyView from "../components/tutor/TutorReplyView";
import CitationList from "../components/tutor/CitationList";
import AnswerMarkdown from "../components/tutor/AnswerMarkdown";
import {
  mapModelError,
  mapSendError,
  stripKnownStatusLines,
  stripInternalIds,
  toTutorDisplay,
} from "../components/tutor/displayModel";
import type { CourseRetrieval, CourseSource } from "../types";

const source = (chunkId: string, page: number | null): CourseSource => ({
  chunk_id: chunkId,
  document_id: "doc",
  document_name: "C 语言讲义.pdf",
  course_id: "c",
  page,
  chapter: "第 1 章",
  locator: "第 1–3 行",
  excerpt: "使用 scanf 读取整数。",
  similarity: 0.9,
  document_revision: "r1",
});

const retrieval: CourseRetrieval = {
  version: "course-retrieval.v1",
  status: "available",
  message: "检索到 2 个课程片段。",
  sources: [source("k1", 12), { ...source("k2", null), excerpt: "printf 用于格式化输出。" }],
  resource_gaps: [{ knowledge_id: "kp", kind: "exercise", message: "当前知识缺少适用练习。" }],
};

it("test_mock: llm reply shows only the model answer, with status lines removed", () => {
  render(
    <TutorReplyView
      reply={{
        mode: "llm",
        content:
          "while 是入口条件循环。\n本条为通用知识回答，未引用课程教材。",
        evidence: {
          validated_output: {
            feedback: { level: 3, text: "while 是入口条件循环。" },
            course_answer_status: "insufficient",
          } as never,
        },
      }}
    />,
  );
  expect(screen.getByText("while 是入口条件循环。")).toBeInTheDocument();
  expect(screen.queryByText(/未引用课程教材/)).not.toBeInTheDocument();
  expect(screen.getByText("通用知识补充")).toBeInTheDocument();
});

it("test_mock: course-based reply gets the textbook badge and collapsed citations", () => {
  render(
    <TutorReplyView
      reply={{
        mode: "llm",
        content: "依据教材，scanf 需要传入地址。",
        evidence: {
          validated_output: {
            feedback: { level: 3, text: "依据教材，scanf 需要传入地址。" },
            course_answer_status: "used",
          } as never,
          course_materials: retrieval,
          course_citations: [{ ...retrieval.sources[0], quote: "使用 scanf 读取整数。" }],
        },
      }}
    />,
  );
  expect(screen.getByText("依据教材回答")).toBeInTheDocument();
  // 默认折叠为一条摘要；展开后才出现文档名、页码与核验原文。
  expect(screen.getByText("参考了 1 处教材依据")).toBeInTheDocument();
  fireEvent.click(screen.getByText("参考了 1 处教材依据"));
  expect(screen.getByText(/C 语言讲义.pdf · 第 12 页/)).toBeInTheDocument();
  expect(screen.getByText("使用 scanf 读取整数。")).toBeInTheDocument();
  // 未被引用的检索片段只在技术详情里出现，且不作为引用展示。
  expect(screen.getByText("回答是怎么来的（技术详情）")).toBeInTheDocument();
  const technical = screen
    .getAllByText(/C 语言讲义\.pdf/)
    .every((node) => node.closest("details") !== null);
  expect(technical).toBe(true);
});

it("test_mock: failed turn shows a friendly notice with retry, raw details stay folded", () => {
  const onRetry = vi.fn();
  render(
    <TutorReplyView
      reply={{
        mode: "rules",
        content: "当前模型服务未提供可用回答。",
        warning: "模型服务调用失败，本条改用规则反馈；请检查模型配置。",
        evidence: { model_error: { code: "provider_unavailable" } },
      }}
      retryLabel="重新提问"
      onRetry={onRetry}
    />,
  );
  expect(
    screen.getByText(/学伴刚才没能完成这次回答/),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /重新提问/ }));
  expect(onRetry).toHaveBeenCalledTimes(1);
  // 原始错误文案只允许出现在折叠的技术详情里。
  for (const node of screen.getAllByText(/请检查模型配置/)) {
    expect(node.closest("details.tutor-technical")).not.toBeNull();
    expect(node.closest(".tutor-error-main")).toBeNull();
  }
  // 失败轮次不得伪装成正常回答。
  expect(screen.queryByText("AI 学伴")).not.toBeInTheDocument();
  expect(screen.queryByText("学习提示")).not.toBeInTheDocument();
});

it("test_mock: legacy history messages without structured evidence still render", () => {
  render(
    <TutorReplyView
      reply={{
        mode: "llm",
        content: "旧会话里的一条回答。",
        evidence: null,
      }}
    />,
  );
  expect(screen.getByText("旧会话里的一条回答。")).toBeInTheDocument();
  expect(screen.getByText("AI 学伴")).toBeInTheDocument();
});

it("test_mock: rules reply without model failure renders as a learning notice", () => {
  render(
    <TutorReplyView
      reply={{
        mode: "rules",
        content:
          "尚无评测可用于当前代码。\n可展开下方课程来源，核对原文后再尝试。",
        evidence: {},
      }}
    />,
  );
  expect(screen.getByText(/尚无评测可用于当前代码/)).toBeInTheDocument();
  expect(screen.queryByText(/可展开下方课程来源/)).not.toBeInTheDocument();
  expect(screen.getByText("学习提示")).toBeInTheDocument();
});

it("test_mock: markdown renders headings, lists and highlighted code blocks", () => {
  render(
    <AnswerMarkdown
      text={"## 小标题\n- 第一点\n```\n#include <stdio.h>\nint main() { // 入口\n}\n```"}
    />,
  );
  expect(screen.getByText("小标题")).toBeInTheDocument();
  expect(screen.getByText("第一点")).toBeInTheDocument();
  expect(screen.getByText(/#include <stdio\.h>/)).toBeInTheDocument();
  expect(document.querySelector(".tok-pre")).not.toBeNull();
  expect(document.querySelector(".tok-kw")).not.toBeNull();
  expect(document.querySelector(".tok-com")).not.toBeNull();
});

it("test_mock: citation list keeps download and hides gaps behind technical details", () => {
  render(
    <CitationList
      citations={[{ ...retrieval.sources[0], quote: "使用 scanf 读取整数。" }]}
      retrieval={retrieval}
    />,
  );
  fireEvent.click(screen.getByText("参考了 1 处教材依据"));
  expect(screen.getByRole("button", { name: "下载原资料" })).toBeInTheDocument();
  expect(
    screen.getByText("当前知识缺少适用练习。").closest("details"),
  ).not.toBeNull();
});

it("test_mock: ID cleanup preserves code indentation, hashes and paragraph boundaries", () => {
  const code = "```c\nint main(void) {\n    const char *s = \"818d6d559e9e4e74862028294af9fc81\";\n    return 0;\n}\n```";
  const content = `段落一。\n\n段落二\n\n${code}\n\n哈希值 818d6d559e9e4e74862028294af9fc81\n\n\`来源 818d6d559e9e4e74862028294af9fc81\``;
  expect(stripInternalIds(content)).toBe(content);
  const id = "818d6d559e9e4e74862028294af9fc81";
  expect(stripInternalIds(`执行顺序（\`${id}\`）。教材 \`${id}\` 有说明。`, [id])).toBe("执行顺序。教材有说明。");
  expect(stripInternalIds(`合法哈希（\`${id}\`）`)).toBe(`合法哈希（\`${id}\`）`);
  expect(stripInternalIds("```c\n    // 未闭合代码\n    来源 818d6d559e9e4e74862028294af9fc81")).toBe("```c\n    // 未闭合代码\n    来源 818d6d559e9e4e74862028294af9fc81");
});

it("test_mock: display model maps error codes and strips known status lines", () => {
  expect(
    stripKnownStatusLines(
      "回答正文。\n诊断假设（尚需验证）：A；B\n本条为通用知识回答，未引用课程教材。",
    ),
  ).toBe("回答正文。");
  expect(
    stripKnownStatusLines("回答正文。\n检索到 2 个课程片段。", "检索到 2 个课程片段。"),
  ).toBe("回答正文。");
  expect(
    stripInternalIds(
      "教材对 for 的描述（818d6d559e9e4e74862028294af9fc81），教材 c1b56fbb75d8400d80c111c2d194643f 有说明。",
    ),
  ).toBe("教材对 for 的描述，教材有说明。");
  expect(
    toTutorDisplay({
      mode: "llm",
      content: "正文（818d6d559e9e4e74862028294af9fc81）。",
      evidence: { validated_output: { feedback: { text: "正文（818d6d559e9e4e74862028294af9fc81）。" } } } as never,
    }).answerText,
  ).toBe("正文。");
  expect(mapModelError("provider_unavailable", null).message).toContain("重试");
  expect(mapModelError("invalid_course_citation", null).technical).toContain(
    "invalid_course_citation",
  );
  const failed = toTutorDisplay({
    mode: "rules",
    content: "fallback",
    evidence: { model_error: { code: "provider_unavailable" } },
  });
  expect(failed.kind).toBe("failed");
  const answered = toTutorDisplay({
    mode: "rules",
    content: "提示。\n课程资料依据不足，本条不提供教材出处。",
    evidence: {},
  });
  expect(answered.kind).toBe("answer");
  expect(answered.answerText).toBe("提示。");
  expect(mapSendError(new Error("问答连接中断")).message).toContain("请重试");
});


it("test_mock: two different quotes from one chunk remain visible without duplicate React keys", () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<CitationList citations={[
    { ...source("same-chunk", 12), quote: "第一段需要核对的原文" },
    { ...source("same-chunk", 12), quote: "第二段需要核对的原文" },
  ]} />);
  fireEvent.click(screen.getByText("参考了 2 处教材依据"));
  expect(screen.getByText("第一段需要核对的原文")).toBeVisible();
  expect(screen.getByText("第二段需要核对的原文")).toBeVisible();
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});
