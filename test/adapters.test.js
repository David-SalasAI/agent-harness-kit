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
import { UsageError } from '../src/errors.js';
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
  // Hermes not selected at all: no note about it.
  const named = cli(home, ['plan', '--scope', 'project', '--project', project, '--harness', 'antigravity']);
  assert.equal(named.code, 0, named.err);
  assert.equal(named.actions.find((action) => action.name === 'hermes'), undefined);
});

test('project scope: Hermes named with --harness is a usage error, and nothing is written', (t) => {
  const { root, home } = sandbox(t, []);
  const project = path.join(root, 'repo');
  fs.mkdirSync(project);
  for (const command of ['plan', 'apply', 'uninstall']) {
    for (const harness of ['hermes', 'claude,hermes']) {
      const result = cli(home, [command, '--scope', 'project', '--project', project, '--harness', harness]);
      assert.equal(result.code, 2, `${command} --harness ${harness}`);
      assert.match(result.err, /--harness hermes: Hermes Agent supports user scope only .*--scope project/);
    }
  }
  assert.deepEqual(fs.readdirSync(project), [], 'nothing written into the project');
  assert.deepEqual(fs.readdirSync(home), [], 'nothing written into the home');
});

test('absent homes are skipped by default; a shared skills folder is kept only for installed, unselected readers', (t) => {
  const { home } = sandbox(t, ['.codex']);
  const result = cli(home, ['apply']);
  assert.deepEqual(result.ops('skip').map((action) => action.name).sort(), ['antigravity', 'claude', 'copilot', 'hermes']);
  assert.ok(!fs.existsSync(path.join(home, '.gemini')) && !fs.existsSync(path.join(home, '.hermes')));
  const skills = path.join(home, '.agents', 'skills', 'routing-kit-placeholder');
  // Named explicitly, codex alone does not remove the folder its unselected readers also use.
  const kept = cli(home, ['uninstall', '--apply', '--harness', 'codex']);
  assert.match(kept.actions.find((action) => action.kind === 'skill').detail, /antigravity.*hermes.*, which are not selected$/);
  assert.ok(fs.existsSync(skills));
  // A plain uninstall: Antigravity, Hermes, Claude Code and Copilot are skipped as not installed and no longer keep it.
  const plain = cli(home, ['uninstall', '--apply']);
  assert.equal(plain.code, 0, plain.err);
  assert.deepEqual(plain.actions.filter((action) => action.kind === 'skill').map((action) => action.op), ['remove']);
  assert.ok(!fs.existsSync(skills));
});

test('a plain uninstall keeps a shared skills folder for an installed reader it was told to leave out', (t) => {
  const { home } = sandbox(t, ['.codex', '.hermes']);
  const skills = path.join(home, '.agents', 'skills', 'routing-kit-placeholder');
  assert.equal(cli(home, ['apply', '--harness', 'codex']).code, 0);
  // Hermes is installed (its home exists) but not selected: it keeps the folder, in the singular.
  const kept = cli(home, ['uninstall', '--apply', '--harness', 'codex,copilot,antigravity,claude']);
  assert.match(kept.actions.find((action) => action.kind === 'skill').detail, /also serves hermes, which is not selected$/);
  assert.ok(fs.existsSync(skills));
  // By default Hermes is selected, because its home exists; the absent ones do not block.
  assert.equal(cli(home, ['uninstall', '--apply']).code, 0);
  assert.ok(!fs.existsSync(skills));
});

test('Antigravity is detected by ~/.gemini/antigravity or ~/.gemini/config, not by a Gemini CLI home alone', (t) => {
  const { root, home } = sandbox(t, ['.gemini']);
  fs.writeFileSync(path.join(home, '.gemini', 'settings.json'), '{}\n');
  const isSkipped = (result) => result.actions.some((action) => action.kind === 'harness' && action.name === 'antigravity');
  const geminiOnly = cli(home, ['plan']);
  assert.equal(geminiOnly.code, 0, geminiOnly.err);
  assert.ok(isSkipped(geminiOnly), 'a home with only ~/.gemini/settings.json is not Antigravity');
  assert.ok(!geminiOnly.actions.some((action) => action.kind === 'agent' && action.harnesses.includes('antigravity')));
  for (const marker of ['antigravity', 'config']) {
    fs.mkdirSync(path.join(home, '.gemini', marker));
    assert.ok(!isSkipped(cli(home, ['plan'])), `~/.gemini/${marker} marks Antigravity as installed`);
    fs.rmdirSync(path.join(home, '.gemini', marker));
  }
  // A folder an override names counts by itself.
  const elsewhere = path.join(root, 'antigravity-elsewhere');
  fs.mkdirSync(elsewhere);
  assert.ok(!isSkipped(cli(home, ['plan', '--antigravity-home', elsewhere])));
});

