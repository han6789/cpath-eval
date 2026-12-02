/* Real Chrome/API, isolated test_mock fixture; zero seeded attempts and no execution mocks. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const base = process.env.CPATHEVAL_E2E_URL;
const evidence = process.env.CPATHEVAL_E2E_EVIDENCE;
const course = 'test_mock_adaptive_course', edition = 'test_mock_edition_1';
const learner = 'test_mock_student', classroom = 'test_mock_class', knowledge = 'test_mock_k1';
const teacherRoute = `/teacher/courses/${course}/teaching-tasks`;
const studentRoute = `/courses/${course}/teaching-tasks`;
const teacherUrl = '/teacher/tasks?' + new URLSearchParams({ course });
const studentUrl = '/tasks?' + new URLSearchParams({ course });
const analyticsUrl = '/teacher/analytics?' + new URLSearchParams({ course, edition, student: learner, class: classroom });
const taskTitle = 'test_mock 变量订正与独立复评';
const feedback = 'test_mock 教师反馈：已核对原题订正和另一道新题的独立成功依据，请继续按课程路线学习。';
const checks = [], errors = [], executionRequests = [];
const boundaries = [
  'Real Chrome against real Uvicorn/Vite and production APIs in a fresh explicitly test_mock SQLite; zero initial attempts, no pre-seeded grades and no network interception.',
  'Teacher discovers actual objective failure in the personal profile and map, publishes the task through UI, and student follows server-provided actions into original practice pages.',
  'Teacher closes with actual UI feedback after an independent new-item success; supplementary authorization, early-close, idempotency and revision probes call real APIs.',
  'JSON retains only allow-listed public references and metric snapshots, never credentials, submitted answers, request bodies, code, hidden tests or private model events.',
  'Judge0, worker, LLM and Embedding are disabled. This objective-task flow does not replace live Judge0 evidence, classroom-effect evidence, or backend-only lifecycle boundary tests.',
  'Course replacement, roster epoch changes and question revision invalidation are not replayed by this browser scenario; their acceptance remains separately identified backend evidence.',
];
let browser, student, teacher;

function assertSafe(value) {
  if (Array.isArray(value)) return value.forEach(assertSafe);
  if (!value || typeof value !== 'object') return;
  const forbidden = new Set(['password', 'token', 'authorization', 'submitted', 'answer', 'answers', 'correct_answer',
    'code', 'hidden_tests', 'tests', 'request_body', 'request_hash', 'review_request_hash', 'review_request_id', '_retained_events']);
  for (const [key, child] of Object.entries(value)) {
    assert.ok(!forbidden.has(key.toLowerCase()), 'evidence contains a non-public field');
    assertSafe(child);
  }
}
function save(name, value) {
  assertSafe(value);
  fs.writeFileSync(path.join(evidence, name + '.json'), JSON.stringify(value, null, 2));
}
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
const ownPlan = () => api(student, `/courses/${course}/adaptive-plan`);
const unit = plan => plan.units.find(item => item.id === knowledge);
const list = page => api(page, page === teacher ? teacherRoute : studentRoute);
const taskDetail = id => api(teacher, `/teacher/teaching-tasks/${id}`);
const progress = task => task.recipients.find(item => item.student_id === learner);
const taskCard = (page, title = taskTitle) => page.getByRole('article', { name: `教学任务：${title}`, exact: true });
const followCard = page => taskCard(page).getByRole('article', { name: '变量与表达式的定向跟进', exact: true });
const followRoute = (task, teacherRead = true, studentId = learner) => teacherRead
  ? `/teacher/teaching-tasks/${task}/follow-ups?` + new URLSearchParams({ student_id: studentId })
  : `/courses/${course}/teaching-tasks/${task}/follow-ups`;
const reviewRoute = (task, follow) => `/teacher/teaching-tasks/${task}/follow-ups/${follow}/review`;
async function followup(page, task) {
  const result = await api(page, followRoute(task, page === teacher));
  assert.equal(result.task_id, task);
  assert.equal(result.student_id, learner);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].knowledge_id, knowledge);
  assertSafe(result);
  assert.ok(!JSON.stringify(result).includes('request_id'), 'follow-up DTO must omit private deduplication metadata');
  return result.items[0];
}
function eventReference(result) {
  return { kind: 'objective', id: result.id, task_id: result.question_id, at: result.created_at };
}
function learningSnapshot(plan) {
  return { course_id: plan.course_id, edition_id: plan.edition_id, mode: plan.mode, round: plan.round,
    current_unit_id: plan.current_unit_id, can_advance: plan.can_advance, summary: plan.summary,
    course_goal_attainment: plan.learning_contract.course_goal_attainment,
    units: plan.units.map(item => ({ id: item.id, status: item.status, reading_complete: item.reading_complete,
      required_checks: item.required_checks, passed_checks: item.passed_checks, evidence: item.evidence,
      ability: { model: item.ability.model, state: item.ability.state, estimate: item.ability.estimate,
        interval: item.ability.interval, independent_observations: item.ability.independent_observations,
        distinct_items: item.ability.distinct_items, effective_evidence: item.ability.effective_evidence },
      follow_up: item.follow_up })) };
}
function followupSnapshot(item) {
  return { id: item.id, knowledge_id: item.knowledge_id, revision: item.revision, state: item.state,
    trigger: item.trigger, correction: item.correction, resolved_by: item.resolved_by,
    can_review: item.can_review, review: item.review, next_action: item.next_action };
}
function taskSnapshot(task) {
  const recipient = progress(task);
  return { id: task.id, course_id: task.course_id, edition_id: task.edition_id, class_id: task.class_id,
    status: task.status, created_at: task.created_at, knowledge_ids: task.knowledge_ids,
    recipient: { student_id: recipient.student_id, status: recipient.status, completed_count: recipient.completed_count,
      total_count: recipient.total_count, follow_up_summary: recipient.follow_up_summary } };
}
async function learningFacts() {
  const plan = await ownPlan();
  const detail = await api(teacher, `/teacher/students/${learner}?` + new URLSearchParams({ course_id: course }));
  return { source_attempt_count: detail.objective.attempt_count, plan: learningSnapshot(plan) };
}
async function answerCurrent(questionId, correct) {
  const location = new URL(student.url());
  assert.equal(location.pathname, '/practice', 'task action must open the original objective practice page');
  assert.equal(location.searchParams.get('question'), questionId);
  assert.equal(location.searchParams.get('course'), course);
  assert.equal(location.searchParams.get('edition'), edition);
  const kind = questionId.endsWith('_1') ? 'true_false' : questionId.endsWith('_2') ? 'single_choice' : 'fill_blank';
  if (kind === 'true_false') await student.getByRole('radio', { name: correct ? '正确' : '错误', exact: true }).check();
  else if (kind === 'single_choice') await student.getByRole('radio').nth(correct ? 0 : 1).check();
  else await student.getByLabel('第 1 空作答', { exact: true }).fill(correct ? '6' : '7');
  const resultEvent = student.waitForResponse(response => response.request().method() === 'POST' &&
    new URL(response.url()).pathname === `/api/v1/questions/${questionId}/answers`);
  await student.getByRole('button', { name: '提交作答并查看解析', exact: true }).click();
  const result = await resultEvent;
  assert.equal(result.status(), 201);
  const data = (await result.json()).data;
  assert.equal(data.question_id, questionId);
  assert.equal(data.correct, correct, 'real fixture response must match the submitted outcome');
  await student.getByRole('heading', { name: '正确答案', exact: true }).waitFor();
  return eventReference(data);
}
async function answer(questionId, correct) {
  const type = questionId.endsWith('_1') ? 'true_false' : questionId.endsWith('_2') ? 'single_choice' : 'fill_blank';
  await student.goto(base + '/practice?' + new URLSearchParams({ type, course, edition, question: questionId }));
  return answerCurrent(questionId, correct);
}
async function openStudentTask() {
  await student.goto(base + studentUrl);
  await taskCard(student).waitFor();
  await followCard(student).waitFor();
}
async function openTeacherTask() {
  await teacher.goto(base + teacherUrl);
  await taskCard(teacher).getByRole('button', { name: '查看演示学生的订正与独立复评', exact: true }).click();
  await followCard(teacher).waitFor();
}
async function unavailableReview(page) {
  const button = followCard(page).getByRole('button', { name: '提交反馈并结案', exact: true });
  assert.ok(await button.count() === 0 || await button.isDisabled(), 'UI must not permit closure without evidence');
}

async function main() {
  assert.ok(base && evidence && process.env.CPATHEVAL_E2E_CREDENTIALS, 'use scripts/test-interventions.ps1');
  const credentials = JSON.parse(fs.readFileSync(process.env.CPATHEVAL_E2E_CREDENTIALS, 'utf8'));
  try {
    const channel = process.env.CPATHEVAL_E2E_BROWSER || 'chrome';
    browser = await chromium.launch({ ...(channel === 'chromium' ? {} : { channel }), headless: true });
    const pages = await Promise.all([1, 2, 3, 4].map(async () =>
      (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage()));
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
    assert.ok(fresh.units.every(item => item.ability.independent_observations === 0));
    assert.equal((await list(teacher)).total, 0);
    assert.equal((await list(student)).total, 0);
    assert.equal(fresh.learning_contract.course_goal_attainment, 'not_evaluated');
    save('fresh-learning', await learningFacts());
    checks.push('fresh test_mock learner has no attempts, no task and no invented course-goal attainment');

    const failedEvent = await answer('test_mock_q1_1', false);
    const failedPlan = await ownPlan();
    assert.equal(unit(failedPlan).follow_up.state, 'needs_correction');
    assert.equal(unit(failedPlan).follow_up.trigger.id, failedEvent.id);
    assert.equal(unit(failedPlan).ability.independent_observations, 1);
    await teacher.goto(base + analyticsUrl);
    const profile = teacher.getByRole('region', { name: '学生知识点画像', exact: true });
    const profilePoint = profile.getByRole('article', { name: '变量与表达式的知识点画像', exact: true });
    await profilePoint.getByText('作答需订正', { exact: true }).waitFor();
    await shot(teacher, '01-teacher-discovers-real-difficulty');
    await profilePoint.getByRole('link', { name: '在知识地图定位 →', exact: true }).click();
    const mapUrl = new URL(teacher.url());
    assert.equal(mapUrl.pathname, `/teacher/courses/${course}/graph`, 'course-scoped teacher map encodes its course in the route');
    for (const [key, value] of Object.entries({ edition, student: learner, class: classroom, map_node: knowledge, center: knowledge }))
      assert.equal(mapUrl.searchParams.get(key), value, 'map must retain the exact supervised learner scope');
    const mapDetail = teacher.getByRole('complementary', { name: '地图节点详情', exact: true });
    await mapDetail.getByText('作答需订正', { exact: true }).waitFor();
    await shot(teacher, '02-map-targets-the-same-learner-and-error');
    await mapDetail.getByRole('link', { name: '安排定向跟进 →', exact: true }).click();
    const taskUrl = new URL(teacher.url());
    for (const [key, value] of Object.entries({ course, edition, student: learner, class: classroom,
      knowledge, follow_up_kind: 'objective', follow_up_id: failedEvent.id }))
      assert.equal(taskUrl.searchParams.get(key), value, 'task entry must retain the fixed actual failure reference');
    const form = teacher.locator('form').filter({ has: teacher.getByLabel('任务名称', { exact: true }) });
    await form.getByLabel('任务名称', { exact: true }).fill(taskTitle);
    await form.getByLabel('任务说明', { exact: true }).fill('沿原题订正，再完成尚未接触的新题；请等待教师核对独立依据后反馈。');
    assert.equal(await form.getByLabel('任务班级', { exact: true }).inputValue(), classroom);
    assert.ok(await form.getByRole('checkbox', { name: '演示学生（test_mock_student）', exact: true }).isChecked());
    assert.ok(await form.getByRole('checkbox', { name: '变量与表达式', exact: true }).isChecked());
    await form.getByRole('checkbox', { name: '我已核对该生与知识点的公开错误依据，并安排订正和独立复评', exact: true }).check();
    const publishEvent = teacher.waitForResponse(response => response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/v1' + teacherRoute);
    await form.getByRole('button', { name: '发布教学任务', exact: true }).click();
    const publishedResponse = await publishEvent;
    assert.ok(publishedResponse.ok());
    const publishedPayload = publishedResponse.request().postDataJSON();
    assert.deepEqual(publishedPayload.follow_ups, [{ student_id: learner, knowledge_id: knowledge,
      trigger: { kind: 'objective', id: failedEvent.id } }]);
    const published = (await publishedResponse.json()).data;
    assert.deepEqual(published.recipients.map(item => item.student_id), [learner]);
    assert.equal(progress(published).status, 'pending');
    const initialFollow = await followup(teacher, published.id);
    assert.equal(initialFollow.state, 'needs_correction');
    assert.equal(initialFollow.trigger.id, failedEvent.id);
    assert.equal(initialFollow.next_action.kind, 'correction');
    assert.equal(initialFollow.review, null);
    assert.deepEqual(learningSnapshot(await ownPlan()), learningSnapshot(failedPlan));
    save('fixed-error-task-published', { failed_event: failedEvent, task: taskSnapshot(published), follow_up: followupSnapshot(initialFollow) });
    await openTeacherTask();
    await shot(teacher, '03-teacher-published-fixed-error-task');
    checks.push('teacher discovers an actual original-page error through profile and map, then publishes an exactly scoped fixed-trigger task without changing learning evidence');

    await openStudentTask();
    await followCard(student).getByRole('link', { name: '完成订正', exact: true }).waitFor();
    await shot(student, '04-student-receives-correction-task');
    await otherStudent.goto(base + studentUrl);
    assert.equal((await list(otherStudent)).items.some(item => item.id === published.id), false);
    assert.equal(await otherStudent.getByRole('heading', { name: taskTitle, exact: true }).count(), 0);
    const reviewPath = reviewRoute(published.id, initialFollow.id);
    const premature = { request_id: 'test_mock_' + randomUUID(), expected_revision: initialFollow.revision,
      feedback: 'test_mock 未达复评依据的拒绝测试' };
    const denials = {
      non_target_read: (await request(otherStudent, followRoute(published.id, false))).status,
      wrong_recipient: (await request(teacher, followRoute(published.id, true, 'test_mock_student2'))).status,
      different_teacher: (await request(otherTeacher, followRoute(published.id))).status,
      student_teacher_read: (await request(student, followRoute(published.id))).status,
      different_teacher_review: (await request(otherTeacher, reviewPath, 'POST', premature)).status,
      student_review: (await request(student, reviewPath, 'POST', premature)).status,
      before_correction: (await request(teacher, reviewPath, 'POST', premature)).status,
    };
    assert.deepEqual(denials, { non_target_read: 404, wrong_recipient: 404, different_teacher: 404,
      student_teacher_read: 403, different_teacher_review: 404, student_review: 403, before_correction: 409 });
    await unavailableReview(teacher);
    checks.push('non-target learner and other teacher cannot read or close this follow-up; learner-role writes and closure before correction are rejected');

    const correctionLink = followCard(student).getByRole('link', { name: '完成订正', exact: true });
    assert.equal(await correctionLink.getAttribute('href'), initialFollow.next_action.href);
    await correctionLink.click();
    const correctedEvent = await answerCurrent('test_mock_q1_1', true);
    const correctedPlan = await ownPlan();
    const correctedTask = await taskDetail(published.id);
    const correctedFollow = await followup(teacher, published.id);
    assert.equal(progress(correctedTask).status, 'completed');
    assert.equal(progress(correctedTask).completed_count, 1);
    assert.equal(correctedFollow.state, 'awaiting_independent_check');
    assert.equal(correctedFollow.correction.id, correctedEvent.id);
    assert.equal(correctedFollow.trigger.id, failedEvent.id);
    assert.equal(correctedFollow.resolved_by, null);
    assert.equal(correctedFollow.can_review, false);
    assert.equal(correctedFollow.review, null);
    assert.equal(unit(correctedPlan).follow_up.state, 'awaiting_independent_check');
    const posteriorFacts = plan => {
      const { model, estimate, interval, independent_observations, distinct_items, effective_evidence } = unit(plan).ability;
      return { model, estimate, interval, independent_observations, distinct_items, effective_evidence };
    };
    assert.deepEqual(posteriorFacts(correctedPlan), posteriorFacts(failedPlan),
      'immediate same-item correction must not inflate the Bayesian evidence');
    assert.equal(unit(correctedPlan).passed_checks, 1);
    assert.equal(unit(correctedPlan).status, 'current');
    denials.after_correction_without_independence = (await request(teacher, reviewPath, 'POST', {
      ...premature, request_id: 'test_mock_' + randomUUID(), expected_revision: correctedFollow.revision })).status;
    assert.equal(denials.after_correction_without_independence, 409);
    await openTeacherTask();
    await unavailableReview(teacher);
    await openStudentTask();
    await taskCard(student).getByText('活动已完成', { exact: true }).first().waitFor();
    const independentLink = followCard(student).getByRole('link', { name: '进行独立复评', exact: true });
    await independentLink.waitFor();
    assert.equal(await independentLink.getAttribute('href'), correctedFollow.next_action.href);
    assert.equal(correctedFollow.next_action.kind, 'independent_check');
    assert.equal(new URL(correctedFollow.next_action.href, base).searchParams.get('question'), 'test_mock_q1_2',
      'fixture must offer its distinct unexposed second question through the server action');
    await shot(student, '05-activity-completed-independent-check-remains');
    save('corrected-activity-not-independent', { task: taskSnapshot(correctedTask), follow_up: followupSnapshot(correctedFollow),
      correction_event: correctedEvent, learning: learningSnapshot(correctedPlan) });
    checks.push('original-item correction completes task activity while preserving the fixed error, Bayesian observations and pending independent-check action; early closure still fails');

    await independentLink.click();
    const independentEvent = await answerCurrent('test_mock_q1_2', true);
    const independentPlan = await ownPlan();
    const readyFollow = await followup(teacher, published.id);
    assert.equal(readyFollow.state, 'awaiting_teacher_feedback');
    assert.equal(readyFollow.can_review, true);
    assert.equal(readyFollow.review, null, 'independent success must not manufacture a teacher review');
    assert.equal(readyFollow.trigger.id, failedEvent.id);
    assert.equal(readyFollow.correction.id, correctedEvent.id);
    assert.equal(readyFollow.resolved_by.id, independentEvent.id);
    assert.equal(readyFollow.resolved_by.task_id, 'test_mock_q1_2');
    assert.equal(readyFollow.next_action.kind, 'teacher_feedback');
    assert.equal(unit(independentPlan).ability.independent_observations, 2);
    assert.equal(unit(independentPlan).ability.distinct_items, 2);
    assert.equal(unit(independentPlan).passed_checks, 2);
    assert.equal(unit(independentPlan).status, 'completed');
    assert.equal(unit(independentPlan).follow_up.state, 'independently_checked');
    await openStudentTask();
    await shot(student, '06-independent-success-awaits-teacher-feedback');
    save('independent-success-awaits-feedback', { independent_event: independentEvent,
      follow_up: followupSnapshot(readyFollow), learning: learningSnapshot(independentPlan) });
    checks.push('a real distinct new-item success adds one independent observation, naturally advances the original checkpoint and only enables teacher feedback');

    const beforeClose = await learningFacts();
    assert.equal(beforeClose.source_attempt_count, 3);
    await openTeacherTask();
    await followCard(teacher).getByLabel('教师反馈', { exact: true }).fill(feedback);
    await followCard(teacher).getByRole('checkbox', { name: '我已核对独立复评依据，提交反馈并结案', exact: true }).check();
    await shot(teacher, '07-teacher-checks-real-independent-evidence');
    const reviewEvent = teacher.waitForResponse(response => response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/v1' + reviewPath);
    await followCard(teacher).getByRole('button', { name: '提交反馈并结案', exact: true }).click();
    const reviewedResponse = await reviewEvent;
    assert.ok(reviewedResponse.ok());
    const reviewedPayload = reviewedResponse.request().postDataJSON();
    const reviewed = (await reviewedResponse.json()).data;
    assert.equal(reviewed.state, 'closed');
    assert.equal(reviewed.revision, readyFollow.revision + 1);
    assert.equal(reviewed.can_review, false);
    assert.equal(reviewed.review.feedback, feedback);
    assert.equal(reviewed.review.reviewer_id, 'test_mock_teacher');
    assert.ok(reviewed.review.reviewed_at && reviewed.review.checked_at && reviewed.review.model);
    assert.equal(reviewed.review.trigger.id, failedEvent.id);
    assert.equal(reviewed.review.correction.id, correctedEvent.id);
    assert.equal(reviewed.review.resolved_by.id, independentEvent.id);
    const afterClose = await learningFacts();
    assert.deepEqual(afterClose, beforeClose, 'teacher closure cannot add attempts, change Bayesian estimates or move original learning progress');
    const replay = await api(teacher, reviewPath, 'POST', reviewedPayload);
    assert.deepEqual(replay.review, reviewed.review);
    assert.equal(replay.revision, reviewed.revision);
    denials.changed_review_request = (await request(teacher, reviewPath, 'POST', { ...reviewedPayload,
      feedback: 'test_mock 修改已使用请求的反馈' })).status;
    denials.stale_review_revision = (await request(teacher, reviewPath, 'POST', { ...reviewedPayload,
      request_id: 'test_mock_' + randomUUID() })).status;
    assert.equal(denials.changed_review_request, 409);
    assert.equal(denials.stale_review_revision, 409);
    assert.deepEqual(await learningFacts(), beforeClose);
    save('teacher-feedback-closed', { follow_up: followupSnapshot(reviewed), before_close: beforeClose,
      after_close: afterClose, replay_preserved_revision_and_review: true });
    save('permission-and-conflict-results', denials);
    await followCard(teacher).getByText(feedback, { exact: true }).waitFor();
    await shot(teacher, '08-teacher-feedback-closed');
    checks.push('teacher enters actual feedback and closes once from independently checked evidence; idempotent replay is stable, altered content and stale revision fail, and source attempts/Bayes/learning progress stay identical');

    await openStudentTask();
    const studentClosed = await followup(student, published.id);
    assert.equal(studentClosed.state, 'closed');
    assert.deepEqual(studentClosed.review, reviewed.review);
    await followCard(student).getByText('已结案', { exact: true }).waitFor();
    await followCard(student).getByText(feedback, { exact: true }).waitFor();
    assert.ok((await followCard(student).innerText()).includes(new Date(reviewed.review.reviewed_at).toLocaleString('zh-CN')),
      'student must see the actual review time');
    await shot(student, '09-student-reads-persisted-teacher-feedback');
    save('student-feedback-visible', { state: studentClosed.state, review: studentClosed.review,
      same_teacher_feedback: true, review_time_visible: true });
    assert.equal((await request(otherStudent, followRoute(published.id, false))).status, 404);
    checks.push('student actually reads the same persisted feedback and review time; a non-target learner cannot retrieve it');

    const newFailure = await answer('test_mock_q1_4', false);
    const laterPlan = await ownPlan();
    const historicalFollow = await followup(student, published.id);
    assert.equal(unit(laterPlan).follow_up.state, 'needs_correction');
    assert.equal(unit(laterPlan).follow_up.trigger.id, newFailure.id);
    assert.equal(unit(laterPlan).passed_checks, unit(independentPlan).passed_checks);
    assert.equal(unit(laterPlan).status, unit(independentPlan).status);
    assert.equal(historicalFollow.state, 'closed');
    assert.equal(historicalFollow.trigger.id, failedEvent.id);
    assert.deepEqual(historicalFollow.review, reviewed.review, 'later trouble must not overwrite the historical teacher feedback');
    assert.equal(historicalFollow.revision, reviewed.revision);
    assert.equal(progress(await taskDetail(published.id)).status, 'completed');
    await openStudentTask();
    await followCard(student).getByText(feedback, { exact: true }).waitFor();
    await shot(student, '10-new-difficulty-keeps-old-feedback');
    await teacher.goto(base + analyticsUrl);
    await teacher.getByRole('article', { name: '变量与表达式的知识点画像', exact: true }).getByText('作答需订正', { exact: true }).waitFor();
    await shot(teacher, '11-teacher-sees-new-separate-difficulty');
    save('new-difficulty-preserves-closed-history', { new_failure: newFailure, current_learning: learningSnapshot(laterPlan),
      historical_follow_up: followupSnapshot(historicalFollow), source_attempt_count: (await learningFacts()).source_attempt_count });
    checks.push('a later real failure appears as a new adaptive difficulty while completed activity, original fixed trigger and closed teacher feedback remain intact');

    assert.deepEqual(errors, []);
    assert.deepEqual(executionRequests, []);
    save('browser-results', { run_id: process.env.CPATHEVAL_E2E_RUN_ID, status: 'passed', kind: 'real_browser_api',
      fixture: 'test_mock', checks, errors, executionRequests, boundaries });
    console.log('Intervention acceptance passed: ' + evidence);
  } catch (error) {
    save('browser-results', { run_id: process.env.CPATHEVAL_E2E_RUN_ID, status: 'failed', checks, errors,
      executionRequests, boundaries, failure: error.message });
    if (teacher && !teacher.isClosed()) await shot(teacher, 'failure-teacher').catch(() => {});
    if (student && !student.isClosed()) await shot(student, 'failure-student').catch(() => {});
    throw error;
  } finally { if (browser) await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
