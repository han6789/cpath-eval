/* Real Chrome/API with test_mock multi-class fixture; no seeded grades or execution. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = process.env.CPATHEVAL_E2E_URL;
const evidence = process.env.CPATHEVAL_E2E_EVIDENCE;
const course = 'test_mock_adaptive_course', edition = 'test_mock_edition_1';
const learner = 'test_mock_student', classroom = 'test_mock_class';
const checks = [], errors = [], executionRequests = [];
let browser, student, teacher;
const save = (name, value) => fs.writeFileSync(path.join(evidence, name + '.json'), JSON.stringify(value, null, 2));
const shot = (page, name) => page.screenshot({ path: path.join(evidence, name + '.png'), fullPage: true });
async function request(page, route) {
  return page.evaluate(async route => {
    const response = await fetch('/api/v1' + route, { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') } });
    return { status: response.status, body: await response.json() };
  }, route);
}
async function api(page, route) {
  const result = await request(page, route);
  assert.equal(result.status, 200, route);
  return result.body.data;
}
const ownPlan = () => api(student, `/courses/${course}/adaptive-plan`);
const profileRoute = (id = learner, classId = classroom, version = edition) =>
  `/teacher/courses/${course}/students/${id}/adaptive-plan?` + new URLSearchParams({ class_id: classId, expected_edition_id: version });
const analytics = (id = learner, classId = classroom) => '/teacher/analytics?' + new URLSearchParams({ course, edition, student: id, class: classId });
async function login(page, credential) {
  await page.goto(base);
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill(credential.username);
  await page.getByRole('textbox', { name: '密码', exact: true }).fill(credential.password);
  await page.getByRole('button', { name: '进入学习空间' }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).waitFor();
}
async function answer(correct) {
  await student.goto(base + `/practice?type=true_false&course=${course}&edition=${edition}&question=test_mock_q1_1`);
  await student.getByRole('radio', { name: correct ? '正确' : '错误', exact: true }).check();
  await student.getByRole('button', { name: '提交作答并查看解析' }).click();
  await student.getByRole('heading', { name: '正确答案', exact: true }).waitFor();
}
function sameEvidence(personal, supervised) {
  assert.equal(supervised.subject.id, learner);
  assert.equal(supervised.class_id, classroom);
  assert.equal(supervised.course_id, personal.course_id);
  assert.equal(supervised.edition_id, personal.edition_id);
  assert.deepEqual(supervised.summary, personal.summary);
  for (const unit of personal.units) {
    const observed = supervised.units.find(value => value.id === unit.id);
    assert.deepEqual(observed.follow_up, unit.follow_up);
    assert.deepEqual(observed.evidence, unit.evidence);
    assert.equal(observed.status, unit.status);
    assert.equal(observed.ability.independent_observations, unit.ability.independent_observations);
    assert.equal(observed.ability.distinct_items, unit.ability.distinct_items);
    if (unit.ability.estimate !== null) assert.ok(Math.abs(observed.ability.estimate - unit.ability.estimate) <= .001);
    else assert.equal(observed.ability.estimate, null);
  }
}
async function main() {
  assert.ok(base && evidence && process.env.CPATHEVAL_E2E_CREDENTIALS, 'use the isolated acceptance runner');
  const credentials = JSON.parse(fs.readFileSync(process.env.CPATHEVAL_E2E_CREDENTIALS, 'utf8'));
  try {
    browser = await chromium.launch({ channel: process.env.CPATHEVAL_E2E_BROWSER || 'chrome', headless: true });
    const pages = await Promise.all([1, 2, 3].map(async () => (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage()));
    [student, teacher] = pages;
    const foreignTeacher = pages[2];
    for (const page of pages) {
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (/\/api\/v1\/(runs|submissions)(\?|$)/.test(request.url()) && request.method() === 'POST') executionRequests.push(request.method()); });
    }
    await login(student, credentials.student);
    await login(teacher, credentials.teacher);
    await login(foreignTeacher, credentials.teacher2);
    const fresh = await ownPlan();
    assert.ok(fresh.units.every(unit => unit.ability.independent_observations === 0));
    sameEvidence(fresh, await api(teacher, profileRoute()));
    checks.push('fresh student and authorized teacher share unknown knowledge evidence, with no seeded grades');

    await teacher.goto(base + analytics());
    const profile = teacher.getByRole('region', { name: '学生知识点画像', exact: true });
    await profile.getByRole('heading', { name: '演示学生的本课知识点画像', exact: true }).waitFor();
    assert.equal(await teacher.locator('.analytics-records tbody tr').count(), 0);
    await answer(false);
    await answer(true);
    await teacher.waitForFunction(() => document.querySelectorAll('.analytics-records tbody tr').length === 2, null, { timeout: 35000 });
    await teacher.waitForFunction(() => document.querySelector('.detail-summary-grid strong')?.textContent === '2', null, { timeout: 35000 });
    checks.push('open teacher page refreshes actual attempt records and counts after student work without navigation or reload');
    const pending = await ownPlan();
    const supervised = await api(teacher, profileRoute());
    sameEvidence(pending, supervised);
    assert.equal(supervised.units[0].follow_up.state, 'awaiting_independent_check');
    save('student-pending', pending);
    save('teacher-profile-pending', supervised);
    await profile.getByText('已订正 · 待独立复评', { exact: true }).waitFor();
    await profile.getByRole('region', { name: '条件判断的学习证据', exact: true }).getByText('尚无足够独立作答，不显示能力分数。', { exact: true }).waitFor();
    await shot(teacher, 'teacher-profile-pending');
    checks.push('real correction appears in per-knowledge teacher profile; unobserved concepts stay unknown');

    await profile.getByRole('article', { name: '变量与表达式的知识点画像', exact: true }).getByRole('link', { name: '在知识地图定位 →', exact: true }).click();
    const mapUrl = new URL(teacher.url());
    for (const [key, value] of Object.entries({ edition, student: learner, class: classroom, map_node: 'test_mock_k1' })) assert.equal(mapUrl.searchParams.get(key), value);
    assert.equal(mapUrl.searchParams.get('center'), 'test_mock_k1');
    await teacher.waitForFunction(() => Number(document.querySelector('.km-canvas')?.getAttribute('data-visible-nodes')) >= 4);
    const teacherMap = teacher.getByRole('complementary', { name: '地图节点详情', exact: true });
    await teacherMap.getByRole('region', { name: '变量与表达式的订正与复评', exact: true }).getByText('已订正 · 待独立复评', { exact: true }).waitFor();
    await shot(teacher, 'teacher-map-pending');
    await student.goto(base + '/graph?' + new URLSearchParams({ course, edition, map_node: 'test_mock_k1' }));
    const studentMap = student.getByRole('complementary', { name: '地图节点详情', exact: true });
    await studentMap.getByRole('region', { name: '变量与表达式的订正与复评', exact: true }).getByText('已订正 · 待独立复评', { exact: true }).waitFor();
    await shot(student, 'student-map-pending');
    checks.push('individual map deep link retains course version, learner, class and knowledge; both maps show the same follow-up');

    await teacher.goto(base + analytics());
    await teacher.getByRole('combobox', { name: '班级筛选', exact: true }).selectOption('test_mock_class2');
    assert.equal(new URL(teacher.url()).searchParams.get('student'), null);
    const classTwo = await api(teacher, `/teacher/overview?course_id=${course}&class_id=test_mock_class2`);
    assert.deepEqual(classTwo.students.map(value => value.id), ['test_mock_student2']);
    assert.equal(classTwo.filter_options.classes.length, 3);
    await teacher.getByRole('combobox', { name: '学生筛选', exact: true }).selectOption('test_mock_student2');
    await teacher.getByRole('heading', { name: '另一位演示学生的本课知识点画像', exact: true }).waitFor();
    assert.equal(await teacher.getByRole('region', { name: '学生知识点画像', exact: true }).getByText('已订正 · 待独立复评', { exact: true }).count(), 0);
    const downloadEvent = teacher.waitForEvent('download');
    await teacher.getByRole('button', { name: '导出学习报告', exact: true }).click();
    const download = await downloadEvent;
    const csvPath = path.join(evidence, 'class2-report.csv');
    await download.saveAs(csvPath);
    const csv = fs.readFileSync(csvPath, 'utf8');
    assert.ok(csv.includes('test_mock_student2'));
    assert.ok(!csv.includes('test_mock_student,'));
    assert.ok(!csv.includes('test_mock_student3'));
    await teacher.reload();
    await teacher.getByRole('heading', { name: '另一位演示学生的本课知识点画像', exact: true }).waitFor();
    await shot(teacher, 'teacher-class2-unknown');
    save('teacher-class2-overview', classTwo);
    checks.push('class selection clears learner; detail and actual CSV download stay in the same class after reload');

    await teacher.getByRole('combobox', { name: '班级筛选', exact: true }).selectOption('test_mock_empty_class');
    const empty = await api(teacher, `/teacher/overview?course_id=${course}&class_id=test_mock_empty_class`);
    assert.deepEqual(empty.students, []);
    await teacher.getByText('本课程还没有可查看的选课学生。', { exact: true }).waitFor();
    assert.equal(await teacher.getByRole('region', { name: '学生知识点画像', exact: true }).count(), 0);
    await shot(teacher, 'teacher-empty-class');
    checks.push('empty class shows zero learners without retaining the previous learner profile');

    await student.goto(base + '/practice?type=true_false&course=test_mock_other_course&edition=test_mock_other_edition&question=test_mock_other_question');
    await student.getByRole('radio', { name: '正确', exact: true }).check();
    await student.getByRole('button', { name: '提交作答并查看解析' }).click();
    await student.getByRole('heading', { name: '正确答案', exact: true }).waitFor();
    const aggregate = await api(teacher, '/teacher/overview');
    const aggregateDetail = await api(teacher, '/teacher/students/' + learner);
    const otherTeacherDetail = await api(foreignTeacher, '/teacher/students/' + learner + '?course_id=test_mock_other_course');
    assert.equal(aggregate.objective.attempt_count, 2);
    assert.equal(aggregateDetail.objective.attempt_count, 2);
    assert.equal(otherTeacherDetail.objective.attempt_count, 1);
    const aggregateCsv = await teacher.evaluate(async () => (await fetch('/api/v1/teacher/report.csv', {
      headers: { Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') },
    })).text());
    const learnerRow = aggregateCsv.split('\n').find(row => row.startsWith(learner + ','));
    assert.ok(learnerRow);
    assert.equal(learnerRow.split(',')[2], '2');
    save('aggregate-permission-results', { visible_attempts: aggregate.objective.attempt_count,
      visible_detail_attempts: aggregateDetail.objective.attempt_count,
      actual_other_teacher_course_attempts: otherTeacherDetail.objective.attempt_count,
      csv_visible_attempts: Number(learnerRow.split(',')[2]) });
    checks.push('unfiltered overview, detail and CSV exclude actual attempts in another teacher class even when own other-course class is empty');

    const denials = {
      different_class: (await request(teacher, profileRoute(learner, 'test_mock_class2'))).status,
      different_teacher: (await request(foreignTeacher, profileRoute())).status,
      foreign_learner: (await request(teacher, profileRoute('test_mock_student3', 'test_mock_foreign_class'))).status,
      student_role: (await request(student, profileRoute())).status,
      obsolete_edition: (await request(teacher, profileRoute(learner, classroom, 'test_mock_stale_edition'))).status,
    };
    assert.deepEqual(denials, { different_class: 404, different_teacher: 404, foreign_learner: 404, student_role: 403, obsolete_edition: 409 });
    sameEvidence(await ownPlan(), await api(teacher, profileRoute()));
    save('permission-results', denials);
    checks.push('same-course cross-teacher, wrong class, student role and stale version are rejected; reads preserve evidence');
    assert.deepEqual(errors, []);
    assert.deepEqual(executionRequests, []);
    save('browser-results', { run_id: process.env.CPATHEVAL_E2E_RUN_ID, status: 'passed', kind: 'real_browser_api', fixture: 'test_mock', checks, errors, executionRequests });
    console.log('Teacher profile acceptance passed: ' + evidence);
  } catch (error) {
    save('browser-results', { run_id: process.env.CPATHEVAL_E2E_RUN_ID, status: 'failed', checks, errors, executionRequests, failure: error.message });
    if (teacher && !teacher.isClosed()) await shot(teacher, 'failure').catch(() => {});
    throw error;
  } finally { if (browser) await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
