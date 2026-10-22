import { test, expect } from "@playwright/test";

test("teacher import and publication reach the existing tutor with real course citations", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_RAG_ISOLATED !== "1",
    "Only run against a separately prepared isolated RAG test DB.",
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  async function login(username: string) {
    await page.goto("/");
    await page.getByLabel("用户名", { exact: true }).fill(username);
    await page
      .getByLabel("密码", { exact: true })
      .fill("Isolated-RAG-Browser-Only!");
    await page.getByRole("button", { name: "进入学习空间" }).click();
    await expect(
      page.getByRole("heading", { name: /开始今天的探索/ }),
    ).toBeVisible();
  }
  await login("rag-browser-teacher");
  await page.getByRole("link", { name: "教师管理", exact: true }).click();
  await page.getByRole("button", { name: "课程资料", exact: true }).click();
  await page.getByLabel("资料所属课程").selectOption("rag-browser-course");
  await page.getByLabel("资料关联知识点").selectOption(["rag-browser-io"]);
  await page.getByLabel("课程文件").setInputFiles({
    name: "浏览器自测课程讲义.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "# 整数输入输出\n本资料为人工功能自测样例，非正式教材。\n使用 scanf 读取整数时，%d 对应 int 类型变量，输入目标需要地址运算符 &。\n使用 printf 输出整数时，%d 对应整数值；先核对格式说明符与变量类型。\n",
      "utf-8",
    ),
  });
  const indexed = page.waitForResponse(
    (r) =>
      /\/teacher\/materials\/[^/]+\/index$/.test(r.url()) &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "导入并建立索引" }).click();
  expect((await indexed).status()).toBe(200);
  await expect(
    page.getByText("索引已建立。请核对资料，再点击发布供学生检索。"),
  ).toBeVisible();
  await page.getByRole("button", { name: "发布", exact: true }).click();
  await expect(page.getByRole("button", { name: "撤回发布" })).toBeVisible();
  await page.screenshot({
    path: "test-results/course-rag-teacher.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "退出登录" }).click();
  await login("rag-browser-student");
  await page.goto("/chat?problem=rag-browser-problem");
  await page.getByLabel("提示层级").selectOption("2");
  await page
    .getByLabel("发送给学伴的消息")
    .fill(
      "请依据课程讲义提示我 scanf 和 printf 的类型与地址如何核对，并引用课程原文。不要给完整代码。",
    );
  const answered = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/chat") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const response = await answered;
  expect(response.status()).toBe(200);
  const reply = (await response.json()).data;
  expect(reply.mode).toBe("llm");
  expect(reply.evidence.course_citations.length).toBeGreaterThan(0);
  expect(reply.evidence.course_citations[0].document_name).toBe(
    "浏览器自测课程讲义.txt",
  );
  await expect(page.getByText("回答引用的课程来源")).toBeVisible();
  await page
    .locator(".course-sources details")
    .first()
    .locator("summary")
    .click();
  await expect(page.getByRole("button", { name: "下载原资料" })).toBeVisible();
  await page.screenshot({
    path: "test-results/course-rag-tutor.png",
    fullPage: true,
  });
  await page.reload();
  await page.getByRole("button", { name: /整数输入输出练习/ }).click();
  await expect(page.getByText("回答引用的课程来源")).toBeVisible();
  const token = await page.evaluate(() =>
    sessionStorage.getItem("cpatheval-token"),
  );
  const states = await page.request.get("/api/v1/learning/states", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(
    (await states.json()).data.every(
      (s: { observations: number }) => s.observations === 0,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
