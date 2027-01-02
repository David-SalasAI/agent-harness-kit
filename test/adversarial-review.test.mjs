import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planReview } from '../skills/adversarial-review/route.mjs';

const script = fileURLToPath(new URL('../skills/adversarial-review/route.mjs', import.meta.url));
for (const [lab, target] of [['openai', 'claude'], ['anthropic', 'codex']]) {
  test(lab + ' work needs independent review even for routine or restricted material', () => {
    for (const [intent, mode, tier, effort] of [
      ['routine', 'independent', 'mid', 'medium'],
      ['behavior', 'adversarial', 'top', 'high'],
      ['critical', 'adversarial', 'top', 'max'],
    ]) {
      for (const access of ['scoped', 'restricted']) {
        assert.deepEqual(planReview(lab, intent, access), {
          authorLab: lab, targetId: target, intent, mode, tier, effort, access, required: true,
        });
      }
    }
  });
}

test('planner rejects unverified wrappers and incomplete or invalid policy inputs', () => {
  for (const args of [['copilot', 'routine', 'scoped'], ['unknown', 'critical', 'restricted'],
    ['openai', 'constructor', 'scoped'], ['openai', 'routine'], ['anthropic', 'behavior', 'full']]) {
    assert.throws(() => planReview(...args));
  }
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  const result = run('anthropic', 'critical', 'restricted');
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).targetId, 'codex');
  const invalid = run('openai', 'routine', 'scoped', '--skip');
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stdout, '');
});
