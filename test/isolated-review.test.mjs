import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runReview, removeWindowsScratch, registryClear } from '../bin/isolated-claude-review.mjs';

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

function windowsFixture() {
  const f = fixture();
  const registryCalls = [];
  return Object.assign(f, {
    home: 'C:\\Users\\reviewer',
    registryCalls,
    windows: {
      systemRoot: 'C:\\Windows', programFiles: 'C:\\Program Files', programFiles32: 'C:\\Program Files (x86)',
      temp: 'C:\\Users\\reviewer\\AppData\\Local\\Temp\\isolated-review-example\\temp',
      readRegistry(cli, argv, env) {
        registryCalls.push({ cli, argv, env });
        return true;
      },
    },
  });
}

test('preflight cannot send stdin or return private account fields', () => {
  const f = fixture();
  const check = runReview(['--check'], raw, f);
  assert.equal(check.status, 'preflight-only');
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(c => !c.input && !c.flags.includes('-p')));
  assert.ok(!JSON.stringify(check).includes('private'));
});

test('Windows status uses the local executable and a clean environment without sending the packet', () => {
  const f = windowsFixture();
  const check = runReview(['--check'], raw, f);
  assert.deepEqual(check, { cli: '2.1.358', status: 'preflight-only',
    authMethod: 'claude.ai', provider: 'firstParty', subscription: 'max' });
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(c => c.cli === 'C:\\Users\\reviewer\\.local\\bin\\claude.exe' && !c.input && !c.flags.includes('-p')));
  assert.deepEqual(f.calls[0].env, {
    USERPROFILE: f.home, HOME: f.home, SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', SystemDrive: 'C:',
    ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    APPDATA: 'C:\\Users\\reviewer\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\reviewer\\AppData\\Local',
    PATH: 'C:\\Windows\\System32', TEMP: f.windows.temp, TMP: f.windows.temp,
    CLAUDE_CODE_DISABLE_ARTIFACT: '1', CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
  });
  assert.equal(f.registryCalls.length, 2);
  for (const { cli, argv } of f.registryCalls) {
    assert.equal(cli, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    assert.deepEqual(argv.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']);
    for (const key of ['LocalMachine', 'CurrentUser', 'Registry64', 'Registry32', 'SOFTWARE\\Policies\\ClaudeCode']) {
      assert.ok(argv[4].includes(key), key);
    }
  }
});

test('Windows holds for policy or an unavailable registry probe before calling Claude', () => {
  for (const path of ['C:\\Program Files\\ClaudeCode', 'C:\\Program Files (x86)\\ClaudeCode',
    'C:\\Users\\reviewer\\.claude\\remote-settings.json', 'C:\\Users\\reviewer\\.claude\\managed-mcp.json']) {
    const f = windowsFixture();
    f.exists = checked => checked === path;
    assert.throws(() => runReview(args, raw, f), /Managed settings/);
    assert.equal(f.calls.length, 0);
  }
  const f = windowsFixture();
  f.windows.readRegistry = () => false;
  assert.throws(() => runReview(args, raw, f), /registry settings could not be ruled out/);
  assert.equal(f.calls.length, 0);
});

test('Windows rechecks policy after authentication and preserves Linux review isolation flags', () => {
  const blocked = windowsFixture();
  blocked.exists = path => blocked.calls.length === 2 && path.endsWith('remote-settings.json');
  assert.throws(() => runReview(args, raw, blocked), /Managed settings/);
  assert.equal(blocked.calls.length, 2);
  const windows = windowsFixture();
  const linux = fixture();
  assert.deepEqual(runReview(args, raw, windows), runReview(args, raw, linux));
  assert.deepEqual(windows.calls.map(c => c.flags), linux.calls.map(c => c.flags));
  assert.deepEqual(windows.calls[2].input, raw);
  assert.equal(windows.registryCalls.length, 2);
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

test('Linux detects managed settings introduced during authentication before inference', () => {
  const f = fixture();
  f.exists = path => f.calls.length === 2 && path.endsWith('remote-settings.json');
  assert.throws(() => runReview(args, raw, f), /Managed settings/);
  assert.equal(f.calls.length, 2);
});

test('registry status requires the exact success response', () => {
  const clean = { status: 0, stdout: 'clear', stderr: '' };
  assert.equal(registryClear(clean), true);
  for (const change of [{ status: 1 }, { error: new Error() }, { stdout: '' }, { stdout: 'clear?' }, { stderr: 'warning' }]) {
    assert.equal(registryClear({ ...clean, ...change }), false);
  }
});

test('Windows cleanup removes its cache but preserves unexpected work files', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'review-cleanup-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, 'work');
  const temp = join(root, 'temp');
  mkdirSync(work);
  mkdirSync(temp);
  writeFileSync(join(temp, 'cache'), 'cache');
  writeFileSync(join(work, 'unexpected'), 'keep');
  assert.throws(() => removeWindowsScratch(root, work, temp));
  assert.ok(existsSync(join(work, 'unexpected')));
  rmSync(join(work, 'unexpected'));
  removeWindowsScratch(root, work, temp);
  assert.ok(!existsSync(root));
});

test('a pinned operator account must match before any packet is sent', () => {
  const f = fixture();
  f.auth.orgId = 'synthetic';
  f.account = createHash('sha256').update(JSON.stringify([f.auth.email, f.auth.orgId])).digest('hex');
  assert.equal(runReview(args, raw, f).status, 'review-returned');
  for (const changed of [{ orgId: 'other' }, { email: 'other' }, { orgId: null }]) {
    const other = fixture();
    other.account = f.account;
    Object.assign(other.auth, { orgId: 'synthetic' }, changed);
    assert.throws(() => runReview(args, raw, other), /account changed/);
    assert.equal(other.calls.length, 2);
  }
});
