// Behaviour tests for cross-lab `reviewer` CLI routing (v1): validation, self-route preservation,
// rendering with target tier/effort overrides, billing/read-only warnings, PATH/shim detection, quoting, and secret safety.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { adapters } from '../src/adapters/index.js';
import { run } from '../src/cli.js';
import { auditCrossLabReviewer, findExecutables, resolveCrossLabReviewer, shQuote } from '../src/cross-lab.js';
import { walk } from '../src/files.js';
import { removeLink } from '../src/ownership.js';
import { loadDefaults, mergeSettings, validateSettings } from '../src/tiers.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IDS = adapters.map((a) => a.id);
const DEFAULTS = loadDefaults(path.join(REPO, 'tiers', 'defaults.json'), IDS);

function removeScratch(root) {
  if (!fs.existsSync(root)) return;
  for (const entry of walk(root).reverse()) if (entry.type === 'link') removeLink(path.join(root, entry.path));
  fs.rmSync(root, { recursive: true, force: true });
}

function makeScratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-kit-crosslab-'));
  t.after(() => removeScratch(root));
  const home = path.join(root, 'home');
  for (const dir of ['.claude', '.codex', '.copilot', path.join('.gemini', 'antigravity'), '.hermes']) {
    fs.mkdirSync(path.join(home, dir), { recursive: true });
  }
  return { root, home };
}

function runCli(args, { home, env = {}, platform = process.platform }) {
  let out = '';
  let err = '';
  const code = run(args, {
    env,
    osHome: home,
    cwd: home,
    platform,
    stdout: (text) => { out += text; },
    stderr: (text) => { err += text; },
  });
  return { code, out, err, json: out && args.includes('--json') ? JSON.parse(out) : null };
}

function writeFakeBin(dir, name, { platform = process.platform, ext = null } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const suffix = ext ?? (platform === 'win32' ? '.exe' : '');
  const file = path.join(dir, `${name}${suffix}`);
  fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return file;
}

function extractShellBlock(text) {
  const match = /```sh\r?\n([\s\S]*?)\r?\n```/.exec(text);
  assert.ok(match, 'expected a fenced ```sh command block');
  return match[1];
}

test('validateSettings allows roles.reviewer.harness and rejects non-reviewer roles (even null) or unknown harnesses', () => {
  assert.doesNotThrow(() => validateSettings({ roles: { reviewer: { harness: 'claude' } } }, IDS, 'test'));
  assert.doesNotThrow(() => validateSettings({ roles: { reviewer: { harness: 'paired' } } }, IDS, 'test'));
  assert.doesNotThrow(() => validateSettings({ roles: { reviewer: { harness: null } } }, IDS, 'test'));
  assert.throws(
    () => validateSettings({ roles: { implementer: { harness: 'claude' } } }, IDS, 'test'),
    /supported for "reviewer" only in v1/,
  );
  assert.throws(
    () => validateSettings({ roles: { implementer: { harness: null } } }, IDS, 'test'),
    /supported for "reviewer" only in v1/,
  );
  assert.throws(
    () => validateSettings({ roles: { architect: { harness: 'codex' } } }, IDS, 'test'),
    /ad-hoc cross-lab architect handoff/,
  );
  assert.throws(
    () => validateSettings({ roles: { reviewer: { harness: 'unknown-cli' } } }, IDS, 'test'),
    /not one of/,
  );
});

