import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { inbox } from '../src/review-inbox.js';

const project = 'demo';
const policy = {
  projects: { [project]: { root: '/unused', origin: 'https://example.invalid/team/demo.git' } },
  profiles: {
    routine: { model: 'claude-sonnet-0-0', effort: 'medium' },
    behavior: { model: 'claude-opus-0-0', effort: 'high' },
  },
};
const packet = {
  base: 'a'.repeat(40), revision: 'b'.repeat(40), brief: 'Check the input boundary.', diff: '+limit = 8;',
};
const request = {
  project, intent: 'behavior', author: 'openai', native: 'isolation-unavailable-before-dispatch',
  screened: true, packet,
};

function fixture(t) {
  const parent = realpathSync(tmpdir());
  const root = realpathSync(mkdtempSync(join(parent, 'review-inbox-')));
  assert.equal(dirname(root), parent);
  t.after(() => {
    assert.equal(realpathSync(root), root);
    rmSync(root, { recursive: true });
  });
  return { root, queue: inbox(root, policy) };
}

function receipt(checked) {
  return {
    accountPinVerified: true, cli: '2.1.358', authMethod: 'claude.ai', provider: 'firstParty', subscription: 'max',
    status: 'review-returned', base: checked.packet.base, revision: checked.packet.revision,
    packetSha256: checked.digest, executedModel: checked.model, requestedEffort: checked.effort,
    reportedEffort: null, apiKeySource: 'none', tools: [], mcpServers: [], plugins: [],
    hooksDisableRequested: true, hookEvents: 0, findings: 'Verdict: merge-ready',
  };
}

test('replaying identical evidence is idempotent and candidate evidence cannot be replaced', t => {
  const { root, queue } = fixture(t);
  const { key, digest } = queue.submit(request);
  assert.equal(queue.status(key).state, 'queued');
  const reopened = inbox(root, policy);
  const replayed = reopened.submit(structuredClone(request));
  assert.equal(replayed.key, key);
  assert.equal(replayed.digest, digest);
  assert.throws(() => reopened.submit({ ...request, intent: 'routine' }));
  assert.throws(() => reopened.submit({ ...request, packet: { ...packet, diff: '+limit = 9;' } }));
  assert.equal(reopened.status(key).state, 'queued');
});

test('a returned verdict is retained as evidence and cannot trigger another execution', t => {
  const { root, queue } = fixture(t);
  const { key } = queue.submit(request);
  const calls = [];
  let evidence;
  queue.process(key, {
    current(candidateProject, candidatePacket) {
      assert.equal(candidateProject, project);
      assert.deepEqual(candidatePacket, packet);
      calls.push('freshness check');
      return true;
    },
    invoke(checked) {
      calls.push('review');
      evidence = receipt(checked);
      return evidence;
    },
  });
  assert.deepEqual(calls, ['freshness check', 'review', 'freshness check']);
  const reopened = inbox(root, policy);
  const state = reopened.status(key);
  assert.equal(state.state, 'returned');
  assert.equal(state.verdict, 'merge-ready');
  assert.deepEqual(state.receipt, evidence);
  reopened.process(key, {
    current: () => assert.fail('a returned review should need no freshness check'),
    invoke: () => assert.fail('a returned review should run only once'),
  });
  assert.deepEqual(reopened.status(key), state);
});

test('stale candidates hold before dispatch, or hold their outcome if freshness changes', t => {
  const { queue } = fixture(t);
  const before = queue.submit(request).key;
  const after = queue.submit({ ...request, packet: { ...packet, revision: 'c'.repeat(40) } }).key;
  let dispatches = 0;
  queue.process(before, { current: () => false, invoke: () => { dispatches++; } });
  assert.equal(queue.status(before).state, 'held');
  assert.equal(dispatches, 0);
  let checks = 0;
  queue.process(after, {
    current: () => ++checks === 1,
    invoke(checked) {
      dispatches++;
      return receipt(checked);
    },
  });
  assert.equal(checks, 2);
  assert.equal(dispatches, 1);
  assert.equal(queue.status(after).state, 'held');
});

test('a receipt with a mismatched digest cannot become a returned verdict', t => {
  const { queue } = fixture(t);
  const { key } = queue.submit(request);
  queue.process(key, {
    current: () => true,
    invoke: checked => ({ ...receipt(checked), packetSha256: '0'.repeat(64) }),
  });
  assert.equal(queue.status(key).state, 'held');
});

