/** Real-page visual audit. Uses existing accounts/data; never seeds or submits work.
 * CPATHEVAL_VISUAL_CREDENTIALS points to an ignored local JSON file containing
 * { teacher, students: [username], password }. No credentials enter the report.
 * Optional: CPATHEVAL_VISUAL_BASE, CPATHEVAL_VISUAL_GROUP, CPATHEVAL_VISUAL_WIDTHS.
 * CPATHEVAL_VISUAL_FOCUS=keyboard,account,chapters,practice,map runs only reversible
 * interaction checks, at one width (390 by default), without the screenshot tour.
 * Focus mode blocks every non-read request except the existing-account login.
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const credentialsFile = process.env.CPATHEVAL_VISUAL_CREDENTIALS;
if (!credentialsFile) throw new Error('Set CPATHEVAL_VISUAL_CREDENTIALS to an existing local account file.');
const accounts = JSON.parse(await readFile(resolve(root, credentialsFile), 'utf8'));
const base = process.env.CPATHEVAL_VISUAL_BASE || 'http://127.0.0.1:5174';
const availableChecks = ['keyboard', 'account', 'chapters', 'practice', 'map'];
const requestedChecks = (process.env.CPATHEVAL_VISUAL_FOCUS || '').split(',').map(value => value.trim()).filter(Boolean);
if (requestedChecks.some(value => value !== 'all' && !availableChecks.includes(value))) throw new Error('Unknown CPATHEVAL_VISUAL_FOCUS check.');
const focusedChecks = requestedChecks.includes('all') ? availableChecks : [...new Set(requestedChecks)];
const focused = focusedChecks.length > 0;
const group = process.env.CPATHEVAL_VISUAL_GROUP || (focused ? 'student' : 'all');
const widths = (process.env.CPATHEVAL_VISUAL_WIDTHS || (focused ? '390' : '1440,780,390,320')).split(',').map(Number);
if (widths.some(width => !Number.isInteger(width) || width < 320)) throw new Error('Invalid viewport widths.');
if (focused && widths.length !== 1) throw new Error('Focus mode requires exactly one viewport width.');
if (focused && !['student', 'teacher', 'all'].includes(group)) throw new Error('Focus mode requires an authenticated workspace group.');
const out = resolve(root, process.env.CPATHEVAL_VISUAL_OUT || 'output/playwright/atelier-audit');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const report = { observedAt: new Date().toISOString(), base, reducedMotion: true,
  mode: focused ? 'interactions' : 'screenshots', focusedChecks,
  writePolicy: focused ? 'read-requests-and-existing-account-login-only' : 'existing-screenshot-tour',
  cases: [], interactions: [], blockedWrites: [], limitations: [] };
if (focused) report.limitations.push('Safety focus mode excludes reading pages and all persisted learning/course actions. Blocked requests are safety limitations, not evidence of a product defect.');

function safeMessage(error) {
  let message = error instanceof Error ? error.message : String(error);
  for (const value of [accounts.password, accounts.teacher, ...(accounts.students || [])]) {
    if (typeof value === 'string' && value) message = message.split(value).join('[private]');
  }
  return message;
}

async function signedInPage(role, width, protectWrites = false) {
  const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'reduce' });
  if (protectWrites) await context.route('**/*', async route => {
    const request = route.request(), method = request.method();
    const path = new URL(request.url()).pathname;
    if (['GET', 'HEAD', 'OPTIONS'].includes(method) || method === 'POST' && path === '/api/v1/auth/login') {
      await route.continue();
    } else {
      // Never log request bodies, credentials, headers, or response bodies.
      report.blockedWrites.push({ role, method, path });
      await route.abort('blockedbyclient');
    }
  });
  const page = await context.newPage();
  await page.goto(base);
  await page.getByLabel('用户名').fill(role === 'teacher' ? accounts.teacher : accounts.students[0]);
  await page.getByLabel('密码', { exact: true }).fill(accounts.password);
  await page.getByRole('button', { name: '进入学习空间' }).click();
  await page.locator('.workspace-shell').waitFor();
  return { context, page };
}

async function visitWorkspace(page, path) {
  await page.goto(base + path, { waitUntil: 'domcontentloaded' });
  await page.locator('.workspace-shell main').waitFor();
}

