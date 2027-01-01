import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const skill = new URL('../skills/budget-variance/', import.meta.url);
const script = fileURLToPath(new URL('variance.mjs', skill));
const [budget, actual] = JSON.parse(readFileSync(new URL('example.json', skill), 'utf8'));

function run(input, expectedStatus = 0) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [script], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8',
  });
  assert.equal(status, expectedStatus, stderr);
  assert.equal(expectedStatus ? stdout : stderr, '');
  const result = JSON.parse(expectedStatus ? stderr : stdout);
  if (expectedStatus) {
    assert.equal(result.status, 'hold');
    assert.ok(result.reason);
    assert.ok(!('deltaMinor' in result));
  }
  return result;
}

test('installed example preserves scope and evidence independent of input order', () => {
  assert.deepEqual(run([actual, budget]), {
    status: 'calculated', tenant: 'T1', entity: 'E1', account: '6100', period: '2026-11',
    currency: 'USD', scale: 2, basis: 'accrual', version: 'V2',
    budgetId: 'B17', actualId: 'A42', deltaMinor: '12500', percent: '12.50',
  });
});

test('zero and negative budgets, large integers and signed rounding have explicit results', () => {
  for (const [base, amount, delta, ratio] of [
    ['0', '125', '125', null], ['-200', '-300', '-100', '-50.00'],
    ['20000', '20001', '1', '0.01'], ['20000', '19999', '-1', '-0.01'],
    ['9007199254740993', '9007199254740992', '-1', '0.00'],
  ]) {
    const result = run([{ ...budget, minor: base }, { ...actual, minor: amount }]);
    assert.deepEqual([result.deltaMinor, result.percent], [delta, ratio]);
  }
});

test('ambiguous, incomparable and malformed totals hold without a result', () => {
  for (const key of ['tenant', 'entity', 'account', 'period', 'currency', 'basis', 'scale']) {
    const changed = key === 'scale' ? 0 : 'OTHER';
    assert.match(run([budget, { ...actual, [key]: changed }], 2).reason, new RegExp(key));
  }
  for (const rows of [
    'invalid', null, [null, actual], [budget], [budget, budget], [budget, actual, actual],
    [{ ...budget, version: ' ' }, actual], [{ ...budget, approved: 'true' }, actual],
    [budget, { ...actual, id: budget.id }], [budget, { ...actual, minor: 12.5 }],
    [budget, { ...actual, minor: '1e3' }], [budget, { ...actual, minor: '01' }],
    [{ ...budget, basis: undefined }, { ...actual, basis: undefined }],
    [{ ...budget, scale: -2 }, { ...actual, scale: -2 }],
  ]) run(rows, 2);
});
