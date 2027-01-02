import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { runReview } from '../bin/isolated-claude-review.mjs';
import { validateReceipt, validateRequest } from '../src/review-contract.js';

const project = 'sample-project';
const policy = {
  projects: { [project]: true, 'another-sample': true },
  profiles: {
    routine: { model: 'claude-sonnet-9-8', effort: 'medium' },
    behavior: { model: 'claude-sonnet-9-9-20990101', effort: 'high' },
    critical: { model: 'claude-opus-9-9', effort: 'xhigh' },
  },
};
const packet = {
  base: 'a'.repeat(40), revision: 'b'.repeat(40), brief: 'Review auth and API handling.',
  diff: '+const apiKey = process.env.API_KEY;',
};
const request = {
  project, intent: 'routine', author: 'openai', native: 'isolation-unavailable-before-dispatch',
  screened: true, packet,
};

const hash = input => createHash('sha256').update(input).digest('hex');
const rejectRequest = (candidate, selectedPolicy = policy) => {
  assert.throws(() => validateRequest(candidate, selectedPolicy), { message: 'Invalid or unscreened review request.' });
};

test('canonical packet bytes and candidate key are stable across evidence ordering and edits', () => {
  const checked = validateRequest(request, policy);
  const { base, revision, brief, diff } = packet;
  assert.deepEqual(checked.packet, packet);
  assert.deepEqual(checked.raw, Buffer.from(JSON.stringify({ base, revision, brief, diff })));
  assert.equal(checked.digest, hash(checked.raw));
  assert.equal(checked.key, hash(JSON.stringify([project, base, revision])));
  const reordered = validateRequest({ ...request, packet: { diff, brief, revision, base } }, policy);
  assert.deepEqual(reordered, checked);
  const updated = validateRequest({ ...request, intent: 'critical', packet: { ...packet, diff: '+different' } }, policy);
  assert.equal(updated.key, checked.key);
  assert.notEqual(updated.digest, checked.digest);
  assert.notEqual(validateRequest({ ...request, project: 'another-sample' }, policy).key, checked.key);
  assert.notEqual(validateRequest({ ...request, packet: { ...packet, revision: 'c'.repeat(40) } }, policy).key, checked.key);
});

test('only the approved route and exact project and profiles are accepted', () => {
  for (const [intent, profile] of Object.entries(policy.profiles)) {
    const checked = validateRequest({ ...request, intent }, policy);
    assert.equal(checked.model, profile.model);
    assert.equal(checked.effort, profile.effort);
  }
  for (const change of [
    { project: 'missing' }, { project: 'owner/sample-project' }, { project: 'sample-project\n' },
    { project: 'toString' }, { intent: 'toString' }, { intent: 'routine\n' }, { intent: ['routine'] },
    { author: 'claude' }, { native: 'timeout' }, { screened: 'true' }, { screened: false },
    { extra: true },
  ]) rejectRequest({ ...request, ...change });
  for (const profile of [
    { model: 'sonnet', effort: 'medium' },
    { model: 'claude-sonnet-9-8\n', effort: 'medium' },
    { model: 'claude-sonnet-9-8', effort: 'high' },
    { ...policy.profiles.routine, extra: true },
  ]) rejectRequest(request, { ...policy, profiles: { routine: profile } });
});

test('parsed shapes require own data fields and reject invalid text or revisions', () => {
  for (const candidate of [
    null, [], Object.create(request), { ...request, [Symbol('extra')]: true },
    { ...request, get packet() { throw new Error('sensitive input'); } },
  ]) rejectRequest(candidate);
  rejectRequest(request, { ...policy, projects: Object.create(policy.projects) });
  rejectRequest(request, { ...policy, profiles: Object.create(policy.profiles) });
  for (const change of [
    { base: packet.revision }, { base: 'A'.repeat(40) }, { base: packet.base + '\n' },
    { revision: 123 }, { brief: '\uD800' }, { brief: ' \t ' }, { diff: [] }, { extra: false },
  ]) rejectRequest({ ...request, packet: { ...packet, ...change } });
});

test('the helper limit applies to serialized UTF-8, including escapes', () => {
  const maxBytes = 256 * 1024;
  const blankDiffBytes = Buffer.byteLength(JSON.stringify({ ...packet, diff: '' }));
  const diff = 'x'.repeat(maxBytes - blankDiffBytes);
  assert.equal(validateRequest({ ...request, packet: { ...packet, diff } }, policy).raw.length, maxBytes);
  for (const suffix of ['x', 'é', '\n']) {
    rejectRequest({ ...request, packet: { ...packet, diff: diff.slice(1) + suffix + (suffix === 'x' ? 'x' : '') } });
  }
});

