import { test, expect } from "@playwright/test";

test("real sandbox self-test is separate from formal assessment and preserves editable drafts", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_OJ_ISOLATED !== "1",
    "Requires the isolated oj-browser test DB and configured real Judge0.",
  );
  test.setTimeout(480000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByLabel("用户名", { exact: true }).fill("oj-browser-student");
  await page
    .getByLabel("密码", { exact: true })
    .fill("Isolated-OJ-Browser-Only!");
  await page.getByRole("button", { name: "进入学习空间" }).click();
  await expect(
    page.getByRole("heading", { name: /开始今天的探索/ }),
  ).toBeVisible();
  await page.goto("/practice/oj-browser-problem");
  const editor = page.locator(".monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 60000 });
  async function code(text: string) {
    await editor.click({ position: { x: 150, y: 75 } });
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(text);
  }
  const valid =
    '#include <stdio.h>\nint main(void){ int a,b; if(scanf("%d%d",&a,&b)!=2) return 1; fprintf(stderr,"OJ_DEBUG\\n"); printf("%d\\n",a+b); return 0;}\n';
  await code(valid);
  await page.getByLabel("自定义输入（stdin）").fill("7 8\n");
  const token = await page.evaluate(() =>
    sessionStorage.getItem("cpatheval-token"),
  );
  const headers = { Authorization: `Bearer ${token}` };
  // This isolated course has its own knowledge IDs, so select its actual goal through the public API.
  const selectedPath = await page.request.post("/api/v1/learning/path", {
    headers,
    data: { goals: ["oj-browser-io"], max_load: 6 },
  });
  expect(selectedPath.status()).toBe(200);
  const initialPath = (await selectedPath.json()).data;
  const before = (
    await (
      await page.request.get("/api/v1/learning/states", { headers })
    ).json()
  ).data;
  const ran = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/runs") && r.request().method() === "POST",
    { timeout: 150000 },
  );
  await page.getByRole("button", { name: "运行自测" }).click();
  await expect(page.getByText(/自测等待 \/ 执行中/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "正式提交", exact: true }),
  ).toBeDisabled();
  const response = await ran;
  expect(response.status()).toBe(200);
  const output = (await response.json()).data;
  expect(output.judge_mode).toBe("judge0");
  expect(output.stdout.trim()).toBe("15");
  expect(output.stderr.trim()).toBe("OJ_DEBUG");
  expect(typeof output.time).toBe("number");
  expect(output).not.toHaveProperty("score");
  await expect(page.getByText("执行完成（未判题）")).toBeVisible();
  await expect(page.locator(".self-test-result pre").first()).toHaveText(
    "15\n",
  );
  const after = (
    await (
      await page.request.get("/api/v1/learning/states", { headers })
    ).json()
  ).data;
  expect(after).toEqual(before);
  const afterRunPath = (
    await (await page.request.get("/api/v1/learning/path", { headers })).json()
  ).data;
  expect(afterRunPath.id).toBe(initialPath.id);
  expect(
    (await (await page.request.get("/api/v1/submissions", { headers })).json())
      .data,
  ).toEqual([]);
  await page.screenshot({
    path: "test-results/oj-self-test.png",
    fullPage: true,
  });
  await code("int main(void) { invalid syntax }\n");
  const compiled = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/runs"),
    { timeout: 150000 },
  );
  await page.getByRole("button", { name: "运行自测" }).click();
  const compilation = (await (await compiled).json()).data;
  expect(compilation.status).toBe("Compilation Error");
  expect(compilation.compile_output.length).toBeGreaterThan(0);
  await code(valid);
  await page.getByRole("button", { name: "正式提交", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "正式评测中…" }),
  ).toBeDisabled();
  await code(valid + "\n// next draft\n");
  await expect(
    page.getByRole("heading", { name: "全部通过", exact: true }),
  ).toBeVisible({ timeout: 240000 });
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("draft-oj-browser-student-oj-browser-problem"),
    ),
  ).toContain("// next draft");
  const submissions = (
    await (await page.request.get("/api/v1/submissions", { headers })).json()
  ).data;
  expect(submissions).toHaveLength(1);
  expect(submissions[0].status).toBe("accepted");
  const finalStates = (
    await (
      await page.request.get("/api/v1/learning/states", { headers })
    ).json()
  ).data;
  expect(
    finalStates.some((s: { observations: number }) => s.observations > 0),
  ).toBe(true);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "全部通过", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/oj-formal-result.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