test('an in-flight claim survives reopening and an uncertain result cannot be retried', t => {
  const { root, queue } = fixture(t);
  const { key } = queue.submit(request);
  let dispatches = 0;
  let inFlight;
  const invoke = () => { dispatches++; };
  queue.process(key, {
    current: () => true,
    invoke() {
      dispatches++;
      const reopened = inbox(root, policy);
      inFlight = reopened.status(key).state;
      reopened.process(key, { current: () => true, invoke });
      throw new Error('synthetic execution failure');
    },
  });
  assert.equal(inFlight, 'pending');
  assert.equal(queue.status(key).state, 'held');
  inbox(root, policy).process(key, { current: () => true, invoke });
  assert.equal(dispatches, 1);
});

test('an abrupt exit after dispatch leaves a durable claim and blocks a second execution', t => {
  const { root, queue } = fixture(t);
  const { key } = queue.submit(request);
  const moduleUrl = new URL('../src/review-inbox.js', import.meta.url).href;
  const script = `
    import { inbox } from ${JSON.stringify(moduleUrl)};
    const [root, key, policy] = process.argv.slice(1);
    inbox(root, JSON.parse(policy)).process(key, {
      current: () => true,
      invoke: () => process.exit(77),
    });
  `;
  const child = spawnSync(process.execPath,
    ['--input-type=module', '-e', script, root, key, JSON.stringify(policy)],
    { timeout: 10_000, encoding: 'utf8' });
  assert.equal(child.status, 77, child.stderr || child.error?.message);
  const reopened = inbox(root, policy);
  assert.ok(['pending', 'held'].includes(reopened.status(key).state));
  let dispatches = 0;
  reopened.process(key, { current: () => true, invoke: () => { dispatches++; } });
  assert.equal(dispatches, 0);
});

test('only canonical keys can address a queued request', t => {
  const { queue } = fixture(t);
  const { key } = queue.submit(request);
  let callbacks = 0;
  for (const invalid of ['../' + key, '..\\' + key, '/' + key, key + '\n', key.toUpperCase(), '']) {
    assert.throws(() => queue.status(invalid));
    assert.throws(() => queue.process(invalid, {
      current: () => { callbacks++; return true; },
      invoke: () => { callbacks++; },
    }));
  }
  assert.equal(callbacks, 0);
  assert.equal(queue.status(key).state, 'queued');
});

test('changed candidate preserves private evidence but no verified verdict', t => {
  const { queue, root } = fixture(t);
  const { key } = queue.submit(request);
  let current = true;
  queue.process(key, { current: () => current, invoke(checked) {
    current = false;
    return { ...receipt(checked), findings: 'Blocker.\nVerdict: not merge-ready' };
  } });
  const held = queue.status(key);
  assert.equal(held.state, 'held');
  assert.match(held.reason, /candidate changed/);
  assert.equal(held.verdict, undefined);
  assert.equal(held.receipt, undefined);
  const local = JSON.parse(readFileSync(join(root, key, 'result.json')));
  assert.match(local.unverified.findings, /Blocker/);
});

test('withdrawal, expiry and cleanup holds survive policy changes', t => {
  const { queue, root } = fixture(t);
  const { key } = queue.submit(request);
  assert.equal(queue.cancel(key).state, 'held');
  assert.match(inbox(root, { projects: {}, profiles: {} }).status(key).reason, /cancelled/);
  const old = queue.submit({ ...request, packet: { ...packet, revision: 'c'.repeat(40) } }).key;
  const file = join(root, old, 'ready.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), submitted: 1 }));
  let calls = 0;
  queue.process(old, { current: () => true, invoke: () => calls++ });
  assert.equal(calls, 0);
  assert.match(queue.status(old).reason, /expired/);
  const clean = queue.submit({ ...request, packet: { ...packet, revision: 'd'.repeat(40) } }).key;
  queue.process(clean, { current: () => true, invoke: checked => {
    throw Object.assign(new Error(), { cleanupReceipt: { ...receipt(checked), status: 'held-for-cleanup' } });
  } });
  assert.match(queue.status(clean).reason, /cleanup/);
  assert.equal(queue.cancel(clean).state, 'held');
});
