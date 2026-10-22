// Explicit live acceptance: node e2e/phase15-live.mjs <dedicated temp workspace>.
// No request interception, fake responses, copied student data, or saved auth trace.
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const work = process.argv[2];
assert(work && path.basename(work).startsWith("cpatheval-phase15-"));
assert(!existsSync(path.join(work, "browser-results.json")), "Use a fresh acceptance environment; refusing duplicate live probes");
const artifacts = fileURLToPath(new URL("../../docs/phase15", import.meta.url));
mkdirSync(artifacts, { recursive: true });
const password = JSON.parse(readFileSync(path.join(work, "test-credentials.json"))).password;
const report = { started_at: new Date().toISOString(), status: "NOT RUN", requests: [], stages: [], page_errors: [] };
const browser = await chromium.launch({ channel: "msedge", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
page.on("pageerror", (e) => report.page_errors.push(e.message));
page.on("response", (r) => {
  if (r.url().includes("/api/v1/")) report.requests.push({ at: new Date().toISOString(), method: r.request().method(),
    endpoint: new URL(r.url()).pathname, http_status: r.status() });
});
function save() {
  writeFileSync(path.join(work, "browser-results.json"), JSON.stringify(report, null, 2) + "\n");
}
async function api(endpoint) {
  const token = await page.evaluate(() => sessionStorage.getItem("cpatheval-token"));
  const response = await context.request.get("http://127.0.0.1:5185/api/v1" + endpoint,
    { headers: { Authorization: "Bearer " + token } });
  assert.equal(response.status(), 200);
  return (await response.json()).data;
}
async function submit(code, expected, screenshot) {
  const editor = page.locator(".monaco-editor").first();
  await editor.waitFor({ state: "visible", timeout: 60000 });
  await editor.click({ position: { x: 180, y: 90 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(code);
  const submission = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/submissions");
  await page.getByRole("button", { name: "提交并评测", exact: true }).click();
  const created = await submission;
  assert.equal(created.status(), 201);
  const id = (await created.json()).data.id;
  const terminal = await page.waitForResponse(async (r) => {
    if (!r.url().endsWith("/api/v1/submissions/" + id) || r.status() !== 200) return false;
    const s = (await r.json()).data;
    return !["queued", "judging"].includes(s.status);
  }, { timeout: 170000 });
  const result = (await terminal.json()).data;
  const heading = { accepted: "全部通过", wrong_answer: "答案未通过", service_error: "服务异常", compile_error: "编译错误" }[result.status];
  await page.getByRole("heading", { name: heading, exact: true }).waitFor();
  await page.getByText("Judge0 真实评测适配器", { exact: true }).waitFor();
  await page.screenshot({ path: path.join(artifacts, screenshot), fullPage: true });
  const states = await api("/learning/states");
  const effective = await api("/learning/path");
  report.stages.push({ at: new Date().toISOString(), expected, actual: result.status, submission_id: id,
    judge_mode: result.judge_mode, score: result.score, mastery_updated: result.feedback?.mastery_updated,
    diagnostics: result.diagnostics, tests: result.tests, states, path: effective });
  save();
  return { result, effective };
}

try {
  await page.goto("http://127.0.0.1:5185/");
  await page.getByLabel("用户名", { exact: true }).fill("p15-browser");
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "进入学习空间" }).click();
  await page.getByRole("heading", { name: /开始今天的探索/ }).waitFor();
  await page.getByRole("link", { name: "学习路径", exact: true }).click();
  await page.getByLabel("学习目标").selectOption(["p15-c"]);
  await page.getByRole("button", { name: /生成学习路径|重新规划路径/ }).click();
  await page.getByText("查看推荐证据与权重").first().waitFor();
  report.initial_path = await api("/learning/path");
  report.initial_states = await api("/learning/states");
  await page.goto("http://127.0.0.1:5185/practice/p15-problem-a");
  const wrong = await submit('#include <stdio.h>\nint main(void){puts("0");return 0;}\n', "wrong_answer", "browser-wrong.png");
  await page.getByRole("link", { name: "查看更新后的路径", exact: true }).click();
  await page.getByRole("heading", { name: "我的学习路径", exact: true }).waitFor();
  const titles = await page.locator(".path-task h2").allTextContents();
  assert.deepEqual(titles, wrong.effective.items.map((i) => i.title));
  for (const task of wrong.effective.items) assert(await page.getByText(task.reason, { exact: true }).count());
  await page.screenshot({ path: path.join(artifacts, "browser-path-after-wrong.png"), fullPage: true });
  const fetched = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === "/api/v1/learning/path");
  await page.reload();
  const refreshed = (await (await fetched).json()).data;
  assert.equal(refreshed.id, wrong.effective.id);
  assert.deepEqual(refreshed.items, wrong.effective.items);
  report.refresh_matches = true;
  // Leave the wrong-result learning context available for the separate, bounded
  // LLM checks before correcting this student's code.
  writeFileSync(path.join(work, "browser-wrong-ready.json"), JSON.stringify({ submission_id: wrong.result.id }) + "\n");
  if (process.env.PHASE15_PAUSE_AFTER_WRONG === "1") {
    // The orchestrator writes this sentinel; waiting never changes app state.
    const until = Date.now() + 180000;
    while (!existsSync(path.join(work, "llm-checks-done")) && Date.now() < until) await new Promise((r) => setTimeout(r, 1000));
  }
  await page.goto("http://127.0.0.1:5185/practice/p15-problem-a");
  const correct = await submit('#include <stdio.h>\nint main(void){int a,b;if(scanf("%d%d",&a,&b)!=2)return 1;printf("%d\\n",a+b);return 0;}\n', "accepted", "browser-correct.png");
  report.final_path = correct.effective;
  report.status = wrong.result.status === "wrong_answer" && correct.result.status === "accepted" &&
    report.refresh_matches && report.page_errors.length === 0 ? "PASS" : "FAIL";
  report.finished_at = new Date().toISOString();
  save();
  console.log(JSON.stringify({ status: report.status, stages: report.stages.map(({ submission_id, expected, actual }) => ({ submission_id, expected, actual })), refresh_matches: report.refresh_matches, page_errors: report.page_errors }));
} catch (e) {
  report.status = "FAIL";
  report.error = { type: e.name, message: e.message.split("\n")[0] };
  report.finished_at = new Date().toISOString();
  await page.screenshot({ path: path.join(artifacts, "browser-failure.png"), fullPage: true }).catch(() => {});
  save();
  console.log(JSON.stringify({ status: report.status, error: report.error }));
  process.exitCode = 1;
} finally {
  await browser.close();
}