async function interaction(page, role, name, action) {
  const errors = [], failures = [];
  const writesBefore = report.blockedWrites.length;
  const onError = error => errors.push(error.name);
  const onResponse = response => {
    if (response.status() >= 400 && response.url().includes('/api/')) failures.push({ path: new URL(response.url()).pathname, status: response.status() });
  };
  page.on('pageerror', onError); page.on('response', onResponse);
  try {
    const evidence = await action();
    assert.equal(report.blockedWrites.length, writesBefore, 'Safety focus mode prevented a write request.');
    assert.equal(errors.length, 0, 'An interaction raised a page error.');
    assert.equal(failures.length, 0, 'An interaction encountered an API failure.');
    report.interactions.push({ role, name, width: page.viewportSize().width, status: 'passed', evidence });
    process.stdout.write(`${role}/${name}: passed\n`);
  } catch (error) {
    const screenshot = `focus-${role}-${name}-${page.viewportSize().width}-failure.png`;
    await page.screenshot({ path: resolve(out, screenshot), animations: 'disabled' }).catch(() => {});
    const status = report.blockedWrites.length > writesBefore ? 'blocked' : 'failed';
    report.interactions.push({ role, name, width: page.viewportSize().width, status, failure: safeMessage(error), errors, apiFailures: failures, screenshot });
    process.stdout.write(`${role}/${name}: ${status}\n`);
  } finally {
    page.off('pageerror', onError); page.off('response', onResponse);
  }
}

function graphViewport(page) {
  return page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(item => item.startsWith('knowledge-map:'));
    const view = key ? JSON.parse(sessionStorage.getItem(key)) : null;
    return view ? { zoom: view.zoom, signature: view.signature } : null;
  });
}

