/* test_mock startup failures only: no server, browser, Judge0 or credentials. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const script = path.join(__dirname, 'product-acceptance.cjs');
const evidenceRoot = path.resolve(__dirname, '../../output/playwright/product-refactor');

function run(env) {
  return spawnSync(process.execPath, [script], {
    encoding: 'utf8', timeout: 15000, env: { ...process.env, ...env },
  });
}

test('missing credentials records this run as failed and preserves earlier evidence', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cpatheval-test_mock-evidence-'));
  try {
    const previous = path.join(temporary, 'earlier', 'browser-results.json');
    fs.mkdirSync(path.dirname(previous));
    fs.writeFileSync(previous, '{"status":"passed","run_id":"earlier"}');
    const evidence = path.join(temporary, 'current');
    const result = run({ CPATHEVAL_E2E_EVIDENCE: evidence, CPATHEVAL_E2E_RUN_ID: 'test_mock_startup',
      CPATHEVAL_E2E_CREDENTIALS: path.join(temporary, 'missing.credentials.json') });
    assert.notEqual(result.status, 0);
    const current = JSON.parse(fs.readFileSync(path.join(evidence, 'browser-results.json'), 'utf8'));
    assert.equal(current.run_id, 'test_mock_startup');
    assert.equal(current.status, 'failed');
    assert.match(current.failure, /ENOENT/);
    assert.equal(JSON.parse(fs.readFileSync(previous, 'utf8')).status, 'passed');
  } finally { fs.rmSync(temporary, { recursive: true }); }
});

test('browser startup failure is recorded before a page exists', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cpatheval-test_mock-browser-'));
  try {
    const credentials = path.join(temporary, 'empty.credentials.json');
    fs.writeFileSync(credentials, '{}');
    const result = run({ CPATHEVAL_E2E_EVIDENCE: temporary, CPATHEVAL_E2E_RUN_ID: 'test_mock_browser',
      CPATHEVAL_E2E_CREDENTIALS: credentials, CPATHEVAL_E2E_BROWSER: 'test_mock_nonexistent_browser' });
    assert.notEqual(result.status, 0);
    const current = JSON.parse(fs.readFileSync(path.join(temporary, 'browser-results.json'), 'utf8'));
    assert.equal(current.status, 'failed');
    assert.match(current.failure, /test_mock_nonexistent_browser/);
    assert.ok(fs.existsSync(path.join(temporary, 'browser-failure.txt')));
  } finally { fs.rmSync(temporary, { recursive: true }); }
});

test('independent invocations create separate evidence directories by default', () => {
  const paths = [];
  try {
    for (let index = 0; index < 2; index++) {
      const result = run({ CPATHEVAL_E2E_EVIDENCE: '', CPATHEVAL_E2E_RUN_ID: '',
        CPATHEVAL_E2E_CREDENTIALS: path.join(os.tmpdir(), randomUUID() + '.missing.credentials.json') });
      assert.notEqual(result.status, 0);
      const directory = result.stdout.split('\n').find(line => line.startsWith('Browser acceptance evidence for this run: '))
        ?.slice('Browser acceptance evidence for this run: '.length).trim();
      assert.ok(directory);
      assert.equal(path.dirname(path.resolve(directory)), evidenceRoot);
      paths.push(directory);
      assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'browser-results.json'), 'utf8')).status, 'failed');
    }
    assert.notEqual(paths[0], paths[1]);
  } finally {
    for (const directory of paths) {
      assert.equal(path.dirname(path.resolve(directory)), evidenceRoot);
      fs.rmSync(directory, { recursive: true });
    }
  }
});
