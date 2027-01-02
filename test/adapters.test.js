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
import { executePlan } from '../src/apply.js';
import { prepare, run } from '../src/cli.js';
import { UsageError } from '../src/errors.js';
import { walk } from '../src/files.js';
import { pluginManifestState, removeLink, samePath, STAGING_DIR_NAME, STAGING_LOCK_NAME } from '../src/ownership.js';
import { resolvePaths } from '../src/paths.js';
import { loadRoles } from '../src/roles.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROLES = ['architect', 'implementer', 'researcher', 'reviewer', 'runner'];
const SKILLS = ['adversarial-review', 'agent-delegation', 'cross-harness-memory', 'delivery-brief', 'engineering-handoffs', 'research-and-documents', 'youtube-transcript'];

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

/** Runs the CLI in process with a scratch home; skills are copied unless `skills` names another mode. */
function cli(home, args, { skills = 'copy' } = {}) {
  let out = '';
  let err = '';
  const code = run([...args, '--skills', skills, '--home', home, '--json'], {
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

const pluginDir = (home) => path.join(home, '.gemini', 'config', 'plugins', 'agent-harness-kit');

/** Every item below a folder, as forward-slash relative paths; links are listed and never followed. */
function tree(dir) {
  return walk(dir).map((entry) => `${entry.path.replaceAll('\\', '/')}${entry.type === 'dir' ? '/' : ''}${entry.type === 'link' ? ' (link)' : ''}`).sort();
}

test('Antigravity: one kit-owned plugin with plugin.json, five agents and copied skills, and nothing else', (t) => {
  const { home } = sandbox(t);
  const result = cli(home, ['apply', '--harness', 'antigravity']);
  assert.equal(result.code, 0, result.err);
  const plugin = pluginDir(home);
  // Only the plugin is written: not ~/.gemini/config/agents or skills, and not the shared ~/.agents/skills.
  assert.deepEqual(tree(home), [
    '.gemini/', '.gemini/config/', '.gemini/config/plugins/', '.gemini/config/plugins/agent-harness-kit/',
    ...tree(plugin).map((item) => `.gemini/config/plugins/agent-harness-kit/${item}`), '.hermes/',
  ].sort());
  assert.ok(!fs.existsSync(path.join(home, '.gemini', 'config', 'agents')));
  assert.ok(!fs.existsSync(path.join(home, '.gemini', 'config', 'skills')));
  assert.ok(!fs.existsSync(path.join(home, '.agents')));
  assert.deepEqual(fs.readdirSync(plugin).sort(), ['agents', 'plugin.json', 'skills']);

  const manifest = JSON.parse(fs.readFileSync(path.join(plugin, 'plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'agent-harness-kit');
  assert.equal(manifest.generatedBy, 'agent-harness-kit');
  assert.equal(typeof manifest.description, 'string');
  assert.ok(manifest.description.length > 0);

  // Skills are real copies, each with the kit's marker and manifest of its files.
  const skills = fs.readdirSync(path.join(plugin, 'skills'));
  assert.deepEqual(skills, SKILLS);
  for (const skill of skills) {
    const dir = path.join(plugin, 'skills', skill);
    assert.ok(fs.lstatSync(dir).isDirectory() && !fs.lstatSync(dir).isSymbolicLink(), skill);
    const marker = JSON.parse(fs.readFileSync(path.join(dir, '.agent-harness-kit.json'), 'utf8'));
    assert.equal(marker.generatedBy, 'agent-harness-kit');
    assert.equal(marker.skill, skill);
    const expectedFiles = skill === 'delivery-brief'
      ? ['SKILL.md', 'guidance.json', 'route.mjs', 'routing.md']
      : skill === 'adversarial-review' ? ['SKILL.md', 'route.mjs'] : ['SKILL.md'];
    assert.deepEqual(Object.keys(marker.files), expectedFiles);
  }

  const dir = path.join(plugin, 'agents');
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
  // The action details carry no "experimental" label any more: plugins were verified in the app.
  for (const action of result.actions) assert.doesNotMatch(action.detail ?? '', /experimental/);
});

test('Antigravity: a second apply changes nothing, and uninstall removes the whole plugin', (t) => {
  const { home } = sandbox(t);
  assert.equal(cli(home, ['apply', '--harness', 'antigravity']).code, 0);
  const before = snapshot(pluginDir(home));
  const again = cli(home, ['apply', '--harness', 'antigravity']);
  assert.equal(again.code, 0, again.err);
  assert.deepEqual(again.actions.filter((action) => action.op !== 'ok'), []);
  assert.equal(again.ops('ok').length, 1 + ROLES.length + SKILLS.length, 'plugin.json, five agents, five skills');
  assert.deepEqual(snapshot(pluginDir(home)), before);
  const removed = cli(home, ['uninstall', '--apply', '--harness', 'antigravity']);
  assert.equal(removed.code, 0, removed.err);
  assert.equal(removed.actions.at(-1).name, 'plugin.json', 'the manifest goes last');
  assert.ok(!fs.existsSync(pluginDir(home)));
  assert.deepEqual(fs.readdirSync(path.join(home, '.gemini', 'config', 'plugins')), []);
});

test('Antigravity: items a user adds inside the plugin are reported, kept, and keep the folder on uninstall', (t) => {
  const { home } = sandbox(t);
  assert.equal(cli(home, ['apply', '--harness', 'antigravity']).code, 0);
  const plugin = pluginDir(home);
  const added = {
    'rules/AGENTS.md': '# my rules\n',
    'agents/my-agent.md': '---\nname: my-agent\n---\nmine\n',
    'skills/my-skill/SKILL.md': '---\nname: my-skill\n---\nmine\n',
  };
  for (const [file, text] of Object.entries(added)) {
    fs.mkdirSync(path.dirname(path.join(plugin, file)), { recursive: true });
    fs.writeFileSync(path.join(plugin, file), text);
  }
  const applied = cli(home, ['apply', '--harness', 'antigravity']);
  assert.equal(applied.code, 0, applied.err);
  const reported = (result) => result.ops('skip').filter((action) => action.kind === 'plugin').map((action) => action.name).sort();
  assert.deepEqual(reported(applied), ['my-agent.md', 'my-skill', 'rules']);

  const removed = cli(home, ['uninstall', '--apply', '--harness', 'antigravity']);
  assert.equal(removed.code, 0, removed.err);
  assert.deepEqual(reported(removed), ['my-agent.md', 'my-skill', 'rules']);
  assert.match(removed.actions.find((action) => action.name === 'rules').detail, /plugin folder is kept/);
  assert.match(removed.actions.at(-1).done, /plugin folder is kept/);
  const left = Object.fromEntries(Object.entries(snapshot(plugin)).map(([file, text]) => [file.replaceAll('\\', '/'), text]));
  assert.deepEqual(left, added, 'only the user\'s items remain, unchanged');

  // Once the user's items are gone, the next uninstall removes the empty folders.
  for (const dir of ['rules', 'agents', 'skills']) fs.rmSync(path.join(plugin, dir), { recursive: true });
  assert.equal(cli(home, ['uninstall', '--apply', '--harness', 'antigravity']).code, 0);
  assert.ok(!fs.existsSync(plugin));
});

test('Antigravity: a plugin.json the kit did not generate is never overwritten, and nothing is written into that plugin', (t) => {
  const { home } = sandbox(t);
  const plugin = pluginDir(home);
  fs.mkdirSync(plugin, { recursive: true });
  // No marker: another plugin that happens to use this folder (JSONC, with a comment).
  const theirs = '{\n  // another plugin\n  "name": "another-plugin",\n  "description": "not the kit"\n}\n';
  fs.writeFileSync(path.join(plugin, 'plugin.json'), theirs);
  for (const command of [['plan'], ['apply'], ['uninstall', '--apply']]) {
    const result = cli(home, [...command, '--harness', 'antigravity']);
    assert.equal(result.code, 0, result.err);
    const plugins = result.actions.filter((action) => action.kind === 'plugin');
    assert.deepEqual(plugins.map((action) => action.op), ['skip'], command.join(' '));
    assert.match(plugins[0].detail, /not generated by this kit, so this folder is another plugin/);
    assert.deepEqual(result.actions.filter((action) => action.op !== 'skip'), [], `${command.join(' ')}: no change planned`);
  }
  assert.deepEqual(fs.readdirSync(plugin), ['plugin.json']);
  assert.equal(fs.readFileSync(path.join(plugin, 'plugin.json'), 'utf8'), theirs);
  // The marker must be exact: a near miss is foreign too.
  fs.writeFileSync(path.join(plugin, 'plugin.json'), '{"name":"agent-harness-kit","generatedBy":"agent-harness-kit-fork"}\n');
  assert.deepEqual(cli(home, ['apply', '--harness', 'antigravity']).ops('skip').map((action) => action.kind), ['plugin']);
  assert.deepEqual(fs.readdirSync(plugin), ['plugin.json']);
});

test('Antigravity: skills are copied, never linked, whatever --skills asks for', (t) => {
  const { home } = sandbox(t);
  for (const skills of ['link', 'auto']) {
    const result = cli(home, ['apply', '--harness', 'antigravity'], { skills });
    assert.equal(result.code, 0, result.err);
    assert.ok(!tree(home).some((item) => item.endsWith('(link)')), `--skills ${skills}: no link anywhere`);
    assert.deepEqual(result.ops('link'), []);
    const dir = path.join(pluginDir(home), 'skills', 'agent-delegation');
    assert.ok(fs.lstatSync(dir).isDirectory() && !fs.lstatSync(dir).isSymbolicLink());
    assert.ok(fs.existsSync(path.join(dir, '.agent-harness-kit.json')));
    cli(home, ['uninstall', '--apply', '--harness', 'antigravity']);
  }
  // With another harness on the shared folder, that folder is linked while Antigravity's plugin still gets a copy.
  const both = cli(home, ['apply', '--harness', 'antigravity,codex'], { skills: 'link' });
  assert.equal(both.code, 0, both.err);
  assert.deepEqual(both.ops('link').map((action) => action.harnesses), SKILLS.map(() => ['codex']));
  assert.deepEqual(both.ops('copy').map((action) => action.harnesses), SKILLS.map(() => ['antigravity']));
  assert.match(both.ops('copy')[0].detail, /Antigravity does not load linked skills/);
  assert.ok(!tree(pluginDir(home)).some((item) => item.endsWith('(link)')));
  cli(home, ['uninstall', '--apply', '--harness', 'antigravity,codex']);
});

test('Antigravity: a plugin folder that is a link is left alone, and nothing is written through it', (t) => {
  const { root, home } = sandbox(t);
  const elsewhere = path.join(root, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.mkdirSync(path.dirname(pluginDir(home)), { recursive: true });
  fs.symlinkSync(elsewhere, pluginDir(home), 'junction');
  const result = cli(home, ['apply', '--harness', 'antigravity']);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.actions.filter((action) => action.kind === 'plugin').map((action) => action.op), ['skip']);
  assert.match(result.actions.find((action) => action.kind === 'plugin').detail, /not a plain folder/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test('Antigravity: a plugin.json that names the kit but no longer parses is reported as edited, and left alone', (t) => {
  const { home } = sandbox(t);
  assert.equal(cli(home, ['apply', '--harness', 'antigravity']).code, 0);
  const manifest = path.join(pluginDir(home), 'plugin.json');
  for (const edited of [`// my note\n${fs.readFileSync(manifest, 'utf8')}`, '{\n  // mine\n  "name": "agent-harness-kit"\n}\n']) {
    fs.writeFileSync(manifest, edited);
    const before = snapshot(pluginDir(home));
    for (const command of [['plan'], ['apply'], ['uninstall', '--apply']]) {
      const result = cli(home, [...command, '--harness', 'antigravity']);
      assert.equal(result.code, 0, result.err);
      assert.deepEqual(result.actions.filter((action) => action.op !== 'skip'), [], `${command.join(' ')}: no change planned`);
      assert.match(result.actions.find((action) => action.kind === 'plugin').detail,
        /plugin\.json looks like this kit's but was edited \(for example comments added\); restore it, or remove the plugin folder by hand/);
    }
    assert.deepEqual(snapshot(pluginDir(home)), before);
  }
});

test('Antigravity: a plugin.json that an editor saved with a byte-order mark is still the kit\'s, and is regenerated', (t) => {
  const { home } = sandbox(t);
  assert.equal(cli(home, ['apply', '--harness', 'antigravity']).code, 0);
  const manifest = path.join(pluginDir(home), 'plugin.json');
  const generated = fs.readFileSync(manifest, 'utf8');
  fs.writeFileSync(manifest, `\uFEFF${generated}`);
  const result = cli(home, ['apply', '--harness', 'antigravity']);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.actions.filter((action) => action.op !== 'ok').map((action) => [action.op, action.name]), [['write', 'plugin.json']]);
  assert.equal(fs.readFileSync(manifest, 'utf8'), generated);
});

/** Plans in process, without running the plan, so a test can change the disk before executePlan runs it. */
function planned(home, command) {
  return prepare({ command, options: { home, skills: 'copy', harness: ['antigravity'] }, env: {}, cwd: home, osHome: home });
}

/** Installs the plugin, then edits every agent file and removes the skill copy, so the next apply changes all of them. */
function installedPlugin(t) {
  const { root, home } = sandbox(t);
  assert.equal(cli(home, ['apply', '--harness', 'antigravity']).code, 0);
  const plugin = pluginDir(home);
  return { root, home, plugin, manifest: path.join(plugin, 'plugin.json'), agents: path.join(plugin, 'agents'), skills: path.join(plugin, 'skills') };
}

function staleEverything({ agents, skills }) {
  for (const role of ROLES) fs.appendFileSync(path.join(agents, `${role}.md`), 'my edit\n');
  for (const skill of SKILLS) fs.rmSync(path.join(skills, skill), { recursive: true });
}

/**
 * Renames a folder the test just filled. On Windows a scanner or indexer briefly opens files just written, and a folder
 * holding an open file cannot be renamed (EPERM), so the rename is retried for up to about two seconds there.
 */
function renameFolder(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try { return fs.renameSync(from, to); } catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 20) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

function fsError(code) {
  return Object.assign(new Error(`${code}: injected failure`), { code });
}

const THEIRS = '{ "name": "another-plugin" }\n';

test('executor: a foreign plugin.json that appears after the plan stops every change into the plugin, on apply and on uninstall', (t) => {
  const { home, plugin, manifest, agents, skills } = installedPlugin(t);
  const generated = fs.readFileSync(manifest, 'utf8');

  // The manifest is up to date when planned, so the plan holds no manifest change: each agent and skill checks again.
  staleEverything({ agents, skills });
  let run1 = planned(home, 'apply');
  assert.deepEqual(run1.actions.filter((action) => action.kind === 'plugin').map((action) => action.op), ['ok'], 'no manifest change planned');
  let before = snapshot(agents);
  fs.writeFileSync(manifest, THEIRS);
  let results = executePlan(run1.actions, run1.ctx);
  assert.equal(results.length, ROLES.length + SKILLS.length);
  for (const result of results) assert.match(result.error, /changed since it was planned.*another plugin/, result.action.path);
  assert.equal(fs.readFileSync(manifest, 'utf8'), THEIRS);
  assert.deepEqual(snapshot(agents), before);
  assert.deepEqual(fs.readdirSync(skills), []);

  // The manifest is planned for rewriting: it is refused, and nothing else is installed into that plugin.
  fs.writeFileSync(manifest, generated.replace('"generatedBy"', '"extra": 1,\n  "generatedBy"'));
  run1 = planned(home, 'apply');
  assert.deepEqual(run1.actions.filter((action) => action.kind === 'plugin' && action.op === 'write').length, 1);
  fs.writeFileSync(manifest, THEIRS);
  results = executePlan(run1.actions, run1.ctx);
  assert.match(results.find((result) => result.action.kind === 'plugin').error, /no longer this kit's/);
  for (const result of results.filter((item) => item.action.kind !== 'plugin')) {
    assert.equal(result.error, 'the plugin\'s manifest could not be written; nothing else was installed into it', result.action.path);
  }
  assert.equal(fs.readFileSync(manifest, 'utf8'), THEIRS);
  assert.deepEqual(snapshot(agents), before);
  assert.deepEqual(fs.readdirSync(skills), []);

  // Uninstall: nothing of the kit's is removed from the folder once it is another plugin.
  fs.writeFileSync(manifest, generated);
  assert.equal(cli(home, ['apply', '--harness', 'antigravity']).code, 0);
  run1 = planned(home, 'uninstall');
  before = snapshot(plugin);
  fs.writeFileSync(manifest, THEIRS);
  results = executePlan(run1.actions, run1.ctx);
  assert.equal(results.length, ROLES.length + SKILLS.length + 1, 'five agents, three skills, the manifest');
  for (const result of results) assert.ok(result.error, result.action.path);
  assert.deepEqual(snapshot(plugin), { ...before, 'plugin.json': THEIRS });
});

test('executor: uninstall never removes a plugin.json that became foreign after the plan', (t) => {
  const { home, manifest, agents, skills } = installedPlugin(t);
  for (const dir of [agents, skills]) for (const name of fs.readdirSync(dir)) fs.rmSync(path.join(dir, name), { recursive: true });
  const run1 = planned(home, 'uninstall');
  assert.deepEqual(run1.actions.filter((action) => action.op === 'remove').map((action) => action.name), ['plugin.json']);
  fs.writeFileSync(manifest, THEIRS);
  const results = executePlan(run1.actions, run1.ctx);
  assert.match(results[0].error, /no longer this kit's/);
  assert.equal(fs.readFileSync(manifest, 'utf8'), THEIRS);
});

test('executor: when the plugin folder becomes a link after the plan, nothing is written through it', (t) => {
  const { root, home, plugin, agents, skills } = installedPlugin(t);
  staleEverything({ agents, skills });
  const run1 = planned(home, 'apply');
  // Another plugin, without a manifest, which the link now points to.
  const other = path.join(root, 'other-plugin');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'README.md'), 'another plugin\n');
  renameFolder(plugin, path.join(root, 'moved-plugin'));
  fs.symlinkSync(other, plugin, 'junction');
  const results = executePlan(run1.actions, run1.ctx);
  assert.ok(results.length > 0);
  for (const result of results) assert.match(result.error, /not a plain folder/, result.action.path);
  assert.deepEqual(tree(other), ['README.md']);
  assert.ok(!fs.existsSync(path.join(root, STAGING_DIR_NAME)));
  removeLink(plugin);
});

test('executor: when agents/ or skills/ becomes a link after the plan, no agent or skill is written through it', (t) => {
  const { root, home, agents, skills } = installedPlugin(t);
  for (const dir of [agents, skills]) {
    staleEverything({ agents, skills });
    const run1 = planned(home, 'apply');
    const elsewhere = path.join(root, `elsewhere-${path.basename(dir)}`);
    fs.mkdirSync(elsewhere);
    const moved = `${dir}-moved`;
    renameFolder(dir, moved);
    fs.symlinkSync(elsewhere, dir, 'junction');
    const results = executePlan(run1.actions, run1.ctx);
    assert.equal(results.length, ROLES.length + SKILLS.length, path.basename(dir));
    for (const result of results) assert.match(result.error, /not a plain folder/, `${path.basename(dir)}: ${result.action.path}`);
    assert.deepEqual(fs.readdirSync(elsewhere), [], `${path.basename(dir)}: nothing written through the link`);
    assert.ok(!fs.existsSync(path.join(root, STAGING_DIR_NAME)), `${path.basename(dir)}: no staging folder beside the link's target`);
    removeLink(dir);
    renameFolder(moved, dir);
    assert.equal(cli(home, ['apply', '--harness', 'antigravity']).code, 0);
  }
});

test('executor: when the manifest cannot be written, no agent or skill is installed into the plugin', (t) => {
  const { home } = sandbox(t);
  const run1 = planned(home, 'apply');
  const writeFileSync = fs.writeFileSync;
  const mock = t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    if (path.basename(String(file)) === 'plugin.json') throw fsError('EACCES');
    return writeFileSync.call(fs, file, ...rest);
  });
  const results = executePlan(run1.actions, run1.ctx);
  mock.mock.restore();
  assert.match(results.find((result) => result.action.kind === 'plugin').error, /EACCES/);
  const others = results.filter((result) => result.action.kind !== 'plugin');
  assert.equal(others.length, ROLES.length + SKILLS.length);
  for (const result of others) assert.equal(result.error, 'the plugin\'s manifest could not be written; nothing else was installed into it');
  const plugin = pluginDir(home);
  assert.deepEqual(fs.existsSync(plugin) ? tree(plugin) : [], [], 'no agent or skill landed in the plugin');
});

test('executor: uninstall keeps plugin.json when another item of the plugin could not be removed, and says why', (t) => {
  const { home, plugin, manifest, agents } = installedPlugin(t);
  const run1 = planned(home, 'uninstall');
  const stuck = path.join(agents, 'architect.md');
  const rmSync = fs.rmSync;
  const mock = t.mock.method(fs, 'rmSync', (file, ...rest) => {
    if (samePath(String(file), stuck)) throw fsError('EACCES');
    return rmSync.call(fs, file, ...rest);
  });
  const results = executePlan(run1.actions, run1.ctx);
  mock.mock.restore();
  assert.match(results.find((result) => result.action.path === stuck).error, /EACCES/);
  assert.match(results.find((result) => result.action.path === manifest).error,
    /^kept: removing 1 other item of this plugin failed in this run \(architect\.md\), and plugin\.json keeps the folder recognised as this kit's plugin/);
  assert.equal(pluginManifestState(antigravity, manifest), 'ours');
  assert.deepEqual(tree(plugin), ['agents/', 'agents/architect.md', 'plugin.json', 'skills/']);
  assert.equal(cli(home, ['uninstall', '--apply', '--harness', 'antigravity']).code, 0);
  assert.ok(!fs.existsSync(plugin));
});

test('executor: a change to the plugin\'s manifest or agents waits for another run\'s lock, like its skills', (t) => {
  const { home, agents } = installedPlugin(t);
  const runner = path.join(agents, 'runner.md');
  fs.appendFileSync(runner, 'my edit\n');
  const edited = fs.readFileSync(runner, 'utf8');
  const lock = path.join(pluginDir(home), STAGING_DIR_NAME, STAGING_LOCK_NAME);
  fs.mkdirSync(path.dirname(lock));
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, host: os.hostname(), started: '2026-01-01T00:00:00.000Z' }));
  const blocked = cli(home, ['apply', '--harness', 'antigravity']);
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /another run of agent-harness-kit may be changing/);
  assert.equal(fs.readFileSync(runner, 'utf8'), edited);
  fs.rmSync(lock);
  assert.equal(cli(home, ['apply', '--harness', 'antigravity']).code, 0);
  assert.notEqual(fs.readFileSync(runner, 'utf8'), edited);
});

test('planner: an unreadable plugin folder is reported on its own, and uninstall then keeps plugin.json', (t) => {
  const { home, plugin } = installedPlugin(t);
  const readdirSync = fs.readdirSync;
  const mock = t.mock.method(fs, 'readdirSync', (dir, ...rest) => {
    if (samePath(String(dir), plugin)) throw fsError('EPERM');
    return readdirSync.call(fs, dir, ...rest);
  });
  for (const command of ['apply', 'uninstall']) {
    const { actions } = planned(home, command);
    const reported = actions.find((action) => action.path === plugin);
    assert.equal(reported.op, 'skip', command);
    assert.match(reported.detail, /could not be read \(EPERM\), so what it holds was not checked; left alone/, command);
    if (command === 'uninstall') {
      const manifest = actions.find((action) => action.name === 'plugin.json');
      assert.equal(manifest.op, 'skip');
      assert.match(manifest.detail, /kept: .* could not be read/);
    }
  }
  mock.mock.restore();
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
  assert.deepEqual(Object.keys(after).filter((name) => !(name in before)), ['routing.agent-harness-kit.yaml']);
  for (const [name, text] of Object.entries(before)) assert.equal(after[name], text, `${name} must not change`);
  assert.deepEqual(fs.readdirSync(path.join(hermesHome, 'skills')), ['.bundled_manifest'], 'nothing written into the curated skills folder');
  assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'agent-delegation')), 'skills go to the shared folder');

  const text = after['routing.agent-harness-kit.yaml'];
  assert.match(text.split('\n')[0], /^# GENERATED by agent-harness-kit /);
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
  assert.match(text, /^          reasoning_effort: "high"$/m, 'architect max effort resolves to @high for Hermes');
  assert.match(text, /^# {3}model: "anthropic\/claude-sonnet-5\.6"$/m, 'plugin-free fallback uses the mid tier');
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
  assert.ok(fs.existsSync(path.join(hermesHome, 'routing.agent-harness-kit.yaml')), 'uninstall is plan-only without --apply');
  assert.equal(preview.ops('remove').length > 0, true);
  assert.equal(cli(home, ['uninstall', '--apply', '--harness', 'hermes,codex']).code, 0);
  assert.deepEqual(fs.readdirSync(hermesHome), ['config.yaml']);
  assert.equal(fs.readFileSync(path.join(hermesHome, 'config.yaml'), 'utf8'), 'a: 1\n');
});

test('Hermes: a hand-written file of that name, or config.yaml, is never overwritten or removed', (t) => {
  const { home } = sandbox(t);
  const mine = path.join(home, '.hermes', 'routing.agent-harness-kit.yaml');
  fs.writeFileSync(mine, '# my own routing\n');
  fs.writeFileSync(path.join(home, '.hermes', 'config.yaml'), '# GENERATED by agent-harness-kit from roles/*.md and tiers/defaults.json - edit the source, not this file\n');
  const result = cli(home, ['apply', '--harness', 'hermes']);
  assert.equal(result.ops('skip').filter((action) => action.kind === 'agent').length, 1);
  assert.equal(fs.readFileSync(mine, 'utf8'), '# my own routing\n');
  cli(home, ['uninstall', '--apply', '--harness', 'hermes']);
  assert.equal(fs.readFileSync(mine, 'utf8'), '# my own routing\n');
  assert.ok(fs.existsSync(path.join(home, '.hermes', 'config.yaml')), 'config.yaml is never a candidate for removal, whatever it says');
});

test('Hermes routes: provider::model, effort mapping and unpinned tiers', () => {
  assert.deepEqual(parseRoute('anthropic/claude-sonnet-5.6'), { provider: 'openrouter', model: 'anthropic/claude-sonnet-5.6' });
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

test('project scope: Antigravity writes its plugin under .agents/plugins, Hermes is skipped as user scope only', (t) => {
  const { root, home } = sandbox(t, []);
  const project = path.join(root, 'repo');
  fs.mkdirSync(project);
  const result = cli(home, ['apply', '--scope', 'project', '--project', project]);
  assert.equal(result.code, 0, result.err);
  const plugin = path.join(project, '.agents', 'plugins', 'agent-harness-kit');
  assert.equal(JSON.parse(fs.readFileSync(path.join(plugin, 'plugin.json'), 'utf8')).generatedBy, 'agent-harness-kit');
  assert.deepEqual(fs.readdirSync(path.join(plugin, 'agents')).sort(), ROLES.map((role) => `${role}.md`));
  assert.ok(fs.existsSync(path.join(plugin, 'skills', 'agent-delegation', '.agent-harness-kit.json')));
  assert.ok(!fs.existsSync(path.join(project, '.agents', 'agents')));
  // The shared project skills folder is still installed, for Codex and Copilot.
  assert.ok(fs.existsSync(path.join(project, '.agents', 'skills', 'agent-delegation')));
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
  assert.deepEqual(result.ops('skip').map((action) => action.name).sort(), ['antigravity', 'claude', 'copilot', 'freehand', 'hermes']);
  assert.ok(!fs.existsSync(path.join(home, '.gemini')) && !fs.existsSync(path.join(home, '.hermes')));
  const skills = path.join(home, '.agents', 'skills', 'agent-delegation');
  // Named explicitly, codex alone does not remove the folder its unselected readers also use.
  const kept = cli(home, ['uninstall', '--apply', '--harness', 'codex']);
  assert.match(kept.actions.find((action) => action.kind === 'skill').detail, /also serves copilot, hermes, which are not selected$/);
  assert.ok(fs.existsSync(skills));
  // A plain uninstall: Antigravity, Hermes, Freehand, Claude Code and Copilot are skipped as not installed and no longer keep it.
  const plain = cli(home, ['uninstall', '--apply']);
  assert.equal(plain.code, 0, plain.err);
  assert.deepEqual(plain.actions.filter((action) => action.kind === 'skill').map((action) => action.op), SKILLS.map(() => 'remove'));
  assert.ok(!fs.existsSync(skills));
});

test('a plain uninstall keeps a shared skills folder for an installed reader it was told to leave out', (t) => {
  const { home } = sandbox(t, ['.codex', '.hermes']);
  const skills = path.join(home, '.agents', 'skills', 'agent-delegation');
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

test('Antigravity plan text: the plugin under its own heading, and no experimental label', (t) => {
  const { home } = sandbox(t);
  let text = '';
  run(['plan', '--harness', 'antigravity', '--home', home], { env: {}, osHome: home, cwd: home, stdout: (chunk) => { text += chunk; }, stderr: () => {} });
  assert.match(text, /^Google Antigravity plugin$/m);
  assert.match(text, /plugin\.json/);
  assert.doesNotMatch(text, /experimental/);
});

test('Hermes: a marked copy under another *.agent-harness-kit.yaml name is never planned, rewritten or removed', (t) => {
  const { home } = sandbox(t);
  assert.equal(cli(home, ['apply', '--harness', 'hermes']).code, 0);
  const generated = path.join(home, '.hermes', 'routing.agent-harness-kit.yaml');
  assert.match(fs.readFileSync(generated, 'utf8').split('\n')[0], /^# GENERATED by agent-harness-kit as routing\.agent-harness-kit\.yaml /);
  const copy = path.join(home, '.hermes', 'routing-backup-before-merge.agent-harness-kit.yaml');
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