test('every adapter exposes headless metadata, claude omits --bare and --model inherit, and shQuote escapes metacharacters', () => {
  for (const adapter of adapters) {
    assert.ok(adapter.headless, `${adapter.id} should define headless`);
    assert.ok(adapter.headless.binary, `${adapter.id}.headless.binary required`);
    assert.ok(['sandbox', 'tool-filter', 'weak', 'none', 'unverified'].includes(adapter.headless.readOnly));
    const cmd = adapter.headless.reviewCommand({ model: 'm', effort: 'high', quote: shQuote });
    assert.equal(typeof cmd, 'string');
    assert.ok(cmd.length > 0);
  }
  const claudeCmd = adapters.find((a) => a.id === 'claude').headless.reviewCommand({ model: 'opus', effort: 'high', quote: shQuote });
  assert.doesNotMatch(claudeCmd, /--bare\b/);
  assert.match(claudeCmd, /--permission-mode plan/);
  assert.match(claudeCmd, /--permission-prompts none/);
  assert.match(claudeCmd, /--no-session-persistence/);

  // Default tier: session maps to "inherit" in Claude; headless CLI must omit --model and report harness default.
  const claudeDefault = resolveCrossLabReviewer({
    settings: mergeSettings(DEFAULTS, { roles: { reviewer: { harness: 'claude' } } }),
    allAdapters: adapters,
  });
  assert.equal(claudeDefault.model, null);
  assert.doesNotMatch(claudeDefault.command, /--model\b/);

  // Antigravity plugin keyword "pro" must also be omitted from agy CLI --model.
  const agyDefault = resolveCrossLabReviewer({
    settings: mergeSettings(DEFAULTS, { roles: { reviewer: { harness: 'antigravity', tier: 'top' } } }),
    allAdapters: adapters,
  });
  assert.equal(agyDefault.model, null);
  assert.doesNotMatch(agyDefault.command, /--model\b/);

  // Shell quoting and TOML escaping prevent metacharacter injection in override values.
  const injected = resolveCrossLabReviewer({
    settings: mergeSettings(DEFAULTS, {
      roles: { reviewer: { harness: 'codex', tier: 'top' } },
      harnesses: { codex: { models: { top: 'foo; rm -rf /' }, efforts: { high: 'a"b\\c' } } },
    }),
    allAdapters: adapters,
  });
  assert.match(injected.command, /--model 'foo; rm -rf \/'/);
  assert.match(injected.command, /-c 'model_reasoning_effort="a\\"b\\\\c"'/);
  assert.equal(shQuote("a'b"), "'a'\\''b'");
});

test('the parent gets T3 dispatch guidance even without a configured reviewer or a cross-lab wrapper', (t) => {
  const { home } = makeScratch(t);
  const applied = runCli(['apply', '--home', home, '--skills', 'copy', '--json'], { home });
  assert.equal(applied.code, 0, applied.err);
  for (const dir of ['.agents', '.claude']) {
    const skill = fs.readFileSync(path.join(home, dir, 'skills', 'agent-delegation', 'SKILL.md'), 'utf8');
    const [parent, standalone] = skill.split('## Standalone cross-lab');
    assert.match(parent, /T3 Code thread/);
    assert.match(parent, /Host: T3 Code.*including native calls/);
    assert.match(parent, /Skip discovery for native-only work/);
    assert.match(parent, /same-provider foreground work native/);
    assert.match(parent, /delegate_task.*cross-provider/);
    assert.match(parent, /fresh delegate for each review and recheck/);
    assert.match(parent, /orchestrator_capabilities.*before the first/);
    for (const field of ['canRunCrossProviderChildTask', 'target.providerInstanceId', 'target.model', 'target.options', 'task_status', 'executedModel']) {
      assert.ok(parent.includes(`\`${field}\``), field);
    }
    assert.match(parent, /explicit authorization for metered use/);
    assert.match(parent, /cannot guarantee disabled tools, MCP, hooks or repository access/);
    assert.match(parent, /hold the affected work and any dependent merge/);
    assert.match(parent, /Never .*retry via native agents, Workflow or a CLI/);
    assert.match(parent, /timeout.*still pending.*Do not duplicate/);
    assert.match(parent, /original parent.*before dispatch.*only.*isolation/);
    assert.match(parent, /missing provider.*pending child.*billing uncertainty.*never qualifies/);
    assert.match(parent, /explicit authorization.*SSH host.*screened material/);
    assert.match(parent, /outside T3.*keep the review pending/);
    assert.match(parent, /packet digest.*base, revision.*effort/);
    assert.match(standalone, /only outside T3 Code/);
  }
});

