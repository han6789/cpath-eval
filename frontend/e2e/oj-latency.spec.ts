import { test, expect } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

test("measure exactly one real official assessment without changing testcases", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_OJ_LATENCY !== "1",
    "Requires a separately prepared isolated latency DB and real Judge0.",
  );
  test.setTimeout(360000);
  let selfTestMs: number | undefined;
  const api: {
    kind: string;
    received_epoch_ms: number;
    server_timing: string | undefined;
    http_status: number;
  }[] = [];
  const reads: Promise<void>[] = [];
  let posts = 0;
  let finalData:
    | { id: string; status: string; feedback: unknown; progress: unknown }
    | undefined;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/api/v1/submissions")
    )
      posts++;
  });
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (
      (path === "/api/v1/submissions" &&
        response.request().method() === "POST") ||
      /^\/api\/v1\/submissions\/[^/]+$/.test(path)
    ) {
      const observed = Date.now();
      reads.push(
        (async () => {
          api.push({
            kind: response.request().method(),
            received_epoch_ms: observed,
            server_timing: (await response.allHeaders())["server-timing"],
            http_status: response.status(),
          });
          const data = (await response.json()).data;
          if (data && !["queued", "judging"].includes(data.status))
            finalData = {
              id: data.id,
              status: data.status,
              feedback: data.feedback,
              progress: data.progress,
            };
        })(),
      );
    }
  });
  await page.goto("/");
  await page.getByLabel("用户名", { exact: true }).fill("latency-student");
  await page.getByLabel("密码", { exact: true }).fill("Isolated-Latency-Only!");
  await page.getByRole("button", { name: "进入学习空间" }).click();
  await expect(
    page.getByRole("heading", { name: /开始今天的探索/ }),
  ).toBeVisible();
  await page.goto("/practice/problem-001");
  const editor = page.locator(".monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 60000 });
  await expect(
    page.getByRole("button", { name: "正式提交", exact: true }),
  ).toBeEnabled();
  await editor.click({ position: { x: 150, y: 80 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(
    '#include <stdio.h>\nint main(void){int a,b; if(scanf("%d%d",&a,&b)!=2) return 1; printf("%d\\n",a+b); return 0;}\n',
  );
  if (process.env.E2E_OJ_SELF_TEST === "1") {
    await page.getByLabel("自定义输入（stdin）").fill("7 8\n");
    const auth = {
      Authorization: `Bearer ${await page.evaluate(() => sessionStorage.getItem("cpatheval-token"))}`,
    };
    const before = await page.request.get("/api/v1/learning/states", {
      headers: auth,
    });
    const started = Date.now();
    const ran = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/v1/runs") && r.request().method() === "POST",
      { timeout: 150000 },
    );
    await page.getByRole("button", { name: "运行自测" }).click();
    const response = await ran;
    selfTestMs = Date.now() - started;
    expect(response.status()).toBe(200);
    const data = (await response.json()).data;
    expect(data.judge_mode).toBe("judge0");
    expect(data.stdout.trim()).toBe("15");
    expect(data).not.toHaveProperty("score");
    await expect(page.getByText("执行完成（未判题）")).toBeVisible();
    const after = await page.request.get("/api/v1/learning/states", {
      headers: auth,
    });
    expect((await after.json()).data).toEqual((await before.json()).data);
    expect(posts).toBe(0);
    await page.screenshot({
      path: "test-results/cloud-judge0-self-test.png",
      fullPage: true,
    });
  }
  await page.getByRole("button", { name: "正式提交", exact: true }).click();
  // Fail immediately on a terminal service error instead of sending a second real submission.
  await expect(
    page.getByRole("heading", {
      name: /^(全部通过|服务异常|编译错误|答案未通过|运行异常)$/,
    }),
  ).toBeVisible({ timeout: 300000 });
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await Promise.all(reads);
  const browser = await page.evaluate(() => ({
    time_origin_epoch_ms: performance.timeOrigin,
    entries: ["oj.submit", "oj.poll", "oj.render"].flatMap((name) =>
      performance.getEntriesByName(name).map((entry) => {
        const measure = entry as PerformanceMeasure;
        return {
          name,
          start_ms: measure.startTime,
          duration_ms: measure.duration,
          detail: measure.detail,
        };
      }),
    ),
  }));
  mkdirSync("test-results", { recursive: true });
  writeFileSync(
    "test-results/oj-latency.json",
    JSON.stringify(
      {
        formal_posts: posts,
        self_test_ms: selfTestMs,
        api,
        browser,
        final: finalData,
      },
      null,
      2,
    ),
  );
  expect(posts).toBe(1);
  expect(finalData?.status).toBe("accepted");
  expect(finalData?.progress).toEqual({ completed: 4, total: 4 });
  expect(browser.entries.some((entry) => entry.name === "oj.render")).toBe(
    true,
  );
  await page.screenshot({
    path: "test-results/cloud-judge0-formal.png",
    fullPage: true,
  });
  console.log(
    JSON.stringify({
      formal_posts: posts,
      status: finalData?.status,
      submission_id: finalData?.id,
    }),
  );
});