async function focusedAudit(role, width) {
  const { context, page } = await signedInPage(role, width, true);
  try {
    const home = role === 'teacher' ? '/teacher' : '/';
    if (focusedChecks.includes('keyboard')) await interaction(page, role, 'keyboard-skip-focus', async () => {
      await visitWorkspace(page, home);
      await page.keyboard.press('Tab');
      assert.ok(await page.locator('.workspace-skip').evaluate(el => el === document.activeElement), 'The skip link is not the first keyboard stop.');
      const skip = await page.locator('.workspace-skip').boundingBox();
      assert.ok(skip && skip.y >= 0 && skip.x >= 0 && skip.x + skip.width <= width, 'The focused skip link is outside the viewport.');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.activeElement?.id === 'workspace-main');
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => {
        const active = document.activeElement, style = active && getComputedStyle(active);
        return { inMain: !!document.querySelector('main')?.contains(active), tag: active?.tagName,
          outlineVisible: !!style && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 };
      });
      assert.ok(focus.inMain && focus.outlineVisible, 'The next main-content control lacks a visible keyboard focus.');
      return { firstStop: 'skip-link', target: 'workspace-main', nextControl: focus.tag, visibleFocus: true };
    });

    if (focusedChecks.includes('account')) {
      if (width > 650) report.limitations.push(`${role}: mobile account check requires width <= 650; not run.`);
      else await interaction(page, role, 'mobile-account-roundtrip', async () => {
        await visitWorkspace(page, home);
        const account = page.locator('.mobile-account'), trigger = account.locator('summary');
        const target = await trigger.boundingBox();
        assert.ok(target && target.width >= 44 && target.height >= 44, 'The mobile account trigger is smaller than 44px.');
        await trigger.focus(); await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelector('.mobile-account')?.open);
        const layout = await page.evaluate(() => {
          const box = selector => document.querySelector(selector).getBoundingClientRect();
          return { menuBottom: box('.mobile-account-menu').bottom, navigationTop: box('.sidebar > nav').top,
            sidebarBottom: box('.sidebar').bottom, mainTop: box('main').top };
        });
        assert.ok(layout.menuBottom <= layout.navigationTop + 1 && layout.sidebarBottom <= layout.mainTop + 1, 'The expanded mobile account menu overlaps navigation or main actions.');
        const settings = account.getByRole('link', { name: '账户设置' });
        await settings.focus(); await page.keyboard.press('Escape');
        assert.equal(await account.getAttribute('open'), null, 'Escape did not close the account menu.');
        assert.ok(await trigger.evaluate(el => el === document.activeElement), 'Escape did not return focus to the account trigger.');
        await page.keyboard.press('Enter'); await settings.click();
        await page.waitForURL(url => url.pathname === '/settings');
        await page.waitForFunction(() => !document.querySelector('.mobile-account')?.open);
        assert.equal(await account.getAttribute('open'), null, 'Navigation did not close the account menu.');
        return { triggerAtLeast44px: true, openedWithKeyboard: true, inDocumentFlow: true, escapeReturnsFocus: true, navigationCloses: true };
      });
    }

    const needsCourse = focusedChecks.some(name => ['chapters', 'practice', 'map'].includes(name));
    if (!needsCourse) return;
    const courses = await apiGet(page, role === 'teacher' ? '/teacher/curriculum/courses' : '/courses');
    const course = courses.find(item => item.published_id) || courses[0];
    assert.ok(course, 'No existing accessible course is available for focused checks.');
    const courseId = encodeURIComponent(course.id);

    if (focusedChecks.includes('chapters') && role === 'student') {
      await interaction(page, role, 'course-chapter-disclosure', async () => {
        await visitWorkspace(page, `/courses/${courseId}`);
        const chapter = page.locator('.studio-chapter').first();
        await chapter.waitFor();
        const initial = await chapter.evaluate(el => el.open), summary = chapter.locator('summary');
        await summary.focus(); await page.keyboard.press('Enter');
        assert.equal(await chapter.evaluate(el => el.open), !initial, 'Enter did not toggle the native course chapter.');
        await page.keyboard.press('Space');
        assert.equal(await chapter.evaluate(el => el.open), initial, 'Space did not restore the course chapter state.');
        return { nativeDisclosure: true, enterToggles: true, spaceRestores: true };
      });
      await interaction(page, role, 'chapter-directory-filter', async () => {
        await visitWorkspace(page, `/courses/${courseId}/chapters`);
        const toggle = page.locator('.chapter-toggle').first(); await toggle.waitFor();
        const expanded = await toggle.getAttribute('aria-expanded');
        const sectionCount = await page.locator('.chapter-section-link').count();
        assert.ok(sectionCount > 0, 'The existing published directory has no sections.');
        await toggle.focus(); await page.keyboard.press('Space');
        assert.notEqual(await toggle.getAttribute('aria-expanded'), expanded, 'Space did not toggle the chapter directory.');
        await page.keyboard.press('Enter');
        assert.equal(await toggle.getAttribute('aria-expanded'), expanded, 'Enter did not restore the chapter directory.');
        assert.equal(await page.locator('.chapter-section-link').count(), sectionCount, 'Restoring the chapter lost sections.');
        const search = page.getByRole('searchbox', { name: '搜索小节名称或知识点' });
        await search.fill('__cpatheval_audit_no_match__');
        await page.getByText('没有匹配的小节，请调整搜索或章节筛选。', { exact: true }).waitFor();
        assert.equal(await page.locator('.chapter-section-link').count(), 0, 'The unmatched directory search still shows sections.');
        await search.fill(''); await toggle.waitFor();
        assert.equal(await page.locator('.chapter-section-link').count(), sectionCount, 'Clearing the directory search did not restore sections.');
        const chapterFilter = page.getByRole('combobox', { name: '按章节筛选' });
        const option = await chapterFilter.locator('option').nth(1).getAttribute('value');
        assert.ok(option, 'The directory has no existing chapter filter option.');
        await chapterFilter.selectOption(option);
        assert.equal(await page.locator('.chapter-node').count(), 1, 'The chapter filter did not narrow the directory to one chapter.');
        await chapterFilter.selectOption('');
        assert.equal(await page.locator('.chapter-section-link').count(), sectionCount, 'Resetting the chapter filter did not restore sections.');
        return { initialSections: sectionCount, keyboardCollapseRestores: true, unmatchedSearchIsEmpty: true, chapterFilterResets: true };
      });
    }

    if (focusedChecks.includes('practice') && role === 'student') await interaction(page, role, 'practice-search-reset', async () => {
      await visitWorkspace(page, `/practice?course=${courseId}`);
      const search = page.getByRole('searchbox', { name: '搜索题目', exact: true }); await search.waitFor();
      await page.waitForFunction(() => document.querySelector('.picker-results, .picker > .empty') && !document.querySelector('.picker-state'));
      const titles = () => page.locator('.picker-results .picker-result-main > p > strong').allTextContents();
      const before = await titles();
      await search.fill('__cpatheval_audit_no_match__');
      await page.getByText('没有匹配的题目，请调整关键词或筛选条件。', { exact: true }).waitFor();
      assert.equal(await page.locator('.picker-result').count(), 0, 'The unmatched practice search still shows problems.');
      await page.locator('.picker-search').getByRole('button', { name: '清空', exact: true }).click();
      await page.waitForFunction(expected => [...document.querySelectorAll('.picker-results .picker-result-main > p > strong')].map(el => el.textContent).join('\n') === expected.join('\n') && !document.querySelector('.picker-state'), before);
      assert.deepEqual(await titles(), before, 'Clearing practice search did not restore existing results.');
      assert.equal(await search.inputValue(), '', 'The practice clear action left a query behind.');
      return { initialResults: before.length, unmatchedSearchIsEmpty: true, clearRestoresResults: true, noPracticeOpenedOrSubmitted: true };
    });

    if (focusedChecks.includes('map')) await interaction(page, role, 'map-search-select-zoom', async () => {
      const map = await apiGet(page, `/courses/${courseId}/knowledge-map`);
      const knowledge = map.nodes.find(node => node.kind === 'KnowledgePoint');
      assert.ok(knowledge, 'The existing published map has no knowledge point to search.');
      await visitWorkspace(page, role === 'teacher' ? `/teacher/courses/${courseId}/graph` : `/graph?course=${courseId}`);
      const canvas = page.locator('.km-canvas'); await canvas.waitFor();
      const initialNodes = Number(await canvas.getAttribute('data-visible-nodes'));
      const search = page.getByRole('textbox', { name: '搜索课程知识点' });
      await search.fill(knowledge.name);
      const result = page.locator('.km-results .km-result').first(); await result.waitFor(); await result.click();
      await page.waitForURL(url => !!url.searchParams.get('map_node'));
      const selected = map.nodes.find(node => node.id === new URL(page.url()).searchParams.get('map_node'));
      assert.ok(selected && selected.kind === 'KnowledgePoint' && selected.name === knowledge.name, 'The map search selected a different knowledge point.');
      await page.waitForFunction(name => document.querySelector('.km-detail h2')?.textContent === name, selected.name);
      assert.equal(await page.locator('.km-detail h2').textContent(), selected.name, 'The selected map detail does not match the search result.');
      await page.waitForFunction(id => {
        const key = Object.keys(sessionStorage).find(item => item.startsWith('knowledge-map:'));
        const view = key && JSON.parse(sessionStorage.getItem(key));
        return view?.signature?.split('|').includes(id);
      }, selected.id);
      const expandedNodes = Number(await canvas.getAttribute('data-visible-nodes'));
      assert.ok(expandedNodes > initialNodes, 'Locating a knowledge point did not reveal its hidden ancestor path.');
      const before = await graphViewport(page);
      await page.getByRole('button', { name: '缩小地图', exact: true }).click();
      await page.waitForFunction(zoom => {
        const key = Object.keys(sessionStorage).find(item => item.startsWith('knowledge-map:'));
        return key && JSON.parse(sessionStorage.getItem(key)).zoom < zoom;
      }, before.zoom);
      const smaller = await graphViewport(page);
      await page.getByRole('button', { name: '放大地图', exact: true }).click();
      await page.waitForFunction(zoom => {
        const key = Object.keys(sessionStorage).find(item => item.startsWith('knowledge-map:'));
        return key && JSON.parse(sessionStorage.getItem(key)).zoom > zoom;
      }, smaller.zoom);
      const restored = await graphViewport(page);
      assert.ok(Math.abs(restored.zoom - before.zoom) < .001, 'The reciprocal zoom controls did not restore the previous scale.');
      await page.getByRole('button', { name: '适配全部已展开节点', exact: true }).click();
      assert.ok((await graphViewport(page)).zoom > 0, 'Fit-to-map did not preserve a valid viewport.');
      await search.fill('');
      const outline = page.locator('.km-outline'), summary = outline.locator('summary');
      await summary.focus(); await page.keyboard.press('Enter');
      const selectedText = outline.locator('button[aria-current="true"]');
      assert.equal(await selectedText.count(), 1, 'The keyboard text directory does not expose the selected node.');
      await selectedText.focus(); await page.keyboard.press('Enter');
      assert.ok(await selectedText.evaluate(el => el === document.activeElement), 'Selecting a text-directory node displaced keyboard focus.');
      await summary.focus(); await page.keyboard.press('Enter');
      assert.equal(await outline.getAttribute('open'), null, 'The map text directory did not close with the keyboard.');
      await page.getByRole('button', { name: '收起到章节', exact: true }).click();
      await page.waitForFunction(() => !new URL(location.href).searchParams.has('map_node') && !new URL(location.href).searchParams.has('map_open'));
      await page.waitForFunction(count => Number(document.querySelector('.km-canvas')?.getAttribute('data-visible-nodes')) === count, initialNodes);
      assert.equal(Number(await canvas.getAttribute('data-visible-nodes')), initialNodes, 'Resetting the map did not restore its initial chapter view.');
      return { searchUsesExistingKnowledge: true, selectedKind: selected.kind, initialNodes, expandedNodes,
        zoomOutChangedScale: true, zoomInRestoresScale: true, fitValid: true, keyboardTextDirectory: true, resetRestoresView: true };
    });

    if (role === 'teacher' && focusedChecks.some(name => ['chapters', 'practice'].includes(name))) {
      report.limitations.push('Teacher context: student chapter/practice checks were not run.');
    }
  } finally { await context.close(); }
}