test('a generated reviewer distinguishes T3 direct dispatch from standalone commands in either direction', (t) => {
  for (const [target, hostFile, command] of [
    ['claude', '.codex/agents/reviewer.toml', 'claude -p'],
    ['codex', '.claude/agents/reviewer.md', 'codex exec'],
  ]) {
    const { home } = makeScratch(t);
    const applied = runCli([
      'apply', '--home', home, '--skills', 'copy', '--json',
      '--set', `roles.reviewer.harness=${target}`, '--set', 'roles.reviewer.tier=top',
      '--set', `harnesses.${target}.models.top=chosen-model`,
      '--set', `harnesses.${target}.efforts.high=chosen-effort`,
    ], { home });
    assert.equal(applied.code, 0, applied.err);
    const role = fs.readFileSync(path.join(home, hostFile), 'utf8');
    const description = role.split(/\r?\n/).find((line) => /^description[ :=]/.test(line));
    assert.match(description, /In T3 Code do not spawn this wrapper.*delegate_task.*chosen-model.*chosen-effort/);
    const [dispatch, outside] = role.split('### Standalone only (outside T3 Code)');
    assert.match(dispatch, /chosen-model.*chosen-effort/);
    assert.match(dispatch, /Host: T3 Code.*without T3 tools/);
    assert.match(dispatch, /orchestrator_capabilities.*delegate_task.*target\.options/);
    assert.match(dispatch, /billing and required isolation/);
    assert.match(dispatch, /already assigned.*reviews directly/);
    assert.match(dispatch, /misrouted.*leave the review pending/);
    assert.equal(dispatch.includes('separately authorized isolated review'), target === 'claude');
    assert.doesNotMatch(dispatch, /\x60\x60\x60sh|claude -p|codex exec/);
    const shell = extractShellBlock(outside);
    assert.ok(shell.startsWith(command));
    assert.match(shell, /chosen-model.*chosen-effort/);
  }
});

