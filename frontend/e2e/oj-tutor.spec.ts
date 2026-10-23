import { test, expect } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

test.use({ trace: "off" }); // Never record authentication headers in traces.
test("real OJ self-test, formal assessment and inline companion", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_OJ_TUTOR !== "1",
    "Requires the isolated oj-tutor DB and real configured services.",
  );
  test.setTimeout(480000);
  let chats = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/v1/chat")) chats++;
  });
  await page.goto("/");
  await page.getByLabel("用户名", { exact: true }).fill("student");
  await page
    .getByLabel("密码", { exact: true })
    .fill("OJ-Tutor-Isolated-Only!");
  await page.getByRole("button", { name: "进入学习空间" }).click();
  await expect(
    page.getByRole("heading", { name: /开始今天的探索/ }),
  ).toBeVisible();
  const token = await page.evaluate(() =>
    sessionStorage.getItem("cpatheval-token"),
  );
  const headers = { Authorization: `Bearer ${token}` };
  const problem = (
    await (
      await page.request.get("/api/v1/problems/problem-001", { headers })
    ).json()
  ).data;
  const initialPath = await page.request.post("/api/v1/learning/path", {
    headers,
    data: { goals: problem.knowledge_ids, max_load: 6 },
  });
  expect(initialPath.status()).toBe(200);
  const before = (
    await (
      await page.request.get("/api/v1/learning/states", { headers })
    ).json()
  ).data;
  await page.goto("/practice/problem-001");
  const editor = page.locator(".editor-panel .monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 60000 });
  await expect(
    page.getByRole("button", { name: "运行自测", exact: true }),
  ).toBeEnabled();
  const code =
    '#include <stdio.h>\nint main(void){int a,b; if(scanf("%d%d",&a,&b)!=2) return 1; printf("%d\\n",a-b); return 0;}\n';
  await editor.click({ position: { x: 150, y: 80 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(code);
  await page.getByLabel("自定义输入（stdin）").fill("7 8\n");
  const ran = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/runs") && r.request().method() === "POST",
    { timeout: 150000 },
  );
  await page.getByRole("button", { name: "运行自测", exact: true }).click();
  const runResponse = await ran;
  expect(runResponse.status()).toBe(200);
  const run = (await runResponse.json()).data;
  expect(run.stdout.trim()).toBe("-1");
  expect(run.analysis_receipt).toBeTruthy();
  expect(chats).toBe(0);
  expect(
    (
      await (
        await page.request.get("/api/v1/learning/states", { headers })
      ).json()
    ).data,
  ).toEqual(before);
  const selfReply = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/chat") && r.request().method() === "POST",
    { timeout: 90000 },
  );
  await page.getByRole("button", { name: "AI 分析本次自测" }).click();
  const selfResponse = await selfReply;
  expect(selfResponse.status()).toBe(200);
  const self = (await selfResponse.json()).data;
  expect(self.mode).toBe("llm");
  expect(self.evidence.focus).toBe("self_test");
  expect(self.evidence.self_test_run_id).toBeTruthy();
  expect(self.evidence.submission_id).toBeNull();
  expect(self.evidence.course_materials.status).toBe("available");
  await expect(
    page.getByRole("complementary", { name: "OJ AI 学伴" }),
  ).toBeVisible();
  expect(page.url()).toContain("/practice/problem-001");
  const submitted = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/submissions") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "正式提交", exact: true }).click();
  const submission = (await (await submitted).json()).data;
  await expect(
    page.getByRole("heading", { name: "答案未通过", exact: true }),
  ).toBeVisible({ timeout: 300000 });
  const formalReply = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/chat") && r.request().method() === "POST",
    { timeout: 90000 },
  );
  await page.getByRole("button", { name: "AI 分析正式评测" }).click();
  const formalResponse = await formalReply;
  expect(formalResponse.status()).toBe(200);
  const formal = (await formalResponse.json()).data;
  expect(formal.mode).toBe("llm");
  expect(formal.evidence.submission_id).toBe(submission.id);
  expect(formal.evidence.focus).toBe("submission");
  expect(chats).toBe(2);
  const learning = (
    await (
      await page.request.get("/api/v1/learning/states", { headers })
    ).json()
  ).data;
  await editor.click({ position: { x: 150, y: 80 } });
  await page.keyboard.press("Control+a");
  const selectedReply = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/chat") && r.request().method() === "POST",
    { timeout: 90000 },
  );
  await page.getByRole("button", { name: "解释选中代码", exact: true }).click();
  const selectedResponse = await selectedReply;
  expect(selectedResponse.status()).toBe(200);
  const selectedPayload = selectedResponse.request().postDataJSON();
  expect(selectedPayload.selection.end).toBeGreaterThan(0);
  const selected = (await selectedResponse.json()).data;
  expect(selected.mode).toBe("llm");
  await editor.click({ position: { x: 150, y: 80 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(code.replace("a-b", "a+b"));
  await expect(
    page.getByText(
      "当前草稿已修改；下方是旧提交版本的评测结果，不代表新草稿。",
    ),
  ).toBeVisible();
  expect(chats).toBe(3);
  expect(
    (
      await (
        await page.request.get("/api/v1/learning/states", { headers })
      ).json()
    ).data,
  ).toEqual(learning);
  mkdirSync("test-results", { recursive: true });
  await page.screenshot({
    path: "test-results/oj-tutor-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/oj-tutor-mobile.png",
    fullPage: true,
  });
  writeFileSync(
    "test-results/oj-tutor-summary.json",
    JSON.stringify(
      {
        submission_id: submission.id,
        self_test_status: run.status,
        chats,
        replies: [self, formal, selected].map((r) => ({
          mode: r.mode,
          focus: r.evidence.focus,
          code_hash: r.evidence.code_hash,
          citation_count: r.evidence.course_citations?.length ?? 0,
          path_id: r.evidence.path_id,
        })),
      },
      null,
      2,
    ),
  );
});
