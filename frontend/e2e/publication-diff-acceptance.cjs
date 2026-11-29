/* Real browser + API over a fresh test_mock fixture. No interception, worker or code execution. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '../..');
const base = process.env.CPATHEVAL_E2E_URL || 'http://127.0.0.1:5183';
const runId = process.env.CPATHEVAL_E2E_RUN_ID || new Date().toISOString().replace(/[:.]/g, '') + '-' + randomUUID();
const evidence = process.env.CPATHEVAL_E2E_EVIDENCE || path.join(root, 'output/playwright/publication-diff', runId);
const course = 'test_mock_adaptive_course', publishedId = 'test_mock_edition_1', sectionId = 'test_mock_s1';
const checks = [], errors = [];
const boundaries = [
  'All accounts, content and databases are explicitly test_mock; real browser and API, no response interception.',
  'Teacher UI performs the body edit, review and final publish; real API prepares draft copies, removes a soon-private lesson resource link, changes structure/visibility and creates the first-publication fixture.',
  'Published fixture resource gaps are initialized with the production compute_gaps function, matching a real save; the initial inconsistent-fixture failed run is retained separately.',
  'The unsaved-body scenario has an incomplete local title, deliberately preventing the normal 1.8-second valid-draft autosave.',
  'No model, embedding, worker, Judge0, student-code execution, business database or classroom learning-effect assessment is used.',
];
let credentials;

function writeResult(status, extra = {}) {
  fs.writeFileSync(path.join(evidence, 'browser-results.json'), JSON.stringify({
    run_id: runId, status, kind: 'real_browser_api', fixture: 'test_mock', code_execution: 'disabled',
    checks, errors, boundaries, ...extra,
  }, null, 2));
}
function save(name, data) {
  fs.writeFileSync(path.join(evidence, name + '.json'), JSON.stringify(data, null, 2));
}
async function api(page, route, method = 'GET', data) {
  return page.evaluate(async ({ route, method, data }) => {
    const response = await fetch('/api/v1' + route, {
      method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const body = await response.json();
    return { status: response.status, ...body };
  }, { route, method, data });
}
async function getEdition(page, id) {
  const result = await api(page, '/teacher/course-editions/' + id);
  assert.equal(result.status, 200, JSON.stringify(result));
  return result.data;
}
async function getDiff(page, edition) {
  const result = await api(page, `/teacher/course-editions/${edition.id}/publication-diff?expected_revision=${edition.revision}`);
  assert.equal(result.status, 200, JSON.stringify(result));
  return result.data;
}
async function login(page, role) {
  await page.goto(base);
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill(credentials[role].username);
  await page.getByRole('textbox', { name: '密码', exact: true }).fill(credentials[role].password);
  await page.getByRole('button', { name: '进入学习空间', exact: true }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).waitFor();
}
function editorPath(edition, workspace = 'release', courseId = course) {
  return `/teacher/courses/${courseId}/curriculum?edition=${edition.id}&tool=edit&editor=${workspace}&section=${sectionId}`;
}
async function shot(page, name, fullPage = true) {
  await page.screenshot({ path: path.join(evidence, name + '.png'), fullPage });
}
async function waitDiff(page) {
  await page.locator('.publication-diff[aria-busy="false"] .publication-diff-summary').waitFor();
  return page.getByRole('region', { name: '本次改动', exact: true });
}
async function workspace(page, name) {
  await page.locator('[aria-label="课程编辑区域"]').getByRole('button', { name, exact: true }).click();
}
async function studentLesson(page) {
  const result = await api(page, `/courses/${course}/sections/${sectionId}/lesson`);
  assert.equal(result.status, 200, JSON.stringify(result));
  return result.data;
}
async function eventually(read, test, message) {
  const deadline = Date.now() + 15000;
  let value;
  do {
    value = await read();
    if (test(value)) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  assert.fail(message + ': ' + JSON.stringify(value));
}
async function nativeDialogChecks(page, student, dialog, confirm, trigger, edition) {
  const writes = [];
  const observe = request => {
    if (request.method() === 'POST' && request.url().endsWith(`/teacher/course-editions/${edition.id}/publish`)) writes.push('publish');
  };
  const metrics = () => dialog.evaluate(element => {
    const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom,
      viewport_width: innerWidth, viewport_height: innerHeight, client_height: element.clientHeight,
      scroll_height: element.scrollHeight, scroll_top: element.scrollTop, overflow_y: style.overflowY,
      document_width: document.documentElement.scrollWidth };
  });
  const fits = (value, label) => {
    assert.ok(value.x >= -1 && value.y >= -1 && value.right <= value.viewport_width + 1 && value.bottom <= value.viewport_height + 1,
      label + ' dialog must remain inside the viewport: ' + JSON.stringify(value));
    assert.ok(value.document_width <= value.viewport_width + 1, label + ' must not overflow the document horizontally');
  };
  page.on('request', observe);
  try {
    const desktop = await metrics();
    fits(desktop, 'desktop');
    assert.ok(Math.abs(desktop.x + desktop.width / 2 - desktop.viewport_width / 2) <= 3, 'desktop dialog must be horizontally centered');
    assert.ok(Math.abs(desktop.y + desktop.height / 2 - desktop.viewport_height / 2) <= 3, 'desktop dialog must be vertically centered');
    await shot(page, 'publication-confirmation-centered-desktop', false);
    const checkbox = dialog.getByRole('checkbox');
    await checkbox.check();
    assert.equal(await confirm.isEnabled(), true);
    await checkbox.focus();
    const focusSteps = [];
    for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      const focus = await dialog.evaluate(element => ({ inside: element.contains(document.activeElement),
        tag: document.activeElement?.tagName, text: document.activeElement?.textContent?.slice(0, 80) || '' }));
      focusSteps.push({ key, ...focus });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await metrics();
    fits(mobile, '390px');
    await shot(page, 'publication-confirmation-mobile', false);
    await page.setViewportSize({ width: 390, height: 280 });
    await dialog.evaluate(element => { element.scrollTop = 0; });
    const short = await metrics();
    fits(short, 'short viewport');
    assert.ok(short.scroll_height > short.client_height + 1, 'short dialog must have internal scrollable content');
    assert.ok(['auto', 'scroll'].includes(short.overflow_y), 'short dialog must permit internal vertical scrolling');
    await page.mouse.move(short.x + short.width / 2, short.y + short.height / 2);
    await page.mouse.wheel(0, 1800);
    await eventually(() => dialog.evaluate(element => element.scrollTop), value => value > 0, 'mouse wheel must scroll inside the short dialog');
    const action = await confirm.boundingBox();
    assert.ok(action && action.y >= -1 && action.y + action.height <= 281 && action.x >= -1 && action.x + action.width <= 391,
      'final confirmation action must be reachable inside the short viewport: ' + JSON.stringify(action));
    await shot(page, 'publication-confirmation-short-scrolled', false);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await eventually(() => trigger.evaluate(element => document.activeElement === element), Boolean, 'Escape must return focus to the publication trigger');
    const unchanged = await getEdition(page, edition.id);
    assert.equal(unchanged.status, 'approved');
    assert.equal(unchanged.revision, edition.revision, 'Escape must not write the candidate edition');
    assert.equal((await studentLesson(student)).edition_id, publishedId, 'Escape must not switch the student publication');
    assert.deepEqual(writes, [], 'Escape must not send a publish request');
    save('publication-confirmation-native-checks', { desktop, mobile, short, short_action: action,
      focus_steps: focusSteps, escape_publish_requests: writes.length, escape_kept_edition_revision: true,
      escape_kept_student_publication: true, focus_returned_to_trigger: true,
      body_boundary_steps: focusSteps.filter(step => !step.inside && step.tag === 'BODY').length });
    assert.ok(focusSteps.every(step => step.inside || step.tag === 'BODY'),
      'native modal Tab must not reach background controls: ' + JSON.stringify(focusSteps));
    checks.push('native publication dialog is centered, fits 390px, scrolls internally in a 280px-high viewport and keeps confirmation reachable');
    checks.push('native modal forward/backward Tab cannot reach background controls; Escape sends no publish request, keeps v1 and returns focus to its trigger');
    boundaries.push('Native dialog Tab may produce activeElement=BODY at the browser focus boundary; full focus paths are recorded, and background controls must remain unreachable.');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await trigger.click();
    await dialog.waitFor();
    assert.equal(await checkbox.isChecked(), false, 'reopened confirmation must require a fresh acknowledgement');
    assert.equal(await confirm.isDisabled(), true);
  } finally {
    page.off('request', observe);
  }
}

async function main() {
  fs.mkdirSync(evidence, { recursive: true });
  writeResult('running');
  console.log('Publication browser evidence: ' + evidence);
  let browser, page;
  try {
    if (!process.env.CPATHEVAL_E2E_CREDENTIALS) throw new Error('Use scripts/test-publication.ps1 or provide a fresh isolated test_mock credentials file.');
    credentials = JSON.parse(fs.readFileSync(process.env.CPATHEVAL_E2E_CREDENTIALS, 'utf8'));
    const channel = process.env.CPATHEVAL_E2E_BROWSER || 'chrome';
    browser = await chromium.launch({ ...(channel === 'chromium' ? {} : { channel }), headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const studentContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    page = await context.newPage();
    const student = await studentContext.newPage();
    for (const target of [page, student]) target.on('pageerror', error => errors.push(error.message));
    await login(page, 'teacher');
    await login(student, 'student');
    const original = await getEdition(page, publishedId);
    assert.equal(original.status, 'published');
    assert.equal(original.current, true);
    const originalLesson = original.curriculum.lessons.find(lesson => lesson.section_id === sectionId);
    const before = originalLesson.blocks.find(block => block.id === 'test_mock_b1').body.text;
    const after = before.replace('名字', '名称');
    assert.notEqual(before, after);
    let result = await api(page, `/teacher/courses/${course}/editions`, 'POST', { expected_edition_id: publishedId });
    assert.equal(result.status, 201, JSON.stringify(result));
    let draft = result.data;
    assert.equal(draft.number, 2, 'acceptance requires a fresh fixture');
    result = await api(page, `/teacher/courses/${course}/editions`, 'POST', { expected_edition_id: publishedId });
    assert.equal(result.status, 201, JSON.stringify(result));
    let parallel = result.data;

    // One-character body change is entered and saved by the actual teacher UI.
    await page.goto(base + editorPath(draft, 'lessons'));
    await page.getByRole('button', { name: '编辑小节正文', exact: true }).click();
    await page.getByRole('textbox', { name: '正文保存理由', exact: true }).fill('test_mock publication comparison: one-character correction');
    await page.getByRole('textbox', { name: '讲解文本', exact: true }).fill(after);
    const savedResponse = page.waitForResponse(response => response.url().endsWith(`/teacher/course-editions/${draft.id}/sections/${sectionId}/lesson`) && response.request().method() === 'PUT');
    await page.getByRole('button', { name: '保存本节正文', exact: true }).click();
    assert.equal((await savedResponse).status(), 200);
    await eventually(() => getEdition(page, draft.id), row => row.curriculum.lessons.find(lesson => lesson.section_id === sectionId).blocks[0].body.text === after, 'teacher body save must persist');
    draft = await getEdition(page, draft.id);
    await workspace(page, '预览发布');
    let comparison = await waitDiff(page);
    const single = await getDiff(page, draft);
    assert.equal(single.summary.total, 1);
    assert.equal(single.changes.length, 1);
    assert.equal(single.changes[0].target_id, 'test_mock_b1');
    assert.deepEqual(single.changes[0].sections_after, [{ id: sectionId, title: originalLesson.title }]);
    const bodyField = single.changes[0].fields.find(field => field.key === 'body.text');
    assert.ok(bodyField, 'exact body.text comparison must exist');
    assert.equal(bodyField.before, before);
    assert.equal(bodyField.after, after);
    assert.equal(await comparison.locator('details.publication-diff-change').count(), 1);
    assert.equal(await comparison.locator('details.publication-diff-change').evaluate(element => element.open), true);
    assert.deepEqual(await comparison.locator('.publication-diff-field pre').allTextContents(), [before, after]);
    assert.equal(await comparison.getByLabel('改前差异', { exact: true }).innerText(), '字');
    assert.equal(await comparison.getByLabel('改后差异', { exact: true }).innerText(), '称');
    assert.equal((await comparison.innerText()).includes(original.curriculum.lessons[1].blocks[0].body.text), false);
    const oldStudent = await studentLesson(student);
    assert.equal(oldStudent.edition_id, publishedId);
    assert.equal(oldStudent.lesson.blocks[0].body.text, before);
    save('one-character-diff', single);
    await shot(page, 'one-character-diff-desktop');
    checks.push('teacher UI saves one character; exactly one expanded change contains exact before/after while student still reads v1');

    // Invalid local title keeps this body deliberately unsaved instead of racing valid-draft autosave.
    await workspace(page, '课程内容');
    await page.getByRole('button', { name: '编辑小节正文', exact: true }).click();
    const title = page.getByRole('textbox', { name: '小节标题', exact: true });
    const body = page.getByRole('textbox', { name: '讲解文本', exact: true });
    await title.fill('');
    const localOnly = after + '\n\ntest_mock 本地未保存正文';
    await body.fill(localOnly);
    await workspace(page, '预览发布');
    comparison = await waitDiff(page);
    await comparison.getByText(/有未保存内容。以下对照只包含服务器已保存版本/).waitFor();
    assert.equal((await comparison.innerText()).includes('test_mock 本地未保存正文'), false);
    assert.equal(await page.getByRole('button', { name: '确认审核并准备发布', exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole('checkbox', { name: '我已核对目录、正文、教材来源和检查提示，确认本课程审核通过。', exact: true }).isDisabled(), true);
    assert.equal((await getEdition(page, draft.id)).revision, draft.revision, 'incomplete local draft must not autosave');
    await shot(page, 'unsaved-body-blocks-review');
    await workspace(page, '课程内容');
    assert.equal(await title.inputValue(), '');
    assert.equal(await body.inputValue(), localOnly, 'workspace changes retain local input');
    await body.fill(after);
    await title.fill(originalLesson.title);
    await eventually(() => page.locator('.author-top-actions .author-save-state').innerText(), text => text === '已保存到服务器', 'restoring original saved values must clear local dirty state');
    checks.push('unsaved local body warns saved-only, blocks review and retains local input across workspaces');

    // Structure and visibility changes are prepared with the real API, then read in the UI.
    draft = await getEdition(page, draft.id);
    const oldRevision = draft.revision;
    const linkedLesson = draft.curriculum.lessons.find(lesson => lesson.section_id === 'test_mock_s3');
    result = await api(page, `/teacher/course-editions/${draft.id}/sections/test_mock_s3/lesson`, 'PUT', {
      revision: draft.revision, content_revision: linkedLesson.content_revision,
      reason: 'test_mock remove public lesson reference before limiting resource visibility',
      content: { title: linkedLesson.title, knowledge_ids: linkedLesson.knowledge_ids,
        relation_refs: linkedLesson.relation_refs, citations: linkedLesson.citations,
        blocks: linkedLesson.blocks, resource_links: [] },
    });
    assert.equal(result.status, 200, JSON.stringify(result));
    draft = await getEdition(page, draft.id);
    const curriculum = structuredClone(draft.curriculum);
    const chapter = structuredClone(curriculum.nodes.find(node => node.id === 'test_mock_chapter'));
    chapter.id = 'test_mock_added_chapter'; chapter.name = '第二章 · test_mock 条件专题'; chapter.position = 2;
    curriculum.nodes.push(chapter);
    curriculum.nodes.find(node => node.id === 'test_mock_s2').parent_id = chapter.id;
    curriculum.resources.find(resource => resource.target_id === 'test_mock_sum').visibility = 'teacher';
    result = await api(page, '/teacher/course-editions/' + draft.id, 'PUT', { revision: draft.revision, curriculum });
    assert.equal(result.status, 200, JSON.stringify(result));
    draft = result.data;
    const changes = await getDiff(page, draft);
    const moved = changes.changes.find(change => change.target_id === 'test_mock_s2' && change.change_types.includes('moved'));
    assert.ok(moved, 'moved section must be reported');
    assert.deepEqual(moved.sections_after.map(section => section.id), ['test_mock_s2']);
    assert.ok(changes.changes.some(change => change.target_id === chapter.id && change.change_types.includes('added')));
    const visibility = changes.changes.find(change => change.category === 'resource' && change.target_id === 'test_mock_sum');
    assert.ok(visibility, 'resource visibility must be reported');
    assert.ok(visibility.fields.some(field => field.key === 'visibility' && field.before === 'student' && field.after === 'teacher'));
    assert.deepEqual(visibility.sections_after.map(section => section.id), ['test_mock_s3']);
    result = await api(page, `/teacher/course-editions/${draft.id}/publication-diff?expected_revision=${oldRevision}`);
    assert.equal(result.status, 409, 'old-revision comparison fails closed');
    result = await api(student, `/teacher/course-editions/${draft.id}/publication-diff?expected_revision=${draft.revision}`);
    assert.equal(result.status, 403, 'students cannot read teacher publication comparison');
    save('structure-resource-diff', changes);
    await page.goto(base + editorPath(draft));
    comparison = await waitDiff(page);
    await comparison.locator('details.publication-diff-change').evaluateAll(elements => elements.forEach(element => { element.open = true; }));
    assert.equal(await comparison.locator('details.publication-diff-change').count(), changes.changes.length);
    const visibilityRow = comparison.locator('details.publication-diff-change').filter({ hasText: visibility.label });
    await visibilityRow.getByRole('region', { name: '影响小节', exact: true }).getByText('循环与累加', { exact: true }).first().waitFor();
    await shot(page, 'structure-resource-diff-desktop');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '390px publication view must not overflow horizontally');
    await shot(page, 'publication-diff-mobile');
    await page.setViewportSize({ width: 1440, height: 1000 });
    checks.push('real API structure addition/move and resource visibility show affected sections; 390px view fits without horizontal overflow');
    checks.push('old-revision comparison returns 409 and student comparison access returns 403');

    // Review is explicit; preparing it does not switch the current published edition.
    const prepare = page.getByRole('button', { name: '确认审核并准备发布', exact: true });
    await eventually(() => page.getByRole('checkbox', { name: '我已核对目录、正文、教材来源和检查提示，确认本课程审核通过。', exact: true }).isEnabled(), Boolean, 'saved comparison must enable review acknowledgement');
    assert.equal(await prepare.isDisabled(), true);
    await page.getByRole('checkbox', { name: '我已核对目录、正文、教材来源和检查提示，确认本课程审核通过。', exact: true }).check();
    await page.getByRole('textbox', { name: '课程审核意见', exact: true }).fill('test_mock explicitly reviewed saved publication differences');
    const reviewResponse = page.waitForResponse(response => response.url().endsWith(`/teacher/course-editions/${draft.id}/prepare-publication`) && response.request().method() === 'POST');
    await prepare.click();
    assert.equal((await reviewResponse).status(), 200);
    await page.getByRole('button', { name: '发布审核通过的版本', exact: true }).waitFor();
    draft = await getEdition(page, draft.id);
    assert.equal(draft.status, 'approved');
    assert.equal((await studentLesson(student)).edition_id, publishedId, 'prepare review must not publish');
    // Approve the parallel v1-based draft with the actual API before changing the head.
    result = await api(page, `/teacher/course-editions/${parallel.id}/prepare-publication`, 'POST', {
      revision: parallel.revision, acknowledge_review: true, reason: 'test_mock parallel baseline protection',
    });
    assert.equal(result.status, 200, JSON.stringify(result));
    parallel = result.data;
    await eventually(() => page.getByRole('button', { name: '发布审核通过的版本', exact: true }).isEnabled(), Boolean, 'approved revision comparison must be ready');
    const publishTrigger = page.getByRole('button', { name: '发布审核通过的版本', exact: true });
    await publishTrigger.click();
    const dialog = page.getByRole('dialog', { name: `确认发布第 ${draft.number} 版？`, exact: true });
    await dialog.waitFor();
    const confirm = dialog.getByRole('button', { name: `确认发布第 ${draft.number} 版`, exact: true });
    assert.equal(await confirm.isDisabled(), true);
    assert.equal((await studentLesson(student)).edition_id, publishedId);
    await nativeDialogChecks(page, student, dialog, confirm, publishTrigger, draft);
    await shot(page, 'separate-final-publication-confirmation');
    await dialog.getByRole('checkbox', { name: '我已核对目录、正文、资料、题目和访问权限，并确认切换正式版本。', exact: true }).check();
    assert.equal(await confirm.isEnabled(), true);
    // Lifecycle refetch still uses the real API. Added browser latency makes its pending gate observable.
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 1200, downloadThroughput: -1, uploadThroughput: -1 });
    const refreshing = page.waitForRequest(request => request.url().includes(`/teacher/course-editions/${draft.id}/publication-diff?`));
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    await refreshing;
    await page.locator('.publication-diff[aria-busy="true"]').waitFor();
    assert.equal(await confirm.isDisabled(), true, 'a refreshing comparison must disable final confirmation');
    assert.equal(await dialog.getByRole('button', { name: '取消，保持当前正式版', exact: true }).isEnabled(), true);
    await shot(page, 'comparison-refresh-disables-final-confirmation');
    await waitDiff(page);
    await eventually(() => confirm.isEnabled(), Boolean, 'final confirmation becomes available after a successful real comparison refresh');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await cdp.detach();
    boundaries.push('Final-dialog refresh uses a browser visibility lifecycle event and CDP latency against the real API; responses are never intercepted or replaced.');
    checks.push('real comparison refresh disables checked final confirmation while leaving cancel enabled');
    const publishedResponse = page.waitForResponse(response => response.url().endsWith(`/teacher/course-editions/${draft.id}/publish`) && response.request().method() === 'POST');
    await confirm.click();
    assert.equal((await publishedResponse).status(), 200);
    draft = await getEdition(page, draft.id);
    assert.equal(draft.status, 'published');
    assert.equal(draft.current, true);
    const newStudent = await studentLesson(student);
    assert.equal(newStudent.edition_id, draft.id);
    assert.equal(newStudent.lesson.blocks[0].body.text, after);
    const structure = await api(student, `/courses/${course}/structure`);
    assert.equal(structure.status, 200);
    assert.equal(structure.data.edition_id, draft.id);
    assert.equal(structure.data.nodes.find(node => node.id === 'test_mock_s2').parent_id, chapter.id);
    await student.goto(base + `/courses/${course}/sections/${sectionId}?edition=${draft.id}`);
    await student.getByRole('heading', { name: '先给数据一个名称', exact: true }).waitFor();
    await shot(student, 'student-v2-after-explicit-publish');
    save('publication-transition', { previous: publishedId, current: draft.id, before_text: before, after_text: after, reviewed_before_publish: true });
    checks.push('explicit review remains unpublished; separate checked final dialog switches student from exact v1 body to v2');

    // A concurrently prepared draft based on v1 is stale after v2 is published.
    const stale = await getDiff(page, parallel);
    assert.equal(stale.base_matches_published, false);
    assert.equal(stale.published.id, draft.id);
    await page.goto(base + editorPath(parallel));
    comparison = await waitDiff(page);
    await comparison.getByRole('alert').filter({ hasText: '当前版本的草稿基线与最新正式版不一致' }).waitFor();
    assert.equal(await page.getByRole('button', { name: '发布审核通过的版本', exact: true }).isDisabled(), true);
    result = await api(page, `/teacher/course-editions/${parallel.id}/publish`, 'POST', { revision: parallel.revision });
    assert.equal(result.status, 409, 'stale approved baseline cannot be published even through direct API');
    assert.equal((await studentLesson(student)).edition_id, draft.id);
    await shot(page, 'parallel-draft-old-baseline');
    save('parallel-old-baseline-diff', stale);
    checks.push('parallel old-baseline draft warns, disables publication, and direct publish returns 409 without switching students');

    // First-publication overview uses a distinct actual course with no published head.
    const firstCourse = 'test_mock_first_publication_' + randomUUID().slice(0, 8);
    result = await api(page, '/teacher/course-management', 'POST', { id: firstCourse, title: 'test_mock 首次发布概况', description: 'isolated acceptance only', student_ids: [] });
    assert.equal(result.status, 201, JSON.stringify(result));
    const source = { kind: 'manual', locator: 'test_mock first-publication fixture' };
    const firstCurriculum = { version: 'course-ontology.v1', nodes: [
      { id: firstCourse + '_ch', kind: 'Chapter', name: 'test_mock 首章', parent_id: firstCourse, source, is_demo: true },
      { id: firstCourse + '_s', kind: 'Section', name: 'test_mock 首节', parent_id: firstCourse + '_ch', source, is_demo: true },
      { id: firstCourse + '_k', kind: 'KnowledgePoint', name: 'test_mock 首知识点', parent_id: firstCourse + '_s', source, is_demo: true },
    ], relations: [], resources: [] };
    result = await api(page, `/teacher/courses/${firstCourse}/editions`, 'POST', { expected_edition_id: null, curriculum: firstCurriculum });
    assert.equal(result.status, 201, JSON.stringify(result));
    const first = result.data;
    const firstDiff = await getDiff(page, first);
    assert.equal(firstDiff.published, null);
    assert.equal(firstDiff.base_matches_published, true);
    assert.equal(firstDiff.summary.added, 3);
    assert.ok(firstDiff.changes.every(change => change.change_types.includes('added')));
    await page.goto(base + editorPath(first, 'release', firstCourse));
    comparison = await waitDiff(page);
    await comparison.getByRole('region', { name: '首次发布概况', exact: true }).waitFor();
    await comparison.getByText('尚无正式发布版', { exact: true }).waitFor();
    await shot(page, 'first-publication-overview');
    save('first-publication-diff', firstDiff);
    checks.push('new real course without a published head shows first-publication overview and all three nodes as additions');
    assert.deepEqual(errors, [], 'no browser page exceptions');
    await browser.close();
    browser = null;
    writeResult('passed');
    console.log(JSON.stringify({ status: 'passed', checks, errors, boundaries }));
  } catch (error) {
    writeResult('failed', { failure: error.message });
    let body = '';
    if (page && !page.isClosed()) {
      await shot(page, 'failure').catch(() => {});
      body = await page.locator('body').innerText().catch(() => '');
    }
    fs.writeFileSync(path.join(evidence, 'browser-failure.txt'), error.stack + '\n' + body);
    throw error;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
