/* test_mock evidence only; importing the validator must not launch a browser or API. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { assertResumableEvidence } = require('./adaptive-reliability-acceptance.cjs');

function testMockEvidence() {
  return {
    status: 'failed', suite: 'adaptive_reliability', fixture: 'test_mock',
    kind: 'real_browser_api', code_execution: 'disabled', phase: 'logout',
    write_total_verified: true, write_attempts_this_run: 9,
    completed_groups: ['offline-mode', 'offline-preference', 'offline-advance',
      'two-device-conflict', 'account-isolation-and-mobile'].map(group => ({ group, status: 'passed' })),
    errors: [], execution_requests: [],
  };
}

test('accepts only an otherwise verified full run that failed during logout', () => {
  assert.doesNotThrow(() => assertResumableEvidence(testMockEvidence()));
});

for (const [name, change] of [
  ['extra PUT despite five passed groups', evidence => { evidence.write_attempts_this_run = 10; }],
  ['unverified PUT total', evidence => { evidence.write_total_verified = false; }],
  ['failure before logout', evidence => { evidence.phase = 'groups'; }],
  ['failure after logout', evidence => { evidence.phase = 'final-verification'; }],
  ['legacy result without phase or totals', evidence => {
    delete evidence.phase; delete evidence.write_total_verified; delete evidence.write_attempts_this_run;
  }],
  ['failed continuation with zero PUTs', evidence => { evidence.write_attempts_this_run = 0; }],
  ['incomplete groups', evidence => { evidence.completed_groups.pop(); }],
  ['failed group', evidence => { evidence.completed_groups[4].status = 'failed'; }],
  ['page error', evidence => { evidence.errors.push('test_mock_error'); }],
  ['code execution request', evidence => { evidence.execution_requests.push('/api/v1/runs'); }],
  ['nonisolated fixture', evidence => { evidence.fixture = 'other'; }],
  ['already successful run', evidence => { evidence.status = 'passed'; }],
]) {
  test(`rejects ${name}`, () => {
    const evidence = testMockEvidence();
    change(evidence);
    assert.throws(() => assertResumableEvidence(evidence));
  });
}
