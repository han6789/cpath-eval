/* Real Chrome + API over a fresh test_mock fixture. No interception or execution. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '../..');
const base = process.env.CPATHEVAL_E2E_URL || 'http://127.0.0.1:5184';
const runId = process.env.CPATHEVAL_E2E_RUN_ID || new Date().toISOString().replace(/[:.]/g, '') + '-' + randomUUID();
const evidence = process.env.CPATHEVAL_E2E_EVIDENCE || path.join(root, 'output/playwright/lesson-resources', runId);
const course = 'test_mock_adaptive_course', publishedId = 'test_mock_edition_1', sectionId = 'test_mock_s1';
const kindLabels = { problem: '编程练习', document: '教学资料', project: '项目任务', card: '学习卡片' };
const checks = [], errors = [], executionRequests = [];
const boundaries = [
  'Fresh test_mock database and generated local credentials; real Uvicorn, Vite and browser, no response interception.',
  'The teacher UI searches, previews, selects, removes and saves lesson resources; real API creates draft copies and explicitly reviews/publishes only the disposable fixture.',
  'An incomplete local title deliberately pauses normal valid-draft autosave while selection and layout are checked.',
  'A competing real API write creates the CAS conflict; responses are never intercepted, replaced or forced.',
  'No model, embedding, worker, Judge0, code execution, business database or classroom learning-effect assessment is used.',
  'Evidence stores safe metadata, assertions and screenshots, never credentials, raw database rows or hidden test cases.',
];
let credentials;

function save(name, value) { fs.writeFileSync(path.join(evidence, name + '.json'), JSON.stringify(value, null, 2)); }
function writeResult(status, extra = {}) { save('browser-results', { run_id: runId, status, kind: 'real_browser_api', fixture: 'test_mock', code_execution: 'disabled', checks, errors, boundaries, execution_requests: executionRequests, ...extra }); }
async function shot(page, name, fullPage = true) { await page.screenshot({ path: path.join(evidence, name + '.png'), fullPage }); }
function refKey(ref) { return `${ref.kind}:${ref.target_id ?? ref.id}`; }
function lessonOf(edition) { return edition.curriculum.lessons.find(lesson => lesson.section_id === sectionId); }
function writeContent(lesson) {
  return structuredClone(Object.fromEntries(['title', 'knowledge_ids', 'relation_refs', 'citations', 'blocks', 'resource_links'].map(key => [key, lesson[key]])));
}
async function api(page, route, method = 'GET', data) {
  return page.evaluate(async ({ route, method, data }) => {
    const response = await fetch('/api/v1' + route, { method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const body = await response.json();
    return { status: response.status, ...body };
  }, { route, method, data });
}
function ok(result, expected = 200, label = 'API request') { assert.equal(result.status, expected, `${label}: expected ${expected}, got ${result.status}`); return result.data; }
async function getEdition(page, id) { return ok(await api(page, '/teacher/course-editions/' + id)); }
async function newDraft(page, head) { return ok(await api(page, `/teacher/courses/${course}/editions`, 'POST', { expected_edition_id: head }), 201, 'create fresh draft'); }
function editorPath(edition) { return `/teacher/courses/${course}/curriculum?edition=${edition.id}&tool=edit&editor=lessons&section=${sectionId}`; }
function resourcePath(edition, suffix = '', extra = {}) {
  const params = new URLSearchParams({ expected_revision: String(edition.revision), ...extra });
  return `/teacher/course-editions/${edition.id}/sections/${sectionId}/resource-options${suffix}?${params}`;
}
async function allOptions(page, edition) {
  const items = [];
  for (let current = 1; current <= 20; current++) {
    const data = ok(await api(page, resourcePath(edition, '', { page: String(current), page_size: '20' })), 200, 'read scoped resource options');
    assert.equal(data.scope.edition_revision, edition.revision);
    assert.equal(data.scope.section_id, sectionId);
    assert.deepEqual(data.scope.knowledge_ids, lessonOf(edition).knowledge_ids);
    items.push(...data.items);
    if (items.length >= data.total) return items;
  }
  assert.fail('Fixture unexpectedly requires more than 20 resource pages');
}
async function studentLesson(page) { return ok(await api(page, `/courses/${course}/sections/${sectionId}/lesson`)); }
async function eventually(read, test, message) {
  const deadline = Date.now() + 15000;
  do { const value = await read(); if (test(value)) return value; await new Promise(resolve => setTimeout(resolve, 100)); } while (Date.now() < deadline);
  assert.fail(message);
}
async function login(page, role) {
  await page.goto(base);
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill(credentials[role].username);
  await page.getByRole('textbox', { name: '密码', exact: true }).fill(credentials[role].password);
  await page.getByRole('button', { name: '进入学习空间', exact: true }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).waitFor();
}
function safePreview(detail, item) {
  assert.equal(JSON.stringify(detail).includes('test_mock_forbidden_'), false, 'private fixture sentinels must not enter safe preview DTOs');
  assert.equal(detail.item.kind, item.kind);
  assert.equal(detail.item.id, item.id);
  const allowedItem = new Set(['kind', 'id', 'title', 'knowledge_ids', 'revision', 'is_demo', 'source_type', 'description_excerpt', 'binding_visibility', 'in_lesson', 'selectable', 'blocked_reasons', 'authoring_verification', 'preview']);
  assert.ok(Object.keys(detail.item).every(key => allowedItem.has(key)), 'preview must expose only explicit safe DTO item fields');
  assert.deepEqual(Object.keys(detail.item.preview).sort(), ['notices', 'sections', 'truncated']);
  const allowedLabels = new Set(['题面', '输入说明', '输出说明', '初始代码', '公开样例', '资料片段', '项目说明', '知识卡正文']);
  let chars = 0;
  for (const part of detail.item.preview.sections) {
    assert.deepEqual(Object.keys(part).sort(), ['label', 'text']);
    assert.ok(allowedLabels.has(part.label), 'safe preview must use a public projection label');
    assert.equal(typeof part.text, 'string');
    assert.ok(part.text.length <= 6000, 'each public preview section is bounded');
    chars += part.text.length;
  }
  assert.ok(chars <= 18000, 'total public preview is bounded');
  if (item.selectable) assert.ok(detail.item.preview.sections.length > 0, 'ready fixture resource has visible public preview text');
  return { kind: item.kind, id: item.id, section_labels: detail.item.preview.sections.map(part => part.label), total_characters: chars, truncated: detail.item.preview.truncated, notices: detail.item.preview.notices };
}
function picker(page) { return page.getByRole('region', { name: '本节练习与资料', exact: true }); }
function selected(page) { return picker(page).getByRole('region', { name: '本节已选资源', exact: true }); }
async function edit(page, edition) {
  await page.goto(base + editorPath(edition));
  await page.getByRole('button', { name: '编辑小节正文', exact: true }).click();
  await page.getByRole('textbox', { name: '小节标题', exact: true }).fill('');
  await page.getByRole('textbox', { name: '正文保存理由', exact: true }).fill('test_mock real lesson resource acceptance');
}
async function resources(page, ready = true) {
  await page.locator('.author-edit-tabs').getByRole('button', { name: '关联资源', exact: true }).click();
  await picker(page).waitFor();
  if (ready) await picker(page).locator('.lesson-resource-results').waitFor();
}
async function resourceRow(page, item) {
  const box = picker(page);
  await box.getByRole('combobox', { name: '资源类型', exact: true }).selectOption(item.kind);
  // The primary card ID is a prefix of the 22 pagination fixtures; its title is unique.
  const query = item.id === 'test_mock_resource_card' ? item.title : item.id;
  await box.getByRole('searchbox', { name: '搜索本课程资源', exact: true }).fill(query);
  const row = box.locator('.lesson-resource-result').filter({ has: page.getByRole('heading', { name: item.title, exact: true }) });
  await row.waitFor();
  await eventually(() => box.getAttribute('aria-busy'), value => value === 'false', 'scoped resource search must settle');
  assert.equal(await row.count(), 1, 'resource title/ID search returns its exact fixture row');
  return row;
}
async function preview(page, edition, item, keyboard = false) {
  const row = await resourceRow(page, item);
  const button = row.getByRole('button', { name: `预览${kindLabels[item.kind]}：${item.title}`, exact: true });
  const response = page.waitForResponse(result => result.url().includes(`/resource-options/${item.kind}/${item.id}?`) && result.request().method() === 'GET');
  if (keyboard) { await button.focus(); await page.keyboard.press('Enter'); } else await button.click();
  const received = await response;
  assert.equal(received.status(), 200, 'UI preview uses the real API');
  const body = await received.json();
  const summary = safePreview(body.data, item);
  const region = row.getByRole('region', { name: `资源预览：${item.title}`, exact: true });
  await eventually(() => region.getAttribute('aria-busy'), value => value === 'false', 'safe preview must settle');
  if (body.data.item.preview.sections.length) await region.locator('pre').first().waitFor();
  assert.deepEqual(await region.locator('pre').allTextContents(), body.data.item.preview.sections.map(part => part.text), 'UI renders the safe API projection verbatim as text');
  assert.equal(await region.locator('script, iframe, object, embed, form').count(), 0, 'preview does not interpret resource text as active markup');
  assert.equal(await row.getByRole('button', { name: `收起${kindLabels[item.kind]}：${item.title}`, exact: true }).getAttribute('aria-expanded'), 'true');
  return { row, region, summary };
}
async function add(page, item) {
  const row = await resourceRow(page, item);
  const button = row.getByRole('button', { name: `关联${kindLabels[item.kind]}：${item.title}`, exact: true });
  await button.click();
  await selected(page).getByRole('button', { name: `移除关联：${item.title}`, exact: true }).waitFor();
  assert.equal(await button.isDisabled(), true, 'an already selected resource cannot be added twice');
}
async function layout(page, name) {
  const metrics = await picker(page).evaluate(element => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, width: rect.width, right: rect.right, viewport_width: innerWidth, document_width: document.documentElement.scrollWidth,
      preview_overflows: [...element.querySelectorAll('.lesson-resource-preview pre')].map(pre => ({ width: pre.clientWidth, scroll_width: pre.scrollWidth, overflow_x: getComputedStyle(pre).overflowX })) };
  });
  save(name + '-metrics', metrics);
  await picker(page).scrollIntoViewIfNeeded();
  await shot(page, name, false);
  assert.ok(metrics.x >= -1 && metrics.right <= metrics.viewport_width + 1 && metrics.document_width <= metrics.viewport_width + 1, `${name}: lesson resource editor must fit the viewport`);
  return metrics;
}

async function verifyPublishedAndCas(page, student, draft, chosen, extras, localBody, skipPublished = false) {
  if (!skipPublished) {
  const publishedStudent = await studentLesson(student);
  assert.equal(JSON.stringify(publishedStudent).includes('test_mock_forbidden_'), false, 'private fixture sentinels must not enter student lesson DTOs');
  assert.equal(publishedStudent.edition_id, draft.id);
  assert.deepEqual(publishedStudent.lesson.resources.map(refKey).sort(), chosen.map(refKey).sort());
  assert.ok(publishedStudent.lesson.resources.every(resource => resource.available));
  assert.equal(JSON.stringify(publishedStudent).includes('test_mock_resource_teacher_card'), false, 'teacher-only resource stays outside the student lesson');
  const structure = ok(await api(student, `/courses/${course}/structure`));
  assert.equal(structure.resources.some(resource => refKey(resource) === 'card:test_mock_resource_teacher_card'), false, 'teacher-only binding stays outside student structure');
  save('student-publication-isolation', { previous_edition: publishedId, published_edition: draft.id, visible_resources: publishedStudent.lesson.resources.map(({ kind, id, available, is_demo }) => ({ kind, id, available, is_demo })), teacher_only_omitted: true, draft_save_was_isolated: true });
  await student.goto(base + `/courses/${course}/sections/${sectionId}?edition=${draft.id}`);
  for (const item of chosen) {
    if (item.kind === 'problem') await student.getByRole('link', { name: `${item.title} →`, exact: true }).waitFor();
    else if (item.kind === 'document') await student.getByRole('button', { name: `${item.title} · 下载原资料`, exact: true }).waitFor();
    else if (item.kind === 'project') await student.getByText(`${item.title} · 历史项目，当前教学版本不开放`, { exact: true }).waitFor();
    else await student.getByText(item.title, { exact: true }).waitFor();
  }
  await shot(student, 'student-resources-after-explicit-publication');
  checks.push('only explicit fixture review/publication switches the student to the four available selected resources; teacher-only catalog and binding stay private');
  }

  const cas = await newDraft(page, draft.id);
  const casLesson = lessonOf(cas);
  const availableExtras = extras ?? (await allOptions(page, cas)).filter(item => item.selectable && item.binding_visibility === null);
  assert.ok(availableExtras.length, 'published fixture retains an unbound resource for CAS acceptance');
  const extra = availableExtras[0];
  await edit(page, cas);
  const localConflict = localBody + '\n\ntest_mock CAS 本地正文与选项必须保留';
  await page.getByRole('textbox', { name: '讲解文本', exact: true }).fill(localConflict);
  await resources(page);
  await add(page, extra);
  const projectRow = await resourceRow(page, chosen.find(item => item.kind === 'project'));
  const processLink = projectRow.getByRole('link', { name: '到课程资源管理（新标签页）', exact: true });
  assert.equal(await processLink.getAttribute('target'), '_blank');
  assert.match(await processLink.getAttribute('rel'), /noopener/);
  const processHref = new URL(await processLink.getAttribute('href'), base);
  assert.equal(processHref.pathname, `/teacher/courses/${course}/curriculum`);
  assert.equal(processHref.searchParams.get('edition'), cas.id);
  assert.equal(processHref.searchParams.get('section'), sectionId);
  assert.equal(processHref.searchParams.get('editor'), 'resources');
  const processTabPromise = page.context().waitForEvent('page');
  await processLink.click();
  const processTab = await processTabPromise;
  processTab.on('pageerror', error => errors.push(error.message));
  let processLoginRequired = false;
  try {
    await Promise.race([
      processTab.getByRole('heading', { name: '关联真实资源与访问权限', exact: true }).waitFor(),
      processTab.getByRole('textbox', { name: '用户名', exact: true }).waitFor(),
    ]);
    if (await processTab.getByRole('textbox', { name: '用户名', exact: true }).isVisible()) {
      processLoginRequired = true;
      await shot(processTab, 'project-processing-independent-login');
      await processTab.getByRole('textbox', { name: '用户名', exact: true }).fill(credentials.teacher.username);
      await processTab.getByRole('textbox', { name: '密码', exact: true }).fill(credentials.teacher.password);
      await processTab.getByRole('button', { name: '进入学习空间', exact: true }).click();
    }
    await processTab.getByRole('heading', { name: '关联真实资源与访问权限', exact: true }).waitFor();
    const landed = new URL(processTab.url());
    assert.equal(landed.pathname, processHref.pathname, 'native new-tab login retains the requested course destination');
    for (const key of ['edition', 'section', 'editor']) assert.equal(landed.searchParams.get(key), processHref.searchParams.get(key), `native new-tab login retains ${key}`);
  } catch (error) {
    await shot(processTab, 'project-processing-failure').catch(() => {});
    throw error;
  }
  await shot(processTab, 'project-processing-current-course-resources');
  await processTab.close();
  assert.equal((await getEdition(page, cas.id)).revision, cas.revision, 'opening processing tab does not write the draft');
  await selected(page).getByRole('button', { name: `移除关联：${extra.title}`, exact: true }).waitFor();
  await page.locator('.author-edit-tabs').getByRole('button', { name: '正文内容块', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: '讲解文本', exact: true }).inputValue(), localConflict, 'separate processing tab retains unsaved teacher body');
  await resources(page);
  save('project-processing-link', { course_id: course, edition_id: cas.id, section_id: sectionId, href: processHref.pathname + processHref.search, real_destination_visible: true, native_new_tab_login_required: processLoginRequired, original_target_retained_after_login: true, write_performed: false, local_body_retained: true, local_selection_retained: true });
  const competingContent = writeContent(casLesson);
  competingContent.blocks.find(block => block.type === 'explanation').body.text += '\n\ntest_mock 另一会话已保存的正文';
  const competing = ok(await api(page, `/teacher/course-editions/${cas.id}/sections/${sectionId}/lesson`, 'PUT', { revision: cas.revision, content_revision: casLesson.content_revision, reason: 'test_mock real concurrent session', content: competingContent }));
  await page.locator('.author-edit-tabs').getByRole('button', { name: '正文内容块', exact: true }).click();
  await page.getByRole('textbox', { name: '小节标题', exact: true }).fill(casLesson.title);
  const conflictResponse = page.waitForResponse(response => response.url().endsWith(`/teacher/course-editions/${cas.id}/sections/${sectionId}/lesson`) && response.request().method() === 'PUT');
  await page.getByRole('button', { name: '保存本节正文', exact: true }).click();
  assert.equal((await conflictResponse).status(), 409, 'old-revision UI save fails CAS');
  await page.getByRole('button', { name: '核对服务器版本', exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: '讲解文本', exact: true }).inputValue(), localConflict);
  await resources(page, false);
  await selected(page).getByRole('button', { name: `移除关联：${extra.title}`, exact: true }).waitFor();
  assert.equal(await selected(page).getByRole('button', { name: /^移除关联：/ }).count(), 5);
  await page.getByRole('button', { name: '核对服务器版本', exact: true }).click();
  await page.getByText(/本次冲突的小节/).waitFor();
  await selected(page).getByRole('button', { name: `移除关联：${extra.title}`, exact: true }).waitFor();
  const afterConflict = await getEdition(page, cas.id);
  assert.equal(afterConflict.revision, competing.revision, 'failed stale save makes no revision write');
  assert.deepEqual(lessonOf(afterConflict).resource_links, casLesson.resource_links, 'failed stale save does not apply resource refs');
  assert.equal(afterConflict.curriculum.resources.some(ref => refKey(ref) === refKey(extra)), false, 'failed stale save does not leave a partial student binding');
  assert.equal((await studentLesson(student)).edition_id, draft.id, 'conflict recovery does not switch the publication');
  await shot(page, 'resource-cas-conflict-retains-selection');
  await page.locator('.author-edit-tabs').getByRole('button', { name: '正文内容块', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: '讲解文本', exact: true }).inputValue(), localConflict, 'server verification retains local body');
  await shot(page, 'resource-cas-conflict-retains-body');
  save('cas-preservation', { previous_revision: cas.revision, competing_revision: competing.revision, final_revision: afterConflict.revision, stale_save_status: 409, retained_local_resource: { kind: extra.kind, id: extra.id }, retained_local_body: true, retained_local_selection: true, partial_binding_absent: true });
  checks.push('a real competing save yields 409; local body and fifth selected resource survive server verification, with no partial binding or revision write');
}

async function main() {
  fs.mkdirSync(evidence, { recursive: true });
  writeResult('running');
  console.log('Lesson resource browser evidence: ' + evidence);
  let browser, page, student;
  try {
    if (!process.env.CPATHEVAL_E2E_CREDENTIALS) throw new Error('Use scripts/test-lesson-resources.ps1 with a fresh isolated test_mock fixture.');
    credentials = JSON.parse(fs.readFileSync(process.env.CPATHEVAL_E2E_CREDENTIALS, 'utf8'));
    const channel = process.env.CPATHEVAL_E2E_BROWSER || 'chrome';
    browser = await chromium.launch({ ...(channel === 'chromium' ? {} : { channel }), headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const studentContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    page = await context.newPage();
    student = await studentContext.newPage();
    for (const target of [page, student]) {
      target.on('pageerror', error => errors.push(error.message));
      target.on('request', request => {
        if (request.method() !== 'GET' && /\/(?:generate-lesson|generate-lesson-bodies|submissions|lesson-code-runs|judge0|embeddings|completions)(?:\/|\?|$)/.test(request.url())) executionRequests.push(new URL(request.url()).pathname);
      });
    }
    await login(page, 'teacher');
    await login(student, 'student');
    if (process.env.CPATHEVAL_E2E_PREVIOUS_EVIDENCE) {
      const previousEvidence = path.resolve(process.env.CPATHEVAL_E2E_PREVIOUS_EVIDENCE);
      const previous = JSON.parse(fs.readFileSync(path.join(previousEvidence, 'browser-results.json'), 'utf8'));
      let fixtureEvidence = previousEvidence;
      const evidenceChain = [previousEvidence];
      for (let depth = 0; !fs.existsSync(path.join(fixtureEvidence, 'fixture-scope-summary.json')) && depth < 8; depth++) {
        const reference = JSON.parse(fs.readFileSync(path.join(fixtureEvidence, 'previous-evidence.json'), 'utf8'));
        fixtureEvidence = path.resolve(reference.evidence);
        assert.ok(!evidenceChain.includes(fixtureEvidence), 'evidence provenance must not loop');
        evidenceChain.push(fixtureEvidence);
      }
      const fixture = JSON.parse(fs.readFileSync(path.join(fixtureEvidence, 'fixture-scope-summary.json'), 'utf8'));
      assert.equal(previous.status, 'failed', 'resume accepts only a retained failed run');
      assert.equal(previous.fixture, 'test_mock');
      assert.ok([6, 7].includes(previous.checks.length), 'resume requires six or seven completed groups');
      const reusedGroups = previous.checks.length;
      const published = await getEdition(page, fixture.edition_id);
      assert.equal(published.status, 'published');
      assert.equal(published.current, true);
      checks.push(...previous.checks);
      boundaries[0] = 'Continuation reuses only the referenced isolated test_mock database and generated credentials; real Uvicorn, Vite and browser, no response interception.';
      boundaries.push(`The first ${reusedGroups} completed groups are retained in the referenced previous evidence; this continuation runs only the ${8 - reusedGroups} unfinished groups and the project processing-link assertion, without replaying completed groups.`);
      save('previous-evidence', { evidence: previousEvidence, source_fixture_evidence: fixtureEvidence, evidence_chain: evidenceChain, run_id: previous.run_id, completed_check_count: reusedGroups, completed_checks: previous.checks });
      const localBody = lessonOf(published).blocks.find(block => block.type === 'explanation').body.text;
      await verifyPublishedAndCas(page, student, published, fixture.chosen, null, localBody, reusedGroups === 7);
      assert.deepEqual(executionRequests, [], 'acceptance must not request model, embedding, Judge0 or code execution');
      assert.deepEqual(errors, [], 'no browser page exceptions');
      await browser.close(); browser = null;
      writeResult('passed', { previous_evidence: previousEvidence, groups_reused: reusedGroups, groups_executed: 8 - reusedGroups });
      console.log(JSON.stringify({ status: 'passed', checks, errors, previous_evidence: previousEvidence, groups_reused: reusedGroups, groups_executed: 8 - reusedGroups }));
      return;
    }
    const original = await getEdition(page, publishedId);
    assert.equal(original.status, 'published');
    assert.equal(original.current, true);
    const beforeStudent = await studentLesson(student);
    const before = lessonOf(original);
    let draft = await newDraft(page, publishedId);
    assert.equal(draft.number, 2, 'acceptance requires a new database');
    const items = await allOptions(page, draft);
    const chosen = Object.keys(kindLabels).map(kind => items.find(item => item.id === `test_mock_resource_${kind}` && item.kind === kind && item.selectable && item.binding_visibility === null));
    assert.ok(chosen.every(Boolean), 'fixture must have an unbound ready problem, document, project and card for this lesson');
    const ready = items.filter(item => item.selectable && item.binding_visibility === null);
    assert.ok(ready.length >= 13, 'fixture must have at least 13 unbound ready resources');
    const extras = ready.filter(item => !chosen.some(other => refKey(other) === refKey(item)));
    const blockedDoc = items.find(item => item.kind === 'document' && !item.selectable && item.binding_visibility !== 'teacher');
    const teacherOnly = items.find(item => item.binding_visibility === 'teacher');
    assert.ok(blockedDoc && teacherOnly, 'fixture must include an unready document and an explicit teacher-only resource');
    assert.ok(blockedDoc.blocked_reasons.length && teacherOnly.blocked_reasons.length);
    assert.equal(items.some(item => item.id === 'test_mock_resource_foreign_problem'), false, 'foreign-course problem is absent from every result page');
    assert.equal(JSON.stringify(items).includes('test_mock_forbidden_'), false, 'private fixture sentinels must not enter list metadata');
    const forbidden = await api(student, resourcePath(draft));
    assert.equal(forbidden.status, 403, 'students cannot read the teacher resource catalog');
    assert.equal((await api(student, resourcePath(draft, `/${chosen[0].kind}/${chosen[0].id}`))).status, 403, 'students cannot read teacher safe-preview endpoints');
    assert.equal((await api(page, resourcePath({ ...draft, revision: draft.revision + 1 }))).status, 409, 'resource list rejects another revision');
    assert.equal((await api(page, resourcePath(draft, '', { knowledge_ids: 'test_mock_nonexistent_knowledge' }))).status, 422, 'resource list rejects out-of-scope knowledge');
    const repeated = ok(await api(page, resourcePath(draft) + '&knowledge_ids=test_mock_k1&knowledge_ids=test_mock_k2'));
    assert.deepEqual(repeated.scope.knowledge_ids, ['test_mock_k1', 'test_mock_k2'], 'repeated knowledge query parameters preserve their complete selection');
    assert.equal((await api(page, resourcePath(draft) + '&knowledge_ids=test_mock_k1&knowledge_ids=test_mock_k1')).status, 422, 'duplicate knowledge filters fail closed');
    save('fixture-scope-summary', { edition_id: draft.id, edition_revision: draft.revision, candidate_count: items.length, ready_count: ready.length,
      chosen: chosen.map(({ kind, id, title, source_type, is_demo }) => ({ kind, id, title, source_type, is_demo })),
      blocked: [blockedDoc, teacherOnly].map(({ kind, id, blocked_reasons }) => ({ kind, id, blocked_reasons })), student_catalog_status: forbidden.status });
    checks.push('fresh test_mock fixture has four ready resource kinds, explicit blocked reasons and at least 13 choices; student and stale-scope requests fail closed');

    await edit(page, draft);
    const localBody = before.blocks.find(block => block.type === 'explanation').body.text + '\n\ntest_mock 本节资源关联说明（未发布）';
    await page.getByRole('textbox', { name: '讲解文本', exact: true }).fill(localBody);
    await resources(page);
    const search = picker(page).getByRole('searchbox', { name: '搜索本课程资源', exact: true });
    const pagination = picker(page).getByRole('navigation', { name: '资源分页', exact: true });
    await pagination.getByRole('button', { name: '下一页', exact: true }).click();
    await pagination.getByText(/第 2 \/ 2 页/).waitFor();
    await pagination.getByRole('button', { name: '上一页', exact: true }).click();
    await pagination.getByText(/第 1 \/ 2 页/).waitFor();
    await search.fill('test_mock_no_matching_resource');
    await picker(page).getByText('本课程没有符合搜索条件的资源。可调整搜索或先到课程题库、资料工作区准备真实资源。', { exact: true }).waitFor();
    await search.fill('');
    await picker(page).locator('.lesson-resource-results').waitFor();
    await search.focus(); await page.keyboard.press('Tab');
    assert.equal(await picker(page).getByRole('combobox', { name: '资源类型', exact: true }).evaluate(element => document.activeElement === element), true, 'keyboard moves from search to the type filter');
    const previews = [];
    for (const item of chosen) {
      const view = await preview(page, draft, item, item.kind === 'problem');
      previews.push(view.summary);
      if (item.kind === 'problem') {
        const close = view.row.getByRole('button', { name: `收起${kindLabels[item.kind]}：${item.title}`, exact: true });
        await close.focus(); await page.keyboard.press('Tab');
        assert.equal(await view.row.getByRole('button', { name: `关联${kindLabels[item.kind]}：${item.title}`, exact: true }).evaluate(element => document.activeElement === element), true, 'preview-to-associate keyboard order is usable');
        await page.keyboard.press('Space');
        await selected(page).getByRole('button', { name: `移除关联：${item.title}`, exact: true }).waitFor();
      } else await add(page, item);
    }
    assert.equal(await selected(page).getByRole('button', { name: /^移除关联：/ }).count(), 4);
    save('safe-preview-summary', previews);
    checks.push('one lesson editor searches every resource kind, renders bounded safe public previews and selects all four; search, type filter, preview and association work by keyboard');

    for (const item of [blockedDoc, teacherOnly]) {
      const row = await resourceRow(page, item);
      assert.equal(await row.getByRole('button', { name: `关联${kindLabels[item.kind]}：${item.title}`, exact: true }).isDisabled(), true);
      for (const reason of item.blocked_reasons) await row.getByText(reason, { exact: true }).waitFor();
      const link = row.locator('a.lesson-resource-process-link');
      assert.equal(await link.getAttribute('target'), '_blank');
      assert.match(await link.getAttribute('rel'), /noopener/);
      await preview(page, draft, item);
    }
    await shot(page, 'blocked-resource-reasons-desktop');
    checks.push('unready document and teacher-only resource show their real blocking reasons, cannot be selected and offer safe separate processing links');

    for (const item of extras.slice(0, 8)) await add(page, item);
    assert.equal(await selected(page).getByRole('button', { name: /^移除关联：/ }).count(), 12);
    const thirteenth = await resourceRow(page, extras[8]);
    assert.equal(await thirteenth.getByRole('button', { name: `关联${kindLabels[extras[8].kind]}：${extras[8].title}`, exact: true }).isDisabled(), true, 'thirteenth resource is disabled');
    await picker(page).getByText('本节最多关联 12 项资源，请先移除一项再添加。', { exact: true }).waitFor();
    await shot(page, 'twelve-resource-limit');
    for (const item of extras.slice(0, 8)) await selected(page).getByRole('button', { name: `移除关联：${item.title}`, exact: true }).click();
    assert.equal(await thirteenth.getByRole('button', { name: `关联${kindLabels[extras[8].kind]}：${extras[8].title}`, exact: true }).isEnabled(), true, 'removal restores capacity');
    checks.push('selection is capped at exactly 12, a thirteenth association is disabled, and removing a resource restores capacity without changing the draft body');

    const view = await preview(page, draft, chosen.find(item => item.kind === 'document'));
    const desktop = await layout(page, 'lesson-resources-desktop-viewport');
    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await layout(page, 'lesson-resources-mobile-viewport');
    await shot(page, 'lesson-resources-mobile-full');
    assert.equal(await view.region.locator('script, iframe, object, embed').count(), 0);
    save('resource-layout', { desktop, mobile, picker_is_inline: true, modal_count: await page.getByRole('dialog').count(), keyboard_search_to_type: true, keyboard_preview_to_associate: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('.author-edit-tabs').getByRole('button', { name: '正文内容块', exact: true }).click();
    assert.equal(await page.getByRole('textbox', { name: '讲解文本', exact: true }).inputValue(), localBody);
    assert.equal(await page.getByRole('textbox', { name: '小节标题', exact: true }).inputValue(), '');
    assert.equal((await getEdition(page, draft.id)).revision, draft.revision, 'incomplete local title pauses normal autosave during resource checks');
    checks.push('inline safe preview and selected resources fit 390px without horizontal page overflow; type/preview navigation retains the unsaved body');

    const lessonEndpoint = `/teacher/course-editions/${draft.id}/sections/${sectionId}/lesson`;
    const writeRequest = page.waitForRequest(request => request.url().endsWith(lessonEndpoint) && request.method() === 'PUT');
    const writeResponse = page.waitForResponse(response => response.url().endsWith(lessonEndpoint) && response.request().method() === 'PUT');
    await page.getByRole('textbox', { name: '小节标题', exact: true }).fill(before.title);
    await page.getByRole('button', { name: '保存本节正文', exact: true }).click();
    assert.equal((await writeResponse).status(), 200, 'real UI lesson save succeeds');
    const submitted = (await writeRequest).postDataJSON();
    assert.deepEqual(submitted.content.resource_links.map(refKey).sort(), chosen.map(refKey).sort());
    assert.deepEqual(submitted.add_resources.map(refKey).sort(), chosen.map(refKey).sort(), 'UI sends explicit new bindings with the same lesson save');
    const saved = await getEdition(page, draft.id);
    assert.equal(saved.revision, draft.revision + 1, 'one save advances the edition once');
    assert.equal(lessonOf(saved).content_revision, before.content_revision + 1);
    assert.deepEqual(lessonOf(saved).resource_links.map(refKey).sort(), chosen.map(refKey).sort());
    for (const item of chosen) {
      const binding = saved.curriculum.resources.find(ref => refKey(ref) === refKey(item));
      assert.equal(binding.visibility, 'student');
      assert.deepEqual([...binding.knowledge_ids].sort(), [...item.knowledge_ids].sort());
    }
    const unchangedStudent = await studentLesson(student);
    assert.equal(unchangedStudent.edition_id, publishedId);
    assert.deepEqual(unchangedStudent.lesson, beforeStudent.lesson, 'saving teacher draft does not change student publication');
    save('atomic-lesson-save', { from_revision: draft.revision, to_revision: saved.revision, resource_refs: chosen.map(item => ({ kind: item.kind, target_id: item.id })), explicit_additions: submitted.add_resources, student_edition_before_publish: unchangedStudent.edition_id });
    checks.push('one real UI save atomically persists body, all four resource refs and exact student bindings in one revision while the student still reads v1');

    const reviewed = ok(await api(page, `/teacher/course-editions/${saved.id}/prepare-publication`, 'POST', { revision: saved.revision, acknowledge_review: true, reason: 'test_mock explicitly reviewed resource association and public scope' }));
    draft = ok(await api(page, `/teacher/course-editions/${reviewed.id}/publish`, 'POST', { revision: reviewed.revision }));
    await verifyPublishedAndCas(page, student, draft, chosen, extras, localBody);
    assert.deepEqual(executionRequests, [], 'acceptance must not request model, embedding, Judge0 or code execution');
    assert.deepEqual(errors, [], 'no browser page exceptions');
    await browser.close(); browser = null;
    writeResult('passed');
    console.log(JSON.stringify({ status: 'passed', checks, errors, boundaries }));
  } catch (error) {
    writeResult('failed', { failure: error.message });
    if (page && !page.isClosed()) await shot(page, 'failure').catch(() => {});
    if (student && !student.isClosed()) await shot(student, 'student-failure').catch(() => {});
    fs.writeFileSync(path.join(evidence, 'browser-failure.txt'), error.stack || error.message);
    throw error;
  } finally { if (browser) await browser.close().catch(() => {}); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
