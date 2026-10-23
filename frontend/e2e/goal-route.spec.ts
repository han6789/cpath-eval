import { test, expect } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

test.use({ trace: "off" });
test("zero-observation natural goal → real DeepSeek preview → explicit save → reload", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_GOAL_ROUTE !== "1",
    "Requires the isolated goal-route-live database and real configured model",
  );
  test.setTimeout(300000);
  let creates = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/v1/teaching/routes"))
      creates++;
  });
  await page.goto("/");
  await page
    .getByLabel("用户名", { exact: true })
    .fill(process.env.E2E_ROUTE_USER || "route-browser");
  await page.getByLabel("密码", { exact: true }).fill("Route-Isolated-Only!");
  await page.getByRole("button", { name: "进入学习空间" }).click();
  await expect(
    page.getByRole("heading", { name: /开始今天的探索/ }),
  ).toBeVisible();
  const token = await page.evaluate(() =>
    sessionStorage.getItem("cpatheval-token"),
  );
  const headers = { Authorization: `Bearer ${token}` };
  const before = (
    await (
      await page.request.get("/api/v1/learning/states", { headers })
    ).json()
  ).data;
  expect(
    before.every((s: { observations: number }) => s.observations === 0),
  ).toBe(true);
  expect(
    (
      await (
        await page.request.get("/api/v1/learning/path", { headers })
      ).json()
    ).data,
  ).toBeNull();
  await page.goto("/path");
  await page
    .getByLabel("自然语言学习目标")
    .fill(
      "我想学习动态规划算法，没有做题记录，希望先了解基础，再按阶段练习；课程外的内容请明确说明。",
    );
  expect(creates).toBe(0);
  const queued = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/teaching/routes") &&
      r.request().method() === "POST",
  );
  const started = Date.now();
  await page.getByRole("button", { name: "生成 AI 路线预览" }).click();
  const queuedResponse = await queued;
  const enqueueMs = Date.now() - started;
  expect(queuedResponse.status()).toBe(202);
  const proposalId = (await queuedResponse.json()).data.id;
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/v1/teaching/routes/${proposalId}`, {
              headers,
            })
          ).json()
        ).data.status,
      { timeout: 240000, intervals: [1500, 3000] },
    )
    .toBe("ready");
  await expect(
    page.getByRole("button", { name: "确认并保存为正式路径" }),
  ).toBeVisible({ timeout: 10000 });
  const preview = (
    await (
      await page.request.get(`/api/v1/teaching/routes/${proposalId}`, {
        headers,
      })
    ).json()
  ).data;
  expect(preview.result.phases.length).toBeGreaterThanOrEqual(2);
  expect(preview.result.goal_match.uncovered_topics.length).toBeGreaterThan(0);
  expect(
    preview.result.phases.some((p: { steps: { kind: string }[] }) =>
      p.steps.some((s) => s.kind === "concept"),
    ),
  ).toBe(true);
  expect(
    (
      await (
        await page.request.get("/api/v1/learning/path", { headers })
      ).json()
    ).data,
  ).toBeNull();
  expect(
    (
      await (
        await page.request.get("/api/v1/learning/states", { headers })
      ).json()
    ).data,
  ).toEqual(before);
  const saving = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/teaching/routes/${proposalId}/confirm`) &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "确认并保存为正式路径" }).click();
  const savedResponse = await saving;
  expect(savedResponse.status()).toBe(200);
  const path = (await savedResponse.json()).data;
  expect(path.planning.origin).toBe("llm_goal");
  expect(path.planning.goal_text).toContain("动态规划");
  expect(path.planning.phases.length).toBe(preview.result.phases.length);
  await expect(
    page.getByText("这份路线已确认保存。当前有效版本与学习进度显示在下方。"),
  ).toBeVisible();
  const after = (
    await (
      await page.request.get("/api/v1/learning/states", { headers })
    ).json()
  ).data;
  expect(after).toEqual(before);
  expect(
    (await (await page.request.get("/api/v1/submissions", { headers })).json())
      .data,
  ).toHaveLength(0);
  await page.reload();
  await expect(
    page.getByText("这份路线已确认保存。当前有效版本与学习进度显示在下方。"),
  ).toBeVisible();
  const reloaded = (
    await (await page.request.get("/api/v1/learning/path", { headers })).json()
  ).data;
  expect(reloaded).toEqual(path);
  expect(creates).toBe(1);
  mkdirSync("test-results", { recursive: true });
  await page.screenshot({
    path: "test-results/goal-route-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/goal-route-mobile.png",
    fullPage: true,
  });
  writeFileSync(
    "test-results/goal-route-summary.json",
    JSON.stringify(
      {
        proposal_id: proposalId,
        path_id: path.id,
        coverage: path.planning.status,
        phase_count: path.planning.phases.length,
        task_count: path.items.length,
        concept_count: path.planning.phases
          .flatMap((p: { steps: { kind: string }[] }) => p.steps)
          .filter((s: { kind: string }) => s.kind === "concept").length,
        citations: path.planning.course_citations.length,
        enqueue_ms: enqueueMs,
        preview_seconds: (Date.now() - started) / 1000,
        unchanged_learning_states: true,
      },
      null,
      2,
    ),
  );
});
