import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runReview } from '../bin/isolated-claude-review.mjs';

const model = 'claude-opus-0-0'; // synthetic CLI fixture
const args = ['--review', model, 'xhigh'];
const packet = { base: 'a'.repeat(40), revision: 'b'.repeat(40), brief: 'Check quantity', diff: '+ x < 12' };
const raw = Buffer.from(JSON.stringify(packet, null, 2) + '\n');
const verdict = 'Block\nVerdict: not merge-ready';
const login = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max', email: 'private' };

function fixture() {
  const calls = [];
  const events = [
    { type: 'system', subtype: 'init', model, apiKeySource: 'none', tools: [], plugins: [], mcp_servers: [] },
    { type: 'assistant', message: { model, content: [{ type: 'thinking', thinking: 'private' }, { type: 'text', text: verdict }] } },
    { type: 'result', subtype: 'success', is_error: false, num_turns: 1, stop_reason: 'end_turn', result: verdict, modelUsage: { [model]: { outputTokens: 2 } } },
  ];
  const f = {
    calls, events, auth: { ...login }, version: '2.1.358 (Claude Code)', home: '/user', exists: () => false,
    execute(cli, flags, options) {
      calls.push({ cli, flags, ...options });
      if (flags.includes('--version')) return f.version;
      if (flags.includes('auth')) return JSON.stringify(f.auth);
      return events.map(e => JSON.stringify(e)).join('\n');
    },
  };
  return f;
}

test('preflight cannot send stdin or return private account fields', () => {
  const f = fixture();
  const check = runReview(['--check'], raw, f);
  assert.equal(check.status, 'preflight-only');
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(c => !c.input && !c.flags.includes('-p')));
  assert.ok(!JSON.stringify(check).includes('private'));
});

test('one isolated review binds the exact bytes and reports only observed effort', () => {
  const f = fixture();
  const result = runReview(args, raw, f);
  assert.equal(f.calls.length, 3);
  const { flags, input, env } = f.calls[2];
  assert.deepEqual(f.calls[1].env, env);
  assert.deepEqual(JSON.parse(input), packet);
  assert.deepEqual(input, raw);
  assert.ok(!JSON.stringify(flags).includes(packet.brief));
  assert.ok(!Object.keys(env).some(k => /TOKEN|AUTH|API_KEY|EFFORT|CONFIG_DIR/.test(k)));
  for (const flag of ['--restricted', '--safe-mode', '--no-chrome', '--strict-mcp-config', '--disable-slash-commands',
    '--include-hook-events', '--no-session-persistence']) assert.ok(flags.includes(flag), flag);
  assert.ok(!flags.includes('--bare'));
  for (const [flag, expected] of Object.entries({ '--tools': '', '--setting-sources': '', '--disallowedTools': 'mcp__*',
    '--permission-prompts': 'none', '--mcp-config': '{"mcpServers":{}}', '--effort': args[2], '--model': model, '--max-turns': '1' })) {
    assert.ok(flags.includes(flag));
    assert.equal(flags[flags.indexOf(flag) + 1], expected);
  }
  assert.equal(JSON.parse(flags[flags.indexOf('--settings') + 1]).disableAllHooks, true);
  assert.equal(result.packetSha256, createHash('sha256').update(raw).digest('hex'));
  assert.equal(result.revision, packet.revision);
  assert.equal(result.base, packet.base);
  assert.equal(result.executedModel, model);
  assert.equal(result.requestedEffort, 'xhigh');
  assert.equal(result.reportedEffort, null);
  assert.equal(result.findings, verdict);
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('reject scope errors, aliases, extra flags and unexpected login or policy before inference', () => {
  for (const [argv, body] of [[[], raw], [['--review', 'opus', 'xhigh'], raw], [[...args, '--bare'], raw],
    [args, Buffer.from('bad')], [args, Buffer.alloc(262145)], ...[{ diff: '' }, { revision: packet.base }, { prompt: 'extra' }]
      .map(extra => [args, Buffer.from(JSON.stringify({ ...packet, ...extra }))])]) {
    const f = fixture();
    assert.throws(() => runReview(argv, body, f));
    assert.equal(f.calls.length, 0);
  }
  for (const override of [{ exists: path => path === '/etc/claude-code' }, { exists: path => path.endsWith('managed-settings.json') },
    { version: 'other' }, ...[{ loggedIn: false }, { authMethod: 'api_key' },
    { apiProvider: 'thirdParty' }, { apiKeySource: 'environment' }, { subscriptionType: null }].map(v => ({ auth: { ...login, ...v } }))]) {
    const f = Object.assign(fixture(), override);
    assert.throws(() => runReview(args, raw, f));
    assert.ok(!f.calls.some(c => c.input));
  }
});

test('unexpected capabilities, mismatches and partial results hold without retry', () => {
  for (const change of [
    ([e]) => { e.tools.push('Read'); }, ([e]) => { e.plugins.push('plugin'); }, ([e]) => { e.mcp_servers.push('one'); },
    ([e]) => { e.apiKeySource = 'environment'; }, ([e]) => { e.effort = 'low'; }, ([e]) => { e.model = 'other'; },
    ([, e]) => { e.message.content.push({ type: 'tool_use' }); }, ([, e]) => { e.message.model = 'other'; },
    events => events.splice(1, 0, { type: 'system', subtype: 'hook_started' }),
    ([,, e]) => { e.modelUsage.extra = {}; }, ([,, e]) => { e.is_error = true; }, ([,, e]) => { e.result = ' '; },
    ([,, e]) => { e.stop_reason = 'max_tokens'; }, ([,, e]) => { delete e.stop_reason; },
    ([, e]) => { e.message.content.pop(); }, ([,, e]) => { e.result = 'Verdict: merge-ready'; },
    ([, a]) => { a.message.content[1].text = 'Unreported material finding\n' + verdict; },
    ([, a, e]) => { a.message.content[1].text = e.result = 'unfinished'; },
    events => events.pop(), events => events.shift(), events => events.push(events.at(-1)),
  ]) {
    const f = fixture();
    change(f.events);
    assert.throws(() => runReview(args, raw, f));
    assert.equal(f.calls.filter(c => c.input).length, 1);
  }
});

test('a symlinked launcher rejects invalid stdin without disclosing it or returning a receipt',
  { skip: process.platform !== 'linux' || process.getuid?.() === 0 }, t => {
    const dir = mkdtempSync(join(tmpdir(), 'review-symlink-'));
    const link = join(dir, 'review.mjs');
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    symlinkSync(fileURLToPath(new URL('../bin/isolated-claude-review.mjs', import.meta.url)), link);
    const p = spawnSync(process.execPath, [link, ...args], { input: 'private unparseable input', encoding: 'utf8' });
    assert.equal(p.status, 1);
    assert.equal(p.stdout, '');
    assert.match(p.stderr, /preflight, no packet sent to Claude/);
    assert.doesNotMatch(p.stderr, /private|unparseable|review-symlink/);
  });
