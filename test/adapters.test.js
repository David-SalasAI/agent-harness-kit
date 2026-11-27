// Tests for the Antigravity and Hermes Agent adapters. Every run uses a scratch home and an empty environment, so the
// real harness homes are never read or written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import antigravity, { MODELS, NATIVE_TOOLS, nativeTools } from '../src/adapters/antigravity.js';
import hermes, { parseRoute } from '../src/adapters/hermes.js';
import { adapters } from '../src/adapters/index.js';
import { run } from '../src/cli.js';
import { walk } from '../src/files.js';
import { removeLink } from '../src/ownership.js';
import { resolvePaths } from '../src/paths.js';
import { loadRoles } from '../src/roles.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROLES = ['architect', 'implementer', 'researcher', 'reviewer', 'runner'];

function removeScratch(root) {
  if (!fs.existsSync(root)) return;
  for (const entry of walk(root).reverse()) if (entry.type === 'link') removeLink(path.join(root, entry.path));
  fs.rmSync(root, { recursive: true, force: true });
}

function sandbox(t, dirs = ['.gemini', '.hermes']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'routing-kit-adapters-'));
  t.after(() => removeScratch(root));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  for (const dir of dirs) fs.mkdirSync(path.join(home, dir));
  return { root, home };
}

function cli(home, args) {
  let out = '';
  let err = '';
  const code = run([...args, '--skills', 'copy', '--home', home, '--json'], {
    env: {}, osHome: home, cwd: home, stdout: (text) => { out += text; }, stderr: (text) => { err += text; },
  });
  const actions = out ? JSON.parse(out).actions : [];
  return { code, err, actions, ops: (op) => actions.filter((action) => action.op === op) };
}

/** Every file below a folder with its content, for proving that nothing else changed. */
function snapshot(dir) {
  const result = {};
  for (const entry of fs.readdirSync(dir, { recursive: true }).sort()) {
    const file = path.join(dir, entry);
    if (fs.statSync(file).isFile()) result[entry] = fs.readFileSync(file, 'utf8');
  }
  return result;
}

/** The front matter of a generated Markdown agent file as a flat key/value map (values as written). */
function frontMatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text.replace(/\r\n/g, '\n'));
  assert.ok(match, 'front matter');
  return Object.fromEntries(match[1].split('\n').map((line) => {
    const pair = /^([A-Za-z]+): (.*)$/.exec(line);
    assert.ok(pair, `front matter line: ${line}`);
    return [pair[1], pair[2]];
  }));
}

const toolList = (value) => /^\[(.*)\]$/.exec(value)[1].split(', ');

test('Antigravity agent files: subagent, explicit native tools, tier-mapped model, no effort', (t) => {
  const { home } = sandbox(t);
  const result = cli(home, ['apply', '--harness', 'antigravity']);
  assert.equal(result.code, 0, result.err);
  const dir = path.join(home, '.gemini', 'config', 'agents');
  assert.deepEqual(fs.readdirSync(dir).sort(), ROLES.map((role) => `${role}.md`));
  const expectedModel = { architect: 'pro', implementer: 'flash', researcher: 'flash', reviewer: 'inherit', runner: 'flash' };
  for (const role of ROLES) {
    const text = fs.readFileSync(path.join(dir, `${role}.md`), 'utf8');
    const meta = frontMatter(text);
    assert.equal(meta.subagent, 'true');
    assert.equal(meta.mainAgent, 'false');
    assert.equal(meta.model, expectedModel[role], role);
    assert.ok(!('effort' in meta), role);
    assert.ok(meta.tools, `${role} must always write tools`);
    for (const tool of toolList(meta.tools)) assert.ok(NATIVE_TOOLS.includes(tool), `${role}: ${tool}`);
    assert.equal(JSON.parse(meta.name), role);
  }
  const tools = (role) => toolList(frontMatter(fs.readFileSync(path.join(dir, `${role}.md`), 'utf8')).tools);
  assert.deepEqual(tools('runner'), ['read_file', 'run_command', 'manage_task', 'search_web']);
  assert.deepEqual(tools('reviewer'), ['read_file', 'run_command', 'manage_task', 'search_web']);
  assert.ok(!tools('reviewer').includes('edit_file') && !tools('reviewer').includes('write_file'));
  assert.deepEqual(tools('implementer'), NATIVE_TOOLS);
  // Skills go to the shared folder Antigravity also reads, never to its own, where they would appear twice.
  assert.ok(!fs.existsSync(path.join(home, '.gemini', 'config', 'skills')));
  assert.ok(fs.existsSync(path.join(home, '.agents', 'skills')));
});