async function capture(page, role, name, path, action) {
  const errors = [], responses = [];
  const onError = error => errors.push(error.name);
  const onResponse = response => {
    if (response.status() >= 400 && response.url().includes('/api/')) {
      const url = new URL(response.url());
      responses.push({ path: url.pathname, status: response.status() });
    }
  };
  page.on('pageerror', onError);
  page.on('response', onResponse);
  try {
    if (path) await page.goto(base + path, { waitUntil: 'domcontentloaded' });
    await page.locator(role === 'public' ? '.login-page' : '.workspace-shell main').waitFor();
    await page.waitForTimeout(650);
    if (action) await action(page);
    await page.evaluate(() => document.fonts.ready);
    const width = page.viewportSize().width;
    const prefix = `${role}-${name}-${width}`;
    await page.screenshot({ path: resolve(out, `${prefix}.png`), animations: 'disabled' });
    await page.screenshot({ path: resolve(out, `${prefix}-full.png`), fullPage: true, animations: 'disabled' });
    const layout = await page.evaluate(() => {
      const viewport = document.documentElement.clientWidth;
      const paragraph = document.querySelector('main p, .login-card p');
      return {
        horizontalOverflow: document.documentElement.scrollWidth > viewport + 2,
        viewport, scrollWidth: document.documentElement.scrollWidth,
        overflowElements: [...document.querySelectorAll('main *')].filter(el => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.right > viewport + 2 || r.left < -2) && getComputedStyle(el).position !== 'absolute';
        }).slice(0, 5).map(el => ({ tag: el.tagName, className: String(el.className).slice(0, 100) })),
        bodyFont: getComputedStyle(document.body).fontFamily,
        sampleFont: paragraph ? getComputedStyle(paragraph).fontFamily : null,
      };
    });
    const item = { role, name, path: new URL(page.url()).pathname + new URL(page.url()).search, width, ...layout, errors, apiFailures: responses, screenshots: [`${prefix}.png`, `${prefix}-full.png`] };
    report.cases.push(item);
    process.stdout.write(`${role}/${name}@${width}: ${layout.horizontalOverflow ? 'OVERFLOW' : 'fits'}; ${errors.length} page errors; ${responses.length} API failures\n`);
  } finally {
    page.off('pageerror', onError); page.off('response', onResponse);
  }
}

