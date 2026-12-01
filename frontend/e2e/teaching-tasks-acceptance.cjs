/* Real Chrome/API, fresh test_mock accounts and zero initial attempts; no network mocks or execution. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const base = process.env.CPATHEVAL_E2E_URL;
const evidence = process.env.CPATHEVAL_E2E_EVIDENCE;
const course = 'test_mock_adaptive_course', edition = 'test_mock_edition_1';
const learner = 'test_mock_student', classroom = 'test_mock_class';
const teacherRoute = `/teacher/courses/${course}/teaching-tasks`;
const studentRoute = `/courses/${course}/teaching-tasks`;
const teacherUrl = '/teacher/tasks?' + new URLSearchParams({ course });
const studentUrl = '/tasks?' + new URLSearchParams({ course });
const checks = [], errors = [], executionRequests = [];
const boundaries = [
  'Real Chrome and Uvicorn/Vite, fresh explicitly test_mock SQLite; all scores come from actual objective-page submissions.',
  'Teacher page publishes the targeted task; original practice page performs student answers; task and learner projections use real API responses. One explicitly marked network_fault_injection drops a real committed account response; no server data or learning outcome is mocked.',
  'Teacher page creates a class and a new account, edits class membership and confirms cancellation. Supplementary idempotency, permission and normal draft/review/publication transitions use authenticated production APIs in this isolated fixture.',
  'Judge0, worker, LLM and Embedding are disabled; this run does not replace stage1 live Judge0 evidence or prove classroom learning effects.',
];
let browser, student, teacher;
const save = (name, value) => fs.writeFileSync(path.join(evidence, name + '.json'), JSON.stringify(value, null, 2));
const shot = (page, name) => page.screenshot({ path: path.join(evidence, name + '.png'), fullPage: true });

async function request(page, route, method = 'GET', data) {
  return page.evaluate(async ({ route, method, data }) => {
    const response = await fetch('/api/v1' + route, { method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    return { status: response.status, body: await response.json() };
  }, { route, method, data });
}
async function api(page, route, method = 'GET', data) {
  const response = await request(page, route, method, data);
  assert.ok(response.status >= 200 && response.status < 300, `${method} ${route}: HTTP ${response.status}`);
  return response.body.data;
}
async function login(page, credential) {
  await page.goto(base);
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill(credential.username);
  await page.getByRole('textbox', { name: '密码', exact: true }).fill(credential.password);
  await page.getByRole('button', { name: '进入学习空间', exact: true }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).waitFor();
}
async function answer(id, correct = true, version = edition) {
  const type = id.endsWith('_1') ? 'true_false' : 'single_choice';
  await student.goto(base + '/practice?' + new URLSearchParams({ type, course, edition: version, question: id }));
  if (type === 'true_false') await student.getByRole('radio', { name: correct ? '正确' : '错误', exact: true }).check();
  else await student.getByRole('radio').nth(correct ? 0 : 1).check();
  await student.getByRole('button', { name: '提交作答并查看解析', exact: true }).click();
  await student.getByRole('heading', { name: '正确答案', exact: true }).waitFor();
}
const ownPlan = () => api(student, `/courses/${course}/adaptive-plan`);
const list = (page = teacher) => api(page, page === teacher ? teacherRoute : studentRoute);
const detail = id => api(teacher, `/teacher/teaching-tasks/${id}`);
const recipient = value => value.recipients.find(item => item.student_id === learner);
const taskArticle = (page, title) => page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
const payload = (title, kids = ['test_mock_k1']) => ({ request_id: 'test_mock_' + randomUUID(), title,
  instruction: 'test_mock 阶段3B隔离验收：沿原学习路线完成练习，不将任务完成视为掌握。',
  class_id: classroom, student_ids: [learner], expected_edition_id: edition, knowledge_ids: kids,
  due_at: new Date(Date.now() + 86400000).toISOString() });
async function create(title, kids) { return api(teacher, teacherRoute, 'POST', payload(title, kids)); }
async function editRosterOnPage(ids) {
  await teacher.goto(base + teacherUrl);
  const manager = teacher.locator('section.panel').filter({ has: teacher.getByRole('heading', { name: '班级与成员管理', exact: true }) });
  await manager.getByLabel('管理教学班', { exact: true }).selectOption(classroom);
  const selected = manager.getByRole('checkbox', { name: '演示学生（test_mock_student）', exact: true });
  await selected.setChecked(ids.includes(learner));
  const responseEvent = teacher.waitForResponse(response => response.request().method() === 'PUT' && new URL(response.url()).pathname === `/api/v1/teacher/classes/${classroom}/members`);
  await manager.getByRole('button', { name: '保存班级成员', exact: true }).click();
  const response = await responseEvent;
  assert.ok(response.ok());
  assert.deepEqual((await response.json()).data.members.map(item => item.id), ids);
  await manager.getByText('班级成员已保存，已有学习记录保留。', { exact: true }).waitFor();
}
async function roster(classId, ids) {
  const courseId = classId === 'test_mock_other_empty' ? 'test_mock_other_course' : course;
  const before = await api(teacher, `/teacher/courses/${courseId}/classes`);
  const row = before.classes.find(item => item.id === classId);
  assert.ok(row, 'owned classroom exists');
  return api(teacher, `/teacher/classes/${classId}/members`, 'PUT', { expected_roster_token: row.roster_token, student_ids: ids });
}
function stableEvidence(plan) {
  return plan.units.map(unit => ({ id: unit.id, evidence: unit.evidence,
    observations: unit.ability.independent_observations, distinct_items: unit.ability.distinct_items,
    status: unit.status, follow_up: unit.follow_up }));
}
async function publishNextVersion() {
  const draft = await api(teacher, `/teacher/courses/${course}/editions`, 'POST', { expected_edition_id: edition, origin: 'teacher' });
  assert.equal(draft.status, 'draft');
  assert.equal(draft.base_id, edition);
  assert.equal(draft.current, false);
  assert.equal((await ownPlan()).edition_id, edition, 'creating a draft must retain the student publication');
  const reviewed = await api(teacher, `/teacher/course-editions/${draft.id}/prepare-publication`, 'POST', {
    revision: draft.revision, acknowledge_review: true, reason: 'test_mock task edition freeze acceptance' });
  assert.equal(reviewed.id, draft.id);
  assert.equal(reviewed.status, 'approved');
  assert.equal(reviewed.revision, draft.revision + 2, 'normal preparation explicitly submits and reviews the draft');
  assert.ok(reviewed.reviews.some(item => item.approved && item.reviewer_id === 'test_mock_teacher'));
  assert.equal((await ownPlan()).edition_id, edition, 'teacher review must not switch the student publication');
  const published = await api(teacher, `/teacher/course-editions/${reviewed.id}/publish`, 'POST', { revision: reviewed.revision });
  assert.equal(published.id, draft.id);
  assert.equal(published.status, 'published');
  assert.equal(published.current, true);
  assert.equal(published.revision, reviewed.revision + 1);
  assert.equal((await ownPlan()).edition_id, published.id, 'only explicit publication switches the student edition');
  const transition = value => ({ id: value.id, base_id: value.base_id, revision: value.revision, status: value.status, current: value.current });
  save('normal-reviewed-publication', { previous_edition_id: edition, draft: transition(draft),
    reviewed: { ...transition(reviewed), reviews: reviewed.reviews }, published: transition(published) });
  return published;
}
async function main() {
  assert.ok(base && evidence && process.env.CPATHEVAL_E2E_CREDENTIALS, 'use scripts/test-teaching-tasks.ps1');
  const credentials = JSON.parse(fs.readFileSync(process.env.CPATHEVAL_E2E_CREDENTIALS, 'utf8'));
  try {
    const channel = process.env.CPATHEVAL_E2E_BROWSER || 'chrome';
    browser = await chromium.launch({ ...(channel === 'chromium' ? {} : { channel }), headless: true });
    const pages = await Promise.all([1, 2, 3, 4].map(async () => (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage()));
    [student, teacher] = pages;
    const [, , otherStudent, otherTeacher] = pages;
    for (const page of pages) {
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', item => { if (/\/api\/v1\/(runs|submissions)(\?|$)/.test(item.url()) && item.method() === 'POST') executionRequests.push(item.method()); });
    }
    await login(student, credentials.student);
    await login(teacher, credentials.teacher);
    await login(otherStudent, credentials.student2);
    await login(otherTeacher, credentials.teacher2);
    const fresh = await ownPlan();
    assert.ok(fresh.units.every(unit => unit.ability.independent_observations === 0));
    assert.equal((await list()).total, 0);
    assert.equal((await list(student)).total, 0);
    checks.push('fresh test_mock accounts have zero task records and no seeded knowledge observations');

    await teacher.goto(base + teacherUrl);
    await teacher.getByRole('heading', { name: '教学任务与班级', exact: true }).waitFor();
    const manager = teacher.locator('section.panel').filter({ has: teacher.getByRole('heading', { name: '班级与成员管理', exact: true }) });
    await manager.getByLabel('新教学班名称', { exact: true }).fill('test_mock 浏览器开户验收班');
    const classEvent = teacher.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/v1/teacher/courses/${course}/classes`);
    await manager.getByRole('button', { name: '创建教学班', exact: true }).click();
    const classResponse = await classEvent;
    assert.ok(classResponse.ok());
    const newClass = (await classResponse.json()).data;
    await manager.getByLabel('管理教学班', { exact: true }).selectOption(newClass.id);
    await manager.getByText('为新生创建学生账号并入班', { exact: true }).click();
    const newUsername = 'test_mock_ui_' + randomUUID().replaceAll('-', '').slice(0, 12);
    const newPassword = randomUUID();
    await manager.getByLabel('学生登录名', { exact: true }).fill(newUsername);
    await manager.getByLabel('学生姓名', { exact: true }).fill('test_mock 页面新生');
    await manager.getByLabel('学生初始密码', { exact: true }).fill(newPassword);
    const accountEvent = teacher.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/v1/teacher/classes/${newClass.id}/students`);
    await manager.getByRole('button', { name: '创建学生并加入本班', exact: true }).click();
    const accountResponse = await accountEvent;
    assert.ok(accountResponse.ok());
    const createdRoster = (await accountResponse.json()).data;
    assert.equal(createdRoster.members.length, 1);
    assert.equal(createdRoster.members[0].username, newUsername);
    assert.ok(!JSON.stringify(createdRoster).includes(newPassword), 'no password in public roster response');
    await manager.getByText('学生账号已创建并加入本班。请通过学校认可的方式交付初始密码，学生登录后可在设置中修改。', { exact: true }).waitFor();
    const newPage = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
    await login(newPage, { username: newUsername, password: newPassword });
    const newPlan = await api(newPage, `/courses/${course}/adaptive-plan`);
    assert.ok(newPlan.units.every(unit => unit.ability.independent_observations === 0));
    assert.equal((await api(newPage, studentRoute)).total, 0);
    await newPage.context().close();
    await manager.getByLabel('学生初始密码', { exact: true }).waitFor();
    assert.equal(await manager.getByLabel('学生初始密码', { exact: true }).inputValue(), '');
    await shot(teacher, 'teacher-created-class-and-student');
    save('created-class-public-roster', createdRoster);
    checks.push('teacher creates a classroom and a new student on the page; new account can log in with zero grades and no old task, and public response omits password');

    // Explicit network_fault_injection: commit the real production API request,
    // then lose only its response. Never manufacture a successful account/grade.
    const lostUsername = 'test_mock_lost_' + randomUUID().replaceAll('-', '').slice(0, 12);
    const lostPassword = randomUUID();
    await manager.getByLabel('学生登录名', { exact: true }).fill(lostUsername);
    await manager.getByLabel('学生姓名', { exact: true }).fill('test_mock 响应丢失新生');
    await manager.getByLabel('学生初始密码', { exact: true }).fill(lostPassword);
    const accountPath = `/api/v1/teacher/classes/${newClass.id}/students`;
    let originalAccountRequest;
    await teacher.route('**' + accountPath, async route => {
      originalAccountRequest = route.request().postDataJSON();
      const committed = await route.fetch();
      assert.ok(committed.ok(), 'account must really commit before dropping its response');
      await route.abort('failed');
    });
    await manager.getByRole('button', { name: '创建学生并加入本班', exact: true }).click();
    await manager.getByText('开户结果待确认，原始资料、目标教学班和首次密码已锁定。请先重新读取班级名单，再使用原请求确认开户。', { exact: true }).waitFor();
    await teacher.unroute('**' + accountPath);
    assert.ok(await manager.getByLabel('学生初始密码', { exact: true }).isDisabled());
    assert.ok(await manager.getByLabel('学生登录名', { exact: true }).isDisabled());
    assert.ok(await manager.getByLabel('管理教学班', { exact: true }).isDisabled());
    const confirmAccount = manager.getByRole('button', { name: '使用原请求确认开户', exact: true });
    assert.ok(await confirmAccount.isDisabled(), 'uncertain writes require an explicit successful read');
    await manager.getByRole('button', { name: '重新读取班级名单', exact: true }).click();
    await confirmAccount.waitFor();
    await teacher.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent === '使用原请求确认开户' && !button.disabled));
    const confirmationEvent = teacher.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === accountPath);
    await confirmAccount.click();
    const confirmedAccount = await confirmationEvent;
    assert.ok(confirmedAccount.ok());
    assert.ok(JSON.stringify(confirmedAccount.request().postDataJSON()) === JSON.stringify(originalAccountRequest), 'retry must preserve the complete original account request');
    const confirmedRoster = (await confirmedAccount.json()).data;
    assert.ok(!JSON.stringify(confirmedRoster).includes(lostPassword), 'public account response must omit the initial password');
    await manager.getByText('学生账号已创建并加入本班。请交付首次提交的初始密码，重复确认不会重置密码。学生登录后可在设置中修改。', { exact: true }).waitFor();
    assert.equal(await manager.getByLabel('学生初始密码', { exact: true }).inputValue(), '');
    const lostPage = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
    await login(lostPage, { username: lostUsername, password: lostPassword });
    assert.ok((await api(lostPage, `/courses/${course}/adaptive-plan`)).units.every(unit => unit.ability.independent_observations === 0));
    await lostPage.context().close();
    save('account-response-loss', { fixture: 'test_mock', kind: 'network_fault_injection', real_api_commit: true,
      response_dropped: true, fields_and_class_frozen: true, original_request_preserved: true,
      original_password_login_passed: true, password_absent_from_public_response: true });
    checks.push('explicit network_fault_injection loses a real committed account response; frozen original request is manually reconciled and confirmed, and the first password really logs in');

    const form = teacher.locator('form').filter({ has: teacher.getByLabel('任务名称', { exact: true }) });
    await form.getByLabel('任务名称', { exact: true }).fill('test_mock 定向变量练习');
    await form.getByLabel('任务说明', { exact: true }).fill('请沿原学习路线完成变量检查；订正后仍须独立复评。');
    await form.getByLabel('任务班级', { exact: true }).selectOption(classroom);
    await form.getByRole('checkbox', { name: '演示学生（test_mock_student）', exact: true }).check();
    await form.getByRole('checkbox', { name: '变量与表达式', exact: true }).check();
    await form.getByLabel('截止时间', { exact: true }).fill('2026-12-03T18:00');
    const responseEvent = teacher.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/v1' + teacherRoute);
    await form.getByRole('button', { name: '发布教学任务', exact: true }).click();
    const publicationResponse = await responseEvent;
    assert.ok(publicationResponse.ok());
    const submitted = publicationResponse.request().postDataJSON();
    const published = (await publicationResponse.json()).data;
    assert.deepEqual(published.knowledge_ids, ['test_mock_k1']);
    assert.deepEqual(published.recipients.map(item => item.student_id), [learner]);
    assert.equal(recipient(published).status, 'pending');
    await taskArticle(teacher, published.title).waitFor();
    await shot(teacher, 'teacher-targeted-task-published');
    save('targeted-task-published', published);
    checks.push('teacher actually publishes a version-bound task for one student and one knowledge point through the page');

    await student.goto(base + studentUrl);
    await taskArticle(student, published.title).waitFor();
    const received = (await list(student)).items.find(item => item.id === published.id);
    assert.equal(received.progress.status, 'pending');
    assert.equal(received.progress.total_count, 1);
    assert.equal(received.recipients, undefined);
    await shot(student, 'student-targeted-task-pending');
    await otherStudent.goto(base + studentUrl);
    assert.equal((await list(otherStudent)).items.some(item => item.id === published.id), false);
    assert.equal(await otherStudent.getByRole('heading', { name: published.title, exact: true }).count(), 0);
    checks.push('target student receives the task; non-target same-course learner receives no task or recipient identities');

    await answer('test_mock_q1_1', false);
    const failedTask = await detail(published.id);
    assert.equal(recipient(failedTask).status, 'in_progress');
    assert.equal(recipient(failedTask).completed_count, 0);
    const failedPlan = await ownPlan();
    await answer('test_mock_q1_1', true);
    const correctedPlan = await ownPlan();
    const completed = await detail(published.id);
    assert.equal(recipient(completed).status, 'completed');
    assert.equal(recipient(completed).completed_count, 1);
    assert.equal(correctedPlan.units[0].ability.independent_observations, failedPlan.units[0].ability.independent_observations);
    assert.equal(correctedPlan.units[0].follow_up.state, 'awaiting_independent_check');
    await student.goto(base + studentUrl);
    await taskArticle(student, published.title).getByText(/1\s*\/\s*1/).first().waitFor();
    await taskArticle(teacher, published.title).getByText(/1\s*\/\s*1/).first().waitFor({ timeout: 35000 });
    await shot(student, 'student-task-completed-followup-retained');
    await shot(teacher, 'teacher-task-completed-after-real-answer');
    save('task-real-failure-and-correction', { failedTask, completed, failed_unit: failedPlan.units[0], corrected_unit: correctedPlan.units[0] });
    checks.push('actual failure then correction on original practice page updates both task pages; activity completes without independent evidence or follow-up inflation');

    const replay = await api(teacher, teacherRoute, 'POST', submitted);
    assert.equal(replay.id, published.id);
    const denials = {
      different_body: (await request(teacher, teacherRoute, 'POST', { ...submitted, title: 'test_mock changed duplicate' })).status,
      wrong_recipient: (await request(teacher, teacherRoute, 'POST', { ...payload('test_mock wrong recipient'), student_ids: ['test_mock_student2'] })).status,
      different_teacher: (await request(otherTeacher, `/teacher/teaching-tasks/${published.id}`)).status,
      student_teacher_read: (await request(student, teacherRoute)).status,
      student_cancel: (await request(student, `/teacher/teaching-tasks/${published.id}/cancel`, 'POST', { expected_revision: 0 })).status,
      obsolete_edition: (await request(teacher, teacherRoute, 'POST', { ...payload('test_mock stale'), expected_edition_id: 'test_mock_stale_edition' })).status,
    };
    assert.deepEqual(denials, { different_body: 409, wrong_recipient: 422, different_teacher: 404, student_teacher_read: 403, student_cancel: 403, obsolete_edition: 409 });
    save('task-permission-and-idempotency-results', { replay_preserved_id: true, denials });
    checks.push('same request is idempotent; changed duplicate, wrong class member, cross-teacher, student writes and stale publication are denied');

    const noBackfill = await create('test_mock 发布前成绩不抵扣');
    assert.equal(recipient(noBackfill).status, 'pending');
    const beforeCancel = await ownPlan();
    await taskArticle(teacher, published.title).getByRole('button', { name: '取消任务', exact: true }).click();
    const cancelConfirm = teacher.getByRole('region', { name: '确认取消教学任务', exact: true });
    await cancelConfirm.waitFor();
    assert.equal((await detail(published.id)).status, 'active', 'opening confirmation does not cancel');
    const cancelEvent = teacher.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/v1/teacher/teaching-tasks/${published.id}/cancel`);
    await cancelConfirm.getByRole('button', { name: '确认取消任务', exact: true }).click();
    assert.ok((await cancelEvent).ok());
    const cancelled = await detail(published.id);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(recipient(cancelled).completed_count, 1);
    assert.deepEqual(stableEvidence(await ownPlan()), stableEvidence(beforeCancel));
    await teacher.reload();
    await taskArticle(teacher, published.title).getByText('已取消', { exact: true }).waitFor();
    await shot(teacher, 'teacher-cancelled-task-preserves-learning');
    save('cancel-and-no-history-backfill', { noBackfill, cancelled });
    checks.push('pre-publication attempts do not auto-complete a new task; cancelling retains original learning and task completion facts');

    // Maintain this teacher's authorized contact through a different course, while fully revoking this course.
    await roster('test_mock_other_empty', [learner]);
    const beforeExit = await ownPlan();
    await editRosterOnPage([]);
    assert.equal((await request(student, studentRoute)).status, 404);
    assert.equal((await request(student, `/courses/${course}/adaptive-plan`)).status, 404);
    assert.equal(recipient(await detail(noBackfill.id)).status, 'withdrawn');
    await student.goto(base + studentUrl);
    await shot(student, 'student-withdrawn-course-access-revoked');
    await editRosterOnPage([learner]);
    assert.deepEqual(stableEvidence(await ownPlan()), stableEvidence(beforeExit));
    assert.ok(!(await list(student)).items.some(item => [published.id, noBackfill.id].includes(item.id)));
    assert.equal(recipient(await detail(noBackfill.id)).status, 'withdrawn');
    await student.reload();
    assert.equal(await student.getByRole('heading', { name: noBackfill.title, exact: true }).count(), 0);
    save('roster-lifecycle', { course_denied_after_exit: true, same_learning_facts_after_reentry: true,
      old_task_not_resurrected: true, withdrawn_task: await detail(noBackfill.id) });
    checks.push('leaving the last course class revokes task/plan access, keeps real learning history, and re-entry does not revive the old enrollment task');

    const versionTask = await create('test_mock 课程换版停止任务', ['test_mock_k2']);
    const next = await publishNextVersion();
    assert.notEqual(next.id, edition);
    const stopped = await detail(versionTask.id);
    assert.equal(stopped.status, 'version_changed');
    assert.equal(recipient(stopped).completed_count, 0);
    assert.ok(recipient(stopped).knowledge.every(item => item.href === null));
    await answer('test_mock_q2_1', true, next.id);
    assert.equal(recipient(await detail(versionTask.id)).completed_count, 0);
    assert.equal((await request(teacher, teacherRoute, 'POST', payload('test_mock old version after replacement'))).status, 409);
    await teacher.goto(base + teacherUrl);
    await taskArticle(teacher, versionTask.title).waitFor();
    await student.goto(base + studentUrl);
    await taskArticle(student, versionTask.title).waitFor();
    await shot(teacher, 'teacher-version-changed-task');
    await shot(student, 'student-version-changed-task');
    save('version-change-results', { new_edition_id: next.id, stopped_task: stopped, task_after_new_version_answer: await detail(versionTask.id) });
    checks.push('normal reviewed publication replacement stops old task actions and progress; new-version answers cannot silently complete the old task');

    assert.deepEqual(errors, []);
    assert.deepEqual(executionRequests, []);
    save('browser-results', { run_id: process.env.CPATHEVAL_E2E_RUN_ID, status: 'passed', kind: 'real_browser_api', fixture: 'test_mock', checks, errors, executionRequests, boundaries });
    console.log('Teaching tasks acceptance passed: ' + evidence);
  } catch (error) {
    save('browser-results', { run_id: process.env.CPATHEVAL_E2E_RUN_ID, status: 'failed', checks, errors, executionRequests, boundaries, failure: error.message });
    if (teacher && !teacher.isClosed()) await shot(teacher, 'failure').catch(() => {});
    throw error;
  } finally { if (browser) await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