test('nativeTools: translation, deny lists, overrides, and a misnamed tool is an error', () => {
  assert.deepEqual(nativeTools({}, {}), NATIVE_TOOLS);
  assert.deepEqual(nativeTools({}, { tools: 'Bash, Read, Grep, Glob, WebFetch' }), ['read_file', 'run_command', 'manage_task', 'search_web']);
  assert.deepEqual(nativeTools({}, { 'disallowed-tools': 'Write, Edit, NotebookEdit' }), ['read_file', 'run_command', 'manage_task', 'search_web']);
  assert.deepEqual(nativeTools({ tools: 'write_file, read_file' }, { tools: 'Bash' }), ['read_file', 'write_file']);
  assert.throws(() => nativeTools({ tools: 'read_file, Read' }), /unknown tool "Read"/);
  assert.throws(() => nativeTools({ tools: 'readfile' }), /unknown tool/);
  assert.deepEqual(nativeTools({}, { tools: 'Write, Edit, NotebookEdit, WebSearch' }), ['edit_file', 'write_file', 'search_web']);
  assert.throws(() => nativeTools({}, { tools: 'Agent' }), /no Antigravity tool/);
});

test('Antigravity accepts only inherit, flash or pro as a model', () => {
  const role = loadRoles(path.join(REPO, 'roles'), adapters).find((entry) => entry.name === 'runner');
  for (const model of MODELS) assert.match(antigravity.render({ role, model, effort: null }), new RegExp(`^model: ${model}$`, 'm'));
  assert.throws(() => antigravity.render({ role, model: 'gemini-9-ultra', effort: null }), /must be one of inherit, flash, pro/);
  assert.doesNotMatch(antigravity.render({ role, model: null, effort: null }), /^model:/m);
});


