/* Real browser + real API; test_mock course only, no response interception or seeded scores. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const base = process.env.CPATHEVAL_E2E_URL || 'http://127.0.0.1:5181';
const root = path.resolve(__dirname, '../..');
const runId = process.env.CPATHEVAL_E2E_RUN_ID || new Date().toISOString().replace(/[:.]/g, '') + '-' + randomUUID();
const evidence = process.env.CPATHEVAL_E2E_EVIDENCE || path.join(root, 'output/playwright/product-refactor', runId);
let credentials;
const course = 'test_mock_adaptive_course', edition = 'test_mock_edition_1';
const planPath = `/courses/${course}/plan?edition=${edition}`;
const checks = [];
let selfTestStartedAt = 0;

async function api(page, route, method = 'GET', data) {
  return page.evaluate(async ({ route, method, data }) => {
    const response = await fetch('/api/v1' + route, { method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const body = await response.json();
    return { status: response.status, ...body };
  }, { route, method, data });
}
async function login(page, role) {
  await page.goto(base);
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill(credentials[role].username);
  await page.getByRole('textbox', { name: '密码', exact: true }).fill(credentials[role].password);
  await page.getByRole('button', { name: '进入学习空间' }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).waitFor();
}
async function shot(page, name) {
  await page.screenshot({ path: path.join(evidence, name + '.png'), fullPage: true });
}
async function planSurface(page) {
  await page.getByRole('heading', { name: /一关一关，把理解走扎实。|一轮一轮，让知识连起来。/ }).waitFor();
}
async function roundSurface(page, round, label) {
  await page.locator('.learning-round-heading').getByText(`第 ${round} 轮 / 共 3 轮`, { exact: true }).waitFor();
  await page.locator('.learning-round-heading').getByRole('heading', { name: label, exact: true }).waitFor();
}
async function fillCode(page, code) {
  const editor = page.getByRole('textbox', { name: 'Editor content' });
  await editor.waitFor();
  await editor.focus();
  await editor.press('ControlOrMeta+A');
  await page.keyboard.insertText(code);
}
async function readyCompiler(page) {
  const runtime = await api(page, '/judge/runtime');
  fs.writeFileSync(path.join(evidence, 'judge0-runtime.json'), JSON.stringify({
    status: runtime.data?.status, language_id: runtime.data?.language_id, compiler: runtime.data?.compiler,
  }, null, 2));
  assert.equal(runtime.status, 200);
  assert.equal(runtime.data?.status, 'ready', 'real Judge0 C compiler must be available; see runtime evidence and page feedback');
  await page.getByRole('button', { name: '运行自测', exact: true }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent.trim() === '运行自测' && !button.disabled));
}
async function runSelfTest(page) {
  const waitMs = Math.max(0, 2050 - (Date.now() - selfTestStartedAt));
  if (waitMs) await page.waitForTimeout(waitMs);
  selfTestStartedAt = Date.now();
  const [response] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/v1/runs') && response.request().method() === 'POST', { timeout: 120000 }),
    page.getByRole('button', { name: '运行自测', exact: true }).click(),
  ]);
  assert.equal(response.status(), 200, 'self-test API must succeed on real Judge0');
  const run = (await response.json()).data;
  assert.equal(run.judge_mode, 'judge0');
  await page.getByRole('heading', { name: '自测结果', exact: true }).waitFor({ timeout: 60000 });
  return run;
}
function evidenceSignature(plan) {
  return plan.units.map(unit => {
    const ability = unit.ability || {};
    return {
      independent_observations: ability.independent_observations,
      distinct_items: ability.distinct_items,
      formats: ability.formats,
      max_difficulty: ability.max_difficulty,
      last_evidence_at: ability.last_evidence_at,
      review_due_at: ability.review_due_at,
      review_due: ability.review_due,
    };
  });
}
async function formal(page, expectedStatus) {
  const [response] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/v1/submissions') && response.request().method() === 'POST', { timeout: 30000 }),
    page.getByRole('button', { name: '正式提交', exact: true }).click(),
  ]);
  assert.equal(response.status(), 201, 'formal submission must enqueue once');
  const submissionId = (await response.json()).data.id;
  await page.waitForFunction(id => new URLSearchParams(location.search).get('submission') === id, submissionId);
  let result;
  const deadline = Date.now() + 90000;
  do {
    result = await api(page, '/submissions/' + submissionId);
    if (!['queued', 'judging'].includes(result.data?.status)) break;
    await page.waitForTimeout(750);
  } while (Date.now() < deadline);
  assert.equal(result.data?.judge_mode, 'judge0');
  assert.equal(result.data?.status, expectedStatus, JSON.stringify({ status: result.data?.status, error: result.error }));
  assert.ok(!JSON.stringify(result).includes('test_mock_private_case'), 'private case identity must not leak');
  return result.data;
}
async function objective(page, qid, answer) {
  const kind = qid.endsWith('_1') ? 'true_false' : qid.endsWith('_2') ? 'single_choice' : 'fill_blank';
  await page.goto(base + `/practice?type=${kind}&course=${course}&edition=${edition}&question=${qid}`);
  await page.getByRole('button', { name: '提交作答并查看解析' }).waitFor();
  if (kind === 'true_false') await page.getByRole('radio', { name: answer ? '正确' : '错误', exact: true }).check();
  else if (kind === 'single_choice') await page.getByRole('radio').nth(answer ? 0 : 1).check();
  else for (let index = 0; index < answer.length; index++) await page.getByLabel(`第 ${index + 1} 空作答`).fill(answer[index]);
  await page.getByRole('button', { name: '提交作答并查看解析' }).click();
  await page.getByRole('heading', { name: '正确答案', exact: true }).waitFor();
  await page.getByRole('link', { name: '回到学习路线，查看下一步 →' }).click();
  await planSurface(page);
  return (await api(page, `/courses/${course}/adaptive-plan`)).data;
}
async function program(page) {
  await page.goto(base + `/practice/test_mock_sum?course=${course}&edition=${edition}`);
  await readyCompiler(page);
  await fillCode(page, '#include <stdio.h>\nint main(void) { int n; if(scanf("%d", &n)!=1) return 0; int s=0; for(int i=1;i<=n;i++) s+=i; printf("%d\\n",s); return 0; }\n');
  await page.getByLabel('自定义输入（stdin）').fill('3\n');
  const run = await runSelfTest(page);
  assert.equal(run.status, 'Accepted');
  assert.equal(run.stdout.trim(), '6');
  await page.getByRole('heading', { name: '自测结果', exact: true }).waitFor({ timeout: 60000 });
  await page.getByText('执行完成（未判题）', { exact: true }).waitFor();
  await shot(page, 'real-judge0-self-test');
  const before = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  assert.equal(before.units[2].evidence.accepted, 0, 'self test must not count as formal evidence');
  const result = await formal(page, 'accepted');
  const submissionId = result.id;
  assert.equal(result.pass_ratio, 1);
  await page.getByText('全部通过', { exact: true }).first().waitFor();
  await shot(page, 'real-judge0-accepted');
  fs.writeFileSync(path.join(evidence, 'judge0-result.json'), JSON.stringify({
    id: submissionId, mode: result.judge_mode, status: result.status, pass_ratio: result.pass_ratio,
    score: result.score, private_case_leaked: false }, null, 2));
  return submissionId;
}
async function spiral(page) {
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await login(page, 'student2');
  await page.goto(base + planPath);
  await page.getByRole('heading', { name: '你的闯关路线', exact: true }).waitFor();
  await page.getByRole('button', { name: /迭代学习.*先建立全貌/ }).click();
  await page.getByRole('button', { name: '使用迭代学习', exact: true }).click();
  await roundSurface(page, 1, '快速概览');
  let plan = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  assert.equal(plan.round, 1);
  assert.equal(plan.can_advance, false);
  for (let index = 1; index <= 3; index++) {
    await page.goto(base + `/courses/${course}/sections/test_mock_s${index}?edition=${edition}`);
    await page.getByRole('button', { name: /^确认已阅读/ }).click();
    await page.getByText('阅读位置已同步', { exact: true }).waitFor();
  }
  plan = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  assert.equal(plan.can_advance, true);
  assert.ok(plan.units.every(unit => unit.ability.estimate === null && unit.evidence.attempts === 0));
  await page.goto(base + planPath);
  await page.getByRole('button', { name: '进入第 2 轮', exact: true }).click();
  await roundSurface(page, 2, '逐点练习');
  for (let index = 1; index <= 3; index++) await objective(page, `test_mock_q${index}_1`, true);
  plan = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  assert.equal(plan.can_advance, true);
  await page.getByRole('button', { name: '进入第 3 轮', exact: true }).click();
  await roundSurface(page, 3, '深化挑战');
  plan = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  assert.equal(plan.summary.completed, 0, 'prior round passes cannot finish a new round');
  for (let index = 1; index <= 3; index++) {
    await objective(page, `test_mock_q${index}_2`, true);
    await objective(page, `test_mock_q${index}_4`, [['6'], ['1','0'], ['9']][index - 1]);
  }
  plan = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  assert.equal(plan.summary.completed, 3);
  assert.equal(plan.can_advance, false);
  await shot(page, 'spiral-completed');
  checks.push('three spiral rounds require fresh per-round answers; reading is not ability');
  fs.writeFileSync(path.join(evidence, 'spiral-plan.json'), JSON.stringify(plan, null, 2));
}
async function teacher(page) {
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await login(page, 'teacher');
  await page.goto(base + `/teacher/analytics?course=${course}`);
  await page.getByRole('heading', { name: /看看每个人学到哪一步/ }).waitFor();
  const overview = await api(page, `/teacher/courses/${course}/adaptive-overview`);
  assert.equal(overview.status, 200);
  assert.equal(overview.data.summary.students, 2);
  assert.equal(overview.data.summary.started, 2);
  assert.ok(overview.data.students.every(student => student.total === 3));
  assert.ok(overview.data.gaps.some(gap => gap.knowledge_id === 'test_mock_k1' && gap.students === 1),
    'teacher must see the actual review difficulty, without labelling the other learner');
  await shot(page, 'teacher-interventions');
  const studentHref = overview.data.students.find(student => student.id === 'test_mock_student').detail_href;
  await page.locator(`a[href="${studentHref}"]`).first().click();
  await page.getByRole('heading', { name: '看看这位学生学到哪一步', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('student'), 'test_mock_student');
  await shot(page, 'teacher-individual-evidence');
  checks.push('teacher overview uses the two actual students and actual activity');
  fs.writeFileSync(path.join(evidence, 'teacher-overview.json'), JSON.stringify(overview.data, null, 2));
}
async function executionErrors(page) {
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await login(page, 'student');
  await page.goto(base + `/practice/test_mock_sum?course=${course}&edition=${edition}`);
  await readyCompiler(page);
  const before = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  const submissions = (await api(page, '/submissions')).data.map(row => row.id);
  const outcomes = [];
  for (const [name, code, expected] of [
    ['compile', 'int main( { return 0; }', 'Compilation Error'],
    ['runtime', 'int main(void) { return 7; }', 'Runtime Error (NZEC)'],
  ]) {
    await fillCode(page, code);
    const run = await runSelfTest(page);
    assert.equal(run.status, expected);
    assert.equal(run.purpose, 'self_test');
    assert.ok(!('score' in run) && !('passed' in run));
    await page.locator('.self-test-result').getByText(expected, { exact: true }).waitFor();
    await shot(page, `real-judge0-${name}-self-test`);
    outcomes.push({ purpose: 'self_test', status: run.status, judge_mode: run.judge_mode });
  }
  assert.deepEqual((await api(page, '/submissions')).data.map(row => row.id), submissions);
  let plan = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  assert.deepEqual(evidenceSignature(plan), evidenceSignature(before), 'failed self-tests must not alter ability evidence');
  await fillCode(page, 'int main( { return 0; }');
  const compilation = await formal(page, 'compile_error');
  await page.getByText('代码没有通过编译：先看第一条编译错误，检查分号、括号和变量声明。', { exact: true }).waitFor();
  await shot(page, 'real-judge0-formal-compile-error');
  plan = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  assert.equal(plan.units[2].ability.independent_observations, before.units[2].ability.independent_observations,
    'compiler trouble must not become concept ability evidence');
  outcomes.push({ purpose: 'formal', status: compilation.status, judge_mode: compilation.judge_mode });
  await fillCode(page, '#include <stdio.h>\nint main(void) { puts("-1"); return 0; }');
  const wrong = await formal(page, 'wrong_answer');
  assert.equal(wrong.pass_ratio, 0);
  await page.getByText('还有样例没有通过：先核对输入范围、输出格式和边界条件，再修改后重新提交。', { exact: true }).waitFor();
  await shot(page, 'real-judge0-formal-wrong-answer');
  outcomes.push({ purpose: 'formal', status: wrong.status, judge_mode: wrong.judge_mode, pass_ratio: wrong.pass_ratio });
  fs.writeFileSync(path.join(evidence, 'judge0-errors.json'), JSON.stringify(outcomes, null, 2));
  checks.push('real compiler/runtime self-test failures create no records; formal compile error is not concept evidence; wrong answer persists');
}
async function dependencyOutage(page) {
  const before = (await api(page, '/submissions')).data.map(row => row.id);
  const planBefore = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  await page.goto(base + `/practice/test_mock_sum?course=${course}&edition=${edition}`);
  await page.locator('.execution-error').getByRole('button', { name: '重新检查编译器', exact: true }).waitFor();
  const runtime = await api(page, '/judge/runtime');
  assert.equal(runtime.status, 200);
  assert.equal(runtime.data?.status, 'unavailable');
  await fillCode(page, 'int main(void) { return 0; }');
  assert.equal(await page.getByRole('button', { name: '运行自测', exact: true }).isDisabled(), true);
  assert.equal(await page.getByRole('button', { name: '正式提交', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: '重新检查编译器', exact: true }).click();
  await page.locator('.execution-error').getByText(/Judge0 (服务 HTTP|请求失败)/).waitFor();
  await shot(page, 'judge0-unavailable-student');
  const rejectedRun = await api(page, '/runs', 'POST', { problem_id: 'test_mock_sum', code: 'int main(void){return 0;}', stdin: '', language: 'c' });
  const rejectedSubmission = await api(page, '/submissions', 'POST', { problem_id: 'test_mock_sum', code: 'int main(void){return 0;}', language: 'c' });
  assert.equal(rejectedRun.status, 503);
  assert.equal(rejectedSubmission.status, 503);
  assert.deepEqual((await api(page, '/submissions')).data.map(row => row.id), before);
  const planAfter = (await api(page, `/courses/${course}/adaptive-plan`)).data;
  assert.deepEqual(planAfter.units.map(unit => unit.evidence), planBefore.units.map(unit => unit.evidence));
  assert.deepEqual(evidenceSignature(planAfter), evidenceSignature(planBefore));
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await login(page, 'teacher');
  await page.goto(base + `/teacher/analytics?course=${course}`);
  await page.getByRole('heading', { name: /看看每个人学到哪一步/ }).waitFor();
  const overview = await api(page, `/teacher/courses/${course}/adaptive-overview`);
  assert.equal(overview.status, 200, 'teacher must still read learning data during a judge outage');
  await shot(page, 'judge0-unavailable-teacher');
  fs.writeFileSync(path.join(evidence, 'judge0-outage.json'), JSON.stringify({
    runtime: runtime.data.status, self_test_http: rejectedRun.status, formal_http: rejectedSubmission.status,
    submissions_unchanged: true, ability_unchanged: true, teacher_read_http: overview.status,
    outage: 'explicit unreachable local endpoint; HTTP/proxy or connection failure; no response interception',
  }, null, 2));
  checks.push('real unavailable Judge0 disables execution, rejects bypass with 503, preserves records and teacher access');
}
async function main() {
  fs.mkdirSync(evidence, { recursive: true });
  console.log('Browser acceptance evidence for this run: ' + evidence);
  fs.writeFileSync(path.join(evidence, 'browser-results.json'), JSON.stringify({ run_id: runId, status: 'running', checks }));
  let browser, page;
  const errors = [];
  try {
    credentials = JSON.parse(fs.readFileSync(process.env.CPATHEVAL_E2E_CREDENTIALS ||
      path.join(root, 'output/playwright/product-refactor-live.credentials.json'), 'utf8'));
    browser = await chromium.launch({ channel: process.env.CPATHEVAL_E2E_BROWSER || 'chrome', headless: process.env.CPATHEVAL_E2E_HEADED !== '1' });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await login(page, 'student');
    if (process.env.CPATHEVAL_E2E_OUTAGE === '1') {
      await dependencyOutage(page);
    } else {
    let plan = (await api(page, `/courses/${course}/adaptive-plan`)).data;
    assert.ok(plan, 'plan API must return actual data');
    const fresh = plan.units.every(unit => unit.ability?.estimate === null && unit.evidence.attempts === 0);
    assert.ok(fresh || process.env.CPATHEVAL_E2E_RESUME === '1', 'use a fresh fixture or explicitly resume this acceptance run');
    if (fresh) checks.push('fresh learner: unknown ability and zero assessments');
    await page.goto(base + planPath);
    await page.getByRole('heading', { name: '你的闯关路线', exact: true }).waitFor();
    await shot(page, 'student-plan-unknown');
    fs.writeFileSync(path.join(evidence, 'initial-plan.json'), JSON.stringify(plan, null, 2));
    if (process.env.CPATHEVAL_E2E_FULL === '1') {
      if (fresh) {
      plan = await objective(page, 'test_mock_q1_1', false);
      const failureEstimate = plan.units[0].ability.estimate;
      assert.equal(plan.units[0].level, 'support');
      assert.equal(plan.units[1].ability.estimate, null);
      assert.equal(plan.units[1].level, 'standard');
      plan = await objective(page, 'test_mock_q1_1', true);
      assert.ok(Math.abs(plan.units[0].ability.estimate - failureEstimate) < 0.001, 'same-day correction must not inflate ability');
      assert.equal(plan.units[0].ability.independent_observations, 1);
      checks.push('localized support and same-day retry deduplication');
      plan = await objective(page, 'test_mock_q1_2', true);
      assert.equal(plan.units[0].status, 'completed');
      assert.equal(plan.units[1].status, 'current');
      checks.push('two distinct actual checks unlock next concept');
      await shot(page, 'checkpoint-unlocked');
      await objective(page, 'test_mock_q2_1', true);
      plan = await objective(page, 'test_mock_q2_2', true);
      assert.equal(plan.units[2].status, 'current');
      }
      const submissionId = await program(page);
      plan = (await api(page, `/courses/${course}/adaptive-plan`)).data;
      assert.equal(plan.units[2].evidence.accepted, 1);
      assert.ok(plan.units[2].ability.independent_observations > 0);
      checks.push('real Judge0 self-test excluded; formal acceptance enters evidence');
      plan = await objective(page, 'test_mock_q1_1', false);
      assert.equal(plan.units[0].status, 'completed', 'a review mistake must not erase past completion');
      assert.equal(plan.next_action.kind, 'review');
      assert.equal(plan.next_action.unit_id, 'test_mock_k1');
      checks.push('failed review retains completion and becomes the next action');
      await page.goto(base + `/report?course=${course}&edition=${edition}`);
      await page.getByRole('heading', { name: /学习记录/ }).last().waitFor();
      assert.ok(await page.locator(`a[href*="submission=${submissionId}"]`).count());
      await shot(page, 'course-learning-report');
      await page.goto(base + planPath);
      await page.getByRole('heading', { name: '你的闯关路线', exact: true }).waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'mobile plan must fit viewport');
      await shot(page, 'student-plan-mobile');
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    if (process.env.CPATHEVAL_E2E_INSPECT === '1') {
      console.log(await page.locator('body').innerText());
      await page.goto(base + `/practice/test_mock_sum?course=${course}&edition=${edition}`);
      await page.getByRole('heading').first().waitFor();
      await page.waitForTimeout(1500);
      console.log(await page.locator('body').innerText());
      console.log('TEXTBOXES', await page.getByRole('textbox').evaluateAll(els => els.map(el => ({ label: el.getAttribute('aria-label'), placeholder: el.getAttribute('placeholder'), role: el.getAttribute('role') }))));
    }
    if (process.env.CPATHEVAL_E2E_SPIRAL === '1') await spiral(page);
    if (process.env.CPATHEVAL_E2E_TEACHER === '1') await teacher(page);
    if (process.env.CPATHEVAL_E2E_FULL === '1') await executionErrors(page);
    }
    assert.deepEqual(errors, []);
    await browser.close();
    browser = null;
    fs.writeFileSync(path.join(evidence, 'browser-results.json'), JSON.stringify({ run_id: runId, status: 'passed', kind: 'real_browser_api', fixture: 'test_mock', checks, errors }, null, 2));
    for (const name of ['browser-failure.txt', 'failure.png']) {
      const filename = path.join(evidence, name);
      if (fs.existsSync(filename)) fs.unlinkSync(filename);
    }
    console.log(JSON.stringify({ checks, errors }));
  } catch (error) {
    fs.writeFileSync(path.join(evidence, 'browser-results.json'), JSON.stringify({ run_id: runId, status: 'failed', checks, errors, failure: error.message }, null, 2));
    let body = '';
    if (page && !page.isClosed()) {
      await shot(page, 'failure').catch(() => {});
      body = await page.locator('body').innerText().catch(() => '');
    }
    fs.writeFileSync(path.join(evidence, 'browser-failure.txt'), error.stack + '\n' + body);
    throw error;
  } finally { if (browser) await browser.close().catch(() => {}); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
