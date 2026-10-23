import { test, expect } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

test.use({ trace: "off" });
test("continue the real adjusted route without opening the companion", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_ROUTE_ADJUST !== "1",
    "Requires isolated route-adjust-live services and real APIs",
  );
  test.setTimeout(300000);
  let companionRequests = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/(chat|decisions)$/.test(r.url()))
      companionRequests++;
  });
  await page.goto("/");
  await page.getByLabel("用户名", { exact: true }).fill("adaptive");
  await page
    .getByLabel("密码", { exact: true })
    .fill("Adaptive-Isolated-Only!");
  await page.getByRole("button", { name: "进入学习空间" }).click();
  await expect(
    page.getByRole("heading", { name: /开始今天的探索/ }),
  ).toBeVisible();
  const token = await page.evaluate(() =>
    sessionStorage.getItem("cpatheval-token"),
  );
  const headers = { Authorization: `Bearer ${token}` };
  await page.goto("/path");
  await expect(page.getByText(/历史版本和已完成任务已保留/)).toBeVisible();
  const oldPath = (
    await (await page.request.get("/api/v1/learning/path", { headers })).json()
  ).data;
  expect(oldPath.items.some((i: { completed: boolean }) => i.completed)).toBe(
    true,
  );
  const challenge = oldPath.items.find(
    (i: { target_id: string }) => i.target_id === "max-b",
  );
  expect(challenge.admission.ready).toBe(true);
  await page.goto("/practice/max-b");
  const editor = page.locator(".editor-panel .monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 60000 });
  await editor.click({ position: { x: 150, y: 80 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(
    '#include <stdio.h>\nint main(void){int a,b; if(scanf("%d%d",&a,&b)!=2)return 0; printf("%d\\n",a>b?a:b); return 0;}\n',
  );
  await expect(
    page.getByRole("button", { name: "正式提交", exact: true }),
  ).toBeEnabled({ timeout: 30000 });
  const posted = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/submissions") &&
      r.request().method() === "POST",
  );
  const started = Date.now();
  await page.getByRole("button", { name: "正式提交", exact: true }).click();
  const submission = (await (await posted).json()).data;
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
  await page.goto("/path");
  let row;
  await expect
    .poll(
      async () => {
        row = (
          await (
            await page.request.get("/api/v1/teaching/adjustments", { headers })
          ).json()
        ).data;
        return row && !["queued", "processing"].includes(row.status)
          ? row.status
          : "waiting";
      },
      { timeout: 90000, intervals: [1500, 3000] },
    )
    .not.toBe("waiting");
  expect(["unchanged", "applied", "needs_confirmation"]).toContain(row.status);
  const evaluatedStatus = row.status;
  if (row.status === "needs_confirmation") {
    await expect(
      page.getByRole("button", { name: "确认路线调整" }),
    ).toBeVisible({ timeout: 15000 });
    const confirmed = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/adjustments/${row.id}/confirm`) &&
        r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "确认路线调整" }).click();
    expect((await confirmed).status()).toBe(200);
  }
  await page.reload();
  const saved = (
    await (await page.request.get("/api/v1/learning/path", { headers })).json()
  ).data;
  expect(saved.planning.goal_text).toBe(oldPath.planning.goal_text);
  expect(
    saved.items.filter((i: { completed: boolean }) => i.completed).length,
  ).toBeGreaterThanOrEqual(2);
  expect(companionRequests).toBe(0);
  await expect(
    page.getByRole("heading", { name: "根据新评测动态调整" }),
  ).toBeVisible();
  mkdirSync("test-results", { recursive: true });
  await page.screenshot({
    path: "test-results/route-adjustment-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/route-adjustment-mobile.png",
    fullPage: true,
  });
  writeFileSync(
    "test-results/route-adjustment-summary.json",
    JSON.stringify(
      {
        submission_id: submission.id,
        adjustment_id: row.id,
        decision_status: evaluatedStatus,
        old_path_id: oldPath.id,
        current_path_id: saved.id,
        companion_requests: companionRequests,
        completed_count: saved.items.filter(
          (i: { completed: boolean }) => i.completed,
        ).length,
        seconds: (Date.now() - started) / 1000,
      },
      null,
      2,
    ),
  );
});