test('Hermes: one kit-owned file with skills and one route per role, and no other Hermes file changes', (t) => {
  const { home } = sandbox(t);
  const hermesHome = path.join(home, '.hermes');
  // Files Hermes owns, which the kit must neither read into its output nor change.
  fs.writeFileSync(path.join(hermesHome, 'config.yaml'), 'model:\n  default: example/model\n');
  fs.mkdirSync(path.join(hermesHome, 'skills'));
  fs.writeFileSync(path.join(hermesHome, 'skills', '.bundled_manifest'), 'manifest\n');
  const before = snapshot(hermesHome);

  const result = cli(home, ['apply', '--harness', 'hermes']);
  assert.equal(result.code, 0, result.err);
  const after = snapshot(hermesHome);
  assert.deepEqual(Object.keys(after).filter((name) => !(name in before)), ['routing.agent-routing-kit.yaml']);
  for (const [name, text] of Object.entries(before)) assert.equal(after[name], text, `${name} must not change`);
  assert.deepEqual(fs.readdirSync(path.join(hermesHome, 'skills')), ['.bundled_manifest'], 'nothing written into the curated skills folder');
  assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'routing-kit-placeholder')), 'skills go to the shared folder');

  const text = after['routing.agent-routing-kit.yaml'];
  assert.match(text.split('\n')[0], /^# GENERATED by agent-routing-kit /);
  assert.ok(!text.includes('\t') && !text.includes('\r'));
  const routes = text.split('\n').filter((line) => line.startsWith('        - name: ')).map((line) => JSON.parse(line.slice('        - name: '.length)));
  assert.deepEqual(routes, ['architect', 'implementer', 'researcher', 'runner'], 'the session-tier reviewer has no route');
  assert.match(text, /^  backend: model_map$/m);
  assert.match(text, /^    - ".*\/\.agents\/skills"$/m);
  assert.match(text, /# no route for reviewer/);
  // Every double-quoted value is a valid YAML (and JSON) string that round-trips to the role's own text.
  const roles = loadRoles(path.join(REPO, 'roles'), adapters);
  const descriptions = text.split('\n').filter((line) => line.startsWith('          description: ')).map((line) => JSON.parse(line.slice('          description: '.length)));
  assert.deepEqual(descriptions, ['architect', 'implementer', 'researcher', 'runner'].map((name) => roles.find((role) => role.name === name).description));
  assert.match(text, /^          model: "google\/gemini-3\.8-flash"$/m);
  assert.match(text, /^          provider: "openrouter"$/m);
  assert.match(text, /^          reasoning_effort: "low"$/m);
  assert.match(text, /^# {3}model: "anthropic\/claude-sonnet-5\.5"$/m, 'plugin-free fallback uses the mid tier');
  assert.match(text, /^# {3}reasoning_effort: "medium"$/m);

  assert.match(result.actions.find((action) => action.kind === 'agent').detail, /never edits it.*hermes plugins install advanced-delegation/);
});

test('Hermes: a second apply changes nothing, uninstall removes only the kit file', (t) => {
  const { home } = sandbox(t);
  const hermesHome = path.join(home, '.hermes');
  fs.writeFileSync(path.join(hermesHome, 'config.yaml'), 'a: 1\n');
  assert.equal(cli(home, ['apply', '--harness', 'hermes']).code, 0);
  const again = cli(home, ['apply', '--harness', 'hermes']);
  assert.deepEqual(again.ops('write'), []);
  assert.equal(again.ops('ok').filter((action) => action.kind === 'agent').length, 1);
  const preview = cli(home, ['uninstall', '--harness', 'hermes']);
  assert.ok(fs.existsSync(path.join(hermesHome, 'routing.agent-routing-kit.yaml')), 'uninstall is plan-only without --apply');
  assert.equal(preview.ops('remove').length > 0, true);
  assert.equal(cli(home, ['uninstall', '--apply', '--harness', 'hermes,codex']).code, 0);
  assert.deepEqual(fs.readdirSync(hermesHome), ['config.yaml']);
  assert.equal(fs.readFileSync(path.join(hermesHome, 'config.yaml'), 'utf8'), 'a: 1\n');
});

test('Hermes: a hand-written file of that name, or config.yaml, is never overwritten or removed', (t) => {
  const { home } = sandbox(t);
  const mine = path.join(home, '.hermes', 'routing.agent-routing-kit.yaml');
  fs.writeFileSync(mine, '# my own routing\n');
  fs.writeFileSync(path.join(home, '.hermes', 'config.yaml'), '# GENERATED by agent-routing-kit from roles/*.md and tiers/defaults.json - edit the source, not this file\n');
  const result = cli(home, ['apply', '--harness', 'hermes']);
  assert.equal(result.ops('skip').filter((action) => action.kind === 'agent').length, 1);
  assert.equal(fs.readFileSync(mine, 'utf8'), '# my own routing\n');
  cli(home, ['uninstall', '--apply', '--harness', 'hermes']);
  assert.equal(fs.readFileSync(mine, 'utf8'), '# my own routing\n');
  assert.ok(fs.existsSync(path.join(home, '.hermes', 'config.yaml')), 'config.yaml is never a candidate for removal, whatever it says');
});

test('Hermes routes: provider::model, effort mapping and unpinned tiers', () => {
  assert.deepEqual(parseRoute('anthropic/claude-sonnet-5.5'), { provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5' });
  assert.deepEqual(parseRoute('openai-codex::gpt-6.2-sol'), { provider: 'openai-codex', model: 'gpt-6.2-sol' });
  assert.throws(() => parseRoute('::x'), /expected/);
  const role = (name) => ({ name, description: `Role ${name}` });
  const text = hermes.renderBundle({
    entries: [
      { role: role('a'), tier: 'top', model: 'openai-codex::gpt-6.2-sol', effort: null },
      { role: role('b'), tier: 'session', model: null, effort: 'high' },
    ],
    skillsDir: 'C:\\Users\\x\\.agents\\skills', mid: { model: null, effort: null },
  });
  assert.match(text, /^ {4}- "C:\/Users\/x\/\.agents\/skills"$/m);
  assert.match(text, /^ {10}provider: "openai-codex"$/m);
  assert.doesNotMatch(text, /reasoning_effort/);
  assert.doesNotMatch(text, /Without the plugin/);
});

test('Hermes default home: the platform default only when no --home relocates the run', () => {
  const base = { cwd: path.resolve('/work'), osHome: path.resolve('/real'), adapters, options: {} };
  const win = resolvePaths({ ...base, platform: 'win32', env: { LOCALAPPDATA: path.resolve('/local') } });
  assert.equal(win.homes.hermes, path.resolve('/local/hermes'));
  assert.equal(resolvePaths({ ...base, platform: 'win32', env: {} }).homes.hermes, path.resolve('/real/AppData/Local/hermes'));
  assert.equal(resolvePaths({ ...base, platform: 'linux', env: {} }).homes.hermes, path.resolve('/real/.hermes'));
  assert.equal(resolvePaths({ ...base, platform: 'linux', env: { HERMES_HOME: '/custom' } }).homes.hermes, path.resolve('/custom'));
  const scratch = resolvePaths({ ...base, platform: 'win32', env: { LOCALAPPDATA: path.resolve('/local') }, options: { home: '/scratch' } });
  assert.equal(scratch.homes.hermes, path.resolve('/scratch/.hermes'));
  assert.equal(scratch.homes.antigravity, path.resolve('/scratch/.gemini'));
  assert.equal(resolvePaths({ ...base, platform: 'linux', env: {}, options: { 'hermes-home': '/h', 'antigravity-home': '/g' } }).homes.antigravity, path.resolve('/g'));
});

test('project scope: Antigravity writes .agents/agents, Hermes is skipped as user scope only', (t) => {
  const { root, home } = sandbox(t, []);
  const project = path.join(root, 'repo');
  fs.mkdirSync(project);
  const result = cli(home, ['apply', '--scope', 'project', '--project', project]);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(fs.readdirSync(path.join(project, '.agents', 'agents')).sort(), ROLES.map((role) => `${role}.md`));
  assert.ok(fs.existsSync(path.join(project, '.agents', 'skills', 'routing-kit-placeholder')));
  const hermesSkip = result.actions.find((action) => action.name === 'hermes');
  assert.equal(hermesSkip.op, 'skip');
  assert.match(hermesSkip.detail, /user scope only/);
  assert.deepEqual(fs.readdirSync(home), [], 'the home is untouched');
});

test('absent homes are skipped by default, and a skills folder shared with Antigravity and Hermes is kept for them', (t) => {
  const { home } = sandbox(t, ['.codex']);
  const result = cli(home, ['apply']);
  assert.deepEqual(result.ops('skip').map((action) => action.name).sort(), ['antigravity', 'claude', 'copilot', 'hermes']);
  assert.ok(!fs.existsSync(path.join(home, '.gemini')) && !fs.existsSync(path.join(home, '.hermes')));
  const kept = cli(home, ['uninstall', '--apply', '--harness', 'codex']);
  assert.match(kept.actions.find((action) => action.kind === 'skill').detail, /antigravity.*hermes|hermes.*antigravity/);
  assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'routing-kit-placeholder')));
});