async function apiGet(page, path) {
  return page.evaluate(async path => {
    const response = await fetch('/api/v1' + path, { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') } });
    if (!response.ok) throw new Error(`Discovery GET failed (${response.status})`);
    return (await response.json()).data;
  }, path);
}

try {
  if (focused) {
    for (const role of ['student', 'teacher']) {
      if (group === 'all' || group === role) await focusedAudit(role, widths[0]);
    }
  } else {
  for (const width of widths) {
    if (group === 'all' || group === 'public') {
      const page = await browser.newPage({ viewport: { width, height: 960 }, reducedMotion: 'reduce' });
      await capture(page, 'public', 'login', '/');
      await page.getByRole('button', { name: '显示密码' }).click();
      if (await page.getByLabel('密码', { exact: true }).getAttribute('type') !== 'text') throw new Error('Password visibility did not change.');
      await page.getByRole('button', { name: '隐藏密码' }).click();
      await page.close();
    }
    for (const role of ['student', 'teacher']) {
      if (group !== 'all' && group !== role) continue;
      const { context, page } = await signedInPage(role, width);
      const courses = await apiGet(page, role === 'teacher' ? '/teacher/curriculum/courses' : '/courses');
      const course = courses.find(item => item.published_id) || courses[0];
      if (!course) throw new Error(`No accessible course for ${role}; use existing course data.`);
      const courseId = encodeURIComponent(course.id);
      if (role === 'student') {
        const structure = await apiGet(page, `/courses/${courseId}/structure`);
        const section = structure.nodes?.find(node => node.kind === 'Section');
        const paths = [
          ['home', '/'], ['courses', '/courses'], ['course', `/courses/${courseId}`],
          ['chapters', `/courses/${courseId}/chapters`], ['plan', `/courses/${courseId}/plan`],
          ...(section ? [['reading', `/courses/${courseId}/sections/${encodeURIComponent(section.id)}`]] : []),
          ['practice', `/practice?course=${courseId}`], ['objective-empty', `/practice?type=single_choice&course=${courseId}`],
          ['map', `/graph?course=${courseId}`], ['chat', `/chat?course=${courseId}`], ['report', `/report?course=${courseId}`], ['account', '/settings'],
        ];
        for (const [name, path] of paths) await capture(page, role, name, path);
        await capture(page, role, 'laboratory', `/practice?course=${courseId}`, async page => {
          await page.getByRole('button').filter({ hasText: '开始练习' }).first().click();
          await page.locator('.monaco-editor').waitFor({ timeout: 30000 });
          await page.waitForTimeout(600);
        });
        await capture(page, role, 'laboratory-tutor', null, async page => {
          const button = page.getByRole('button', { name: /AI.*导师|打开.*导师|学伴/ }).first();
          if (await button.count()) await button.click();
        });
        await capture(page, role, 'map-search', `/graph?course=${courseId}`, async page => {
          const input = page.getByRole('textbox', { name: '搜索课程知识点' });
          await input.fill('变量');
          await page.waitForTimeout(350);
        });
      } else {
        const paths = [
          ['home', '/teacher'], ['courses', '/teacher/courses'],
          ['materials', `/teacher/courses/${courseId}/materials`],
          ['analysis', `/teacher/courses/${courseId}/materials?panel=fullbook`],
          ['upload', `/teacher/courses/${courseId}/materials?panel=upload`],
          ['editor', `/teacher/courses/${courseId}/curriculum?tool=edit&editor=lessons`],
          ['release', `/teacher/courses/${courseId}/curriculum?tool=edit&editor=release`],
          ['draft', `/teacher/courses/${courseId}/curriculum?tool=draft`],
          ['problems', `/teacher/courses/${courseId}/problems`],
          ['map', `/teacher/courses/${courseId}/graph`], ['analytics', '/teacher/analytics'],
        ];
        for (const [name, path] of paths) await capture(page, role, name, path);
        await capture(page, role, 'course-create-form', '/teacher/courses', async page => { await page.getByRole('button', { name: '创建课程', exact: true }).click(); });
      }
      await context.close();
    }
  }
  }
} catch (error) {
  report.failure = safeMessage(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  await writeFile(resolve(out, `report-${focused ? 'focus-' : ''}${group}-${widths.join('-')}.json`), JSON.stringify(report, null, 2));
}
if (report.cases.some(item => item.horizontalOverflow || item.errors.length)) process.exitCode = 1;
if (report.interactions.some(item => item.status !== 'passed') || report.blockedWrites.length) process.exitCode = 1;