test('Antigravity agent actions are marked experimental in plan and apply', (t) => {
  const { home } = sandbox(t);
  for (const command of ['plan', 'apply']) {
    const result = cli(home, [command, '--harness', 'antigravity']);
    const agents = result.actions.filter((action) => action.kind === 'agent');
    assert.equal(agents.length, ROLES.length);
    for (const action of agents) assert.match(action.detail, /; experimental: a live run has not yet confirmed/, command);
  }
  let text = '';
  run(['plan', '--harness', 'antigravity', '--home', home], { env: {}, osHome: home, cwd: home, stdout: (chunk) => { text += chunk; }, stderr: () => {} });
  assert.match(text, /experimental: a live run has not yet confirmed/);
});

test('Hermes: a marked copy under another *.agent-routing-kit.yaml name is never planned, rewritten or removed', (t) => {
  const { home } = sandbox(t);
  assert.equal(cli(home, ['apply', '--harness', 'hermes']).code, 0);
  const generated = path.join(home, '.hermes', 'routing.agent-routing-kit.yaml');
  assert.match(fs.readFileSync(generated, 'utf8').split('\n')[0], /^# GENERATED by agent-routing-kit as routing\.agent-routing-kit\.yaml /);
  const copy = path.join(home, '.hermes', 'routing-backup-before-merge.agent-routing-kit.yaml');
  fs.copyFileSync(generated, copy);
  const original = fs.readFileSync(copy, 'utf8');
  const touchesCopy = (result) => result.actions.some((action) => action.path === copy);
  const applied = cli(home, ['apply', '--harness', 'hermes']);
  assert.equal(applied.code, 0, applied.err);
  assert.ok(!touchesCopy(applied), 'apply does not plan the copy');
  const removed = cli(home, ['uninstall', '--apply', '--harness', 'hermes']);
  assert.equal(removed.code, 0, removed.err);
  assert.ok(!touchesCopy(removed), 'uninstall does not plan the copy');
  assert.ok(!fs.existsSync(generated), 'the generated file itself is removed');
  assert.equal(fs.readFileSync(copy, 'utf8'), original, 'the copy is untouched');
  assert.equal(hermes.isGenerated(original, 'routing-backup-before-merge'), false);
  assert.equal(hermes.isGenerated(original, 'routing'), true);
});

test('HERMES_HOME is read as Hermes reads it: ~ and variables expanded, blank unset, never suffixed, unreadable values refused', () => {
  const osHome = path.resolve('/real');
  const base = { cwd: path.resolve('/work'), osHome, adapters, options: {} };
  const hermesHome = (platform, env, options = {}) => resolvePaths({ ...base, platform, env, options }).homes.hermes;
  const refused = (platform, value, pattern, label, env = {}) => assert.throws(
    () => hermesHome(platform, { HERMES_HOME: value, ...env }), (error) => error instanceof UsageError && /HERMES_HOME=/.test(error.message) && pattern.test(error.message), label);
  for (const platform of ['linux', 'win32']) {
    assert.equal(hermesHome(platform, { HERMES_HOME: '~' }), osHome, `${platform}: ~`);
    assert.equal(hermesHome(platform, { HERMES_HOME: '~/h' }), path.join(osHome, 'h'), `${platform}: ~/`);
    assert.equal(hermesHome(platform, { HERMES_HOME: '  ~/h  ' }), path.join(osHome, 'h'), `${platform}: trimmed first`);
    refused(platform, '~user/h', /~user/, `${platform}: ~user refused`);
    refused(platform, 'relative/h', /absolute/, `${platform}: relative refused`);
    refused(platform, "/data/it's", /single quote/, `${platform}: single quote refused`);
    refused(platform, '/data/a$$b', /\$\$/, `${platform}: $$ refused`);
    // The same value is read only from the environment: --home ignores HERMES_HOME, so it does not apply.
    assert.equal(hermesHome(platform, { HERMES_HOME: '~user/h' }, { home: '/scratch' }), path.resolve('/scratch/.hermes'), `${platform}: ignored under --home`);
    const root = path.resolve('/data');
    assert.equal(hermesHome(platform, { HERMES_HOME: '$ROOT/h', ROOT: root }), path.join(root, 'h'), `${platform}: $VAR`);
    assert.equal(hermesHome(platform, { HERMES_HOME: '${ROOT}/h', ROOT: root }), path.join(root, 'h'), `${platform}: \${VAR}`);
    refused(platform, '$UNSET_X/h', /\$UNSET_X.*not set/, `${platform}: unset $VAR refused`);
    refused(platform, '${UNSET_X}/h', /UNSET_X.*not set/, `${platform}: unset \${VAR} refused`);
    // Blank is unset (Hermes strips the value): the platform default applies, and it is not a usage error.
    for (const blank of ['', '   ']) {
      assert.equal(hermesHome(platform, { HERMES_HOME: blank }), hermesHome(platform, {}), `${platform}: blank ${JSON.stringify(blank)}`);
    }
    // HERMES_DATA_DIR_SUFFIX is appended literally to the default, never to HERMES_HOME, and not under --home.
    assert.equal(hermesHome(platform, { HERMES_HOME: '/h', HERMES_DATA_DIR_SUFFIX: '-x' }), path.resolve('/h'));
    assert.equal(hermesHome(platform, { HERMES_DATA_DIR_SUFFIX: '-x' }, { home: '/scratch' }), path.resolve('/scratch/.hermes'));
  }
  // Forward slashes, which Windows also accepts, so these run on every host's path module.
  assert.equal(hermesHome('win32', { HERMES_HOME: '%ROOT%/h', ROOT: path.resolve('/data') }), path.resolve('/data/h'), 'win32: %VAR%');
  assert.equal(hermesHome('win32', { HERMES_HOME: '%root%/h', ROOT: path.resolve('/data') }), path.resolve('/data/h'), 'win32: case-insensitive');
  refused('win32', '%UNSET_X%/h', /%UNSET_X%.*not set/, 'win32: unset %VAR% refused');
  refused('win32', '%%/h', /%%/, 'win32: %% refused');
  refused('win32', '/data/a%%b', /%%/, 'win32: %% inside refused');
  // Backslash separators only mean "separator" to a Windows host's path module.
  if (process.platform === 'win32') {
    assert.equal(hermesHome('win32', { HERMES_HOME: '%ROOT%\\h', ROOT: path.resolve('/data') }), path.resolve('/data/h'), 'win32: %VAR%\\');
    assert.equal(hermesHome('win32', { HERMES_HOME: '~\\h' }), path.join(osHome, 'h'), 'win32: ~\\');
  }
  // On Linux % is literal, so the value is relative and Hermes ignores it.
  refused('linux', '%ROOT%/h', /absolute/, 'linux: %VAR% is a relative path', { ROOT: '/data' });
  assert.equal(hermesHome('linux', { HERMES_HOME: '/data/100%%' }), path.resolve('/data/100%%'), 'linux: %% is literal');
  assert.equal(hermesHome('linux', { HERMES_DATA_DIR_SUFFIX: '-channel-build-canary' }), path.join(osHome, '.hermes-channel-build-canary'));
  assert.equal(hermesHome('win32', { LOCALAPPDATA: path.resolve('/local'), HERMES_DATA_DIR_SUFFIX: '-t' }), path.resolve('/local/hermes-t'));
  // Other harness variables keep the strict rule: blank is a usage error.
  assert.throws(() => hermesHome('linux', { CODEX_HOME: ' ' }), /CODEX_HOME is empty/);
});

test('the --hermes-home help names the platform default', () => {
  const helpFor = (platform) => {
    let text = '';
    run(['--help'], { platform, stdout: (chunk) => { text += chunk; }, stderr: () => {} });
    return text.split('\n').find((line) => line.includes('--hermes-home'));
  };
  assert.match(helpFor('win32'), /default: %LOCALAPPDATA%\\hermes, or HERMES_HOME/);
  assert.match(helpFor('linux'), /default: ~\/\.hermes, or HERMES_HOME/);
  assert.match(helpFor('darwin'), /default: ~\/\.hermes, or HERMES_HOME/);
});
