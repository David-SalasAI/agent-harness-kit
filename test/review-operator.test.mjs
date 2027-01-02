import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inbox } from '../src/review-inbox.js';
import { currentCheckout, operate } from '../bin/review-operator.mjs';

const auth = JSON.stringify({ status: 'preflight-only', accountPinVerified: true,
  subscription: 'max', authMethod: 'claude.ai', provider: 'firstParty' });

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'operator-')));
  t.after(() => rmSync(dir, { recursive: true }));
  const root = join(dir, 'repo');
  const git = realpathSync(execFileSync(process.platform === 'win32' ? 'where.exe' : 'which',
    ['git'], { encoding: 'utf8' }).split(/\r?\n/)[0]);
  mkdirSync(root);
  mkdirSync(join(root, '.workflow'));
  mkdirSync(join(dir, 'inbox'));
  const binding = join(root, '.workflow', 'binding.json');
  writeFileSync(binding, 'owned');
  const g = (...args) => execFileSync(git, ['-C', root, '-c', 'user.name=test',
    '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=' + join(dir, 'no-hooks'), ...args], { encoding: 'utf8' }).trim();
  const origin = 'https://example.invalid/team/demo.git';
  g('init', '--quiet', '-b', 'main');
  g('remote', 'add', 'origin', origin);
  g('commit', '-q', '--allow-empty', '-m', 'base');
  const base = g('rev-parse', 'HEAD');
  g('update-ref', 'refs/remotes/origin/main', base);
  g('switch', '-q', '-c', 'candidate');
  g('commit', '-q', '--allow-empty', '-m', 'candidate');
  const revision = g('rev-parse', 'HEAD');
  const project = { root, origin, binding: createHash('sha256').update('owned').digest('hex') };
  const policy = { enabled: true, host: 'host', home: dir, account: 'f'.repeat(64), git,
    projects: { demo: project }, profiles: { critical: { model: 'claude-opus-0-0', effort: 'xhigh' } } };
  const packet = { base, revision, brief: 'Check boundary', diff: '+Synthetic evidence' };
  const box = inbox(join(dir, 'inbox'), policy);
  const { key, digest } = box.submit({ project: 'demo', intent: 'critical', author: 'openai',
    native: 'isolation-unavailable-before-dispatch', screened: true, packet });
  const env = { home: dir, host: 'host', load: () => policy };
  return { box, key, digest, dir, policy, project, packet, env, g, binding };
}

test('operator binds a fresh checkout, policy and account to one isolated invocation', t => {
  const { box, key, digest, dir, policy, project, packet, env, g, binding } = fixture(t);
  assert.equal(currentCheckout(project, packet, policy.git), true);
  let calls = 0;
  const run = (exe, args, opts) => {
    if (args[1] === '--check') return auth;
    calls++;
    assert.equal(exe, process.execPath);
    assert.deepEqual(args, [join(dir, 'bin', 'isolated-claude-review.mjs'), '--review', 'claude-opus-0-0', 'xhigh']);
    assert.equal(opts.env.HARNESS_REVIEW_ACCOUNT, policy.account);
    assert.equal(opts.input.toString(), JSON.stringify(packet));
    return JSON.stringify({ status: 'review-returned', accountPinVerified: true, cli: '2.1.358', authMethod: 'claude.ai',
      provider: 'firstParty', subscription: 'max', apiKeySource: 'none', base: packet.base,
      revision: packet.revision, packetSha256: digest, executedModel: 'claude-opus-0-0',
      requestedEffort: 'xhigh', reportedEffort: null, tools: [], mcpServers: [], plugins: [],
      hooksDisableRequested: true, hookEvents: 0, findings: 'Verdict: not merge-ready' });
  };
  for (const bad of [{ host: 'other' }, { home: 'other' }, { load: () => ({ ...policy, enabled: false }) }]) {
    assert.throws(() => operate(dir, { ...env, run, ...bad }));
  }
  assert.equal(calls, 0);
  operate(dir, { ...env, run });
  operate(dir, { ...env, run });
  assert.equal(box.status(key).verdict, 'not merge-ready');
  assert.equal(calls, 1);
  assert.equal(currentCheckout({ ...project, origin: 'other' }, packet, policy.git), false);
  g('update-ref', 'refs/remotes/origin/main', packet.revision);
  assert.equal(currentCheckout(project, packet, policy.git), false);
  g('update-ref', 'refs/remotes/origin/main', packet.base);
  writeFileSync(binding, 'changed');
  assert.equal(currentCheckout(project, packet, policy.git), false);
});

test('moving the local candidate prevents dispatch', t => {
  const { box, key, dir, env, g } = fixture(t);
  g('commit', '-q', '--allow-empty', '-m', 'later');
  let calls = 0;
  operate(dir, { ...env, run: (exe, args) => { if (args[1] === '--check') return auth; calls++; } });
  assert.equal(calls, 0);
  assert.equal(box.status(key).state, 'held');
});

test('failed or unpinned preflight never consumes queued candidates, one claim per run', t => {
  const { box, key, dir, env, packet } = fixture(t);
  const another = box.submit({ project: 'demo', intent: 'critical', author: 'openai',
    native: 'isolation-unavailable-before-dispatch', screened: true,
    packet: { ...packet, revision: 'c'.repeat(40) } }).key;
  let submissions = 0;
  for (const response of [null, '{}', auth.replace('true', 'false')]) {
    assert.throws(() => operate(dir, { ...env, run: (exe, args) => {
      if (args[1] !== '--check') submissions++;
      if (!response) throw new Error('offline');
      return response;
    } }));
    assert.equal(box.status(key).state, 'queued');
    assert.equal(box.status(another).state, 'queued');
  }
  assert.equal(submissions, 0);
  operate(dir, { ...env, run: (exe, args) => {
    if (args[1] === '--check') return auth;
    throw new Error('uncertain');
  } });
  assert.equal(box.queued().length, 1);
});

test('a disabled policy after preflight leaves the claim available', t => {
  const { box, dir, env, policy } = fixture(t);
  let paused = false;
  assert.throws(() => operate(dir, { ...env, load: () => paused ? { ...policy, enabled: false } : policy,
    run: () => { paused = true; return auth; } }));
  assert.equal(box.queued().length, 1);
});

test('operator timeout includes the full Windows preflight, review and cleanup', async () => {
  const { operatorMs, probeMs, reviewMs } = await import('../bin/isolated-claude-review.mjs');
  assert.ok(operatorMs > 4 * probeMs + reviewMs);
});
