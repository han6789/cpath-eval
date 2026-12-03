/* test_mock: real Chrome/API, published prerequisites and actual objective attempts; no judge or intercepted requests. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = process.env.CPATHEVAL_E2E_URL;
const evidence = process.env.CPATHEVAL_E2E_EVIDENCE;
const course = 'test_mock_adaptive_course', edition = 'test_mock_edition_1';
const learner = 'test_mock_student', classroom = 'test_mock_class';
const checks = [], errors = [], executionRequests = [];
let browser;
function save(name, value) { fs.writeFileSync(path.join(evidence, name + '.json'), JSON.stringify(value, null, 2)); }
async function shot(page, name) { await page.screenshot({ path: path.join(evidence, name + '.png'), fullPage: true }); }
async function api(page, route) {
  return page.evaluate(async route => {
    const response = await fetch('/api/v1' + route, { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') } });
    if (!response.ok) return { test_mock_http_status: response.status };
    return (await response.json()).data;
  }, route);
}
const plan = page => api(page, `/courses/${course}/adaptive-plan`);
const target = value => value.units.find(item => item.id === 'test_mock_k3');
function facts(value) {
  return { revision: value.revision, mode: value.mode, round: value.round, summary: value.summary, goal: value.learning_contract.course_goal_attainment,
    units: value.units.map(unit => ({ id: unit.id, status: unit.status, passed: unit.passed_checks, required: unit.required_checks,
      evidence: unit.evidence, independent: unit.ability.independent_observations, distinct: unit.ability.distinct_items, follow_up: unit.follow_up })) };
}
async function login(page, user) {
  await page.goto(base);
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill(user.username);
  await page.getByRole('textbox', { name: '密码', exact: true }).fill(user.password);
  await page.getByRole('button', { name: '进入学习空间', exact: true }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).waitFor();
}
async function answer(page, point, difficulty, correct) {
  const question = `test_mock_q${point}_${difficulty}`;
  const type = difficulty === 1 ? 'true_false' : 'single_choice';
  await page.goto(base + '/practice?' + new URLSearchParams({ course, edition, type, question }));
  const submit = page.getByRole('button', { name: '提交作答并查看解析', exact: true });
  await submit.waitFor();
  if (difficulty === 1) await page.getByRole('radio', { name: correct ? '正确' : '错误', exact: true }).check();
  else await page.getByRole('radio').nth(correct ? 0 : 1).check();
  const result = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/v1/questions/${question}/answers`);
  await submit.click();
  const response = await result;
  assert.equal(response.status(), 201);
  assert.equal((await response.json()).data.correct, correct);
  await page.getByRole('heading', { name: '正确答案', exact: true }).waitFor();
}
async function openCandidatePanel(page) {
  await page.goto(base + `/courses/${course}/plan?edition=${edition}`);
  const unit = page.locator('#learning-unit-test_mock_k3');
  await unit.waitFor();
  if (await unit.getAttribute('open') === null) await unit.locator(':scope > summary').click();
  const panel = unit.getByRole('region', { name: '循环与累加的先修检查候选', exact: true });
  await panel.waitFor();
  return panel;
}
async function main() {
  assert.ok(base && evidence && process.env.CPATHEVAL_E2E_CREDENTIALS, 'use scripts/test-remediation.ps1');
  const credentials = JSON.parse(fs.readFileSync(process.env.CPATHEVAL_E2E_CREDENTIALS, 'utf8'));
  try {
    const channel = process.env.CPATHEVAL_E2E_BROWSER || 'chrome';
    browser = await chromium.launch({ ...(channel === 'chromium' ? {} : { channel }), headless: true });
    const pages = await Promise.all([1, 2, 3].map(async () => (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage()));
    const [student, teacher, other] = pages;
    for (const page of pages) {
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (/\/api\/v1\/(runs|submissions)(\?|$)/.test(request.url()) && request.method() === 'POST') executionRequests.push('POST'); });
    }
    await login(student, credentials.student); await login(teacher, credentials.teacher); await login(other, credentials.student2);
    const fresh = await plan(student), otherBefore = facts(await plan(other));
    assert.ok(fresh.units.every(unit => unit.ability.independent_observations === 0 && !unit.remediation));
    assert.equal(fresh.learning_contract.course_goal_attainment, 'not_evaluated');
    save('01-fresh-no-diagnosis', facts(fresh));
    checks.push('fresh isolated course has no invented evidence, diagnosis, or course-goal attainment');

    for (const point of [1, 2]) for (const difficulty of [1, 2]) await answer(student, point, difficulty, true);
    const admitted = await plan(student);
    assert.equal(target(admitted).status, 'current');
    assert.ok(admitted.units.slice(0, 2).every(unit => unit.status === 'completed'));
    await answer(student, 3, 1, false);
    const failed = await plan(student), remediation = target(failed).remediation;
    assert.equal(target(failed).follow_up.state, 'needs_correction');
    assert.deepEqual(remediation.candidates.map(item => item.knowledge_id), ['test_mock_k2', 'test_mock_k1']);
    assert.deepEqual(remediation.candidates.map(item => item.depth), [1, 2]);
    assert.ok(remediation.candidates.every(item => item.evidence_state === 'recent_success'));
    assert.equal(remediation.common_patterns[0].observed, false);
    let panel = await openCandidatePanel(student);
    await panel.getByText(/近期有独立成功，可作反证/).first().waitFor();
    await panel.getByText('课程整理的常见困难候选', { exact: true }).click();
    await panel.getByText('以下为教师整理的课程关联，尚未观察为该生的错因。', { exact: true }).waitFor();
    save('02-real-failure-prerequisite-candidates', { facts: facts(failed), remediation });
    await shot(student, '02-student-bounded-prerequisite-candidates');
    checks.push('actual downstream failure backtraces two published prerequisite levels and preserves prior success as counterevidence');

    await teacher.goto(base + '/teacher/analytics?' + new URLSearchParams({ course, edition, student: learner, class: classroom }));
    const teacherPanel = teacher.getByRole('region', { name: '循环与累加的先修检查候选', exact: true });
    await teacherPanel.waitFor();
    const teacherPlan = await api(teacher, `/teacher/courses/${course}/students/${learner}/adaptive-plan?class_id=${classroom}&expected_edition_id=${edition}`);
    assert.deepEqual(target(teacherPlan).remediation, remediation);
    await shot(teacher, '03-teacher-same-prerequisite-candidates');
    const checkLink = teacherPanel.getByRole('link', { name: '安排条件判断的普通检查 →', exact: true });
    const checkUrl = new URL(await checkLink.getAttribute('href'), base);
    assert.equal(checkUrl.pathname, '/teacher/tasks');
    assert.equal(checkUrl.searchParams.get('student'), learner);
    assert.equal(checkUrl.searchParams.get('knowledge'), 'test_mock_k2');
    assert.equal(checkUrl.searchParams.has('follow_up_id'), false);
    await checkLink.click();
    await teacher.getByRole('textbox', { name: '任务名称', exact: true }).waitFor();
    assert.equal(await teacher.getByRole('region', { name: '固定跟进错误依据', exact: true }).count(), 0);
    assert.equal(await teacher.getByRole('checkbox', { name: /条件判断/ }).isChecked(), true);
    checks.push('teacher profile reads the same projection and opens ordinary prerequisite practice without borrowing the downstream error trigger');

    await teacher.goto(base + `/teacher/courses/${course}/graph?` + new URLSearchParams({ edition, student: learner, class: classroom, map_node: 'test_mock_k3', center: 'test_mock_k3', map_open: 'test_mock_s3' }));
    await teacher.getByRole('complementary', { name: '地图节点详情', exact: true }).getByRole('region', { name: '循环与累加的先修检查候选', exact: true }).waitFor();
    await shot(teacher, '04-map-same-personal-prerequisite-candidates');
    const afterReads = await plan(student);
    assert.deepEqual(facts(afterReads), facts(failed));
    assert.deepEqual(facts(await plan(other)), otherBefore);
    const denied = await api(teacher, `/teacher/courses/${course}/students/${learner}/adaptive-plan?class_id=test_mock_foreign_class`);
    assert.equal(denied.test_mock_http_status, 404);
    const deniedRole = await api(student, `/teacher/courses/${course}/students/${learner}/adaptive-plan?class_id=${classroom}`);
    assert.equal(deniedRole.test_mock_http_status, 403);
    save('04-read-only-and-scope', { facts_before: facts(failed), facts_after: facts(afterReads), unrelated_learner_unchanged: true, forbidden_scope_status: denied.test_mock_http_status, student_role_status: deniedRole.test_mock_http_status });
    checks.push('map uses the same learner scope; repeated reads leave learning facts unchanged and unauthorized class scope is denied');

    await answer(student, 3, 1, true);
    const corrected = await plan(student);
    assert.equal(target(corrected).follow_up.state, 'awaiting_independent_check');
    assert.equal(target(corrected).ability.independent_observations, target(failed).ability.independent_observations);
    assert.equal(target(corrected).remediation.trigger.id, remediation.trigger.id);
    await openCandidatePanel(student);
    await shot(student, '05-correction-retains-candidates-and-independent-check');
    await answer(student, 3, 2, true);
    const checked = await plan(student);
    assert.equal(target(checked).follow_up.state, 'independently_checked');
    assert.equal(target(checked).remediation, null);
    assert.equal(target(checked).status, 'completed');
    save('05-correction-and-independent-check', { corrected: facts(corrected), checked: facts(checked), remediation_after_check: target(checked).remediation });
    checks.push('same-item correction retains pending support without an extra independent observation; distinct successful check removes current candidates');

    assert.deepEqual(errors, []); assert.deepEqual(executionRequests, []);
    save('browser-results', { run_id: process.env.CPATHEVAL_E2E_RUN_ID, status: 'passed', kind: 'real_browser_api', fixture: 'test_mock', checks, errors, executionRequests,
      boundaries: ['Fresh isolated test_mock SQLite, zero initial attempts and real Chrome/Uvicorn/Vite with production APIs; no network interception.',
        'Actual objective-page successes, failure, correction and independent success; course ErrorPattern fixture is authored content, never a student diagnosis.',
        'No code, answers, hidden tests, credentials, private model events, or request bodies retained in evidence JSON.',
        'Judge0/worker/LLM/Embedding disabled. This does not replace stage1 formal Judge0, PostgreSQL, production load/deployment or teaching-effect evidence.',
        'Unknown prerequisites, graph truncation/cycles and malformed graphs are covered by automated tests rather than this browser scenario.'] });
  } catch (error) {
    if (browser) for (const [i, context] of browser.contexts().entries()) for (const page of context.pages()) await shot(page, `failed-context-${i}`).catch(() => {});
    save('browser-results', { run_id: process.env.CPATHEVAL_E2E_RUN_ID, status: 'failed', fixture: 'test_mock', checks, errors, executionRequests, failure: String(error.message || error) });
    throw error;
  } finally { if (browser) await browser.close(); }
}
main().catch(error => { console.error(error.message || error); process.exitCode = 1; });
