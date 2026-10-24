import { test, expect } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

test.use({ trace: "off" }); // Do not archive authentication headers in real-service traces.

// Deliberately opt-in: an isolated catalog-only DB, actual DeepSeek and actual Judge0.
test("real guided debugging preserves formal evidence and restores the activity", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.E2E_GUIDED_REAL !== "1",
    "Requires an isolated pilot DB and configured real services.",
  );
  test.setTimeout(900000);
  const outcomes = new Map<
    string,
    {
      id: string;
      status: string;
      judge_mode: string;
      feedback: { assistance?: { recorded: boolean } };
    }
  >();
  const observations: unknown[] = [];
  let citedResponses = 0;
  page.on("response", async (r) => {
    if (
      /\/api\/v1\/submissions\/[^/]+$/.test(new URL(r.url()).pathname) &&
      r.ok()
    ) {
      const data = (await r.json()).data;
      if (data) outcomes.set(data.id, data);
    }
  });
  await page.goto("/");
  await page
    .getByLabel("用户名", { exact: true })
    .fill(process.env.E2E_GUIDED_USER || "guided-pilot");
  await page.getByLabel("密码", { exact: true }).fill("Isolated-Guided-Only!");
  await page.getByRole("button", { name: "进入学习空间" }).click();
  await expect(
    page.getByRole("heading", { name: /开始今天的探索/ }),
  ).toBeVisible();
  const resume = process.env.E2E_GUIDED_RESUME_SUBMISSION;
  await page.goto(
    `/practice/problem-005${resume ? `?submission=${resume}` : ""}`,
  );
  const editor = page.locator(".monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 60000 });
  const writeCode = async (text: string) => {
    await editor.click({ position: { x: 150, y: 80 } });
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(text);
  };
  const formal = async (code: string, expected: string) => {
    await writeCode(code);
    await expect(
      page.getByRole("button", { name: "正式提交", exact: true }),
    ).toBeEnabled({ timeout: 60000 });
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/v1/submissions") &&
        r.request().method() === "POST",
    );
    const started = Date.now();
    await page.getByRole("button", { name: "正式提交", exact: true }).click();
    const r = await response;
    expect(r.status()).toBe(201);
    const id = (await r.json()).data.id;
    await expect
      .poll(() => outcomes.get(id)?.status, {
        timeout: 240000,
        intervals: [1000, 2000],
      })
      .toBe(expected);
    expect(outcomes.get(id)?.judge_mode).toBe("judge0");
    observations.push({
      kind: "formal",
      id,
      status: expected,
      milliseconds: Date.now() - started,
      assistance: outcomes.get(id)?.feedback.assistance,
    });
    return id;
  };
  const chatResponse = () =>
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/v1/chat") && r.request().method() === "POST",
      { timeout: 120000 },
    );
  const read = async (response: Awaited<ReturnType<typeof chatResponse>>) => {
    expect(response.status()).toBe(200);
    const data = (await response.json()).data;
    if (data.evidence.course_citations?.length) citedResponses++;
    observations.push({
      kind: "chat",
      mode: data.mode,
      model_error: data.evidence.model_error,
      activity_id: data.evidence.activity?.id,
      revision: data.evidence.activity?.revision,
      guidance: data.evidence.validated_output?.guidance,
      material_status: data.evidence.course_materials?.status,
      citation_count: data.evidence.course_citations?.length ?? 0,
      model_attempts: data.evidence.model_attempts,
    });
    expect(data.mode, JSON.stringify(data.evidence.model_error)).toBe("llm");
    expect(data.evidence.validated_output.guidance).toBeTruthy();
    return data;
  };
  const compile =
    '#include <stdio.h>\nint main(void){int n; scanf("%d",&n); int s=0 for(int i=1;i<=n;i++)s+=i; printf("%d\\n",s); return 0;}';
  const wrong =
    '#include <stdio.h>\nint main(void){int n; scanf("%d",&n); int s=0; for(int i=1;i<n;i++)s+=i; printf("%d\\n",s); return 0;}';
  const correct =
    '#include <stdio.h>\nint main(void){int n; scanf("%d",&n); long long s=0; for(int i=1;i<=n;i++)s+=i; printf("%lld\\n",s); return 0;}';
  try {
    if (!resume) {
      await formal(compile, "compile_error");
      const response = chatResponse();
      await page
        .getByRole("button", { name: "AI 分析正式评测", exact: true })
        .click();
      const first = await read(await response);
      expect(first.evidence.validated_output.guidance.strategy).toBe(
        "direct_explanation",
      );
      await formal(wrong, "wrong_answer");
    } else {
      await expect
        .poll(() => outcomes.get(resume)?.status, { timeout: 30000 })
        .toBe("wrong_answer");
      expect(outcomes.get(resume)?.judge_mode).toBe("judge0");
      await writeCode(wrong);
      await page.getByRole("button", { name: "AI 学伴", exact: true }).click();
      await expect(
        page.getByRole("region", { name: "持续引导式教学活动" }),
      ).toBeVisible();
      observations.push({
        kind: "resume_verified_result",
        id: resume,
        status: "wrong_answer",
        judge_mode: "judge0",
      });
    }
    if (process.env.E2E_GUIDED_RESUME_AT !== "answer") {
      let response = chatResponse();
      await page
        .getByRole("button", { name: "AI 分析正式评测", exact: true })
        .click();
      let current = await read(await response);
      if (!current.evidence.activity.state.question) {
        response = chatResponse();
        await page
          .getByLabel("OJ 学伴消息")
          .fill(
            "请先用预测输出或变量跟踪的问题引导我定位逻辑错误，我想自己思考。",
          );
        await page
          .getByRole("button", { name: "发送给学伴", exact: true })
          .click();
        current = await read(await response);
      }
      expect(current.evidence.activity.state.question).toBeTruthy();
      response = chatResponse();
      await page
        .getByRole("button", { name: "没理解，换种讲法", exact: true })
        .click();
      current = await read(await response);
      expect(current.evidence.activity.state.understanding).not.toBe(
        "understood",
      );

      if (!current.evidence.activity.state.question) {
        response = chatResponse();
        await page
          .getByLabel("OJ 学伴消息")
          .fill("请给我一个关于循环边界的理解检查问题。");
        await page
          .getByRole("button", { name: "发送给学伴", exact: true })
          .click();
        current = await read(await response);
      }
      expect(current.evidence.activity.state.question).toBeTruthy();
    }
    let response = chatResponse();
    await page
      .getByLabel("OJ 学伴消息")
      .fill(
        "当前循环条件i<N会漏掉N。N=2时i=1执行一次，s=1；N=3时i=1,2，s先是1再是3；N=5时i=1,2,3,4，s依次为1,3,6,10，i=5退出。应该包含N那一次，终止边界允许i等于N。N=1也应累加1；N=0时不进入循环、和为0。",
      );
    await page
      .getByRole("button", { name: "提交理解回答", exact: true })
      .click();
    let current = await read(await response);
    // A legitimate follow-up about the public input range is not a failed tutor.
    // Answer it; never force the backend/model to accept a prewritten first answer.
    if (current.evidence.activity.state.understanding !== "understood" && current.evidence.activity.state.question) {
      response = chatResponse();
      await page.getByLabel("OJ 学伴消息").fill("N=1000000时，累加和为500000500000，超过常见32位有符号int的上限2147483647。累加器s应使用long long并初始化为0，输出应使用与long long匹配的%lld；%d期待int，不能用于long long参数。循环条件i<=n包含N那次，i增加到n+1后退出；N=1得到1，N=0不进入循环。修改后还要通过真实正式评测来验证程序。");
      await page.getByRole("button", {name:"提交理解回答", exact:true}).click();
      current = await read(await response);
    }
    expect(current.evidence.activity.state.understanding).toBe("understood");
    const activityId = current.evidence.activity.id;

    await formal(correct, "accepted");
    await page
      .getByRole("button", { name: "刷新教学活动状态", exact: true })
      .click();
    await expect(
      page.getByText("当前题理解检查与评测已完成", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("独立迁移：尚未检查", { exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("guided-complete.png"),
      fullPage: true,
    });
    await page.reload();
    await page.getByRole("button", { name: "AI 学伴", exact: true }).click();
    await expect(
      page.getByText("当前题理解检查与评测已完成", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("独立迁移：尚未检查", { exact: true }),
    ).toBeVisible();
    observations.push({ kind: "restored", activityId });
    if (process.env.E2E_GUIDED_RAG === "1")
      expect(citedResponses).toBeGreaterThan(0);
  } finally {
    const folder = testInfo.outputPath(".");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      testInfo.outputPath("observations.json"),
      JSON.stringify(observations, null, 2),
    );
  }
});
