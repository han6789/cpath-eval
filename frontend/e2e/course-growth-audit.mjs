/** Authenticated visual regression of course and map compositions.
 * Uses existing published data. Every write except login is blocked, including
 * automatic reading-position synchronization; no learner record is changed.
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
if (!process.env.CPATHEVAL_VISUAL_CREDENTIALS) throw new Error('Existing account file required.');
const account = JSON.parse(await readFile(resolve(root, process.env.CPATHEVAL_VISUAL_CREDENTIALS), 'utf8'));
const student = typeof account.student === 'object' ? account.student : { username: account.students?.[0], password: account.password };
if (!student.username || !student.password) throw new Error('Existing student credentials are required.');
const base = process.env.CPATHEVAL_VISUAL_BASE || 'http://127.0.0.1:5174';
const out = resolve(root, process.env.CPATHEVAL_VISUAL_OUT || 'output/playwright/course-growth-audit');
await mkdir(out, { recursive: true });
const report = { observedAt: new Date().toISOString(), base, cases: [], interactions: [], blockedWrites: [], limitations: [
  'Existing student account and published course data only; no seeds, submissions, downloads, generation or saves.',
  'All non-read requests except login are blocked. Reading-position synchronization, if attempted, is recorded as a safety limitation rather than exercised.',
] };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
async function get(page, path) {
  return page.evaluate(async path => {
    const r = await fetch('/api/v1' + path, { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token') } });
    if (!r.ok) throw new Error('Discovery GET failed: ' + r.status);
    return (await r.json()).data;
  }, path);
}
async function capture(page, name, path) {
  const errors = [], failures = [];
  const onError = e => errors.push(e.name);
  const onResponse = r => { if (r.status() >= 400 && r.url().includes('/api/')) failures.push({ path: new URL(r.url()).pathname, status: r.status() }); };
  page.on('pageerror', onError); page.on('response', onResponse);
  try {
    if (path) await page.goto(base + path, { waitUntil: 'domcontentloaded' });
    await page.locator('.workspace-shell main').waitFor();
    await page.waitForTimeout(650);
    await page.evaluate(() => document.fonts.ready);
    const width = page.viewportSize().width;
    const screenshot = `${name}-${width}.png`;
    await page.screenshot({ path: resolve(out, screenshot), animations: 'disabled' });
    await page.screenshot({ path: resolve(out, `${name}-${width}-full.png`), fullPage: true, animations: 'disabled' });
    const layout = await page.evaluate(() => ({
      viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      overflow: document.documentElement.scrollWidth > innerWidth + 2,
      overflowElements: [...document.querySelectorAll('main *')].filter(el => {
        const r = el.getBoundingClientRect();
        return r.width && (r.right > innerWidth + 2 || r.left < -2) && getComputedStyle(el).position !== 'absolute';
      }).slice(0, 5).map(el => ({ tag: el.tagName, className: String(el.className).slice(0, 80) })),
    }));
    report.cases.push({ name, width, screenshot, ...layout, errors, failures });
    process.stdout.write(`${name}/${width}: ${layout.overflow ? 'OVERFLOW' : 'fits'}; ${errors.length} page errors; ${failures.length} API failures\n`);
  } finally { page.off('pageerror', onError); page.off('response', onResponse); }
}
try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
    await context.route('**/*', async route => {
      const req = route.request(), path = new URL(req.url()).pathname;
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method()) || req.method() === 'POST' && path === '/api/v1/auth/login') return route.continue();
      report.blockedWrites.push({ width, method: req.method(), path });
      return route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    await page.goto(base);
    await page.getByLabel('用户名').fill(student.username);
    await page.getByLabel('密码', { exact: true }).fill(student.password);
    await page.getByRole('button', { name: '进入学习空间' }).click();
    await page.locator('.workspace-shell').waitFor();
    const courses = await get(page, '/courses');
    const course = courses.find(c => c.published_id) || courses[0];
    assert.ok(course, 'No accessible existing course.');
    const id = encodeURIComponent(course.id);
    const structure = await get(page, `/courses/${id}/structure`);
    const section = structure.nodes.find(n => n.kind === 'Section');
    assert.ok(section, 'No published section.');
    await capture(page, 'courses', '/courses');
    await capture(page, 'course', `/courses/${id}`);
    const disclosure = page.locator('.studio-chapter').first();
    const initial = await disclosure.evaluate(el => el.open);
    await disclosure.locator('summary').focus(); await page.keyboard.press('Enter');
    assert.equal(await disclosure.evaluate(el => el.open), !initial);
    await page.keyboard.press('Space'); assert.equal(await disclosure.evaluate(el => el.open), initial);
    report.interactions.push({ width, name: 'course-native-disclosure', passed: true });
    await capture(page, 'chapters', `/courses/${id}/chapters`);
    const search = page.getByRole('searchbox', { name: '搜索小节名称或知识点' });
    const count = await page.locator('.chapter-section-link').count();
    await search.fill('__course_growth_no_match__');
    await page.getByText('没有匹配的小节，请调整搜索或章节筛选。', { exact: true }).waitFor();
    await search.fill('');
    await page.waitForFunction(count => document.querySelectorAll('.chapter-section-link').length === count, count);
    report.interactions.push({ width, name: 'chapter-search-reset', passed: true, sectionCount: count });
    await capture(page, 'reading', `/courses/${id}/sections/${encodeURIComponent(section.id)}`);
    await capture(page, 'map', `/graph?course=${id}`);
    const map = await get(page, `/courses/${id}/knowledge-map`);
    const knowledge = map.nodes.find(n => n.kind === 'KnowledgePoint');
    assert.ok(knowledge, 'No existing knowledge point.');
    const mapSearch = page.getByRole('textbox', { name: '搜索课程知识点' });
    await mapSearch.fill(knowledge.name);
    await page.locator('.km-result').first().waitFor();
    await capture(page, 'map-search');
    await page.locator('.km-result').first().click();
    await page.waitForFunction(name => document.querySelector('.km-detail h2')?.textContent === name, knowledge.name);
    await capture(page, 'map-selected');
    await mapSearch.fill('');
    const outline = page.locator('.km-outline');
    await outline.locator('summary').focus(); await page.keyboard.press('Enter');
    assert.equal(await outline.locator('button[aria-current="true"]').count(), 1);
    await outline.locator('summary').focus(); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: '缩小地图', exact: true }).click();
    await page.getByRole('button', { name: '放大地图', exact: true }).click();
    await page.getByRole('button', { name: '适配全部已展开节点', exact: true }).click();
    await page.getByRole('button', { name: '收起到章节', exact: true }).click();
    assert.equal(new URL(page.url()).searchParams.has('map_node'), false);
    report.interactions.push({ width, name: 'map-search-select-outline-zoom-reset', passed: true });
    await context.close();
  }
} catch (error) {
  let message = error instanceof Error ? error.message : String(error);
  for (const value of [student.username, student.password, account.password, typeof account.teacher === 'string' ? account.teacher : account.teacher?.username, ...(account.students || [])]) if (typeof value === 'string' && value) message = message.split(value).join('[private]');
  report.failure = message; process.exitCode = 1;
} finally {
  await browser.close();
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
if (report.cases.some(c => c.overflow || c.errors.length || c.failures.length)) process.exitCode = 1;
