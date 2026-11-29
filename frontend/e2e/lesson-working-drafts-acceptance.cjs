/* Real browser/API acceptance over an isolated test_mock fixture. Never intercept responses. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

const root = path.resolve(__dirname, '../..');
const base = process.env.CPATHEVAL_E2E_URL || 'http://127.0.0.1:5186';
const runId = process.env.CPATHEVAL_E2E_RUN_ID || new Date().toISOString().replace(/[:.]/g, '') + '-' + randomUUID();
const evidence = process.env.CPATHEVAL_E2E_EVIDENCE || path.join(root, 'output/playwright/lesson-working-drafts', runId);
const course = 'test_mock_adaptive_course', publishedId = 'test_mock_edition_1', sectionId = 'test_mock_s1';
const labels = {
  permission: 'own working-draft GET is read-only, private and no-store; students cannot access it',
  recovery: 'explicit incomplete cloud save survives refresh and restores on a separately authenticated device without applying body or resources',
  suspension: 'restoring a valid same-baseline working draft pauses canonical autosave beyond 1800ms',
  choices: 'different local and cloud versions can be inspected and explicitly selected without losing either copy',
  conflict: 'two-device cloud CAS returns 409, retains local body and selection, and never retries automatically',
  stale: 'old body baseline is disclosed and the current body is explicitly reviewed before applying',
  atomic: 'canonical validation remains strict, body/resources apply atomically, student publication stays unchanged, and stale cleanup cannot delete a newer cloud draft',
  offline: 'real offline cloud save becomes unconfirmed; reconnect requires explicit read and preserves recoverable text',
  mobile: 'working-draft controls and comparison fit 390px and support keyboard navigation',
};
const boundaries = [
  'Real Uvicorn, Vite and Chrome against a new isolated test_mock database; no business database.',
  'Two independent browser contexts perform real login as the same teacher; a third context is the student.',
  'Cloud working-draft storage is separate from strict canonical body/resource application and never publishes a course.',
  'Offline is a real browser network-disconnected context; no route interception, response replacement, token injection or forced response status.',
  'No model, embedding, worker, Judge0, student-code execution or learning-effect measurement.',
  'Evidence contains assertion summaries, safe scope/revision metadata and screenshots, never credentials, request bodies, source files or private cases.',
];
let credentials, activeGroup = null, reused = 0;
const completed = [], errors = [], executionRequests = [], writes = [], coverageNotes = [];
const canonicalRoute = id => `/teacher/course-editions/${id}/sections/${sectionId}/lesson`;
const workingRoute = id => `/teacher/course-editions/${id}/sections/${sectionId}/lesson-working-draft`;
const editorPath = id => `/teacher/courses/${course}/curriculum?edition=${id}&tool=edit&editor=lessons&section=${sectionId}`;
const key = ref => `${ref.kind}:${ref.target_id ?? ref.id}`;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const lessonOf = edition => edition.curriculum.lessons.find(item => item.section_id === sectionId);
const contentOf = lesson => structuredClone(Object.fromEntries(['title', 'knowledge_ids', 'relation_refs', 'citations', 'blocks', 'resource_links'].map(name => [name, lesson[name]])));
const cloudPanel = page => page.getByRole('region', { name: '跨设备正文工作稿', exact: true });
const title = page => page.getByRole('textbox', { name: '小节标题', exact: true });
const body = page => page.getByRole('textbox', { name: '讲解文本', exact: true });
const selected = page => page.getByRole('region', { name: '本节已选资源', exact: true });
const reviewCheck = page => cloudPanel(page).getByRole('checkbox', { name: '我已核对当前服务器正文，确认以本工作稿替换本节正文', exact: true });
const confirmApply = page => cloudPanel(page).getByRole('button', { name: '确认应用工作稿', exact: true });
const canonicalWrites = id => writes.filter(write => write.method === 'PUT' && write.route === '/api/v1' + canonicalRoute(id)).length;
function check(condition, message) { if (!condition) throw new Error(message); }
function same(actual, expected, message) { check(isDeepStrictEqual(actual, expected), message); }
function save(name, data) { fs.writeFileSync(path.join(evidence, name + '.json'), JSON.stringify(data, null, 2)); }
function redact(value) {
  let text = String(value);
  for (const account of Object.values(credentials || {})) for (const secret of Object.values(account)) {
    if (typeof secret === 'string' && secret) text = text.split(secret).join('[REDACTED]');
  }
  return text;
}
function result(status, extra = {}) {
  save('browser-results', { run_id: runId, status, suite: 'lesson_working_drafts', kind: 'real_browser_api', fixture: 'test_mock',
    code_execution: 'disabled', active_group: activeGroup, completed_groups: completed, checks: completed.map(group => group.label),
    groups_reused: reused, groups_executed: completed.length - reused, errors, execution_requests: executionRequests, boundaries, notes: coverageNotes, ...extra });
}
async function shot(page, name, fullPage = true) {
  if (await page.getByRole('textbox', { name: '密码', exact: true }).isVisible().catch(() => false)) return;
  await page.screenshot({ path: path.join(evidence, name + '.png'), fullPage });
}
async function eventually(read, accept, message) {
  const deadline = Date.now() + 15000;
  do { const value = await read(); if (accept(value)) return value; await new Promise(resolve => setTimeout(resolve, 100)); } while (Date.now() < deadline);
  throw new Error(message);
}
async function api(page, route, method = 'GET', data, authorized = true) {
  return page.evaluate(async ({ route, method, data, authorized }) => {
    const response = await fetch('/api/v1' + route, { method, headers: { 'Content-Type': 'application/json',
      ...(authorized ? { Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') } : {}) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const payload = await response.json();
    return { http_status: response.status, cache_control: response.headers.get('cache-control'), payload };
  }, { route, method, data, authorized });
}
function ok(response, expected = 200, message = 'API request') {
  check(response.http_status === expected, `${message} returned ${response.http_status}, expected ${expected}`);
  return response.payload.data;
}
async function edition(page, id) { return ok(await api(page, '/teacher/course-editions/' + id)); }
async function slot(page, id) { return ok(await api(page, workingRoute(id))); }
async function fresh(page, group) {
  const draft = ok(await api(page, `/teacher/courses/${course}/editions`, 'POST', { expected_edition_id: publishedId }), 201, 'create independent fixture draft');
  check(draft.status === 'draft', 'fixture edition must be editable');
  save(group + '-scope', { course_id: course, edition_id: draft.id, section_id: sectionId, edition_revision: draft.revision,
    content_revision: lessonOf(draft).content_revision, fixture: 'test_mock' });
  return draft;
}
async function studentLesson(page) { return ok(await api(page, `/courses/${course}/sections/${sectionId}/lesson`)); }
async function renderedStudent(page, expected) {
  await page.goto(base + `/courses/${course}/sections/${sectionId}?edition=${publishedId}`);
  await page.getByRole('heading', { name: expected.lesson.title, level: 1, exact: true }).waitFor();
  await page.locator('.lesson-blocks .lesson-attributed').first().waitFor();
  await page.locator('.lesson-resources').waitFor();
  const rendered = { title: await page.locator('.studio-reading-heading h1').innerText(),
    blocks: await page.locator('.lesson-blocks .lesson-attributed, .lesson-blocks .lesson-code').allInnerTexts(),
    resources: await page.locator('.lesson-resources').innerText(), breadcrumb: await page.locator('.lesson-breadcrumb').innerText() };
  check(rendered.blocks.length > 0 && rendered.blocks.some(text => text.trim()), 'the real student page renders published lesson content');
  return rendered;
}
async function login(page, role) {
  await page.goto(base);
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill(credentials[role].username);
  await page.getByRole('textbox', { name: '密码', exact: true }).fill(credentials[role].password);
  await page.getByRole('button', { name: '进入学习空间', exact: true }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).waitFor();
}
async function openEditor(page, id) {
  await page.goto(base + editorPath(id));
  await enterEditor(page);
}
async function enterEditor(page, allowRestorable = false) {
  const editButton = page.getByRole('button', { name: '编辑小节正文', exact: true });
  const localRecovery = page.getByRole('button', { name: '恢复本地正文', exact: true });
  await Promise.race([editButton.waitFor(), title(page).waitFor(), ...(allowRestorable ? [localRecovery.waitFor()] : [])]);
  const needsRecovery = allowRestorable && await localRecovery.isVisible();
  if (!(await title(page).isVisible()) && !needsRecovery) await editButton.click();
  if (!needsRecovery) await title(page).waitFor();
  await cloudPanel(page).waitFor();
  await eventually(() => cloudPanel(page).getByRole('button', { name: '重新读取工作稿', exact: true }).isEnabled(), Boolean, 'working-draft initial read must finish');
}
async function incomplete(page, text) {
  await title(page).fill('');
  await body(page).fill(text);
  await page.getByRole('textbox', { name: '正文保存理由', exact: true }).fill('test_mock working-draft acceptance');
}
function stateFor(draft, text, valid = false) {
  const content = contentOf(lessonOf(draft));
  content.title = valid ? lessonOf(draft).title : '';
  content.blocks.find(block => block.type === 'explanation').body.text = text;
  return { version: 'lesson-working-draft.v1', content, reason: 'test_mock explicitly saved private working draft' };
}
async function putSlot(page, draft, revision, editorState, extra = {}) {
  return api(page, workingRoute(draft.id), 'PUT', { revision, write_id: randomUUID(), base_edition_revision: draft.revision,
    base_content_revision: lessonOf(draft).content_revision, editor_state: editorState, ...extra });
}
async function unchanged(page, draft, message) {
  const actual = await edition(page, draft.id);
  same({ revision: actual.revision, curriculum: actual.curriculum }, { revision: draft.revision, curriculum: draft.curriculum }, message);
}
function workingResponse(page, id, method) {
  return page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1' + workingRoute(id) && response.request().method() === method);
}
function canonicalResponse(page, id) {
  return page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1' + canonicalRoute(id) && response.request().method() === 'PUT');
}
async function saveCloud(page, id, expected = 200) {
  const response = workingResponse(page, id, 'PUT');
  await cloudPanel(page).getByRole('button', { name: '保存跨设备工作稿', exact: true }).click();
  const received = await response;
  check(received.status() === expected, `explicit cloud save must return ${expected}`);
  return (await received.json()).data;
}
async function readCloud(page, id, keyboard = false) {
  const response = workingResponse(page, id, 'GET');
  const button = cloudPanel(page).getByRole('button', { name: '重新读取工作稿', exact: true });
  if (keyboard) { await button.focus(); await page.keyboard.press('Enter'); } else await button.click();
  const received = await response;
  check(received.status() === 200, 'explicit cloud verification uses a successful real GET');
  check(received.headers()['cache-control']?.includes('no-store'), 'explicit cloud verification must bypass stored responses');
  return (await received.json()).data;
}
async function restoreCloud(page, expectedText) {
  await reveal(page, '比较此设备与服务器工作稿');
  await cloudPanel(page).getByRole('button', { name: '恢复服务器工作稿', exact: true }).click();
  await eventually(() => body(page).inputValue(), value => value === expectedText, 'explicit cloud restore must populate the expected local text');
}
async function reveal(page, text) {
  const summary = cloudPanel(page).locator('summary').filter({ hasText: text });
  await summary.waitFor();
  if (!(await summary.evaluate(element => element.parentElement.open))) await summary.click();
}
async function resource(page) {
  await page.locator('.author-edit-tabs').getByRole('button', { name: '关联资源', exact: true }).click();
  const panel = page.getByRole('region', { name: '本节练习与资料', exact: true });
  await panel.getByRole('combobox', { name: '资源类型', exact: true }).selectOption('card');
  const title = '变量卡片 · 小节资源验收';
  await panel.getByRole('searchbox', { name: '搜索本课程资源', exact: true }).fill(title);
  const row = panel.locator('.lesson-resource-result').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await row.getByRole('button', { name: `关联学习卡片：${title}`, exact: true }).click();
  await selected(page).getByRole('button', { name: `移除关联：${title}`, exact: true }).waitFor();
  await page.locator('.author-edit-tabs').getByRole('button', { name: '正文内容块', exact: true }).click();
  return { kind: 'card', target_id: 'test_mock_resource_card', title };
}
async function checkResource(page, item) {
  await page.locator('.author-edit-tabs').getByRole('button', { name: '关联资源', exact: true }).click();
  await selected(page).getByRole('button', { name: `移除关联：${item.title}`, exact: true }).waitFor();
  await page.locator('.author-edit-tabs').getByRole('button', { name: '正文内容块', exact: true }).click();
}
async function beginReviewed(page, id, currentText) {
  const count = canonicalWrites(id);
  const read = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/teacher/course-editions/' + id && response.request().method() === 'GET');
  await cloudPanel(page).getByRole('button', { name: '核对并应用到正文', exact: true }).click();
  const received = await read;
  check(received.status() === 200, 'opening apply review reads the real current canonical edition');
  const target = (await received.json()).data;
  const current = page.getByRole('region', { name: '工作稿应用核对', exact: true });
  await current.waitFor();
  if (currentText) check((await current.innerText()).includes(currentText), 'review must display the actual current server body');
  check(!(await reviewCheck(page).isChecked()), 'opening or reopening review never pre-acknowledges replacement');
  check(!(await confirmApply(page).isEnabled()), 'confirm apply stays disabled before explicit acknowledgement');
  same(canonicalWrites(id), count, 'opening current-body review must not submit a canonical write');
  return { current, target };
}
async function confirmReviewed(page, id) {
  await reviewCheck(page).check();
  check(await confirmApply(page).isEnabled(), 'explicit acknowledgement enables the reviewed apply');
  const response = canonicalResponse(page, id);
  await confirmApply(page).click();
  const received = await response;
  check(received.status() === 200, 'explicit reviewed apply must pass canonical validation');
  return { response: received, submitted: received.request().postDataJSON() };
}
async function applyReviewed(page, id, currentText) {
  await beginReviewed(page, id, currentText);
  return confirmReviewed(page, id);
}
async function group(id, run) {
  if (completed.some(item => item.id === id)) return;
  activeGroup = id; result('running');
  const summary = await run();
  save(id + '-assertions', summary);
  completed.push({ id, label: labels[id], evidence: path.join(evidence, id + '-assertions.json') });
  activeGroup = null; result('running');
}

async function main() {
  fs.mkdirSync(evidence, { recursive: true }); result('running');
  console.log('Lesson working-draft browser evidence: ' + evidence);
  let browser;
  const pages = [];
  try {
    check(Boolean(process.env.CPATHEVAL_E2E_CREDENTIALS), 'Run through scripts/test-lesson-working-drafts.ps1 with its isolated fixture');
    credentials = JSON.parse(fs.readFileSync(process.env.CPATHEVAL_E2E_CREDENTIALS, 'utf8'));
    if (process.env.CPATHEVAL_E2E_PREVIOUS_EVIDENCE) {
      const previousEvidence = path.resolve(process.env.CPATHEVAL_E2E_PREVIOUS_EVIDENCE);
      const previous = JSON.parse(fs.readFileSync(path.join(previousEvidence, 'browser-results.json'), 'utf8'));
      check(previous.status === 'failed' && previous.suite === 'lesson_working_drafts' && previous.fixture === 'test_mock', 'continuation requires retained failed working-draft evidence');
      check(Array.isArray(previous.completed_groups), 'continuation needs explicit completed group records');
      const ids = previous.completed_groups.map(item => item.id);
      check(ids.every(id => Object.hasOwn(labels, id)) && new Set(ids).size === ids.length, 'continuation group identities must be unique and known');
      completed.push(...previous.completed_groups); reused = completed.length;
      if (Array.isArray(previous.notes)) coverageNotes.push(...previous.notes);
      const interruptionNotes = path.join(previousEvidence, 'interruption-notes.json');
      if (fs.existsSync(interruptionNotes)) {
        const note = JSON.parse(fs.readFileSync(interruptionNotes, 'utf8'));
        check(note.suite === 'lesson_working_drafts' && note.fixture === 'test_mock', 'retained interruption notes must identify this isolated acceptance suite');
        coverageNotes.push(note);
      }
      for (const note of coverageNotes) if (typeof note.coverage_boundary === 'string') boundaries.push('Retained prior-run note: ' + note.coverage_boundary);
      boundaries[0] = 'Continuation reuses only its referenced isolated test_mock database; each unfinished group creates an independent new edition.';
      save('previous-evidence', { evidence: previousEvidence, run_id: previous.run_id, completed_group_count: reused, completed_groups: completed, notes: coverageNotes });
    }
    const channel = process.env.CPATHEVAL_E2E_BROWSER || 'chrome';
    browser = await chromium.launch({ ...(channel === 'chromium' ? {} : { channel }), headless: true });
    for (const role of ['teacher', 'teacher', 'student']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const page = await context.newPage(); pages.push(page);
      page.on('pageerror', error => errors.push(redact(error.message)));
      page.on('request', request => {
        const route = new URL(request.url()).pathname;
        if (request.method() !== 'GET' && /\/(?:generate-lesson|generate-lesson-bodies|submissions|lesson-code-runs|judge0|embeddings|completions)(?:\/|$)/.test(route)) executionRequests.push(route);
        if (request.method() !== 'GET' && /\/sections\/[^/]+\/lesson(?:-working-draft)?$/.test(route)) writes.push({ device: pages.indexOf(page), method: request.method(), route });
      });
      await login(page, role);
    }
    const [a, b, student] = pages;
    check((await edition(a, publishedId)).current === true, 'fixture original edition remains the publication');
    const studentBefore = await studentLesson(student);
    const studentRenderedBefore = await renderedStudent(student, studentBefore);
    await shot(student, 'student-publication-before-private-drafts');

    await group('permission', async () => {
      const draft = await fresh(a, 'permission');
      const before = await slot(a, draft.id);
      same(before.revision, 0, 'new author slot starts at revision zero'); same(before.draft, null, 'GET does not create an editor-state draft');
      same(before.scope, { course_id: course, edition_id: draft.id, section_id: sectionId, author_id: 'test_mock_teacher' }, 'private slot has the exact author/course/version/section scope');
      for (let i = 0; i < 3; i++) {
        const response = await api(a, workingRoute(draft.id));
        check(response.cache_control?.includes('no-store'), 'working-draft GET must be no-store'); same(ok(response), before, 'repeated GET has no visible write');
      }
      check((await api(student, workingRoute(draft.id))).http_status === 403, 'student working-draft GET must be forbidden');
      check((await api(a, workingRoute(draft.id), 'GET', undefined, false)).http_status === 401, 'anonymous working-draft GET must be forbidden');
      await unchanged(a, draft, 'GET and forbidden readers must not change canonical content/resources');
      return { scope: before.scope, revision: 0, repeated_reads: 3, draft_absent: true, student_status: 403, anonymous_status: 401, canonical_unchanged: true };
    });

    await group('recovery', async () => {
      const draft = await fresh(a, 'recovery'), marker = 'test_mock rc4 incomplete cloud text, explicitly saved';
      await openEditor(a, draft.id); await incomplete(a, marker); const item = await resource(a);
      const stored = await saveCloud(a, draft.id);
      check(stored.draft.editor_state.content.title === '', 'cloud storage accepts an incomplete empty title');
      check(stored.draft.editor_state.content.resource_links.some(ref => key(ref) === key(item)), 'cloud storage retains the unsaved resource selection');
      await unchanged(a, draft, 'saving an incomplete cloud draft changes neither canonical body nor bindings');
      await a.reload(); await enterEditor(a, true); await restoreCloud(a, marker);
      await openEditor(b, draft.id); await restoreCloud(b, marker); await checkResource(b, item);
      await shot(a, 'incomplete-after-refresh'); await shot(b, 'second-device-cloud-recovery');
      await unchanged(a, draft, 'second-device recovery remains private until an explicit apply');
      same(await studentLesson(student), studentBefore, 'private cloud draft does not change the student lesson');
      same(await renderedStudent(student, studentBefore), studentRenderedBefore, 'the rendered student lesson and resources stay unchanged after cross-device recovery');
      await shot(student, 'student-publication-after-private-recovery');
      return { edition_id: draft.id, slot_revision: stored.revision, incomplete_title_retained: true, body_fingerprint: hash(marker), resource_refs: [key(item)], separate_context_login: true, canonical_unchanged: true, student_unchanged: true };
    });

    await group('suspension', async () => {
      const draft = await fresh(a, 'suspension'), marker = 'test_mock rc4 valid cloud restore must await explicit apply';
      ok(await putSlot(a, draft, 0, stateFor(draft, marker, true)));
      await openEditor(b, draft.id); const count = writes.filter(write => write.route === '/api/v1' + canonicalRoute(draft.id)).length;
      await restoreCloud(b, marker); await new Promise(resolve => setTimeout(resolve, 2400));
      same(await title(b).inputValue(), lessonOf(draft).title, 'same-baseline cloud restoration retains a valid complete title');
      same(writes.filter(write => write.route === '/api/v1' + canonicalRoute(draft.id)).length, count, 'valid restored draft must not trigger 1800ms canonical autosave');
      await unchanged(a, draft, 'valid same-baseline restoration is not canonical application'); await shot(b, 'valid-restoration-autosave-paused');
      return { edition_id: draft.id, observed_wait_ms: 2400, canonical_put_count_after_restore: 0, valid_title_restored: await title(b).inputValue() === lessonOf(draft).title, canonical_unchanged: true };
    });

    await group('choices', async () => {
      const draft = await fresh(a, 'choices'), local = 'test_mock rc4 local-only text to retain', cloud = 'test_mock rc4 different server text to retain';
      await openEditor(a, draft.id); await incomplete(a, local);
      const stored = ok(await putSlot(b, draft, 0, stateFor(draft, cloud)));
      await readCloud(a, draft.id);
      await reveal(a, '比较此设备与服务器工作稿');
      check((await a.getByRole('region', { name: '此设备工作稿', exact: true }).innerText()).includes(local), 'comparison shows the local version');
      check((await a.getByRole('region', { name: '服务器工作稿', exact: true }).innerText()).includes(cloud), 'comparison shows the cloud version');
      await cloudPanel(a).getByRole('button', { name: '继续此设备工作稿', exact: true }).click(); same(await body(a).inputValue(), local, 'choosing local retains its exact text');
      await reveal(a, '保留的本地副本');
      check(await cloudPanel(a).locator('.working-backups > section').filter({ has: a.getByText(cloud, { exact: true }) }).count() === 1, 'choosing local retains the unselected cloud snapshot as a separate backup');
      await restoreCloud(a, cloud);
      await reveal(a, '保留的本地副本');
      const localBackup = cloudPanel(a).locator('.working-backups > section').filter({ has: a.getByText(local, { exact: true }) });
      check(await localBackup.count() === 1, 'the replaced local text has its own identifiable retained backup');
      await localBackup.getByRole('button', { name: '恢复此本地副本', exact: true }).click();
      same(await body(a).inputValue(), local, 'replaced local text remains explicitly recoverable');
      same(await slot(a, draft.id), stored, 'local/cloud selection never silently overwrites the remote draft');
      await unchanged(a, draft, 'manual working-copy choices do not apply the canonical body'); await shot(a, 'local-and-cloud-explicit-choices');
      return { edition_id: draft.id, local_fingerprint: hash(local), cloud_fingerprint: hash(cloud), compared_both: true, local_recovered_from_backup: true, cloud_revision_unchanged: stored.revision };
    });

    await group('conflict', async () => {
      const draft = await fresh(a, 'conflict'), first = 'test_mock rc4 first device cloud winner', second = 'test_mock rc4 second device local conflict input';
      await openEditor(a, draft.id); await incomplete(a, first); await openEditor(b, draft.id); await incomplete(b, second); const item = await resource(b);
      const winner = await saveCloud(a, draft.id); const start = writes.length;
      await saveCloud(b, draft.id, 409); same(await body(b).inputValue(), second, '409 retains the losing device local text'); await checkResource(b, item);
      await new Promise(resolve => setTimeout(resolve, 2200));
      same(writes.slice(start).filter(write => write.device === 1 && write.method === 'PUT' && write.route === '/api/v1' + workingRoute(draft.id)).length, 1, 'cloud conflict must not auto-retry');
      await readCloud(b, draft.id); same(await body(b).inputValue(), second, 'explicit server verification preserves local input'); await checkResource(b, item);
      same(await slot(a, draft.id), winner, '409 leaves the other device cloud snapshot intact'); await unchanged(a, draft, 'cloud CAS never partially applies body/resources');
      await shot(b, 'cloud-cas-retains-local-input');
      return { edition_id: draft.id, stale_status: 409, cloud_revision: winner.revision, automatic_retry_count: 0, local_body_retained: true, local_resource_retained: true, canonical_unchanged: true };
    });

    await group('stale', async () => {
      const draft = await fresh(a, 'stale'), old = 'test_mock rc4 cloud work based on the original body', current = 'test_mock rc4 competing current canonical body';
      const savedCloud = ok(await putSlot(a, draft, 0, stateFor(draft, old, true)));
      const competing = contentOf(lessonOf(draft)); competing.blocks.find(block => block.type === 'explanation').body.text = current;
      const updated = ok(await api(a, canonicalRoute(draft.id), 'PUT', { revision: draft.revision, content_revision: lessonOf(draft).content_revision, reason: 'test_mock real competing canonical write', content: competing }));
      const stale = await slot(a, draft.id); check(stale.stale_reasons.includes('edition_changed') && stale.stale_reasons.includes('content_changed'), 'old base must be reported stale');
      same(stale.draft.base_edition_revision, savedCloud.draft.base_edition_revision, 'GET must never rewrite the original base revision');
      await openEditor(b, draft.id);
      check((await cloudPanel(b).innerText()).includes(`原基线：课程 r${savedCloud.draft.base_edition_revision} / 正文 r${savedCloud.draft.base_content_revision}`), 'the exact original edition and body baseline revisions are disclosed before applying');
      await restoreCloud(b, old); await new Promise(resolve => setTimeout(resolve, 2200));
      same((await edition(a, draft.id)).revision, updated.revision, 'restoring a stale base cannot silently overwrite the current body');
      const count = canonicalWrites(draft.id), review = await beginReviewed(b, draft.id, current);
      same(review.target.revision, updated.revision, 'review reads the actual competing canonical revision');
      await reviewCheck(b).check(); check(await confirmApply(b).isEnabled(), 'acknowledging the reviewed snapshot permits apply');
      await b.getByRole('textbox', { name: '正文保存理由', exact: true }).fill('test_mock changed after review; acknowledgement must be revoked');
      await eventually(() => reviewCheck(b).isChecked(), value => value === false, 'editing after review must revoke the acknowledgement');
      check(!(await reviewCheck(b).isEnabled()) && !(await confirmApply(b).isEnabled()), 'modified working draft cannot reuse an older reviewed snapshot');
      check((await review.current.innerText()).includes('核对后工作稿又有修改'), 'revoked review explains that current body must be checked again');
      await new Promise(resolve => setTimeout(resolve, 2200)); same(canonicalWrites(draft.id), count, 'review and post-review editing never auto-apply the body');
      await shot(b, 'modified-working-draft-revokes-review');
      await beginReviewed(b, draft.id, current); await confirmReviewed(b, draft.id); const applied = await edition(a, draft.id);
      same(lessonOf(applied).blocks.find(block => block.type === 'explanation').body.text, old, 'reviewed apply uses the explicitly chosen working body');
      same(applied.revision, updated.revision + 1, 'reviewed stale-base apply advances only one canonical revision'); await shot(b, 'stale-base-explicit-current-body-review');
      return { edition_id: draft.id, original_base_edition_revision: savedCloud.draft.base_edition_revision, original_base_content_revision: savedCloud.draft.base_content_revision,
        stale_reasons: stale.stale_reasons, reviewed_current_revision: updated.revision, applied_revision: applied.revision,
        opening_review_wrote_nothing: true, acknowledgement_required: true, editing_revoked_acknowledgement: true, rereview_required: true };
    });

    await group('atomic', async () => {
      const draft = await fresh(a, 'atomic'), marker = 'test_mock rc4 atomically applied body and resource';
      const invalid = stateFor(draft, marker).content;
      const invalidResponse = await api(a, canonicalRoute(draft.id), 'PUT', { revision: draft.revision, content_revision: lessonOf(draft).content_revision,
        reason: 'test_mock invalid canonical content remains rejected', content: invalid, add_resources: [{ kind: 'card', target_id: 'test_mock_resource_card' }] });
      check(invalidResponse.http_status === 422, 'incomplete private drafts must not weaken canonical validation'); await unchanged(a, draft, 'rejected canonical write leaves no body/resource changes');
      await openEditor(a, draft.id); await incomplete(a, marker); const item = await resource(a); await saveCloud(a, draft.id);
      await openEditor(b, draft.id); await restoreCloud(b, marker); await title(b).fill(lessonOf(draft).title);
      const count = canonicalWrites(draft.id); await new Promise(resolve => setTimeout(resolve, 2200));
      same(canonicalWrites(draft.id), count, 'completing the title after restoration still cannot enable canonical autosave');
      await unchanged(a, draft, 'correcting restored content leaves the canonical body unchanged until reviewed apply');
      const applied = await applyReviewed(b, draft.id); const actual = await edition(a, draft.id);
      check(applied.submitted.content.resource_links.some(ref => key(ref) === key(item)), 'reviewed apply submits the restored resource ref');
      check(applied.submitted.add_resources.some(ref => key(ref) === key(item)), 'reviewed apply submits the explicit new binding in the same request');
      same(actual.revision, draft.revision + 1, 'one apply advances the canonical revision once');
      same(lessonOf(actual).blocks.find(block => block.type === 'explanation').body.text, marker, 'the canonical stored body is the explicitly restored working text');
      same(contentOf(lessonOf(actual)), applied.submitted.content, 'the exact submitted body and resource links persist together');
      same(lessonOf(actual).resource_links.map(key).sort(), [key(item)], 'canonical resource links contain exactly the selected working-draft resource');
      check(actual.curriculum.resources.some(ref => key(ref) === key(item) && ref.visibility === 'student'), 'canonical apply atomically creates the exact student binding');
      await shot(b, 'canonical-resource-atomic-apply');
      same(await studentLesson(student), studentBefore, 'applying a teacher draft does not switch the student publication');
      same(await renderedStudent(student, studentBefore), studentRenderedBefore, 'the actual student page still renders the published body and resource list after private teacher apply');
      await shot(student, 'student-publication-after-private-canonical-apply');
      const race = await fresh(a, 'atomic-cleanup-race'), raceMarker = 'test_mock rc4 applied cloud snapshot';
      const cloud1 = ok(await putSlot(a, race, 0, stateFor(race, raceMarker, true)));
      await openEditor(b, race.id); await restoreCloud(b, raceMarker);
      await beginReviewed(b, race.id, lessonOf(race).blocks.find(block => block.type === 'explanation').body.text);
      const cloud2 = ok(await putSlot(a, race, cloud1.revision, stateFor(race, 'test_mock rc4 newer device cloud snapshot')));
      const cleanup = workingResponse(b, race.id, 'DELETE'); await confirmReviewed(b, race.id);
      const staleDelete = await cleanup;
      check(staleDelete.status() === 409, 'the real UI apply cleanup cannot delete a newer device draft');
      same(staleDelete.request().postDataJSON().revision, cloud1.revision, 'UI cleanup targets only the exact applied cloud snapshot revision');
      const surviving = await slot(a, race.id), canonical = await edition(a, race.id);
      same({ scope: surviving.scope, revision: surviving.revision, draft: surviving.draft }, { scope: cloud2.scope, revision: cloud2.revision, draft: cloud2.draft }, 'the entire newer cloud snapshot survives real UI cleanup');
      same(lessonOf(canonical).blocks.find(block => block.type === 'explanation').body.text, raceMarker, 'the real UI applied the older explicitly reviewed snapshot');
      same(canonical.revision, race.revision + 1, 'real UI cleanup competition applies exactly one canonical revision');
      await shot(b, 'ui-apply-cleanup-preserves-newer-device-cloud');
      const tombstone = ok(await api(b, workingRoute(race.id), 'DELETE', { revision: cloud2.revision, write_id: randomUUID() }));
      check(tombstone.draft === null && tombstone.revision === cloud2.revision + 1, 'delete retains a new-revision tombstone');
      check((await putSlot(a, race, cloud1.revision, stateFor(race, 'test_mock rc4 forbidden late resurrection'))).http_status === 409, 'late old save cannot resurrect a deleted snapshot');
      same((await slot(a, race.id)).revision, tombstone.revision, 'rejected resurrection does not change the tombstone'); same((await edition(a, race.id)).revision, canonical.revision, 'working-draft cleanup cannot mutate canonical revision');
      return { edition_id: draft.id, invalid_status: 422, applied_revision: actual.revision, atomic_resource_ref: key(item), student_edition: studentBefore.edition_id,
        exact_body_and_resource_links_persisted: true, student_render_unchanged: true, restored_title_did_not_autosave: true,
        cleanup_race_edition: race.id, cleanup_trigger: 'real_ui_reviewed_apply', concurrent_new_cloud_write: 'real_api_before_ui_confirmation',
        snapshot_revision: cloud1.revision, concurrent_revision: cloud2.revision, late_cleanup_status: 409, tombstone_revision: tombstone.revision, late_resurrection_status: 409 };
    });

    await group('offline', async () => {
      const draft = await fresh(a, 'offline'), marker = 'test_mock rc4 offline text remains recoverable';
      await openEditor(a, draft.id); await incomplete(a, marker); const start = writes.length;
      let offlineRequestCount = 0;
      try {
        await a.context().setOffline(true);
        same(await a.evaluate(() => navigator.onLine), false, 'the browser itself reports an offline context before the explicit save');
        await cloudPanel(a).getByRole('button', { name: '保存跨设备工作稿', exact: true }).click();
        await cloudPanel(a).getByText(/结果.*(?:待核对|未确认|未知|待确认)|无法确认/).first().waitFor();
        offlineRequestCount = writes.slice(start).filter(write => write.method === 'PUT' && write.route === '/api/v1' + workingRoute(draft.id)).length;
        check(offlineRequestCount <= 1, 'one explicit offline click must not retry cloud writes');
        same(await body(a).inputValue(), marker, 'offline unconfirmed save retains all local text'); await shot(a, 'offline-cloud-save-unconfirmed');
      } finally { await a.context().setOffline(false); }
      await new Promise(resolve => setTimeout(resolve, 2200));
      same(writes.slice(start).filter(write => write.method === 'PUT' && write.route === '/api/v1' + workingRoute(draft.id)).length, offlineRequestCount, 'reconnect never silently resends or resumes an unconfirmed cloud save');
      const readBack = await readCloud(a, draft.id);
      same(readBack.revision, 0, 'explicit reconnect read confirms that the fully offline save never advanced the cloud revision');
      same(readBack.draft, null, 'explicit reconnect read confirms there is no cloud snapshot from the failed offline save');
      same(await body(a).inputValue(), marker, 'explicit reconnect verification preserves text');
      await cloudPanel(a).getByRole('button', { name: '继续此设备工作稿', exact: true }).click(); await saveCloud(a, draft.id);
      await openEditor(b, draft.id); await restoreCloud(b, marker); await unchanged(a, draft, 'offline recovery never applies canonical content'); await shot(b, 'offline-text-recovered-on-second-device');
      return { edition_id: draft.id, disconnected_real_browser_context: true, response_interception: false, explicit_reconnect_get: true,
        browser_online_during_save: false, offline_request_count: offlineRequestCount,
        verified_cloud_revision_after_reconnect: readBack.revision, verified_cloud_draft_absent_after_reconnect: readBack.draft === null,
        automatic_retry_count: 0, second_device_recovered: true, body_fingerprint: hash(marker) };
    });

    await group('mobile', async () => {
      const draft = await fresh(a, 'mobile'); await openEditor(a, draft.id); await incomplete(a, 'test_mock rc4 mobile local text');
      ok(await putSlot(b, draft, 0, stateFor(draft, 'test_mock rc4 mobile different cloud text'))); await readCloud(a, draft.id);
      await reveal(a, '比较此设备与服务器工作稿');
      await cloudPanel(a).getByRole('button', { name: '继续此设备工作稿', exact: true }).click();
      await a.evaluate(() => window.scrollTo(0, 0));
      const desktop = await a.locator('.author-lesson-editor').evaluate(element => {
        const rect = target => { const value = target.getBoundingClientRect(); return { x: value.x, y: value.y, right: value.right, bottom: value.bottom, width: value.width, height: value.height }; };
        const panel = element.querySelector(':scope > .lesson-working-draft'), center = element.querySelector(':scope > .author-editor-center'), properties = element.querySelector(':scope > .author-lesson-properties');
        return panel && center && properties ? { viewport: innerWidth, grid: rect(element), panel: rect(panel), center: rect(center), properties: rect(properties) } : null;
      });
      check(desktop?.viewport === 1440, 'desktop layout is checked at the real 1440px browser viewport');
      check(Math.abs(desktop.panel.x - desktop.grid.x) <= 2 && Math.abs(desktop.panel.right - desktop.grid.right) <= 2, 'desktop working-draft panel spans both editor grid columns');
      check(Math.abs(desktop.center.x - desktop.grid.x) <= 2 && desktop.center.width >= 500 && desktop.center.width >= desktop.properties.width * 1.5, 'desktop main lesson editor remains the wide left column');
      check(desktop.properties.width >= 250 && desktop.properties.width <= 310 && desktop.properties.x >= desktop.center.right + 10 && desktop.properties.right <= desktop.grid.right + 2, 'desktop properties remain the narrow right column');
      check(Math.abs(desktop.center.y - desktop.properties.y) <= 3 && desktop.center.y >= desktop.panel.bottom + 10, 'desktop body and properties share the row below the full-width working-draft panel');
      await a.locator('.author-editor-center').scrollIntoViewIfNeeded();
      await shot(a, 'working-draft-desktop-editor-columns', false); await shot(a, 'working-draft-desktop-full');
      await a.setViewportSize({ width: 390, height: 844 });
      const saveButton = cloudPanel(a).getByRole('button', { name: '保存跨设备工作稿', exact: true });
      await saveButton.focus(); await a.keyboard.press('Tab');
      check(await cloudPanel(a).evaluate(element => element.contains(document.activeElement) && document.activeElement.tagName === 'BUTTON'), 'Tab reaches another working-draft action');
      await readCloud(a, draft.id, true);
      const metrics = await cloudPanel(a).evaluate(element => { const r = element.getBoundingClientRect(); return { x: r.x, right: r.right, width: r.width,
        viewport: innerWidth, document_width: document.documentElement.scrollWidth,
        buttons: [...element.querySelectorAll('button')].filter(button => button.getClientRects().length).map(button => ({ width: button.getBoundingClientRect().width, text: button.textContent?.trim() })) }; });
      check(metrics.x >= -1 && metrics.right <= 391 && metrics.document_width <= 391, 'working-draft panel and comparison fit 390px without horizontal page overflow');
      await cloudPanel(a).scrollIntoViewIfNeeded(); await shot(a, 'working-draft-mobile-viewport', false); await shot(a, 'working-draft-mobile-full');
      await a.setViewportSize({ width: 1440, height: 1000 }); await unchanged(a, draft, 'layout and keyboard verification do not write canonical content');
      return { edition_id: draft.id, desktop, metrics, desktop_full_width_panel_and_editor_columns: true, keyboard_tab_within_actions: true, keyboard_explicit_get: true, canonical_unchanged: true };
    });

    check(completed.length === Object.keys(labels).length, 'every required acceptance group must complete');
    same(executionRequests, [], 'acceptance must not request any model, embedding or code execution'); same(errors, [], 'browser must have no uncaught page exceptions');
    same(await studentLesson(student), studentBefore, 'all private working-draft operations preserve the formal student publication');
    same(await renderedStudent(student, studentBefore), studentRenderedBefore, 'the final real student page still shows the same published body and resources');
    await shot(student, 'student-publication-final-unchanged');
    await browser.close(); browser = null; result('passed');
    console.log(JSON.stringify({ status: 'passed', suite: 'lesson_working_drafts', completed_groups: completed.map(item => item.id), groups_reused: reused, groups_executed: completed.length - reused, errors, execution_requests: executionRequests }));
  } catch (error) {
    const failure = redact(error.message); result('failed', { failure });
    for (let index = 0; index < pages.length; index++) if (!pages[index].isClosed()) await shot(pages[index], `failure-device-${index}`).catch(() => {});
    fs.writeFileSync(path.join(evidence, 'browser-failure.txt'), redact(error.stack || error.message));
    console.error(failure); process.exitCode = 1;
  } finally { if (browser) await browser.close().catch(() => {}); }
}
main().catch(error => { console.error(redact(error.message)); process.exitCode = 1; });
