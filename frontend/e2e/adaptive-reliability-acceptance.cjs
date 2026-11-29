/* Real browser/API on an isolated test_mock fixture. No response interception or code execution. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '../..');
const base = process.env.CPATHEVAL_E2E_URL || 'http://127.0.0.1:5187';
const runId = process.env.CPATHEVAL_E2E_RUN_ID || new Date().toISOString().replace(/[:.]/g, '') + '-' + randomUUID();
const evidence = process.env.CPATHEVAL_E2E_EVIDENCE || path.join(root, 'output/playwright/adaptive-reliability', runId);
const course = 'test_mock_adaptive_course', edition = 'test_mock_edition_1';
const route = `/courses/${course}/adaptive-plan`, planPath = `/courses/${course}/plan?edition=${edition}`;
const completed = [], errors = [], writes = [], executionRequests = [];
const boundaries = [
  'Real Uvicorn, Vite and Chrome; new isolated test_mock database; no business database.',
  'Two separately authenticated browser contexts use real API and UI; no route interception or response replacement.',
  'Offline checks disconnect the real browser context and explicitly verify server state after reconnect.',
  'No model, embedding, indexing, worker, Judge0, student-code execution or teaching-effect measurement.',
  'Browser account switching covers ordinary logout/login; late in-flight response isolation is a separate unit regression.',
  'Evidence contains safe revision/scope summaries and post-login screenshots, never credentials or private cases.',
];
let credentials, activeGroup = 'startup', reused = 0, phase = 'groups', writeTotalVerified = false;
function assertResumableEvidence(prior) {
  const expected = ['offline-mode', 'offline-preference', 'offline-advance', 'two-device-conflict', 'account-isolation-and-mobile'];
  assert.equal(prior.status, 'failed');
  assert.equal(prior.suite, 'adaptive_reliability');
  assert.equal(prior.fixture, 'test_mock');
  assert.equal(prior.kind, 'real_browser_api');
  assert.equal(prior.code_execution, 'disabled');
  assert.equal(prior.phase, 'logout', 'continuation requires a recorded logout-stage failure');
  assert.equal(prior.write_total_verified, true, 'the full-run PUT total must already be verified');
  assert.equal(prior.write_attempts_this_run, 9, 'continuation cannot bypass the nine-PUT assertion');
  assert.deepEqual(prior.completed_groups.map(group => group.group), expected);
  assert.ok(prior.completed_groups.every(group => group.status === 'passed'));
  assert.deepEqual(prior.errors, []);
  assert.deepEqual(prior.execution_requests, []);
}
function save(name, value) { fs.writeFileSync(path.join(evidence, name + '.json'), JSON.stringify(value, null, 2)); }
function safeError(error) {
  let text = String(error.stack || error);
  for (const account of Object.values(credentials || {})) for (const secret of Object.values(account)) {
    if (typeof secret === 'string' && secret) text = text.split(secret).join('[REDACTED]');
  }
  return text;
}
function result(status, extra = {}) { save('browser-results', { run_id: runId, status, suite: 'adaptive_reliability',
  fixture: 'test_mock', kind: 'real_browser_api', code_execution: 'disabled', active_group: activeGroup,
  completed_groups: completed, groups_reused: reused, groups_executed: completed.length - reused,
  phase, write_total_verified: writeTotalVerified,
  write_attempts_this_run: writes.length, errors, execution_requests: executionRequests, boundaries,
  previous_evidence: process.env.CPATHEVAL_E2E_PREVIOUS_EVIDENCE || null, ...extra }); }
function summary(plan) { return { edition_id: plan.edition_id, revision: plan.revision, mode: plan.mode,
  round: plan.round, preferred_level: plan.preferred_level, can_advance: plan.can_advance,
  observed_units: plan.units.filter(unit => unit.ability?.estimate != null).length, completed: plan.summary.completed }; }
async function eventually(read, accept, message) {
  const deadline = Date.now() + 15000;
  do {
    const value = await read();
    if (accept(value)) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error(message);
}
async function api(page) {
  const response = await page.evaluate(async route => {
    const response = await fetch('/api/v1' + route, { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') } });
    return { status: response.status, cache: response.headers.get('cache-control'), payload: await response.json() };
  }, route);
  assert.equal(response.status, 200);
  assert.ok(response.cache?.includes('no-store'));
  return response.payload.data;
}
async function login(page, role) {
  await page.goto(base);
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill(credentials[role].username);
  await page.getByRole('textbox', { name: '密码', exact: true }).fill(credentials[role].password);
  await page.getByRole('button', { name: '进入学习空间', exact: true }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).waitFor();
}
async function open(page, round) {
  await page.goto(base + planPath);
  await page.getByRole('heading', { name: round ? `第 ${round} 轮 · ${round === 1 ? '快速概览' : '逐点练习'}` : '你的闯关路线', exact: true }).waitFor();
}
async function shot(page, name) { await page.screenshot({ path: path.join(evidence, name + '.png'), fullPage: true }); }
async function guarded(page) {
  for (const name of [/闯关学习.*一次专注/, /迭代学习.*先建立全貌/, '我想先打好基础', '根据表现自动调整']) {
    assert.ok(await page.getByRole('button', { name, exact: typeof name === 'string' }).isDisabled(),
      'mode and preference controls stay disabled until successful reconciliation');
  }
  for (const button of await page.getByRole('button', { name: /^(使用(闯关|迭代)学习|进入第 [23] 轮)$/ }).all()) {
    assert.ok(await button.isDisabled(), 'save and advance controls stay disabled until successful reconciliation');
  }
}
async function update(page) {
  const response = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1' + route && response.request().method() === 'GET');
  await page.getByRole('button', { name: '读取服务器进度后再操作', exact: true }).click();
  assert.equal((await response).status(), 200);
  await eventually(() => page.getByRole('button', { name: '读取服务器进度后再操作', exact: true }).count(), count => count === 0, 'successful explicit read clears the write reconciliation guard');
}
async function clickWrite(page, locator, expectedRevision, status = 200) {
  const response = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1' + route && response.request().method() === 'PUT');
  await locator.click();
  const received = await response;
  assert.equal(received.status(), status);
  if (status === 200) {
    const plan = (await received.json()).data;
    assert.equal(plan.revision, expectedRevision);
    return plan;
  }
}
async function offlineWrite(context, page, locator, expected, label) {
  activeGroup = label;
  const before = writes.length;
  await context.setOffline(true);
  try {
    await locator.click();
    await page.getByRole('button', { name: '读取服务器进度后再操作', exact: true }).waitFor();
    assert.equal(writes.length, before + 1, 'explicit offline action attempts once and does not remain paused');
    await guarded(page);
    const failedRead = page.waitForEvent('requestfailed', { predicate: request => request.method() === 'GET'
      && new URL(request.url()).pathname === '/api/v1' + route });
    await page.getByRole('button', { name: '读取服务器进度后再操作', exact: true }).click();
    await failedRead;
    await eventually(() => page.getByRole('button', { name: '读取服务器进度后再操作', exact: true }).isEnabled(), Boolean,
      'failed offline reconciliation returns promptly and retains the reconciliation guard');
    assert.ok(await locator.isDisabled(), 'failed reconciliation must not unlock another write');
    await guarded(page);
    await shot(page, label + '-offline');
  } finally { await context.setOffline(false); }
  // Longer than query/mutation reconnect scheduling, below the 15-second progress polling interval.
  await page.waitForTimeout(1800);
  assert.equal(writes.length, before + 1, 'reconnect must not replay the failed write');
  assert.deepEqual(summary(await api(page)), summary(expected), 'offline action must not alter server state after reconnect');
  assert.ok(await page.getByRole('button', { name: '读取服务器进度后再操作', exact: true }).isEnabled());
  await guarded(page);
  await update(page);
  completed.push({ group: label, status: 'passed', failed_offline_read_keeps_guard: true,
    server_after_reconnect: summary(expected), automatic_replay: false, reconnect_observation_ms: 1800 });
}
async function main() {
  fs.mkdirSync(evidence, { recursive: true });
  result('running');
  let browser;
  try {
    assert.ok(process.env.CPATHEVAL_E2E_CREDENTIALS, 'isolated fixture credential path is required');
    credentials = JSON.parse(fs.readFileSync(process.env.CPATHEVAL_E2E_CREDENTIALS, 'utf8'));
    browser = await chromium.launch({ channel: process.env.CPATHEVAL_E2E_BROWSER || 'chrome', headless: true });
    const contexts = await Promise.all([browser.newContext({ viewport: { width: 1440, height: 1000 } }), browser.newContext({ viewport: { width: 1440, height: 1000 } })]);
    const pages = await Promise.all(contexts.map(context => context.newPage()));
    for (const page of pages) {
      page.on('pageerror', error => errors.push(safeError(error)));
      page.on('request', request => {
        const pathname = new URL(request.url()).pathname;
        if (request.method() === 'PUT' && pathname === '/api/v1' + route) writes.push({ route: pathname, method: 'PUT' });
        if (/^\/api\/v1\/(runs|submissions)(\/|$)/.test(pathname) && request.method() === 'POST') executionRequests.push(pathname);
      });
    }
    const [page, deviceB] = pages;
    if (process.env.CPATHEVAL_E2E_PREVIOUS_EVIDENCE) {
      activeGroup = 'postflight';
      const priorPath = process.env.CPATHEVAL_E2E_PREVIOUS_EVIDENCE;
      const prior = JSON.parse(fs.readFileSync(path.join(priorPath, 'browser-results.json'), 'utf8'));
      assertResumableEvidence(prior);
      phase = 'postflight';
      completed.push(...prior.completed_groups);
      reused = completed.length;
      await login(page, 'student');
      await open(page, 2);
      const current = await api(page);
      assert.equal(current.revision, 5);
      assert.equal(current.mode, 'spiral');
      assert.equal(current.preferred_level, 'support');
      await shot(page, 'reconciled-plan-desktop');
      await login(deviceB, 'student2');
      await open(deviceB);
      assert.equal((await api(deviceB)).revision, 0);
      completed.push({ group: activeGroup, status: 'passed', server: summary(current),
        retained_total_write_attempts: prior.write_attempts_this_run, replayed_groups: 0,
        note: 'The original full-run PUT total was verified before logout; this continuation repeats no completed plan writes.' });
    } else {
    await login(page, 'student');
    let plan = await api(page);
    assert.equal(plan.revision, 0);
    assert.equal(summary(plan).observed_units, 0);
    await open(page);
    await page.getByRole('button', { name: /迭代学习.*先建立全貌/ }).click();
    await offlineWrite(contexts[0], page, page.getByRole('button', { name: '使用迭代学习', exact: true }), plan, 'offline-mode');
    plan = await clickWrite(page, page.getByRole('button', { name: '使用迭代学习', exact: true }), 1);
    assert.equal(plan.mode, 'spiral');
    await page.getByRole('heading', { name: '第 1 轮 · 快速概览', exact: true }).waitFor();
    await offlineWrite(contexts[0], page, page.getByRole('button', { name: '我想先打好基础', exact: true }), plan, 'offline-preference');
    plan = await clickWrite(page, page.getByRole('button', { name: '我想先打好基础', exact: true }), 2);
    assert.equal(plan.preferred_level, 'support');
    for (let index = 1; index <= 3; index++) {
      await page.goto(base + `/courses/${course}/sections/test_mock_s${index}?edition=${edition}`);
      await page.getByRole('button', { name: /^确认已阅读/ }).click();
      await page.getByText('阅读位置已同步', { exact: true }).waitFor();
    }
    plan = await api(page);
    assert.equal(plan.can_advance, true);
    assert.equal(summary(plan).observed_units, 0, 'reading never invents independent ability observations');
    await open(page, 1);
    await offlineWrite(contexts[0], page, page.getByRole('button', { name: '进入第 2 轮', exact: true }), plan, 'offline-advance');
    plan = await clickWrite(page, page.getByRole('button', { name: '进入第 2 轮', exact: true }), 3);
    assert.equal(plan.round, 2);
    await page.getByRole('heading', { name: '第 2 轮 · 逐点练习', exact: true }).waitFor();
    activeGroup = 'two-device-conflict';
    await login(deviceB, 'student');
    await open(deviceB, 2);
    plan = await clickWrite(page, page.getByRole('button', { name: '根据表现自动调整', exact: true }), 4);
    await clickWrite(deviceB, deviceB.getByRole('button', { name: '我想先打好基础', exact: true }), undefined, 409);
    await deviceB.getByRole('button', { name: '读取服务器进度后再操作', exact: true }).waitFor();
    await guarded(deviceB);
    assert.deepEqual(summary(await api(deviceB)), summary(plan), 'stale device cannot overwrite the newer plan');
    await update(deviceB);
    plan = await clickWrite(deviceB, deviceB.getByRole('button', { name: '我想先打好基础', exact: true }), 5);
    completed.push({ group: activeGroup, status: 'passed', after_explicit_reconcile: summary(plan) });
    await shot(deviceB, 'two-device-reconciled');
    activeGroup = 'account-isolation-and-mobile';
    await page.getByRole('button', { name: /闯关学习.*一次专注/ }).click();
    await page.getByRole('button', { name: '使用闯关学习', exact: true }).waitFor();
    await page.getByRole('button', { name: '退出登录', exact: true }).click();
    await login(page, 'student2');
    await open(page);
    const second = await api(page);
    assert.equal(second.revision, 0);
    assert.equal(second.mode, 'checkpoint');
    assert.equal(second.preferred_level, 'auto');
    assert.equal(summary(second).observed_units, 0);
    assert.equal(second.summary.completed, 0);
    assert.ok(await page.getByRole('button', { name: '使用闯关学习', exact: true }).isVisible());
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '390px route fits the viewport');
    await page.getByRole('button', { name: /迭代学习.*先建立全貌/ }).focus();
    await page.keyboard.press('Enter');
    assert.ok(await page.getByRole('button', { name: '使用迭代学习', exact: true }).isVisible());
    await shot(page, 'fresh-account-mobile');
    completed.push({ group: activeGroup, status: 'passed', second_account: summary(second), mobile_width: 390 });
    assert.equal(writes.length, 9, 'only the nine explicit actions may issue a plan PUT throughout this run');
    writeTotalVerified = true;
    }
    phase = 'logout';
    for (const current of pages) {
      // Desktop navigation exposes logout directly; at 390px it is inside the collapsed menu.
      await current.setViewportSize({ width: 1440, height: 1000 });
      await current.getByRole('button', { name: '退出登录', exact: true }).click();
      await current.getByRole('textbox', { name: '用户名', exact: true }).waitFor();
    }
    phase = 'final-verification';
    assert.equal(errors.length, 0, 'no uncaught browser errors');
    assert.equal(executionRequests.length, 0, 'no code execution requested');
    assert.equal(writes.length, reused ? 0 : 9, 'logout must not introduce additional plan writes');
    writeTotalVerified = true;
    activeGroup = null;
    phase = 'completed';
    result('passed', { write_attempts: writes.length });
    console.log('Adaptive reliability real-browser acceptance passed: ' + evidence);
  } catch (error) {
    result('failed', { failure: safeError(error) });
    throw new Error(safeError(error));
  } finally { if (browser) await browser.close(); }
}
module.exports = { assertResumableEvidence };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
