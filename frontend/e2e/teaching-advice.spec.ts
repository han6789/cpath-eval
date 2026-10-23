import { test, expect } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

test.use({ trace: "off" });
test("real teaching decision, formal evidence event, companion and refresh", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_TEACHING !== "1",
    "Requires isolated teaching-live DB and configured real services",
  );
  test.setTimeout(360000);
  let decisions = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/v1/teaching/decisions"))
      decisions++;
  });
  const username = process.env.E2E_TEACHING_USER || "novice";
  await page.goto("/");
  await page.getByLabel("用户名", { exact: true }).fill(username);
  await page
    .getByLabel("密码", { exact: true })
    .fill("Teaching-Isolated-Only!");
  await page.getByRole("button", { name: "进入学习空间" }).click();
  await expect(
    page.getByRole("heading", { name: /开始今天的探索/ }),
  ).toBeVisible();
  await page.goto("/practice/sum-a");
  await expect(page.locator(".editor-panel .monaco-editor")).toBeVisible({
    timeout: 60000,
  });
  await page.getByRole("button", { name: "AI 学伴", exact: true }).click();
  await page.getByRole("button", { name: "获取当前教学建议" }).click();
  const advice = page.getByRole("region", { name: "动态教学建议" });
  await expect(
    advice.getByText("DeepSeek 教学决策", { exact: true }),
  ).toBeVisible({ timeout: 60000 });
  await expect(advice.getByText(/评测证据不足/)).toBeVisible();
  await expect(advice.getByText(/回答引用的课程来源/)).toBeVisible();
  const token = await page.evaluate(() =>
    sessionStorage.getItem("cpatheval-token"),
  );
  const headers = { Authorization: `Bearer ${token}` };
  const before = (
    await (
      await page.request.get("/api/v1/learning/states", { headers })
    ).json()
  ).data;
  const code =
    '#include <stdio.h>\nint main(void){int a,b; scanf("%d%d",&a,&b); printf("%d\\n",a+b); return 0;}\n';
  const editor = page.locator(".editor-panel .monaco-editor").first();
  await editor.click({ position: { x: 150, y: 80 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(code);
  expect(decisions).toBe(1); // Editing never calls the decision model.
  await expect(
    page.getByRole("button", { name: "正式提交", exact: true }),
  ).toBeEnabled({ timeout: 30000 });
  const submitted = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/submissions") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "正式提交", exact: true }).click();
  const submission = (await (await submitted).json()).data;
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/v1/submissions/${submission.id}`, {
              headers,
            })
          ).json()
        ).data.status,
      { timeout: 180000, intervals: [1500, 3000] },
    )
    .toBe("accepted");
  await expect.poll(() => decisions, { timeout: 10000 }).toBe(2);
  await expect(
    advice.getByText("DeepSeek 教学决策", { exact: true }),
  ).toBeVisible({ timeout: 60000 });
  await expect(advice.getByText(/使用了 .* 条公开评测证据/)).toBeVisible({
    timeout: 60000,
  });
  const after = (
    await (
      await page.request.get("/api/v1/learning/states", { headers })
    ).json()
  ).data;
  expect(
    after.find((s: { knowledge_id: string }) => s.knowledge_id === "a")
      .observations,
  ).toBe(
    before.find((s: { knowledge_id: string }) => s.knowledge_id === "a")
      .observations + 1,
  );
  const storedId = await page.evaluate(
    (user) => sessionStorage.getItem(`teaching-${user}-sum-a`),
    username,
  );
  const saved = (
    await (
      await page.request.get(`/api/v1/teaching/decisions/${storedId}`, {
        headers,
      })
    ).json()
  ).data;
  expect(saved.status).toBe("ready");
  expect(saved.result.mode).toBe("llm");
  expect(saved.path_proposal.applied).toBe(false);
  const chatResponse = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/chat") && r.request().method() === "POST",
    { timeout: 90000 },
  );
  await page.getByRole("button", { name: "检查当前代码" }).click();
  const chat = (await (await chatResponse).json()).data;
  expect(chat.mode).toBe("llm");
  expect(chat.evidence.problem_id).toBe("sum-a");
  expect(
    (
      await (
        await page.request.get("/api/v1/learning/states", { headers })
      ).json()
    ).data,
  ).toEqual(after);
  await page.reload();
  await page.getByRole("button", { name: "AI 学伴", exact: true }).click();
  await expect(
    page.getByText("DeepSeek 教学决策", { exact: true }),
  ).toBeVisible({ timeout: 60000 });
  const reloadedId = await page.evaluate(
    (user) => sessionStorage.getItem(`teaching-${user}-sum-a`),
    username,
  );
  expect(reloadedId).toBe(storedId);
  mkdirSync("test-results", { recursive: true });
  await page.screenshot({
    path: "test-results/teaching-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/teaching-mobile.png",
    fullPage: true,
  });
  writeFileSync(
    "test-results/teaching-summary.json",
    JSON.stringify(
      {
        submission_id: submission.id,
        decision_id: storedId,
        status: saved.status,
        mode: saved.result.mode,
        output: saved.result.output,
        path_id: saved.path_id,
        mastery_changed_only_by_assessment: true,
      },
      null,
      2,
    ),
  );
});
