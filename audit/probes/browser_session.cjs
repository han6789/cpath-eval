// Audit-only helper: a real Chrome, real API, isolated test_mock credentials.
const { chromium } = require('../../frontend/node_modules/playwright');
const fs = require('node:fs/promises');
const base = 'http://127.0.0.1:15195';
const root = 'D:/CPathEval/audit/evidence';
async function start() {
  const credentials = JSON.parse(await fs.readFile('D:/CPathEval/output/playwright/audit-20261130/session.credentials.json', 'utf8'));
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.setDefaultNavigationTimeout(15000);
  const events = [];
  page.on('response', response => {
    if (response.url().includes('/api/v1/') && !response.url().includes('/auth/login')) {
      events.push({ path: new URL(response.url()).pathname, method: response.request().method(), status: response.status() });
    }
  });
  page.on('pageerror', error => events.push({ pageerror: error.message }));
  async function save(name, p = page) {
    await fs.writeFile(root + '/' + name + '.txt', await p.locator('body').innerText());
    await p.screenshot({ path: root + '/' + name + '.png', fullPage: true });
    await fs.writeFile(root + '/browser-network.json', JSON.stringify(events, null, 2));
  }
  async function api(path, method = 'GET', data, p = page) {
    return p.evaluate(async ({ path, method, data }) => {
      const response = await fetch('/api/v1' + path, { method, headers: {
        'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('cpatheval-token')
      }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
      return { status: response.status, body: await response.json() };
    }, { path, method, data });
  }
  async function login(role, p = page) {
    await p.goto(base);
    await p.getByRole('textbox', { name: '用户名', exact: true })
      .or(p.getByRole('button', { name: '退出登录', exact: true })).waitFor();
    if (await p.getByRole('button', { name: '退出登录', exact: true }).count()) {
      await p.getByRole('button', { name: '退出登录', exact: true }).click();
      await p.getByRole('textbox', { name: '用户名', exact: true }).waitFor();
    }
    await p.getByRole('textbox', { name: '用户名', exact: true }).fill(credentials[role].username);
    await p.getByRole('textbox', { name: '密码', exact: true }).fill(credentials[role].password);
    await p.getByRole('button', { name: '进入学习空间', exact: true }).click();
    await p.getByRole('button', { name: '退出登录', exact: true }).waitFor();
  }
  async function plan(name) {
    await page.goto(base + '/courses/test_mock_adaptive_course/plan?edition=test_mock_edition_1');
    await page.getByText('你的知识证据覆盖', { exact: true }).waitFor();
    const result = await api('/courses/test_mock_adaptive_course/adaptive-plan');
    if (name) { await save(name); await fs.writeFile(root + '/' + name + '.json', JSON.stringify(result, null, 2)); }
    return result.body.data;
  }
  async function objective(qid, answer) {
    const kind = qid.endsWith('_1') ? 'true_false' : qid.endsWith('_2') ? 'single_choice' : 'fill_blank';
    await page.goto(base + '/practice?type=' + kind + '&course=test_mock_adaptive_course&edition=test_mock_edition_1&question=' + qid);
    await page.getByRole('button', { name: '提交作答并查看解析', exact: true }).waitFor();
    if (kind === 'true_false') await page.getByRole('radio', { name: answer ? '正确' : '错误', exact: true }).check();
    else if (kind === 'single_choice') await page.getByRole('radio').nth(answer ? 0 : 1).check();
    else for (let i = 0; i < answer.length; i++) await page.getByLabel('第 ' + (i + 1) + ' 空作答').fill(answer[i]);
    await page.getByRole('button', { name: '提交作答并查看解析', exact: true }).click();
    await page.getByRole('heading', { name: '正确答案', exact: true }).waitFor();
  }
  await fs.mkdir(root, { recursive: true });
  return { browser, context, page, credentials, fs, base, root, events, save, api, login, plan, objective };
}
module.exports = { start };
