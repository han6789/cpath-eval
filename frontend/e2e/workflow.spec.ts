import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
const password = process.env.E2E_PASSWORD;
async function login(page: Page, username = "student") {
  if (!password)
    throw new Error(
      "请先设置 E2E_PASSWORD，真实浏览器测试不使用内置账户密码。",
    );
  await page.goto("/");
  await page.getByLabel("用户名", { exact: true }).fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "进入学习空间" }).click();
  await expect(
    page.getByRole("heading", { name: /开始今天的探索/ }),
  ).toBeVisible();
}

test("student pages, graph filters, path and rule tutor use live API data", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  mkdirSync(path.resolve("..", "docs", "screenshots"), { recursive: true });
  await page.screenshot({
    path: "../docs/screenshots/dashboard.png",
    fullPage: true,
  });
  await page.getByRole("link", { name: "知识图谱", exact: true }).click();
  await expect(page.getByText(/局部视图 ·/)).toBeVisible();
  await page.getByLabel("搜索知识点").fill("指针");
  await expect(page.getByText(/局部视图 · [1-9]/)).toBeVisible();
  await page.getByLabel("章节筛选").selectOption("指针与数组");
  await page.screenshot({
    path: "../docs/screenshots/graph.png",
    fullPage: true,
  });
  await page.getByRole("link", { name: "学习路径", exact: true }).click();
  await page.getByLabel("学习目标").selectOption(["kp-01-01", "kp-01-09"]);
  await page.getByRole("button", { name: /生成学习路径|重新规划路径/ }).click();
  await expect(page.getByText("查看推荐证据与权重").first()).toBeVisible();
  // The live database retains completed lessons and real evidence between runs.
  // Completion itself is tested against fresh databases in the backend suite.
  const unread = page.getByRole("button", { name: "已阅读，继续下一步" });
  if (await unread.count()) await unread.first().click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("link", { name: "学习报告", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "知识点掌握明细" }),
  ).toBeVisible();
  await page.getByLabel("只看有提交证据的知识点").check();
  await page.getByRole("link", { name: "AI 学伴", exact: true }).click();
  await page.getByLabel("发送给学伴的消息").fill("请给我一些边界检查的提示");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(
    page.getByText("规则反馈", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("本条提示参考的证据")).toBeVisible();
  expect(errors).toEqual([]);
});

test("Monaco -> real Judge0 -> diagnosis -> mastery -> learning path", async ({
  page,
}) => {
  test.setTimeout(600000);
  test.skip(
    process.env.E2E_REAL_JUDGE !== "1",
    "外部真实评测需显式启用 E2E_REAL_JUDGE=1",
  );
  await login(page);
  await page.goto("/practice/problem-001");
  const editor = page.locator(".monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 60000 });
  await editor.click({ position: { x: 180, y: 90 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(
    '#include <stdio.h>\nint main(void) { int a,b; if(scanf("%d%d", &a, &b)!=2) return 1; printf("%d\\n", a+b); return 0; }\n',
  );
  await page.getByRole("button", { name: "正式提交" }).click();
  await expect(
    page.getByRole("heading", { name: "全部通过", exact: true }),
  ).toBeVisible({ timeout: 240000 });
  await expect(page.getByText("Judge0 真实评测适配器")).toBeVisible();
  await expect(page.getByText(" / 100")).toBeVisible();
  await page.screenshot({
    path: "../docs/screenshots/real-judge.png",
    fullPage: true,
  });
  const submissionUrl = page.url();
  await page.getByRole("link", { name: "查看更新后的路径" }).click();
  await expect(
    page.getByRole("heading", { name: "我的学习路径" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "学习报告", exact: true }).click();
  await page.getByLabel("只看有提交证据的知识点").check();
  await expect(
    page.getByRole("cell", { name: "提交证据", exact: true }).first(),
  ).toBeVisible();
  await page.goto(submissionUrl);
  await page.getByRole("button", { name: "题目说明" }).click();
  await editor.click({ position: { x: 180, y: 90 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(
    '#include <stdio.h>\nint main(void) { puts("WRONG"); return 0; }\n',
  );
  await page.getByRole("button", { name: "正式提交" }).click();
  await expect(page.getByRole("heading", { name: "答案未通过" })).toBeVisible({
    timeout: 240000,
  });
  await expect(page.getByText("候选薄弱知识 · 有依据的推断")).toBeVisible();
});

test("teacher sees scoped analysis, creates resources and inspects review workflow", async ({
  page,
}) => {
  await login(page, "teacher");
  await page.getByRole("link", { name: "教师管理", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "学生学习情况" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "查看证据 →" }).first().click();
  await expect(
    page.getByRole("heading", { name: "学生证据详情" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "题目管理", exact: true }).click();
  await expect(page.getByRole("heading", { name: "新建题目" })).toBeVisible();
  await page.getByRole("button", { name: "图谱管理", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "先修关系管理" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "项目审核", exact: true }).click();
  await expect(page.getByRole("heading", { name: "按标准审核" })).toBeVisible();
  await page.screenshot({
    path: "../docs/screenshots/teacher.png",
    fullPage: true,
  });
});

test("mobile navigation remains usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "student2");
  await page.getByRole("link", { name: "编程练习", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "编程练习", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: "../docs/screenshots/mobile.png",
    fullPage: true,
  });
});