test('screening rejects obvious disclosures in either text field and allows API references', () => {
  validateRequest(request, policy);
  for (const text of [
    'ghp_' + 'X'.repeat(36),
    'sk-' + 'ant-' + 'X'.repeat(30),
    'AKIA' + 'X'.repeat(16),
    'Authorization: Bearer ' + 'X'.repeat(20),
    'clientSecret = "' + 'X'.repeat(10) + '"',
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    'https://example:password@example.invalid',
    'C:\\Users\\sample-user\\source',
    '/home/sample-user/source',
    '/Users/sample-user/source',
    'sample-user@example.invalid',
  ]) {
    rejectRequest({ ...request, packet: { ...packet, diff: text } });
    rejectRequest({ ...request, packet: { ...packet, brief: text } });
  }
});

function helperReceipt(checked, verdict = 'merge-ready with lows', reportedEffort) {
  const { raw, model, effort } = checked;
  const findings = 'One low finding.\nVerdict: ' + verdict;
  return runReview(['--review', model, effort], raw, {
    home: '/synthetic-profile', account: hash(JSON.stringify(['fixture', 'group'])), exists: () => false,
    execute(_cli, args) {
      if (args[0] === '--version') return '2.1.358 (Claude Code)';
      if (args.includes('auth')) return JSON.stringify({
        loggedIn: true, email: 'fixture', orgId: 'group', authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max',
      });
      return [
        { type: 'system', subtype: 'init', model, effort: reportedEffort,
          apiKeySource: 'none', tools: [], mcp_servers: [], plugins: [] },
        { type: 'assistant', message: { model, content: [{ type: 'text', text: findings }] } },
        { type: 'result', subtype: 'success', is_error: false, num_turns: 1, stop_reason: 'end_turn',
          modelUsage: { [model]: { outputTokens: 12 } }, result: findings },
      ].map(event => JSON.stringify(event)).join('\n');
    },
  });
}

test('verified standalone receipts return only the plain verdict and accept unknown or matching effort', () => {
  const checked = validateRequest(request, policy);
  for (const verdict of ['merge-ready', 'merge-ready with lows', 'merge-ready after fixes', 'not merge-ready']) {
    const receipt = helperReceipt(checked, verdict);
    assert.equal(receipt.reportedEffort, null);
    assert.equal(validateReceipt(receipt, checked), verdict);
    assert.equal(validateReceipt(helperReceipt(checked, verdict, checked.effort), checked), verdict);
  }
});

test('receipt validation rejects wrong identity, scope, capabilities and verdict', () => {
  const checked = validateRequest(request, policy);
  const receipt = helperReceipt(checked);
  const reject = candidate => {
    assert.throws(() => validateReceipt(candidate, checked), { message: 'Invalid isolated review receipt.' });
  };
  for (const change of [
    { accountPinVerified: false }, { cli: '0.0.0' }, { status: 'preflight-only' }, { status: 'held-for-cleanup' },
    { authMethod: 'api' }, { provider: 'other' }, { subscription: 'pro' }, { apiKeySource: 'env' },
    { base: 'c'.repeat(40) }, { revision: 'c'.repeat(40) }, { packetSha256: '0'.repeat(64) },
    { executedModel: policy.profiles.critical.model }, { requestedEffort: 'high' }, { reportedEffort: 'high' },
    { reportedEffort: undefined }, { tools: ['read'] }, { mcpServers: ['test'] }, { plugins: ['test'] },
    { tools: '' }, { hooksDisableRequested: false }, { hookEvents: 1 },
    { findings: 'Verdict: merge-ready\nFollow-up sentence.' }, { findings: '**Verdict: merge-ready**' },
    { findings: 'Verdict: merge-ready.' }, { findings: 'approved' }, { extra: true },
  ]) reject({ ...receipt, ...change });
  reject(Object.create(receipt));
  const { hooksDisableRequested: _omitted, ...incomplete } = receipt;
  reject(incomplete);
  const otherEvidence = validateRequest({ ...request, packet: { ...packet, diff: '+changed' } }, policy);
  assert.throws(() => validateReceipt(receipt, otherEvidence), { message: 'Invalid isolated review receipt.' });
});

test('home paths in file URLs and drive mounts stay out of the packet', () => {
  for (const diff of ['file:///home/example/doc', '/mnt/c/Users/example/test', '/c/Users/example/test']) {
    rejectRequest({ ...request, packet: { ...packet, diff } });
  }
});

test('credential assignment screen covers common prefixes and unquoted env values', () => {
  for (const diff of ['AWS_SECRET_ACCESS_KEY="' + 'a'.repeat(40) + '"',
    'DB_PASSWORD="longvalue1"', 'DB_PASSWORD=synthetic123', 'SERVICE_API_KEY=synthetic-key']) {
    rejectRequest({ ...request, packet: { ...packet, diff } });
  }
  assert.ok(validateRequest({ ...request, packet: { ...packet, diff: 'apiKey = process.env.API_KEY' } }, policy));
});
