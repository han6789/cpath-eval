/* Real Chrome + API, isolated test_mock course, zero seeded attempts, no code execution. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = process.env.CPATHEVAL_E2E_URL;
const evidence = process.env.CPATHEVAL_E2E_EVIDENCE;
const course = 'test_mock_adaptive_course', edition = 'test_mock_edition_1';
const planRoute = `/courses/${course}/plan?edition=${edition}`;
const checks = [], errors = [], executionRequests = [];
let browser, student, credentials;

async function api(page, route) {
  return page.evaluate(async route => {
    const response = await fetch('/api/v1' + route, { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') } });
    const body = await response.json();
    if (!response.ok) throw new Error('API status ' + response.status);
    return body.data;
  }, route);
}
async function login(page, role) {
  await page.goto(base);
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill(credentials[role].username);
  await page.getByRole('textbox', { name: '密码', exact: true }).fill(credentials[role].password);
  await page.getByRole('button', { name: '进入学习空间' }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).waitFor();
}
async function shot(page, name) { await page.screenshot({ path: path.join(evidence, name + '.png'), fullPage: true }); }
function save(name, data) { fs.writeFileSync(path.join(evidence, name + '.json'), JSON.stringify(data, null, 2)); }
async function plan(page) { return api(page, `/courses/${course}/adaptive-plan`); }
function unit(value) { return value.units.find(value => value.id === 'test_mock_k1'); }
async function followUpLabel(label) {
  const details = student.locator('#learning-unit-test_mock_k1');
  await details.waitFor();
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  await details.getByText(label, { exact: true }).waitFor();
}
async function answer(qid, correct) {
  const kind = qid.endsWith('_1') ? 'true_false' : qid.endsWith('_2') ? 'single_choice' : 'fill_blank';
  await student.goto(base + `/practice?type=${kind}&course=${course}&edition=${edition}&question=${qid}`);
  const submit = student.getByRole('button', { name: '提交作答并查看解析' });
  await submit.waitFor();
  if (kind === 'true_false') await student.getByRole('radio', { name: correct ? '正确' : '错误', exact: true }).check();
  else if (kind === 'single_choice') await student.getByRole('radio').nth(correct ? 0 : 1).check();
  else {
    assert.ok(Array.isArray(correct), 'fill-blank answers must be explicit fixture values');
    for (let index = 0; index < correct.length; index++) await student.getByLabel(`第 ${index + 1} 空作答`).fill(correct[index]);
  }
  await submit.click();
  await student.getByRole('heading', { name: '正确答案', exact: true }).waitFor();
  await student.getByRole('link', { name: '回到学习路线，查看下一步 →' }).click();
  await student.getByRole('heading', { name: '你的闯关路线', exact: true }).waitFor();
  return plan(student);
}
async function teacherView(page, name) {
  await page.goto(base + `/teacher/analytics?course=${course}`);
  await page.getByRole('heading', { name: '看看每个人学到哪一步', exact: true }).waitFor();
  const overview = await api(page, `/teacher/courses/${course}/adaptive-overview`);
  save(name, overview);
  await shot(page, name);
  return overview;
}
async function main() {
  assert.ok(base && evidence && process.env.CPATHEVAL_E2E_CREDENTIALS, 'run through the isolated acceptance runner');
  credentials = JSON.parse(fs.readFileSync(process.env.CPATHEVAL_E2E_CREDENTIALS, 'utf8'));
  try {
    browser = await chromium.launch({ channel: process.env.CPATHEVAL_E2E_BROWSER || 'chrome', headless: true });
    const contexts = await Promise.all([1, 2, 3].map(() => browser.newContext({ viewport: { width: 1440, height: 1000 } })));
    const pages = await Promise.all(contexts.map(context => context.newPage()));
    [student] = pages;
    for (const page of pages) {
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (/\/api\/v1\/(runs|submissions)(\?|$)/.test(request.url()) && request.method() === 'POST') executionRequests.push(request.method()); });
    }
    const [, teacher, other] = pages;
    await login(student, 'student');
    await login(teacher, 'teacher');
    await login(other, 'student2');
    const beforeOther = await plan(other);
    const fresh = await plan(student);
    assert.equal(unit(fresh).follow_up.state, 'none');
    assert.ok(fresh.units.every(item => item.ability.independent_observations === 0));
    assert.equal(fresh.learning_contract.course_goal_attainment, 'not_evaluated');
    await student.goto(base + planRoute);
    await student.getByRole('heading', { name: '课程目标尚未评价', exact: true }).waitFor();
    await student.getByRole('button', { name: '使用闯关学习', exact: true }).click();
    checks.push('fresh course has no invented ability or course goal attainment');

    const failed = await answer('test_mock_q1_1', false);
    assert.equal(unit(failed).follow_up.state, 'needs_correction');
    await followUpLabel('作答需订正');
    save('student-failure', failed);
    await shot(student, 'student-failure');
    let overview = await teacherView(teacher, 'teacher-failure');
    assert.equal(overview.summary.needs_attention, 1);
    assert.equal(overview.summary.pending_reassessment, 0);
    checks.push('real failed answer appears in both student and teacher support');

    const corrected = await answer('test_mock_q1_1', true);
    assert.equal(unit(corrected).follow_up.state, 'awaiting_independent_check');
    assert.equal(unit(corrected).ability.independent_observations, unit(failed).ability.independent_observations);
    assert.equal(unit(corrected).passed_checks, 1);
    assert.equal(unit(corrected).status, 'current');
    await followUpLabel('已订正 · 待独立复评');
    save('student-corrected', corrected);
    await shot(student, 'student-corrected');
    overview = await teacherView(teacher, 'teacher-pending');
    assert.equal(overview.summary.needs_support, 0);
    assert.equal(overview.summary.needs_attention, 1);
    assert.equal(overview.summary.pending_reassessment, 1);
    assert.equal(overview.students.find(item => item.id === 'test_mock_student').pending_reassessment_count, 1);
    assert.equal(overview.students.find(item => item.id === 'test_mock_student2').needs_attention, false);
    await teacher.getByText('1 个知识点已订正，待独立复评', { exact: true }).waitFor();
    checks.push('same-day correction retains one passed check without adding independent evidence; teacher follow-up remains');

    const checked = await answer('test_mock_q1_2', true);
    assert.equal(unit(checked).follow_up.state, 'independently_checked');
    assert.equal(unit(checked).ability.independent_observations, 2);
    assert.equal(unit(checked).status, 'completed');
    assert.ok(unit(checked).ability.estimate < 0.6, 'a low estimate does not permanently retain follow-up');
    await followUpLabel('已通过一次独立检查');
    save('student-independent-check', checked);
    await shot(student, 'student-independent-check');
    overview = await teacherView(teacher, 'teacher-resolved');
    assert.equal(overview.summary.needs_attention, 0);
    assert.equal(overview.summary.pending_reassessment, 0);
    assert.equal(overview.students.find(item => item.id === 'test_mock_student').pending_reassessment_count, 0);
    checks.push('new independent success clears follow-up without claiming mastery or losing completion');

    const completedFailure = await answer('test_mock_q1_1', false);
    assert.equal(unit(completedFailure).status, 'completed');
    assert.equal(unit(completedFailure).follow_up.state, 'needs_correction');
    assert.equal(unit(completedFailure).ability.independent_observations, 2);
    await followUpLabel('作答需订正');
    save('student-completed-failure', completedFailure);
    await shot(student, 'student-completed-failure');
    overview = await teacherView(teacher, 'teacher-completed-failure');
    assert.equal(overview.summary.needs_attention, 1);
    assert.equal(overview.summary.needs_support, 1);

    const completedCorrection = await answer('test_mock_q1_1', true);
    assert.equal(unit(completedCorrection).status, 'completed');
    assert.equal(unit(completedCorrection).follow_up.state, 'awaiting_independent_check');
    assert.equal(unit(completedCorrection).ability.independent_observations, 2);
    assert.notEqual(unit(completedCorrection).follow_up.trigger.id, unit(corrected).follow_up.trigger.id);
    await followUpLabel('已订正 · 待独立复评');
    save('student-completed-correction', completedCorrection);
    await shot(student, 'student-completed-correction');
    overview = await teacherView(teacher, 'teacher-completed-pending');
    assert.equal(overview.summary.needs_support, 0);
    assert.equal(overview.summary.needs_attention, 1);
    assert.equal(overview.summary.pending_reassessment, 1);
    await teacher.getByText('1 个知识点已订正，待独立复评', { exact: true }).waitFor();
    checks.push('failure after completion reopens support; same-day correction retains completed status and independent counts');

    const completedChecked = await answer('test_mock_q1_4', ['6']);
    assert.equal(unit(completedChecked).status, 'completed');
    assert.equal(unit(completedChecked).follow_up.state, 'independently_checked');
    assert.equal(unit(completedChecked).ability.independent_observations, 3);
    assert.equal(unit(completedChecked).follow_up.resolved_by.task_id, 'test_mock_q1_4');
    await followUpLabel('已通过一次独立检查');
    save('student-completed-independent-check', completedChecked);
    await shot(student, 'student-completed-independent-check');
    overview = await teacherView(teacher, 'teacher-completed-resolved');
    assert.equal(overview.summary.needs_attention, 0);
    assert.equal(overview.summary.pending_reassessment, 0);
    checks.push('a fresh fill-blank check resolves the reopened episode while completed progress remains');
    assert.deepEqual(await plan(other), beforeOther);
    for (const value of [failed, corrected, checked, completedFailure, completedCorrection, completedChecked]) {
      assert.ok(!JSON.stringify(value).includes('_retained_events'));
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(executionRequests, []);
    checks.push('other learner unchanged; private evidence absent; no page errors or code execution');
    save('browser-results', { run_id: process.env.CPATHEVAL_E2E_RUN_ID, status: 'passed', kind: 'real_browser_api', fixture: 'test_mock', checks, errors, executionRequests });
    console.log('Learning follow-up browser acceptance passed: ' + evidence);
  } catch (error) {
    save('browser-results', { run_id: process.env.CPATHEVAL_E2E_RUN_ID, status: 'failed', checks, errors, executionRequests, failure: error.message });
    if (student && !student.isClosed()) await shot(student, 'failure').catch(() => {});
    throw error;
  } finally { if (browser) await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