test('cross-lab reviewer uses target tier overrides, leaves host-matching reviewer byte-identical, stays silent on pure self-route, and annotates Hermes bundle', (t) => {
  const { root, home } = makeScratch(t);

  // Silent when unset.
  const unsetPlan = runCli(['plan', '--home', home, '--json'], { home });
  assert.equal(unsetPlan.code, 0, unsetPlan.err);
  assert.equal(unsetPlan.json.crossLabReviewer, undefined);

  // Silent when only the matching host harness is selected.
  const selfOnlyPlan = runCli([
    'plan', '--home', home, '--harness', 'claude', '--json',
    '--set', 'roles.reviewer.harness=claude',
  ], { home });
  assert.equal(selfOnlyPlan.code, 0, selfOnlyPlan.err);
  assert.equal(selfOnlyPlan.json.crossLabReviewer, undefined);

  const baseline = runCli([
    'apply', '--home', home, '--skills', 'copy', '--json',
    '--set', 'roles.reviewer.tier=top',
    '--set', 'harnesses.claude.models.top=custom-opus-test',
  ], { home });
  assert.equal(baseline.code, 0, baseline.err);
  const baselineClaudeReviewer = fs.readFileSync(path.join(home, '.claude', 'agents', 'reviewer.md'), 'utf8');

  const applied = runCli([
    'apply', '--home', home, '--skills', 'copy', '--json',
    '--set', 'roles.reviewer.harness=claude',
    '--set', 'roles.reviewer.tier=top',
    '--set', 'harnesses.claude.models.top=custom-opus-test',
  ], { home });
  assert.equal(applied.code, 0, applied.err);

  // Self-route guard: Claude host targeting Claude keeps byte-identical native agent output.
  assert.equal(fs.readFileSync(path.join(home, '.claude', 'agents', 'reviewer.md'), 'utf8'), baselineClaudeReviewer);

  // Codex host delegates to Claude CLI using resolved target model from tier table.
  const codexReviewer = fs.readFileSync(path.join(home, '.codex', 'agents', 'reviewer.toml'), 'utf8');
  assert.match(codexReviewer, /## Cross-lab review route/);
  const commandBlock = extractShellBlock(codexReviewer);
  assert.match(commandBlock, /claude -p --model custom-opus-test --effort high/);
  assert.doesNotMatch(commandBlock, /--bare\b/);
  assert.match(codexReviewer, /Data egress/);

  // Copilot host also delegates cleanly.
  const copilotReviewer = fs.readFileSync(path.join(home, '.copilot', 'agents', 'reviewer.agent.md'), 'utf8');
  assert.match(copilotReviewer, /## Cross-lab review route/);
  assert.match(copilotReviewer, /custom-opus-test/);

  // Hermes bundle records the cross-lab reviewer route as comments without breaking model_map options.
  const hermesYaml = fs.readFileSync(path.join(home, '.hermes', 'routing.agent-harness-kit.yaml'), 'utf8');
  assert.match(hermesYaml, /# Cross-lab reviewer route \(configured via roles\.reviewer\.harness = claude\):/);
  assert.match(hermesYaml, /claude -p --model custom-opus-test --effort high/);

  // Other roles are untouched (no cross-lab section).
  const codexImpl = fs.readFileSync(path.join(home, '.codex', 'agents', 'implementer.toml'), 'utf8');
  assert.doesNotMatch(codexImpl, /Cross-lab review route/);

  // Custom --source without a reviewer role emits no Hermes cross-lab comment and skips audit.
  const noReviewerSrc = path.join(root, 'no-reviewer');
  fs.mkdirSync(path.join(noReviewerSrc, 'roles'), { recursive: true });
  fs.writeFileSync(
    path.join(noReviewerSrc, 'roles', 'implementer.md'),
    '---\nname: implementer\ndescription: Custom implementer.\ntier: mid\neffort: medium\n---\nBody.\n',
  );
  const noReviewerRun = runCli([
    'plan', '--home', home, '--source', noReviewerSrc, '--json',
    '--set', 'roles.reviewer.harness=claude',
  ], { home });
  assert.equal(noReviewerRun.code, 0, noReviewerRun.err);
  assert.equal(noReviewerRun.json.crossLabReviewer, undefined);
  const hermesAction = noReviewerRun.json.actions.find((a) => a.path.endsWith('routing.agent-harness-kit.yaml'));
  assert.ok(hermesAction);
  const noReviewerApplied = runCli([
    'apply', '--home', home, '--source', noReviewerSrc, '--json',
    '--set', 'roles.reviewer.harness=claude',
  ], { home });
  assert.equal(noReviewerApplied.code, 0, noReviewerApplied.err);
  assert.doesNotMatch(fs.readFileSync(path.join(home, '.hermes', 'routing.agent-harness-kit.yaml'), 'utf8'), /Cross-lab reviewer route/);

  // doctor without reviewer.md or with --no-roles stays silent; plan --no-roles stays silent.
  const noReviewerConfig = path.join(root, 'no-reviewer-config.json');
  fs.writeFileSync(noReviewerConfig, JSON.stringify({ roles: { reviewer: { harness: 'claude' } } }));
  const noReviewerDoc = runCli(['doctor', '--home', home, '--source', noReviewerSrc, '--config', noReviewerConfig, '--json'], { home });
  assert.equal(noReviewerDoc.code, 0, noReviewerDoc.err);
  assert.equal(noReviewerDoc.json.crossLabReviewer, null);
  const noRolesPlan = runCli(['plan', '--home', home, '--no-roles', '--config', noReviewerConfig, '--json'], { home });
  assert.equal(noRolesPlan.code, 0, noRolesPlan.err);
  assert.equal(noRolesPlan.json.crossLabReviewer, undefined);
  const noRolesDoc = runCli(['doctor', '--home', home, '--no-roles', '--config', noReviewerConfig, '--json'], { home });
  assert.equal(noRolesDoc.code, 0, noRolesDoc.err);
  assert.equal(noRolesDoc.json.crossLabReviewer, null);
});

test('hermes cross-lab route respects custom reviewer tier and distinguishes OpenRouter metered billing from non-OpenRouter providers', (t) => {
  const { root, home } = makeScratch(t);
  const customSrc = path.join(root, 'custom-hermes');
  fs.mkdirSync(path.join(customSrc, 'roles'), { recursive: true });
  fs.writeFileSync(
    path.join(customSrc, 'roles', 'reviewer.md'),
    '---\nname: reviewer\ndescription: Custom top-tier reviewer.\ntier: top\neffort: high\n---\nReview.\n',
  );
  const configPath = path.join(root, 'hermes-config.json');
  fs.writeFileSync(configPath, JSON.stringify({ roles: { reviewer: { harness: 'hermes' } } }));

  const doc = runCli(['doctor', '--home', home, '--source', customSrc, '--config', configPath, '--json'], {
    home,
    env: { PATH: '' },
  });
  assert.equal(doc.code, 0, doc.err);
  assert.equal(doc.json.crossLabReviewer.billingMode, 'metered');
  assert.ok(doc.json.warnings.some((w) => /metered route/.test(w)));

  const customProviderSettings = mergeSettings(DEFAULTS, {
    roles: { reviewer: { harness: 'hermes', tier: 'top' } },
    harnesses: { hermes: { models: { top: 'openai-codex::gpt-6.3-astra' } } },
  });
  const customRoute = resolveCrossLabReviewer({ settings: customProviderSettings, allAdapters: adapters });
  assert.equal(customRoute.billingMode, 'mixed');
  assert.match(customRoute.command, /--model gpt-6\.3-astra --provider openai-codex/);
});

test('paired review renders both directions even when a different lab authored work under this host', (t) => {
  const { home } = makeScratch(t);
  const applied = runCli([
    'apply', '--home', home, '--skills', 'copy', '--json',
    '--set', 'roles.reviewer.harness=paired',
    '--set', 'harnesses.claude.models.mid=custom-claude-mid',
    '--set', 'harnesses.claude.models.top=custom-claude-top',
    '--set', 'harnesses.claude.efforts.max=xhigh',
    '--set', 'harnesses.codex.models.mid=custom-codex-mid',
    '--set', 'harnesses.codex.models.top=custom-codex-top',
  ], { home });
  assert.equal(applied.code, 0, applied.err);
  for (const [file, author, target, same, max, command] of [
    ['.claude/agents/reviewer.md', 'anthropic', 'codex', 'claude', 'ultra', 'codex exec'],
    ['.codex/agents/reviewer.toml', 'openai', 'claude', 'codex', 'xhigh', 'claude -p'],
  ]) {
    const role = fs.readFileSync(path.join(home, file), 'utf8');
    const [native, standalone] = role.split('### Standalone only (outside T3 Code)');
    assert.ok(native.includes('adversarial-review'));
    assert.ok(native.includes(`Author lab ${author} → reviewer ${target}`));
    assert.ok(native.includes(`→ reviewer ${same}`));
    assert.doesNotMatch(native, /Author lab anthropic → reviewer claude|Author lab openai → reviewer codex/);
    assert.match(native, /Confirm the actual author lab from execution evidence/);
    assert.match(native, /Hold if the author is unknown/);
    assert.match(native, /Access restriction is independent of profile/);
    assert.match(native, /restricted access.*screened evidence.*tools, MCP, hooks and repository access are disabled/);
    assert.match(native, /orchestrator_capabilities.*delegate_task.*target\.options/);
    assert.match(native, /A child already assigned.*Never spawn another reviewer, launch a CLI/);
    assert.doesNotMatch(native, /claude -p|codex exec/);
    assert.ok(native.includes(`routine: model custom-${target}-mid, effort medium`));
    assert.ok(native.includes(`behavior: model custom-${target}-top, effort high`));
    assert.ok(native.includes(`critical: model custom-${target}-top, effort ${max}`));
    assert.match(standalone, /Only the original parent may use these commands/);
    assert.ok(extractShellBlock(standalone.split(`Author lab ${author} → reviewer ${target}`)[1]).startsWith(command));
  }
  for (const file of ['.copilot/agents/reviewer.agent.md', '.hermes/routing.agent-harness-kit.yaml']) {
    const content = fs.readFileSync(path.join(home, file), 'utf8');
    assert.match(content, /Author lab openai → reviewer claude/);
    assert.match(content, /Author lab anthropic → reviewer codex/);
    assert.match(content, /Hold if the author is unknown/);
  }
});

test('paired plan and doctor audit both targets, billing, and pending profiles without leaking keys', (t) => {
  const { root, home } = makeScratch(t);
  const bin = path.join(root, 'bin');
  const codex = writeFakeBin(bin, 'codex');
  const env = { PATH: bin, PATHEXT: '.exe', ANTHROPIC_API_KEY: 'test-secret-anthropic' };
  const config = [
    '--set', 'roles.reviewer.harness=paired',
    '--set', 'harnesses.claude.efforts.max=null',
  ];
  for (const command of ['plan', 'doctor']) {
    const result = runCli([command, '--home', home, ...config, '--json'], { home, env });
    assert.equal(result.code, 0, result.err);
    const { mode, routes } = result.json.crossLabReviewer;
    assert.equal(mode, 'paired');
    assert.deepEqual(routes.map(({ targetId }) => targetId), ['codex', 'claude']);
    assert.equal(routes[0].binaryPath, codex);
    assert.equal(routes[0].profiles.critical.effort, 'ultra');
    assert.equal(routes[1].binaryPath, null);
    assert.equal(routes[1].profiles.critical.command, null);
    assert.equal(routes[1].profiles.routine.billingMode, 'subscription-or-api');
    assert.deepEqual(routes[1].meteredEnvVarsPresent, ['ANTHROPIC_API_KEY']);
    assert.ok(result.json.warnings.some((warning) => /"claude".*"critical".*Hold/.test(warning)));
    assert.ok(result.json.warnings.some((warning) => /"claude".*not found on PATH/.test(warning)));
    assert.doesNotMatch(result.out, /test-secret-anthropic/);

    const readable = runCli([command, '--home', home, ...config], { home, env });
    assert.equal(readable.code, 0, readable.err);
    assert.match(readable.out, /author lab anthropic → codex/);
    assert.match(readable.out, /author lab openai → claude/);
    assert.match(readable.out, /billing subscription-or-api/);
    assert.match(readable.out, /critical: hold/);

    const selected = runCli([command, '--home', home, '--harness', 'claude', ...config, '--json'], { home, env });
    assert.equal(selected.code, 0, selected.err);
    assert.deepEqual(selected.json.crossLabReviewer.routes.map(({ targetId }) => targetId), ['codex', 'claude']);
  }
});

test('paired respects explicit tier and effort, while null retains native reviewer routing', (t) => {
  const settings = mergeSettings(DEFAULTS, { roles: { reviewer: { harness: 'paired', tier: 'light', effort: 'low' } } });
  const { routes } = resolveCrossLabReviewer({ settings, allAdapters: adapters });
  for (const { profiles } of routes) {
    for (const profile of Object.values(profiles)) {
      assert.equal(profile.tier, 'light');
      assert.equal(profile.effort, 'low');
    }
  }

  const { home } = makeScratch(t);
  const native = runCli([
    'apply', '--home', home, '--harness', 'codex', '--json', '--set', 'roles.reviewer.harness=null',
  ], { home });
  assert.equal(native.code, 0, native.err);
  assert.equal(native.json.crossLabReviewer, undefined);
  assert.match(native.json.reviewNotice, /Unpaired review.*different lab/);
  const reviewer = fs.readFileSync(path.join(home, '.codex', 'agents', 'reviewer.toml'), 'utf8');
  assert.doesNotMatch(reviewer, /Paired adversarial review|Cross-lab review route|Independent cross-lab reviewer/);
  const audit = auditCrossLabReviewer({ settings, allAdapters: adapters });
  assert.ok(audit.routes.every(pair => pair.warnings.some(w => /critical profile is pinned/.test(w))));
});

test('paired reports a default maximum that resolves to the same effort as behavior', () => {
  const settings = mergeSettings(DEFAULTS, { roles: { reviewer: { harness: 'paired' } } });
  const audit = auditCrossLabReviewer({ settings, allAdapters: adapters });
  assert.ok(audit.warnings.some(w => /"claude".*shares behavior effort/.test(w)));
  assert.ok(!audit.warnings.some(w => /"codex".*shares behavior effort/.test(w)));
});

test('doctor is silent when unset and warns on missing CLI, metered env vars without leaking values, weak/no/unverified sandbox, and Windows shim shadowing', (t) => {
  const { root, home } = makeScratch(t);

  // Silent when unset.
  const cleanDoc = runCli(['doctor', '--home', home, '--json'], { home, env: { ANTHROPIC_API_KEY: 'sk-ant-do-not-leak' } });
  assert.equal(cleanDoc.code, 0, cleanDoc.err);
  assert.equal(cleanDoc.json.crossLabReviewer, null);
  assert.match(cleanDoc.json.reviewNotice, /Unpaired review.*different lab/);
  assert.doesNotMatch(JSON.stringify(cleanDoc.json), /sk-ant-do-not-leak/);

  // Configured via config.json with secret env var set and missing CLI on PATH.
  const configPath = path.join(root, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ roles: { reviewer: { harness: 'claude', tier: 'top' } } }));
  const binDir = path.join(root, 'bin');
  const secretVal = 'sk-ant-SUPER-SECRET-TOKEN';
  const docWithSecret = runCli(['doctor', '--home', home, '--config', configPath, '--json'], {
    home,
    env: { PATH: binDir, ANTHROPIC_API_KEY: secretVal },
  });
  assert.equal(docWithSecret.code, 0, docWithSecret.err);
  assert.equal(docWithSecret.json.crossLabReviewer.targetId, 'claude');
  assert.equal(docWithSecret.json.crossLabReviewer.binaryPath, null);
  assert.deepEqual(docWithSecret.json.crossLabReviewer.meteredEnvVarsPresent, ['ANTHROPIC_API_KEY']);
  assert.ok(docWithSecret.json.warnings.some((w) => /not found on PATH/.test(w)));
  assert.ok(docWithSecret.json.warnings.some((w) => /ANTHROPIC_API_KEY/.test(w)));
  assert.doesNotMatch(JSON.stringify(docWithSecret.json), /SUPER-SECRET-TOKEN/);

  // Binary found -> no missing-PATH warning.
  writeFakeBin(binDir, 'claude');
  const docFound = runCli(['doctor', '--home', home, '--config', configPath, '--json'], {
    home,
    env: { PATH: binDir },
  });
  assert.equal(docFound.code, 0, docFound.err);
  assert.ok(docFound.json.crossLabReviewer.binaryPath);
  assert.equal(docFound.json.warnings.some((w) => /not found on PATH/.test(w)), false);

  // Freehand, Hermes, and Antigravity warnings.
  for (const [id, pattern] of [
    ['freehand', /no built-in sandbox/i],
    ['hermes', /no built-in OS read-only sandbox/i],
    ['antigravity', /not verified live/i],
  ]) {
    const s = mergeSettings(DEFAULTS, { roles: { reviewer: { harness: id } } });
    const audit = auditCrossLabReviewer({ settings: s, allAdapters: adapters, env: { PATH: '' } });
    assert.ok(audit.warnings.some((w) => pattern.test(w)), `expected warning for ${id} matching ${pattern}`);
  }

  // Windows Copilot VS Code shim shadowing detection (including quoted PATH, lowercase `path`, and `.cmd` shim).
  const shimDir = path.join(root, 'VSCode', 'bin', 'copilot-shim');
  const realDir = path.join(root, 'GitHubCopilotCLI');
  writeFakeBin(shimDir, 'copilot', { platform: 'win32', ext: '.cmd' });
  writeFakeBin(realDir, 'copilot', { platform: 'win32', ext: '.exe' });
  const winEnv = { path: `"${shimDir}";"${realDir}"`, pathext: '.CMD;.EXE' };
  const matches = findExecutables('copilot', { env: winEnv, platform: 'win32' });
  assert.equal(matches.length, 2);
  const copilotAudit = auditCrossLabReviewer({
    settings: mergeSettings(DEFAULTS, { roles: { reviewer: { harness: 'copilot' } } }),
    allAdapters: adapters,
    env: winEnv,
    platform: 'win32',
  });
  assert.equal(copilotAudit.shimShadow, true);
  assert.ok(copilotAudit.warnings.some((w) => /VS Code shim/.test(w)));
  assert.ok(copilotAudit.warnings.some((w) => /AI credits/.test(w)));

  // Windows lowercase metered env var is detected without leaking its value.
  const winLowerSecret = auditCrossLabReviewer({
    settings: mergeSettings(DEFAULTS, { roles: { reviewer: { harness: 'claude', tier: 'top' } } }),
    allAdapters: adapters,
    env: { path: '', anthropic_api_key: 'sk-ant-WIN-LOWER-SECRET' },
    platform: 'win32',
  });
  assert.deepEqual(winLowerSecret.meteredEnvVarsPresent, ['ANTHROPIC_API_KEY']);
  assert.ok(winLowerSecret.warnings.some((w) => /ANTHROPIC_API_KEY/.test(w)));
  assert.doesNotMatch(JSON.stringify(winLowerSecret), /WIN-LOWER-SECRET/);
});
