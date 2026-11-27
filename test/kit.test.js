// Behaviour tests. Every run uses a scratch home under the system temp folder and an empty environment, so the real
// harness homes are never read or written.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { adapters } from '../src/adapters/index.js';
import { executePlan } from '../src/apply.js';
import { prepare, run } from '../src/cli.js';
import { hashFile, walk } from '../src/files.js';
import { quoted } from '../src/format.js';
import {
  agentFileState, realPath, removeLink, skillState, stagingDirFor, STAGING_DIR_NAME, STAGING_LOCK_NAME,
} from '../src/ownership.js';
import { resolvePaths } from '../src/paths.js';
import { isEphemeralSource } from '../src/plan.js';
import { parseRole } from '../src/roles.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROLES = ['architect', 'implementer', 'researcher', 'reviewer', 'runner'];
const HOMES = ['.claude', '.codex', '.copilot'];
// The tests in this file predate the Antigravity and Hermes adapters (test/adapters.test.js); they act on the original three.
const ORIGINAL_HARNESSES = 'claude,codex,copilot';
// Uninstall selects every harness, because the skills folders also serve the newer ones and are kept for an unselected reader.
const ALL_HARNESSES = 'claude,codex,copilot,antigravity,hermes';

/** Removes a scratch folder: every link inside it first (never followed), then the rest. */
function removeScratch(root) {
  if (!fs.existsSync(root)) return;
  for (const entry of walk(root).reverse()) if (entry.type === 'link') removeLink(path.join(root, entry.path));
  fs.rmSync(root, { recursive: true, force: true });
}

/** A scratch root and home. By default the three harness homes exist, so every harness counts as installed. */
function sandbox(t, { homes = HOMES } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'routing-kit-test-'));
  t.after(() => removeScratch(root));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  for (const dir of homes) fs.mkdirSync(path.join(home, dir));
  return { root, home };
}

/**
 * Runs the CLI in-process against the scratch home; returns the exit code, output and parsed --json actions.
 * Skills are copied unless the test names --skills, so only tests about linking create links.
 */
function cli(home, rawArgs, env = {}) {
  // The sentinel '--no-default-harness' leaves the harness selection to the CLI's own default (installed ones).
  const args = rawArgs.filter((arg) => arg !== '--no-default-harness');
  let out = '';
  let err = '';
  const skills = args.some((arg) => arg === '--skills' || arg.startsWith('--skills=')) ? [] : ['--skills', 'copy'];
  const harness = rawArgs.includes('--no-default-harness') || args.includes('--harness') ? [] : ['--harness', args.includes('uninstall') ? ALL_HARNESSES : ORIGINAL_HARNESSES];
  const code = run([...args, ...skills, ...harness, '--home', home, '--json'], {
    env, osHome: home, cwd: home, stdout: (text) => { out += text; }, stderr: (text) => { err += text; },
  });
  const actions = code === 0 || out ? JSON.parse(out || '{"actions":[]}').actions : [];
  for (const action of actions) assert.ok(action.path.startsWith(path.dirname(home)), `path outside the sandbox: ${action.path}`);
  return { code, out, err, actions, ops: (op) => actions.filter((action) => action.op === op) };
}

/** Plans in-process without executing, so a test can change the disk between planning and execution. */
function planOnly(home, command, options = {}) {
  return prepare({ command, options: { home, skills: 'copy', harness: [command === 'uninstall' ? ALL_HARNESSES : ORIGINAL_HARNESSES], ...options }, env: {}, cwd: home, osHome: home });
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function read(...parts) {
  return fs.readFileSync(path.join(...parts), 'utf8');
}

/** A private source folder with a subset of the built-in roles and one skill. */
function makeSource(root, roles) {
  const source = path.join(root, 'source');
  for (const role of roles) write(path.join(source, 'roles', `${role}.md`), read(REPO, 'roles', `${role}.md`));
  write(path.join(source, 'skills', 'sample-skill', 'SKILL.md'), '---\nname: sample-skill\ndescription: Sample.\n---\nBody.\n');
  write(path.join(source, 'skills', 'sample-skill', 'references', 'notes.md'), 'Notes.\n');
  return source;
}

function allFiles(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort() : [];
}

/** Creates a directory link of the given type ('junction' always works; 'dir' may need rights on Windows). */
function linkDir(t, target, link, type) {
  fs.mkdirSync(path.dirname(link), { recursive: true });
  try {
    fs.symlinkSync(target, link, type);
    return true;
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip(`symbolic links need Developer Mode or elevation here (${error.code}); the junction variant covers the rule`);
    return false;
  }
}

test('plan lists files for all three harnesses and creates nothing', (t) => {
  const { home } = sandbox(t);
  const result = cli(home, ['plan']);
  assert.equal(result.code, 0);
  for (const harness of ['claude', 'codex', 'copilot']) {
    const writes = result.ops('write').filter((action) => action.harnesses.includes(harness));
    assert.deepEqual(writes.map((action) => action.name), ROLES, harness);
  }
  assert.ok(result.actions.some((action) => action.kind === 'skill'));
  assert.deepEqual(allFiles(home), HOMES);
});

test('apply writes tier-mapped models and efforts for Claude Code and Codex, and no model for Copilot', (t) => {
  const { home } = sandbox(t);
  assert.equal(cli(home, ['apply']).code, 0);

  const runner = read(home, '.claude', 'agents', 'runner.md');
  assert.match(runner, /^---\nname: "runner"\ndescription: ".+"\nmodel: haiku\neffort: low\ntools: Bash, Read, Grep, Glob, WebFetch\n---\n\n<!-- GENERATED by agent-routing-kit from roles\/runner\.md - edit the source, not this file -->\n\nYou run exactly/);
  const reviewer = read(home, '.claude', 'agents', 'reviewer.md');
  assert.match(reviewer, /\nmodel: inherit\neffort: high\ndisallowedTools: Write, Edit, NotebookEdit\n---\n/);
  assert.match(read(home, '.claude', 'agents', 'architect.md'), /\nmodel: fable\neffort: high\n---\n/);

  const codexRunner = read(home, '.codex', 'agents', 'runner.toml');
  assert.match(codexRunner, /^# GENERATED by agent-routing-kit from roles\/runner\.md - edit the source, not this file\nname = "runner"\ndescription = ".+"\nmodel = "gpt-6-luna"\nmodel_reasoning_effort = "low"\ndeveloper_instructions = '''\nYou run exactly[\s\S]+\n'''\n$/);
  // Codex's session tier falls back to the top tier.
  assert.match(read(home, '.codex', 'agents', 'reviewer.toml'), /\nmodel = "gpt-6\.2-astra"\nmodel_reasoning_effort = "high"\n/);
  assert.match(read(home, '.codex', 'agents', 'implementer.toml'), /\nmodel = "gpt-6\.2-sol"\nmodel_reasoning_effort = "medium"\n/);

  for (const role of ROLES) {
    const copilot = read(home, '.copilot', 'agents', `${role}.agent.md`);
    assert.doesNotMatch(copilot, /^model:/m, role);
    assert.doesNotMatch(copilot, /^effort:/m, role);
    assert.match(copilot, new RegExp(`^---\\nname: "${role}"\\ndescription: ".+"\\n---\\n\\n<!-- GENERATED by agent-routing-kit from roles/${role}\\.md `));
  }
  assert.doesNotMatch(read(home, '.claude', 'agents', 'runner.md'), /\r/);
});

test('a second apply changes nothing', (t) => {
  const { home } = sandbox(t);
  cli(home, ['apply']);
  const again = cli(home, ['apply']);
  assert.equal(again.code, 0);
  assert.equal(again.actions.filter((action) => action.op !== 'ok').length, 0);
  assert.ok(again.ops('ok').length >= 15);
});

test('a hand-written agent file is never overwritten', (t) => {
  const { home } = sandbox(t);
  const mine = '---\nname: runner\ndescription: My own runner.\n---\n\nMy instructions.\n';
  for (const file of ['.claude/agents/runner.md', '.copilot/agents/runner.agent.md']) write(path.join(home, file), mine);
  write(path.join(home, '.codex', 'agents', 'runner.toml'), 'name = "runner"\n');

  const result = cli(home, ['apply']);
  assert.equal(result.code, 0);
  assert.deepEqual(result.ops('skip').map((action) => action.name), ['runner', 'runner', 'runner']);
  assert.equal(read(home, '.claude', 'agents', 'runner.md'), mine);
  assert.equal(read(home, '.copilot', 'agents', 'runner.agent.md'), mine);
  assert.equal(read(home, '.codex', 'agents', 'runner.toml'), 'name = "runner"\n');
  assert.ok(fs.existsSync(path.join(home, '.claude', 'agents', 'reviewer.md')), 'other roles are still generated');
});

test('a hand-written file that only quotes the marker is not treated as generated', (t) => {
  const { home } = sandbox(t);
  const marker = '<!-- GENERATED by agent-routing-kit from roles/runner.md - edit the source, not this file -->';
  const mine = `---\nname: runner\n---\n\nMy notes.\n\n${marker}\n`;
  write(path.join(home, '.claude', 'agents', 'runner.md'), mine);
  write(path.join(home, '.codex', 'agents', 'runner.toml'), `name = "runner"\n# ${marker.slice(5, -4)}\n`);
  cli(home, ['apply']);
  assert.equal(read(home, '.claude', 'agents', 'runner.md'), mine);
  assert.match(read(home, '.codex', 'agents', 'runner.toml'), /^name = "runner"\n/);
});

test('a copy of a generated file saved under another name is left alone, by apply and by uninstall', (t) => {
  const { home } = sandbox(t);
  cli(home, ['apply']);
  const copies = [
    ['.claude/agents/runner.md', '.claude/agents/my-runner.md'],
    ['.codex/agents/runner.toml', '.codex/agents/my-runner.toml'],
    ['.copilot/agents/runner.agent.md', '.copilot/agents/my-runner.agent.md'],
  ];
  for (const [from, to] of copies) fs.copyFileSync(path.join(home, from), path.join(home, to));
  cli(home, ['apply']);
  assert.equal(cli(home, ['uninstall', '--apply']).code, 0);
  for (const [from, to] of copies) {
    assert.ok(fs.existsSync(path.join(home, to)), to);
    assert.ok(!fs.existsSync(path.join(home, from)), from);
  }
});

for (const type of ['junction', 'file']) {
  test(`an agent file that is a link (${type}) is foreign: never written through or removed`, (t) => {
    const { root, home } = sandbox(t);
    cli(home, ['apply']);
    const agent = path.join(home, '.claude', 'agents', 'runner.md');
    const outside = path.join(root, type === 'file' ? 'runner.md' : 'runner-folder');
    if (type === 'file') {
      // Generated text for this very role, but stale: followed through the link it would be taken as ours and rewritten.
      write(outside, read(agent).replace('model: haiku', 'model: opus'));
    } else {
      write(path.join(outside, 'notes.md'), 'Mine.\n');
    }
    const before = type === 'file' ? read(outside) : read(outside, 'notes.md');
    fs.rmSync(agent);
    try {
      fs.symlinkSync(outside, agent, type);
    } catch (error) {
      if (error.code !== 'EPERM') throw error;
      t.skip(`file symbolic links need Developer Mode or elevation here (${error.code}); the junction variant covers the rule`);
      return;
    }

    const applied = cli(home, ['apply']);
    assert.equal(applied.code, 0);
    assert.deepEqual(applied.ops('skip').map((action) => action.path), [agent]);
    assert.equal(cli(home, ['uninstall', '--apply']).code, 0);
    assert.ok(fs.lstatSync(agent).isSymbolicLink(), 'the link is still there');
    assert.equal(type === 'file' ? read(outside) : read(outside, 'notes.md'), before);
    removeLink(agent);
  });
}

test('a generated file whose role no longer exists is removed; other files stay', (t) => {
  const { root, home } = sandbox(t);
  cli(home, ['apply']);
  write(path.join(home, '.claude', 'agents', 'notes.md'), 'Hand-written.\n');
  const source = makeSource(root, ['runner']);

  const result = cli(home, ['apply', '--source', source, '--skills', 'copy']);
  assert.equal(result.code, 0);
  const removed = result.ops('remove').filter((action) => action.kind === 'agent');
  assert.equal(removed.length, 12);
  assert.deepEqual(fs.readdirSync(path.join(home, '.claude', 'agents')).sort(), ['notes.md', 'runner.md']);
  assert.deepEqual(fs.readdirSync(path.join(home, '.codex', 'agents')), ['runner.toml']);
  assert.deepEqual(fs.readdirSync(path.join(home, '.copilot', 'agents')), ['runner.agent.md']);
});

test('a generated file is recognised and rewritten after its line endings or content changed', (t) => {
  const { home } = sandbox(t);
  cli(home, ['apply']);
  const file = path.join(home, '.claude', 'agents', 'runner.md');
  const original = read(file);
  fs.writeFileSync(file, original.replace(/\n/g, '\r\n').replace('model: haiku', 'model: opus'));
  assert.deepEqual(cli(home, ['apply']).ops('write').map((action) => action.path), [file]);
  assert.equal(read(file), original);
});

test('a generated file that differs only in line endings is up to date', (t) => {
  const { home } = sandbox(t);
  cli(home, ['apply']);
  const file = path.join(home, '.codex', 'agents', 'runner.toml');
  const crlf = read(file).replace(/\n/g, '\r\n');
  fs.writeFileSync(file, crlf);
  const again = cli(home, ['apply']);
  assert.deepEqual(again.ops('write'), []);
  assert.equal(again.actions.find((action) => action.path === file).op, 'ok');
  assert.equal(read(file), crlf);
});

test('uninstall is plan-only until --apply, then removes only generated files', (t) => {
  const { home } = sandbox(t);
  cli(home, ['apply']);
  const mine = path.join(home, '.claude', 'agents', 'mine.md');
  write(mine, '---\nname: mine\n---\nHand-written.\n');
  const before = allFiles(home).length;

  const planned = cli(home, ['uninstall']);
  assert.equal(planned.ops('remove').length, 17);
  assert.equal(allFiles(home).length, before);

  assert.equal(cli(home, ['uninstall', '--apply']).code, 0);
  assert.deepEqual(fs.readdirSync(path.join(home, '.claude', 'agents')), ['mine.md']);
  assert.deepEqual(fs.readdirSync(path.join(home, '.codex', 'agents')), []);
  assert.deepEqual(fs.readdirSync(path.join(home, '.claude', 'skills')), []);
  assert.ok(fs.existsSync(path.join(REPO, 'skills', 'routing-kit-placeholder', 'SKILL.md')), 'the skill source is untouched');
});

test('uninstall does not read the roles, so a broken role source cannot block it', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  cli(home, ['apply', '--source', source]);
  write(path.join(source, 'roles', 'broken.md'), 'No front matter.\n');
  assert.equal(cli(home, ['apply', '--source', source]).code, 1, 'apply still validates the roles');
  const result = cli(home, ['uninstall', '--apply', '--source', source]);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(fs.readdirSync(path.join(home, '.claude', 'agents')), []);
});

test('the executor re-checks ownership immediately before each change', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const mine = '---\nname: runner\n---\nHand-written.\n';

  // An agent file planned for rewriting is replaced by a hand-written one before the plan runs.
  cli(home, ['apply', '--source', source]);
  const claudeRunner = path.join(home, '.claude', 'agents', 'runner.md');
  fs.writeFileSync(claudeRunner, read(claudeRunner).replace('model: haiku', 'model: opus'));
  let run1 = planOnly(home, 'apply', { source });
  fs.writeFileSync(claudeRunner, mine);
  let results = executePlan(run1.actions, run1.ctx);
  assert.match(results.find((result) => result.action.path === claudeRunner).error, /no longer this kit's/);
  assert.equal(read(claudeRunner), mine);

  // An agent file planned for removal is replaced by a hand-written one.
  const codexRunner = path.join(home, '.codex', 'agents', 'runner.toml');
  run1 = planOnly(home, 'uninstall', { source });
  fs.writeFileSync(codexRunner, 'name = "runner"\n');
  results = executePlan(run1.actions, run1.ctx);
  assert.match(results.find((result) => result.action.path === codexRunner).error, /no longer this kit's/);
  assert.equal(read(codexRunner), 'name = "runner"\n');

  // The kit's link, planned for conversion to a copy and for removal, is replaced by a real folder.
  const linked = path.join(home, '.claude', 'skills', 'sample-skill');
  for (const command of ['apply', 'uninstall']) {
    assert.equal(cli(home, ['apply', '--source', source, '--skills', 'link']).code, 0);
    assert.ok(fs.lstatSync(linked).isSymbolicLink());
    run1 = planOnly(home, command, { source, skills: 'copy' });
    assert.ok(run1.actions.some((action) => action.path === linked && ['copy', 'remove'].includes(action.op)), command);
    removeLink(linked);
    write(path.join(linked, 'SKILL.md'), 'Mine.\n');
    results = executePlan(run1.actions, run1.ctx);
    assert.match(results.find((result) => result.action.path === linked).error, /no longer this kit's/, command);
    assert.equal(read(linked, 'SKILL.md'), 'Mine.\n', command);
    assert.deepEqual(fs.readdirSync(linked), ['SKILL.md'], command);
    fs.rmSync(linked, { recursive: true });
  }

  // The kit's copy, planned for removal, is edited before the plan runs.
  cli(home, ['apply', '--source', source, '--skills', 'copy']);
  run1 = planOnly(home, 'uninstall', { source });
  write(path.join(linked, 'SKILL.md'), 'My edit.\n');
  results = executePlan(run1.actions, run1.ctx);
  assert.match(results.find((result) => result.action.path === linked).error, /modified since it was planned/);
  assert.equal(read(linked, 'SKILL.md'), 'My edit.\n');
  cli(home, ['uninstall', '--apply', '--source', source, '--force']);
});

test('overrides: built-in defaults < override file < --set', (t) => {
  const { root, home } = sandbox(t);
  const config = path.join(root, 'config.json');
  write(config, JSON.stringify({
    harnesses: { claude: { models: { top: 'opus' }, efforts: { high: 'xhigh' } }, copilot: { models: { mid: 'Example Model 1 (preview)' } } },
    roles: { researcher: { tier: 'light' } },
  }));
  assert.equal(cli(home, ['apply', '--config', config, '--set', 'harnesses.codex.models.light=example-mini']).code, 0);
  assert.match(read(home, '.claude', 'agents', 'architect.md'), /\nmodel: opus\neffort: xhigh\n/);
  assert.match(read(home, '.claude', 'agents', 'researcher.md'), /\nmodel: haiku\neffort: medium\n/);
  assert.match(read(home, '.copilot', 'agents', 'implementer.agent.md'), /\nmodel: "Example Model 1 \(preview\)"\n---\n/);
  assert.doesNotMatch(read(home, '.copilot', 'agents', 'architect.agent.md'), /^model:/m);
  assert.match(read(home, '.codex', 'agents', 'runner.toml'), /\nmodel = "example-mini"\n/);
  // The session tier of Codex follows the top tier it refers to.
  cli(home, ['apply', '--config', config, '--set', 'harnesses.claude.models.top=sonnet', '--set', 'harnesses.codex.models.top=example-top']);
  assert.match(read(home, '.claude', 'agents', 'architect.md'), /\nmodel: sonnet\n/);
  assert.match(read(home, '.codex', 'agents', 'reviewer.toml'), /\nmodel = "example-top"\n/);
});

test('the default override file is read from the scratch home, and a role can be left to the harness', (t) => {
  const { home } = sandbox(t);
  const dir = process.platform === 'win32' ? path.join(home, 'AppData', 'Roaming') : path.join(home, '.config');
  write(path.join(dir, 'agent-routing-kit', 'config.json'), JSON.stringify({ roles: { runner: { tier: 'harness-chosen' } } }));
  cli(home, ['apply']);
  assert.doesNotMatch(read(home, '.claude', 'agents', 'runner.md'), /^model:/m);
  assert.doesNotMatch(read(home, '.codex', 'agents', 'runner.toml'), /^model = /m);
  assert.match(read(home, '.codex', 'agents', 'runner.toml'), /^model_reasoning_effort = "low"$/m);
});

test('invalid input stops the run before anything is written', (t) => {
  const { root, home } = sandbox(t);
  const config = path.join(root, 'config.json');
  write(config, JSON.stringify({ harnesses: { claude: { modells: {} } } }));
  const bad = [
    [['apply', '--config', config], 1, /unknown key "modells"/],
    [['apply', '--config', path.join(root, 'missing.json')], 1, /override file not found/],
    [['apply', '--set', 'harnesses.codex.models.top=@session'], 1, /loop/],
    [['apply', '--set', 'roles.runner.tier=fastest'], 1, /not one of/],
    [['apply', '--harness', 'other'], 2, /unknown harness/],
    [['apply', '--scope', 'project', '--skills', 'link'], 2, /does not travel/],
    [['plan', '--apply'], 2, /never changes anything/],
    [['install'], 2, /expected one command/],
  ];
  for (const [args, code, message] of bad) {
    const result = cli(home, args);
    assert.equal(result.code, code, args.join(' '));
    assert.match(result.err, message);
  }
  assert.deepEqual(allFiles(home), HOMES);
});

test('an empty location is an error, never a fallback to the real home', (t) => {
  const { home } = sandbox(t);
  const direct = (args, env = {}) => {
    let err = '';
    const code = run(args, { env, osHome: home, cwd: home, stdout: () => {}, stderr: (text) => { err += text; } });
    return { code, err };
  };
  for (const args of [['plan', '--home', ''], ['plan', '--home='], ['plan', '--home', '  ']]) {
    const result = direct(args);
    assert.equal(result.code, 2, JSON.stringify(args));
    assert.match(result.err, /--home is empty/);
  }
  for (const flag of ['--claude-home', '--codex-home', '--copilot-home', '--agents-skills-dir', '--project', '--source', '--config']) {
    const result = cli(home, ['plan', `${flag}=`]);
    assert.equal(result.code, 2, flag);
    assert.match(result.err, new RegExp(`${flag} is empty`));
  }
  for (const name of ['AGENT_ROUTING_KIT_HOME', 'AGENT_ROUTING_KIT_CONFIG', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'COPILOT_HOME']) {
    const result = direct(['plan'], { [name]: ' ' });
    assert.equal(result.code, 2, name);
    assert.match(result.err, new RegExp(`${name} is empty`));
  }
  assert.deepEqual(allFiles(home), HOMES);
});

test('role sources: restricted front matter, strict keys', () => {
  const role = (head) => `---\n${head}\n---\nBody.\n`;
  const good = 'name: sample\ndescription: A: b, "c"\ntier: mid\neffort: low\nclaude-tools: Read, Grep';
  const parsed = parseRole(role(good).replace(/\n/g, '\r\n'), 'sample.md', adapters);
  assert.deepEqual(parsed, { name: 'sample', description: 'A: b, "c"', tier: 'mid', effort: 'low', harness: { claude: { tools: 'Read, Grep' } }, body: 'Body.' });
  assert.throws(() => parseRole(role(good + '\ncopilot-tools: read'), 'sample.md', adapters), /unknown front matter key "copilot-tools"/);
  assert.throws(() => parseRole(role(good), 'other.md', adapters), /must equal the file name/);
  assert.throws(() => parseRole(role(good.replace('mid', 'huge')), 'sample.md', adapters), /tier "huge"/);
  assert.throws(() => parseRole(role(good + '\ntier: top'), 'sample.md', adapters), /duplicate/);
  assert.throws(() => parseRole(role(good.replace('effort: low', '- effort')), 'sample.md', adapters), /not "key: value"/);
  assert.throws(() => parseRole('Body only.\n', 'sample.md', adapters), /no front matter/);
});

test('Codex instructions that contain the literal-string delimiter are written as an escaped basic string', () => {
  const codex = adapters.find((adapter) => adapter.id === 'codex');
  const role = { name: 'sample', description: 'Say "hi" \\ bye', harness: {}, body: "Use ''' and \"\"\" and a \\ here." };
  const text = codex.render({ role, model: null, effort: null });
  assert.match(text, /\ndescription = "Say \\"hi\\" \\\\ bye"\n/);
  assert.ok(text.endsWith('developer_instructions = """\nUse \'\'\' and \\"\\"\\" and a \\\\ here.\n"""\n'));
  assert.doesNotMatch(text, /^model/m);
});

test('quoted values escape C1 controls and the Unicode line and paragraph separators', () => {
  const value = `a${String.fromCharCode(0x80)}b${String.fromCharCode(0x85)}c${String.fromCharCode(0x9f)}d${String.fromCharCode(0x2028)}e${String.fromCharCode(0x2029)}f\u00a0g`;
  assert.equal(quoted(value), '"a\\u0080b\\u0085c\\u009Fd\\u2028e\\u2029f\u00a0g"');
  assert.doesNotMatch(quoted(value), /[\u0080-\u009f\u2028\u2029]/);
  const marks = `x${String.fromCharCode(0xfeff)}y${String.fromCharCode(0xfffe)}z${String.fromCharCode(0xffff)}`;
  assert.equal(quoted(marks), '"x\\uFEFFy\\uFFFEz\\uFFFF"');
});

test('skills are linked, recognised, and removed without touching the source', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const sourceFiles = () => walk(path.join(source, 'skills')).map((entry) => entry.path);
  const foreign = path.join(home, '.agents', 'skills', 'sample-skill');
  write(path.join(foreign, 'SKILL.md'), 'Mine.\n');

  const first = cli(home, ['apply', '--source', source, '--skills', 'link']);
  assert.equal(first.code, 0);
  const linked = path.join(home, '.claude', 'skills', 'sample-skill');
  assert.ok(fs.lstatSync(linked).isSymbolicLink());
  assert.equal(read(linked, 'SKILL.md'), read(source, 'skills', 'sample-skill', 'SKILL.md'));
  assert.deepEqual(first.ops('skip').map((action) => action.path), [foreign]);
  assert.equal(read(foreign, 'SKILL.md'), 'Mine.\n');
  assert.deepEqual(cli(home, ['apply', '--source', source, '--skills', 'link']).ops('link'), []);

  // A skill that left the source: its link is removed, the link only.
  fs.renameSync(path.join(source, 'skills', 'sample-skill'), path.join(source, 'skills', 'renamed-skill'));
  const before = sourceFiles();
  const second = cli(home, ['apply', '--source', source, '--skills', 'link']);
  assert.deepEqual(second.ops('remove').map((action) => action.path), [linked]);
  assert.ok(fs.lstatSync(path.join(home, '.claude', 'skills', 'renamed-skill')).isSymbolicLink());
  assert.deepEqual(sourceFiles(), before, 'removing the link left the folder it pointed to intact');

  assert.equal(cli(home, ['uninstall', '--apply', '--source', source]).code, 0);
  assert.deepEqual(fs.readdirSync(path.join(home, '.claude', 'skills')), []);
  assert.equal(read(foreign, 'SKILL.md'), 'Mine.\n');
  assert.deepEqual(sourceFiles(), before, 'the source survives');
});

for (const type of ['junction', 'dir']) {
  test(`a link (${type}) named after a kit skill but pointing elsewhere is left alone by apply and uninstall`, (t) => {
    const { root, home } = sandbox(t);
    const source = makeSource(root, ['runner']);
    const elsewhere = path.join(root, 'elsewhere', 'sample-skill');
    write(path.join(elsewhere, 'SKILL.md'), 'Mine.\n');
    const link = path.join(home, '.claude', 'skills', 'sample-skill');
    if (!linkDir(t, elsewhere, link, type)) return;

    for (const mode of ['link', 'copy']) {
      const result = cli(home, ['apply', '--source', source, '--skills', mode]);
      assert.equal(result.code, 0, mode);
      assert.match(result.actions.find((action) => action.path === link).detail, /not this kit's link or copy; left alone/, mode);
    }
    assert.equal(cli(home, ['uninstall', '--apply', '--source', source, '--force']).code, 0);
    assert.ok(fs.lstatSync(link).isSymbolicLink(), 'the link is still there');
    assert.equal(read(link, 'SKILL.md'), 'Mine.\n');
    assert.deepEqual(fs.readdirSync(path.join(home, '.agents', 'skills')), []);
    removeLink(link);
  });
}

test('skills can be copied; copies are updated, converted and removed only when they are ours', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const copied = path.join(home, '.agents', 'skills', 'sample-skill');
  cli(home, ['apply', '--source', source, '--skills', 'copy']);
  assert.ok(fs.lstatSync(copied).isDirectory());
  assert.equal(read(copied, 'references', 'notes.md'), 'Notes.\n');
  const marker = JSON.parse(read(copied, '.agent-routing-kit.json'));
  assert.equal(marker.skill, 'sample-skill');
  assert.deepEqual(Object.keys(marker.files).sort(), ['SKILL.md', 'references/notes.md']);
  assert.match(marker.files['SKILL.md'], /^[0-9a-f]{64}$/);
  assert.deepEqual(cli(home, ['apply', '--source', source, '--skills', 'copy']).ops('copy'), []);

  write(path.join(source, 'skills', 'sample-skill', 'SKILL.md'), '---\nname: sample-skill\ndescription: Changed.\n---\nBody.\n');
  fs.rmSync(path.join(source, 'skills', 'sample-skill', 'references'), { recursive: true });
  assert.equal(cli(home, ['apply', '--source', source, '--skills', 'copy']).ops('copy').length, 2);
  assert.match(read(copied, 'SKILL.md'), /Changed/);
  assert.ok(!fs.existsSync(path.join(copied, 'references')));
  assert.deepEqual(fs.readdirSync(path.dirname(copied)), ['sample-skill'], 'no temporary folder is left behind');

  // A folder copied by hand under another name carries the wrong skill name in its marker: not ours.
  fs.cpSync(copied, path.join(home, '.agents', 'skills', 'my-copy'), { recursive: true });
  cli(home, ['apply', '--source', source, '--skills', 'link']);
  assert.ok(fs.lstatSync(copied).isSymbolicLink(), 'our copy is converted to a link');

  // The shared folder is kept while a harness that uses it is not being uninstalled.
  const partial = cli(home, ['uninstall', '--apply', '--source', source, '--harness', 'codex']);
  assert.ok(fs.existsSync(copied));
  assert.match(partial.ops('skip')[0].detail, /also serves copilot, antigravity, hermes, which are not selected$/);
  cli(home, ['uninstall', '--apply', '--source', source]);
  assert.deepEqual(fs.readdirSync(path.join(home, '.agents', 'skills')), ['my-copy']);
});

test('a copy whose marker names another tool is not the kit\'s', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  cli(home, ['apply', '--source', source]);
  const copy = path.join(home, '.claude', 'skills', 'sample-skill');
  const markerFile = path.join(copy, '.agent-routing-kit.json');
  fs.writeFileSync(markerFile, JSON.stringify({ ...JSON.parse(read(markerFile)), generatedBy: 'another-tool' }));
  assert.match(cli(home, ['apply', '--source', source]).actions.find((action) => action.path === copy).detail, /not this kit's/);
  assert.equal(cli(home, ['uninstall', '--apply', '--source', source, '--force']).code, 0);
  assert.equal(read(copy, 'SKILL.md'), read(source, 'skills', 'sample-skill', 'SKILL.md'));
});

test('a copied skill changed since it was installed is left alone unless --force', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const copy = path.join(home, '.claude', 'skills', 'sample-skill');
  const elsewhere = path.join(root, 'elsewhere');
  write(path.join(elsewhere, 'keep.md'), 'Keep.\n');
  const markerFile = path.join(copy, '.agent-routing-kit.json');
  const edits = {
    changed: () => write(path.join(copy, 'SKILL.md'), 'My edit.\n'),
    added: () => write(path.join(copy, 'mine.md'), 'Mine.\n'),
    missing: () => fs.rmSync(path.join(copy, 'references', 'notes.md')),
    'a link inside': () => fs.symlinkSync(elsewhere, path.join(copy, 'link'), 'junction'),
    'a marker without a manifest': () => fs.writeFileSync(markerFile, JSON.stringify({ generatedBy: 'agent-routing-kit', skill: 'sample-skill' })),
  };
  // A foreign folder under a kit skill's name: --force never touches it.
  const foreign = path.join(home, '.agents', 'skills', 'sample-skill');
  write(path.join(foreign, 'SKILL.md'), 'Not the kit\'s.\n');

  for (const [kind, edit] of Object.entries(edits)) {
    assert.equal(cli(home, ['apply', '--source', source]).code, 0, kind);
    edit();
    const snapshot = walk(copy).map((entry) => entry.path);
    for (const args of [['plan'], ['apply'], ['apply', '--skills', 'link'], ['uninstall', '--apply']]) {
      const result = cli(home, [...args, '--source', source]);
      assert.equal(result.code, 0, `${kind}: ${args.join(' ')}`);
      const action = result.actions.find((candidate) => candidate.path === copy);
      assert.equal(action.op, 'skip', `${kind}: ${args.join(' ')}`);
      assert.match(action.detail, /modified since installed; left alone/, `${kind}: ${args.join(' ')}`);
      assert.deepEqual(walk(copy).map((entry) => entry.path), snapshot, `${kind}: ${args.join(' ')}`);
    }
    const forced = cli(home, ['uninstall', '--apply', '--source', source, '--force']);
    assert.equal(forced.code, 0, kind);
    assert.ok(!fs.existsSync(copy), `${kind}: --force removes the kit's modified copy`);
    assert.equal(read(foreign, 'SKILL.md'), 'Not the kit\'s.\n', `${kind}: --force leaves foreign folders alone`);
  }
  assert.deepEqual(fs.readdirSync(elsewhere), ['keep.md'], 'removing a copy never followed the link inside it');
  assert.equal(read(elsewhere, 'keep.md'), 'Keep.\n');

  // apply --force replaces a modified copy with the source.
  cli(home, ['apply', '--source', source]);
  write(path.join(copy, 'SKILL.md'), 'My edit.\n');
  assert.equal(cli(home, ['apply', '--source', source, '--force']).code, 0);
  assert.equal(read(copy, 'SKILL.md'), read(source, 'skills', 'sample-skill', 'SKILL.md'));
});

test('an interrupted copy leaves the installed skill as it was and no temporary folder', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const copy = path.join(home, '.claude', 'skills', 'sample-skill');
  cli(home, ['apply', '--source', source]);
  const installed = read(copy, 'SKILL.md');
  write(path.join(source, 'skills', 'sample-skill', 'SKILL.md'), 'Changed.\n');

  const planned = planOnly(home, 'apply', { source });
  // After planning, a link appears at the end of the source skill: the copy fails after its first files.
  const link = path.join(source, 'skills', 'sample-skill', 'z-link');
  fs.symlinkSync(path.join(root, 'source', 'roles'), link, 'junction');
  const results = executePlan(planned.actions, planned.ctx).filter((result) => result.action.kind === 'skill');
  assert.equal(results.length, 2);
  for (const result of results) assert.match(result.error, /links are not followed/);
  assert.equal(read(copy, 'SKILL.md'), installed);
  assert.deepEqual(fs.readdirSync(path.dirname(copy)), ['sample-skill']);
  assert.deepEqual(fs.readdirSync(path.join(home, '.agents', 'skills')), ['sample-skill']);
  removeLink(link);
});

test('a link inside a source skill is refused, not followed', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  fs.symlinkSync(path.join(source, 'roles'), path.join(source, 'skills', 'sample-skill', 'linked'), 'junction');
  const result = cli(home, ['plan', '--source', source]);
  assert.equal(result.code, 1);
  assert.match(result.err, /a skill source may hold only regular files and folders; links are not followed/);
  removeLink(path.join(source, 'skills', 'sample-skill', 'linked'));
});

test('a skills folder reached through a link is recognised as shared', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const claudeSkills = path.join(home, '.claude', 'skills');
  fs.mkdirSync(claudeSkills);
  const shared = path.join(home, '.agents', 'skills');
  fs.mkdirSync(path.dirname(shared));
  fs.symlinkSync(claudeSkills, shared, 'junction');

  const applied = cli(home, ['apply', '--source', source]);
  const skills = applied.actions.filter((action) => action.kind === 'skill');
  assert.equal(skills.length, 1, 'one installation for the one real folder');
  assert.deepEqual(skills[0].harnesses, ['claude', 'codex', 'copilot']);

  const partial = cli(home, ['uninstall', '--apply', '--source', source, '--harness', 'claude']);
  assert.match(partial.ops('skip')[0].detail, /also serves codex, copilot, antigravity, hermes, which are not selected$/);
  assert.ok(fs.existsSync(path.join(claudeSkills, 'sample-skill')));
  cli(home, ['uninstall', '--apply', '--source', source]);
  assert.deepEqual(fs.readdirSync(claudeSkills), []);
  removeLink(shared);
});

test('project scope writes into the repository, copies skills, and leaves the home alone', (t) => {
  const { root, home } = sandbox(t);
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  const result = cli(home, ['apply', '--scope', 'project', '--project', project, '--skills', 'auto']);
  assert.equal(result.code, 0);
  assert.match(read(project, '.claude', 'agents', 'runner.md'), /\nmodel: haiku\n/);
  assert.match(read(project, '.codex', 'agents', 'runner.toml'), /\nmodel = "gpt-6-luna"\n/);
  assert.doesNotMatch(read(project, '.github', 'agents', 'runner.agent.md'), /^model:/m);
  for (const dir of ['.claude/skills', '.agents/skills']) {
    assert.ok(fs.lstatSync(path.join(project, dir, 'routing-kit-placeholder')).isDirectory(), dir);
    assert.ok(fs.existsSync(path.join(project, dir, 'routing-kit-placeholder', 'SKILL.md')));
  }
  assert.deepEqual(allFiles(home), HOMES);

  // Copilot also reads .claude/skills in a repository: uninstalling Claude Code alone keeps the skills there.
  const partial = cli(home, ['uninstall', '--apply', '--scope', 'project', '--project', project, '--harness', 'claude']);
  assert.match(partial.ops('skip').find((action) => action.kind === 'skill').detail, /also serves copilot, which is not selected$/);
  assert.ok(fs.existsSync(path.join(project, '.claude', 'skills', 'routing-kit-placeholder', 'SKILL.md')));
  assert.deepEqual(fs.readdirSync(path.join(project, '.claude', 'agents')), []);

  // Hermes is user scope only, so naming it at project scope would be a usage error.
  const all = cli(home, ['uninstall', '--apply', '--scope', 'project', '--project', project, '--harness', 'claude,codex,copilot,antigravity']);
  assert.equal(all.code, 0, all.err);
  assert.deepEqual(fs.readdirSync(path.join(project, '.github', 'agents')), []);
  assert.deepEqual(fs.readdirSync(path.join(project, '.claude', 'skills')), []);
});

test('at user scope a harness without a home folder is skipped unless named with --harness', (t) => {
  const { home } = sandbox(t, { homes: [] });
  const empty = cli(home, ['plan', '--no-default-harness']);
  assert.equal(empty.code, 0);
  assert.deepEqual(empty.actions.map((action) => [action.op, action.kind, action.name]),
    ['claude', 'codex', 'copilot', 'antigravity', 'hermes'].map((id) => ['skip', 'harness', id]));
  for (const action of empty.actions) assert.equal(action.detail, 'skipped: not installed (name it with --harness to install anyway)');
  assert.deepEqual(allFiles(home), []);

  fs.mkdirSync(path.join(home, '.codex'));
  const partial = cli(home, ['apply', '--no-default-harness']);
  assert.deepEqual(partial.ops('skip').map((action) => action.name), ['claude', 'copilot', 'antigravity', 'hermes']);
  assert.ok(fs.existsSync(path.join(home, '.codex', 'agents', 'runner.toml')));
  assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'routing-kit-placeholder')));
  assert.ok(!fs.existsSync(path.join(home, '.claude')) && !fs.existsSync(path.join(home, '.copilot')));
  // Copilot, Antigravity and Hermes also read the shared skills folder, but none is installed: a plain uninstall
  // removes the skills there instead of keeping them for harnesses that are absent.
  const plain = cli(home, ['uninstall', '--apply', '--no-default-harness']);
  assert.equal(plain.code, 0, plain.err);
  assert.deepEqual(plain.actions.filter((action) => action.kind === 'skill').map((action) => action.op), ['remove']);
  assert.deepEqual(fs.readdirSync(path.join(home, '.agents', 'skills')), []);

  const named = cli(home, ['apply', '--harness', 'copilot']);
  assert.deepEqual(named.ops('skip'), []);
  assert.ok(fs.existsSync(path.join(home, '.copilot', 'agents', 'runner.agent.md')));
  const elsewhere = path.join(path.dirname(home), 'claude-elsewhere');
  fs.mkdirSync(elsewhere);
  assert.ok(cli(home, ['plan', '--claude-home', elsewhere]).ops('write').some((action) => action.path.startsWith(elsewhere)));
  cli(home, ['uninstall', '--apply', '--harness', ALL_HARNESSES]);
  assert.deepEqual(fs.readdirSync(path.join(home, '.agents', 'skills')), []);
});

test('--home outranks the harness environment variables; without it they are honoured', () => {
  const env = { CODEX_HOME: path.resolve('/env/codex'), XDG_CONFIG_HOME: path.resolve('/env/config'), APPDATA: path.resolve('/env/appdata') };
  const base = { env, cwd: path.resolve('/work'), osHome: path.resolve('/real'), adapters };
  const scratch = resolvePaths({ ...base, platform: 'linux', options: { home: '/scratch', 'copilot-home': '/elsewhere' } });
  assert.equal(scratch.homes.codex, path.resolve('/scratch/.codex'));
  assert.equal(scratch.homes.copilot, path.resolve('/elsewhere'));
  assert.equal(scratch.agentsSkillsDir, path.resolve('/scratch/.agents/skills'));
  assert.equal(scratch.configPath, path.resolve('/scratch/.config/agent-routing-kit/config.json'));

  const real = resolvePaths({ ...base, platform: 'linux', options: {} });
  assert.equal(real.homes.codex, path.resolve('/env/codex'));
  assert.equal(real.homes.claude, path.resolve('/real/.claude'));
  assert.equal(real.configPath, path.join(path.resolve('/env/config'), 'agent-routing-kit', 'config.json'));
  assert.equal(resolvePaths({ ...base, platform: 'win32', options: {} }).configPath, path.join(path.resolve('/env/appdata'), 'agent-routing-kit', 'config.json'));
  assert.equal(resolvePaths({ ...base, platform: 'darwin', env: {}, options: {} }).configPath, path.resolve('/real/.config/agent-routing-kit/config.json'));
});

test('only a stable source is linked: node_modules, package caches and the temporary folder are copied', (t) => {
  const tmp = path.resolve('/scratch-tmp');
  assert.ok(isEphemeralSource('/home/user/.npm/_npx/0a1b2c/node_modules/agent-routing-kit', tmp));
  assert.ok(isEphemeralSource('C:\\Users\\user\\AppData\\Local\\pnpm-cache\\dlx-1234\\node_modules\\agent-routing-kit', tmp));
  assert.ok(isEphemeralSource('/home/user/project/node_modules/agent-routing-kit', tmp));
  assert.ok(isEphemeralSource(path.join(tmp, 'checkout'), tmp));
  assert.ok(!isEphemeralSource('/home/user/src/agent-routing-kit', tmp));
  assert.ok(!isEphemeralSource('/home/user/src/node_modules-notes/agent-routing-kit', tmp));

  const { root, home } = sandbox(t);
  const temporary = planOnly(home, 'plan', { source: makeSource(root, ['runner']), skills: 'auto' });
  assert.equal(temporary.ctx.skillsMode, 'copy');
  assert.match(temporary.ctx.copyReason, /temporary folder/);
  assert.ok(temporary.actions.some((action) => action.op === 'copy'));
  // The built-in source counts as stable only where this checkout is: under the temporary folder (or in
  // node_modules) it is rightly copied, so the assertion applies only when the checkout lives elsewhere.
  if (isEphemeralSource(REPO)) {
    t.diagnostic('this checkout is under the temporary folder or node_modules; the stable-source case is not checked');
    return;
  }
  const stable = planOnly(home, 'plan', { skills: 'auto' });
  assert.equal(stable.ctx.skillsMode, 'auto');
  assert.ok(stable.actions.some((action) => action.op === 'link'));
});

test('the built-in role and skill sources are valid', () => {
  const roles = fs.readdirSync(path.join(REPO, 'roles')).map((name) => parseRole(read(REPO, 'roles', name), name, adapters));
  assert.deepEqual(roles.map((role) => `${role.name}:${role.tier}:${role.effort}`), [
    'architect:top:high', 'implementer:mid:medium', 'researcher:mid:medium', 'reviewer:session:high', 'runner:light:low',
  ]);
});

/** Every file under a folder with its contents (links listed as such), to assert that an installation survived intact. */
function snapshot(dir) {
  return Object.fromEntries(walk(dir).filter((entry) => entry.type !== 'dir')
    .map((entry) => [entry.path, entry.type === 'file' ? fs.readFileSync(path.join(dir, entry.path), 'utf8') : entry.type]));
}

function fsError(code) {
  return Object.assign(new Error(`${code}: injected failure`), { code });
}

/** Installs the sample skill as a copy, then changes the source so the next apply replaces the copy. */
function installedCopy(t) {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  const copy = path.join(home, '.claude', 'skills', 'sample-skill');
  const original = snapshot(copy);
  assert.ok(original['.agent-routing-kit.json'], 'the copy carries its marker');
  write(path.join(source, 'skills', 'sample-skill', 'SKILL.md'), 'Changed.\n');
  const sourceSkills = path.join(source, 'skills');
  const staging = path.join(home, '.claude', STAGING_DIR_NAME);
  return { root, home, source, copy, original, sourceSkills, staging };
}

/** Each kind of change the executor makes to an installed copy: replace it, remove it, convert it to a link. */
const SWAPS = [['apply', 'copy'], ['uninstall', 'copy'], ['apply', 'link']];

function resultFor(results, file) {
  return results.find((result) => result.action.path === file);
}

test('a failed rename aside leaves the original copy, its marker and every file in place, still recognised', (t) => {
  const { home, source, copy, original, sourceSkills, staging } = installedCopy(t);
  const rename = fs.renameSync;
  for (const [command, skills] of SWAPS) {
    const planned = planOnly(home, command, { source, skills });
    assert.ok(planned.actions.some((action) => action.path === copy && ['copy', 'remove', 'link'].includes(action.op)), command);
    const mock = t.mock.method(fs, 'renameSync', (from, to) => {
      if (from === copy) throw fsError('EPERM');
      return rename.call(fs, from, to);
    });
    const results = executePlan(planned.actions, planned.ctx);
    mock.mock.restore();
    assert.match(resultFor(results, copy).error, /EPERM/, `${command} ${skills}`);
    assert.deepEqual(snapshot(copy), original, `${command} ${skills}`);
    assert.equal(skillState(copy, sourceSkills), 'our-copy', `${command} ${skills}`);
    assert.ok(!fs.existsSync(staging), `${command} ${skills}: nothing is left in the staging folder`);
  }
});

/**
 * Records, until restored, every rename source, every link created and every file copied: `renamed` (sources),
 * `prepared` (link paths and copy destinations). Calls go through unchanged.
 */
function spyMoves(t) {
  const calls = { renamed: [], prepared: [] };
  const { renameSync, symlinkSync, copyFileSync } = fs;
  t.mock.method(fs, 'renameSync', (from, to) => { calls.renamed.push(from); return renameSync.call(fs, from, to); });
  t.mock.method(fs, 'symlinkSync', (target, link, type) => { calls.prepared.push(link); return symlinkSync.call(fs, target, link, type); });
  t.mock.method(fs, 'copyFileSync', (from, to, mode) => { calls.prepared.push(to); return copyFileSync.call(fs, from, to, mode); });
  return calls;
}

/** Asserts that `target` was never moved and nothing was prepared for it in its staging folder. */
function assertUntouched(calls, target, label) {
  assert.ok(!calls.renamed.some((from) => from === target), `${label}: ${target} was renamed`);
  const staging = stagingDirFor(path.dirname(target));
  assert.deepEqual(calls.prepared.filter((item) => item.startsWith(staging + path.sep)), [], `${label}: something was prepared for it`);
}

test('a rename that a briefly open file blocks on Windows is retried, not reported', { skip: process.platform !== 'win32' && 'the retry applies to Windows only' }, (t) => {
  const { home, source, copy, staging } = installedCopy(t);
  const planned = planOnly(home, 'apply', { source });
  const rename = fs.renameSync;
  let refused = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    // A scanner holds a file in the copy for the first two attempts.
    if (from === copy && refused < 2) { refused += 1; throw fsError('EPERM'); }
    return rename.call(fs, from, to);
  });
  const results = executePlan(planned.actions, planned.ctx);
  t.mock.restoreAll();
  assert.equal(refused, 2);
  assert.equal(resultFor(results, copy).done, 'copied');
  assert.equal(read(copy, 'SKILL.md'), 'Changed.\n');
  assert.ok(!fs.existsSync(staging));
});

test('a failure while moving the new item into place puts the original back', (t) => {
  const { home, source, copy, original, sourceSkills, staging } = installedCopy(t);
  const rename = fs.renameSync;
  const symlink = fs.symlinkSync;
  for (const [command, skills] of SWAPS.filter(([command]) => command === 'apply')) {
    const planned = planOnly(home, command, { source, skills });
    const prepared = [];
    t.mock.method(fs, 'renameSync', (from, to) => {
      if (/\.new-[0-9a-f]{12}$/.test(from)) prepared.push(from);
      if (to === copy && /\.new-[0-9a-f]{12}$/.test(from)) throw fsError('EACCES');
      return rename.call(fs, from, to);
    });
    // A new link is created directly at the target, after a trial link in the staging folder.
    t.mock.method(fs, 'symlinkSync', (target, link, type) => {
      if (/\.new-[0-9a-f]{12}$/.test(link)) prepared.push(link);
      if (link === copy) throw fsError('EACCES');
      return symlink.call(fs, target, link, type);
    });
    const results = executePlan(planned.actions, planned.ctx);
    t.mock.restoreAll();
    assert.match(resultFor(results, copy).error, /EACCES/, skills);
    assert.deepEqual(snapshot(copy), original, skills);
    assert.equal(skillState(copy, sourceSkills), 'our-copy', skills);
    assert.ok(!fs.existsSync(staging), `${skills}: the new item was discarded and the old one put back`);
    // The new item was prepared in the staging folder beside the skills folder, never inside it.
    assert.ok(prepared.some((item) => path.dirname(item) === staging), skills);
    assert.equal(path.dirname(staging), path.dirname(path.dirname(copy)));
  }
});

test('something that appears at the target during a replacement is never overwritten', (t) => {
  // On Windows a folder or junction renamed onto a regular file silently replaces it; elsewhere a symbolic link does.
  for (const [command, skills] of SWAPS.filter(([command]) => command === 'apply')) {
    const { home, source, copy, original, staging } = installedCopy(t);
    const planned = planOnly(home, command, { source, skills });
    const rename = fs.renameSync;
    let backup;
    t.mock.method(fs, 'renameSync', (from, to) => {
      rename.call(fs, from, to);
      if (from === copy && /\.old-[0-9a-f]{12}$/.test(to)) {
        backup = to;
        fs.writeFileSync(copy, 'Appeared.\n');
      }
    });
    const results = executePlan(planned.actions, planned.ctx);
    t.mock.restoreAll();
    const { error } = resultFor(results, copy);
    assert.match(error, /EEXIST/, skills);
    assert.match(error, /could not be put back \(EEXIST\) and is kept at .+\.old-[0-9a-f]{12}$/, skills);
    assert.equal(read(copy), 'Appeared.\n', `${skills}: the file that appeared is intact`);
    assert.deepEqual(snapshot(backup), original, `${skills}: the original is kept whole in the staging folder`);
    assert.deepEqual(fs.readdirSync(staging), [path.basename(backup)], `${skills}: the new item was discarded`);
  }
});

test('an item that changes after it was moved aside is put back, not replaced or removed', (t) => {
  const { home, source, copy, original, sourceSkills, staging } = installedCopy(t);
  const rename = fs.renameSync;
  const tampers = {
    // A file added: the copy is now modified, which only --force may discard.
    modified: { edit: (dir) => write(path.join(dir, 'mine.md'), 'Mine.\n'), error: /modified since it was planned/, state: 'our-modified-copy', forces: [false] },
    // The marker names another tool: not the kit's at all, so --force does not apply either.
    foreign: {
      edit: (dir) => fs.writeFileSync(path.join(dir, '.agent-routing-kit.json'), JSON.stringify({ generatedBy: 'another-tool', skill: 'sample-skill', files: {} })),
      error: /no longer this kit's/, state: 'foreign', forces: [false, true],
    },
  };
  for (const [kind, tamper] of Object.entries(tampers)) {
    for (const force of tamper.forces) {
      for (const [command, skills] of SWAPS) {
        const label = `${kind}, force ${force}: ${command} ${skills}`;
        const planned = planOnly(home, command, { source, skills });
        planned.ctx.force = force;
        const before = fs.readFileSync(path.join(copy, '.agent-routing-kit.json'));
        const mock = t.mock.method(fs, 'renameSync', (from, to) => {
          rename.call(fs, from, to);
          if (from === copy && /\.old-[0-9a-f]{12}$/.test(to)) tamper.edit(to);
        });
        const results = executePlan(planned.actions, planned.ctx);
        mock.mock.restore();
        assert.match(resultFor(results, copy).error, tamper.error, label);
        assert.equal(skillState(copy, sourceSkills), tamper.state, label);
        const now = snapshot(copy);
        for (const [file, text] of Object.entries(original)) {
          if (file !== '.agent-routing-kit.json') assert.equal(now[file], text, `${label}: ${file}`);
        }
        assert.ok(!fs.existsSync(staging), `${label}: nothing is left in the staging folder`);
        // Undo the tamper for the next round.
        fs.rmSync(path.join(copy, 'mine.md'), { force: true });
        fs.writeFileSync(path.join(copy, '.agent-routing-kit.json'), before);
        assert.equal(skillState(copy, sourceSkills), 'our-copy', label);
      }
    }
  }
});

test('a failed removal of the replaced copy leaves a recognised backup that a later run removes', (t) => {
  const { home, source, copy, staging } = installedCopy(t);
  const rm = fs.rmSync;
  // The removal fails part-way: the first entry of the backup is deleted and the next one fails, whatever order the
  // file system lists them in, so the backup really is missing installed files when the next run plans.
  const backupEntry = new RegExp(`${STAGING_DIR_NAME.replace(/[.-]/g, '\\$&')}[\\\\/]sample-skill\\.old-[0-9a-f]{12}[\\\\/][^\\\\/]+$`);
  let removals = 0;
  const mock = t.mock.method(fs, 'rmSync', (target, options) => {
    if (target.startsWith(staging) && backupEntry.test(target) && path.basename(target) !== '.agent-routing-kit.json') {
      removals += 1;
      if (removals === 2) throw fsError('EBUSY');
    }
    return rm.call(fs, target, options);
  });
  const applied = cli(home, ['apply', '--source', source]);
  mock.mock.restore();
  assert.equal(applied.code, 0, applied.err);
  const action = applied.actions.find((candidate) => candidate.path === copy);
  assert.match(action.done, /^copied \(the previous copy could not be removed \(EBUSY\) and is left at .+\.old-[0-9a-f]{12}; a later apply or uninstall removes it\)$/);
  assert.equal(read(copy, 'SKILL.md'), 'Changed.\n', 'the new copy is in place');
  const left = fs.readdirSync(staging);
  assert.equal(left.length, 1);
  assert.match(left[0], /^sample-skill\.old-[0-9a-f]{12}$/);
  assert.ok(fs.existsSync(path.join(staging, left[0], '.agent-routing-kit.json')), 'the marker is removed last');
  const backup = path.join(staging, left[0]);
  const installed = Object.keys(JSON.parse(read(backup, '.agent-routing-kit.json')).files);
  const missing = installed.filter((file) => !fs.existsSync(path.join(backup, file)));
  assert.equal(removals, 2);
  assert.ok(missing.length > 0 && missing.length < installed.length, `some installed files are gone, not all: ${missing}`);

  const planned = cli(home, ['plan', '--source', source]);
  const leftover = planned.actions.find((candidate) => candidate.kind === 'staging');
  assert.equal(leftover.op, 'remove');
  assert.equal(leftover.path, path.join(staging, left[0]));
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  assert.ok(!fs.existsSync(staging), 'the backup and the empty staging folder are gone');
});

test('leftovers in the staging folder: the kit\'s are removed, anything else is left alone and reported', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  const copy = path.join(home, '.claude', 'skills', 'sample-skill');
  const staging = stagingDirFor(path.join(home, '.claude', 'skills'));
  assert.equal(staging, path.join(home, '.claude', STAGING_DIR_NAME));
  const id = 'a1b2c3d4e5f6';
  const ours = {
    [`sample-skill.new-${id}`]: () => write(path.join(staging, `sample-skill.new-${id}`, 'SKILL.md'), 'Partial.\n'),
    [`sample-skill.old-${id}`]: () => fs.cpSync(copy, path.join(staging, `sample-skill.old-${id}`), { recursive: true }),
    [`other-skill.old-${id}`]: () => fs.symlinkSync(path.join(root, 'elsewhere'), path.join(staging, `other-skill.old-${id}`), 'junction'),
  };
  const foreign = {
    'notes.txt': () => write(path.join(staging, 'notes.txt'), 'Mine.\n'),
    [`sample-skill.old-${id.replace('a', 'b')}`]: () => write(path.join(staging, `sample-skill.old-${id.replace('a', 'b')}`, 'SKILL.md'), 'No marker.\n'),
  };
  write(path.join(root, 'elsewhere', 'keep.md'), 'Keep.\n');
  for (const make of [...Object.values(ours), ...Object.values(foreign)]) make();
  // A replaced copy that was modified is the kit's, but only --force removes it.
  const modified = `sample-skill.old-${id.replace('a', 'c')}`;
  fs.cpSync(copy, path.join(staging, modified), { recursive: true });
  write(path.join(staging, modified, 'mine.md'), 'Mine.\n');

  const applied = cli(home, ['apply', '--source', source]);
  assert.equal(applied.code, 0, applied.err);
  const leftovers = applied.actions.filter((action) => action.kind === 'staging');
  assert.deepEqual(leftovers.filter((action) => action.op === 'remove').map((action) => action.name).sort(), Object.keys(ours).sort());
  assert.deepEqual(leftovers.filter((action) => action.op === 'skip').map((action) => action.name).sort(), [...Object.keys(foreign), modified].sort());
  assert.deepEqual(fs.readdirSync(staging).sort(), [...Object.keys(foreign), modified].sort());
  assert.equal(read(root, 'elsewhere', 'keep.md'), 'Keep.\n', 'removing a staged link never followed it');
  let text = '';
  run(['plan', '--source', source, '--home', home], { env: {}, osHome: home, cwd: home, stdout: (chunk) => { text += chunk; }, stderr: () => {} });
  assert.match(text, /\nLeft over from an interrupted run \(skills for Claude Code\)\n {2}skip {4}.+notes\.txt\n/);

  assert.equal(cli(home, ['apply', '--source', source, '--force']).code, 0);
  assert.deepEqual(fs.readdirSync(staging).sort(), Object.keys(foreign).sort(), '--force removes the modified copy, never the foreign items');
});

test('the executor re-check before a link holds, with or without --force', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const skill = path.join(home, '.claude', 'skills', 'sample-skill');
  for (const force of [false, true]) {
    // The kit's copy, planned for conversion to a link, is replaced by a hand-made folder before the plan runs.
    assert.equal(cli(home, ['apply', '--source', source, '--skills', 'copy']).code, 0);
    const planned = planOnly(home, 'apply', { source, skills: 'link' });
    assert.equal(planned.actions.find((action) => action.path === skill).op, 'link');
    fs.rmSync(skill, { recursive: true });
    write(path.join(skill, 'SKILL.md'), 'Mine.\n');
    planned.ctx.force = force;
    const calls = spyMoves(t);
    const results = executePlan(planned.actions, planned.ctx);
    t.mock.restoreAll();
    assert.match(resultFor(results, skill).error, /no longer this kit's/, `force ${force}`);
    assert.deepEqual(snapshot(skill), { 'SKILL.md': 'Mine.\n' }, `force ${force}`);
    // The foreign folder is refused before anything is prepared, and never moved, not even aside and back.
    assertUntouched(calls, skill, `force ${force}`);
    fs.rmSync(skill, { recursive: true });
  }
});

test('--force at the executor never extends to foreign items', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const mine = '---\nname: runner\n---\nHand-written.\n';
  const claudeRunner = path.join(home, '.claude', 'agents', 'runner.md');
  const codexRunner = path.join(home, '.codex', 'agents', 'runner.toml');
  const linked = path.join(home, '.claude', 'skills', 'sample-skill');

  cli(home, ['apply', '--source', source]);
  fs.writeFileSync(claudeRunner, read(claudeRunner).replace('model: haiku', 'model: opus'));
  let planned = planOnly(home, 'apply', { source, force: true });
  fs.writeFileSync(claudeRunner, mine);
  let results = executePlan(planned.actions, { ...planned.ctx, force: true });
  assert.match(resultFor(results, claudeRunner).error, /no longer this kit's/);
  assert.equal(read(claudeRunner), mine);

  planned = planOnly(home, 'uninstall', { source, force: true });
  fs.writeFileSync(codexRunner, 'name = "runner"\n');
  results = executePlan(planned.actions, { ...planned.ctx, force: true });
  assert.match(resultFor(results, codexRunner).error, /no longer this kit's/);
  assert.equal(read(codexRunner), 'name = "runner"\n');

  for (const command of ['apply', 'uninstall']) {
    assert.equal(cli(home, ['apply', '--source', source, '--skills', 'link']).code, 0);
    planned = planOnly(home, command, { source, skills: 'copy', force: true });
    removeLink(linked);
    write(path.join(linked, 'SKILL.md'), 'Mine.\n');
    const calls = spyMoves(t);
    results = executePlan(planned.actions, { ...planned.ctx, force: true });
    t.mock.restoreAll();
    assert.match(resultFor(results, linked).error, /no longer this kit's/, command);
    assert.deepEqual(snapshot(linked), { 'SKILL.md': 'Mine.\n' }, command);
    assertUntouched(calls, linked, command);
    fs.rmSync(linked, { recursive: true });
  }
});

test('an item foreign at plan time and at run time is never moved, even by an action that names it', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const skill = path.join(home, '.claude', 'skills', 'sample-skill');
  write(path.join(skill, 'SKILL.md'), 'Mine.\n');
  for (const [command, skills, op] of [['apply', 'copy', 'copy'], ['apply', 'link', 'link'], ['uninstall', 'copy', 'remove']]) {
    for (const force of [false, true]) {
      const label = `${op}, force ${force}`;
      const planned = planOnly(home, command, { source, skills, force });
      const listed = planned.actions.find((action) => action.path === skill);
      assert.ok(!listed || listed.op === 'skip', `${label}: the planner leaves it alone`);
      // An action naming the foreign folder anyway, as a stale or hand-made plan could.
      const action = {
        op, kind: 'skill', harnesses: ['claude'], name: 'sample-skill', path: skill,
        source: path.join(source, 'skills', 'sample-skill'), fallback: false, detail: 'hand-made',
      };
      const calls = spyMoves(t);
      const results = executePlan([action], { ...planned.ctx, force });
      t.mock.restoreAll();
      assert.match(resultFor(results, skill).error, /no longer this kit's/, label);
      assert.deepEqual(snapshot(skill), { 'SKILL.md': 'Mine.\n' }, label);
      assertUntouched(calls, skill, label);
      assert.ok(!fs.existsSync(path.join(home, '.claude', STAGING_DIR_NAME)), `${label}: no staging folder is left`);
    }
  }
});

test('an item that becomes foreign while the new copy is being prepared is never moved', (t) => {
  const { home, source, copy, sourceSkills, staging } = installedCopy(t);
  const planned = planOnly(home, 'apply', { source });
  assert.equal(planned.actions.find((action) => action.path === copy).op, 'copy');
  const calls = spyMoves(t);
  const copyFile = fs.copyFileSync; // the spy: still records each copy
  let tampered = false;
  // After the executor's first check has passed, the installed copy's marker is changed to name another tool.
  t.mock.method(fs, 'copyFileSync', (from, to, mode) => {
    if (!tampered && to.startsWith(staging + path.sep)) {
      tampered = true;
      fs.writeFileSync(path.join(copy, '.agent-routing-kit.json'), JSON.stringify({ generatedBy: 'another-tool', skill: 'sample-skill', files: {} }));
    }
    return copyFile.call(fs, from, to, mode);
  });
  const results = executePlan(planned.actions, planned.ctx);
  t.mock.restoreAll();
  assert.ok(tampered);
  assert.match(resultFor(results, copy).error, /no longer this kit's/);
  assert.ok(!calls.renamed.includes(copy), 'checked again before the move, not only after it');
  assert.equal(skillState(copy, sourceSkills), 'foreign');
  assert.ok(!fs.existsSync(staging), 'the prepared copy was discarded');
});

test('removing a copy unlinks the links inside it before any recursive removal', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const copy = path.join(home, '.claude', 'skills', 'sample-skill');
  const elsewhere = path.join(root, 'elsewhere');
  write(path.join(elsewhere, 'keep.md'), 'Keep.\n');
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  fs.symlinkSync(elsewhere, path.join(copy, 'top-link'), 'junction');
  fs.symlinkSync(elsewhere, path.join(copy, 'references', 'nested-link'), 'junction');

  // Stands in for a recursive removal that follows links: it empties whatever a link inside the tree points to.
  const rm = fs.rmSync;
  const followAndDelete = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const child = path.join(dir, name);
      if (fs.statSync(child).isDirectory()) followAndDelete(child);
      else fs.unlinkSync(child);
    }
  };
  const mock = t.mock.method(fs, 'rmSync', (target, options) => {
    if (options?.recursive) {
      const stat = fs.lstatSync(target, { throwIfNoEntry: false });
      if (stat?.isSymbolicLink()) followAndDelete(target);
      else if (stat?.isDirectory()) for (const entry of walk(target)) if (entry.type === 'link') followAndDelete(path.join(target, entry.path));
    }
    return rm.call(fs, target, options);
  });
  const removed = cli(home, ['uninstall', '--apply', '--source', source, '--force']);
  mock.mock.restore();
  assert.equal(removed.code, 0, removed.err);
  assert.ok(!fs.existsSync(copy));
  assert.equal(read(elsewhere, 'keep.md'), 'Keep.\n', 'the folder a link inside the copy pointed to is intact');
});

test('an open file inside a copy on Windows makes the replacement fail safely', { skip: process.platform !== 'win32' && 'renaming a folder with an open file succeeds off Windows' }, (t) => {
  const { home, source, copy, original, sourceSkills } = installedCopy(t);
  const fd = fs.openSync(path.join(copy, 'references', 'notes.md'), 'r');
  let applied;
  try {
    applied = cli(home, ['apply', '--source', source]);
  } finally {
    fs.closeSync(fd);
  }
  // Windows refuses to rename a folder that holds an open file, so the first step fails and nothing has moved.
  assert.equal(applied.code, 1);
  assert.match(applied.actions.find((candidate) => candidate.path === copy).error, /EPERM|EBUSY|EACCES/);
  assert.deepEqual(snapshot(copy), original);
  assert.equal(skillState(copy, sourceSkills), 'our-copy');
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  assert.equal(read(copy, 'SKILL.md'), 'Changed.\n');
  assert.ok(!fs.existsSync(path.join(home, '.claude', STAGING_DIR_NAME)));
});

test('a copy whose line endings were converted to CRLF is current; a changed binary file is not', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const binary = Buffer.from([0x00, 0x01, 0x0d, 0x0a, 0x02]);
  fs.writeFileSync(path.join(source, 'skills', 'sample-skill', 'data.bin'), binary);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  const copy = path.join(home, '.claude', 'skills', 'sample-skill');
  for (const file of ['SKILL.md', 'references/notes.md']) fs.writeFileSync(path.join(copy, file), read(copy, file).replace(/\n/g, '\r\n'));
  const again = cli(home, ['apply', '--source', source]);
  assert.equal(again.actions.find((action) => action.path === copy).op, 'ok');
  assert.match(read(copy, 'SKILL.md'), /\r\n/, 'the copy is left as Git converted it');

  fs.writeFileSync(path.join(copy, 'data.bin'), Buffer.from([0x00, 0x01, 0x0a, 0x02]));
  const changed = cli(home, ['apply', '--source', source]);
  assert.match(changed.actions.find((action) => action.path === copy).detail, /modified since installed/);
});

test('files are hashed in chunks, with CRLF converted to LF in text across chunk boundaries', (t) => {
  const { root } = sandbox(t);
  const file = (name, content) => { const at = path.join(root, name); fs.writeFileSync(at, content); return at; };
  const boundary = 64 * 1024;
  const lf = 'a'.repeat(boundary - 1) + '\n' + 'b\n'.repeat(1000) + 'end\rlone';
  const crlf = 'a'.repeat(boundary - 1) + '\r\n' + 'b\r\n'.repeat(1000) + 'end\rlone';
  assert.equal(hashFile(file('crlf.txt', crlf)), hashFile(file('lf.txt', lf)));
  assert.notEqual(hashFile(file('cr.txt', lf.replace('end\rlone', 'end\nlone'))), hashFile(file('lf2.txt', lf)), 'a lone CR is kept');
  assert.equal(hashFile(file('trailing.txt', 'x\r')), hashFile(file('trailing2.txt', 'x\r')));
  assert.notEqual(hashFile(file('trailing3.txt', 'x\r')), hashFile(file('trailing4.txt', 'x')));
  const binaryCrlf = Buffer.concat([Buffer.alloc(boundary + 10, 0x41), Buffer.from([0x0d, 0x0a, 0x00])]);
  const binaryLf = Buffer.concat([Buffer.alloc(boundary + 10, 0x41), Buffer.from([0x0a, 0x00])]);
  assert.notEqual(hashFile(file('b1.bin', binaryCrlf)), hashFile(file('b2.bin', binaryLf)), 'a NUL anywhere makes the file binary');
});

test('a copied file keeps its executable mode', { skip: process.platform === 'win32' && 'Windows has no executable bit' }, (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const script = path.join(source, 'skills', 'sample-skill', 'scripts', 'run.sh');
  write(script, '#!/bin/sh\necho ok\n');
  fs.chmodSync(script, 0o755);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  assert.equal(fs.statSync(path.join(home, '.claude', 'skills', 'sample-skill', 'scripts', 'run.sh')).mode & 0o777, 0o755);
});

test('only a missing path counts as absent; any other error makes an item foreign', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const skill = path.join(home, '.claude', 'skills', 'sample-skill');
  const agent = path.join(home, '.claude', 'agents', 'runner.md');
  const claude = adapters.find((adapter) => adapter.id === 'claude');
  assert.equal(skillState(skill, path.join(source, 'skills')), 'absent');
  assert.equal(agentFileState(claude, agent, 'runner'), 'absent');
  const lstat = fs.lstatSync;
  const mock = t.mock.method(fs, 'lstatSync', (target, options) => {
    if (target === skill || target === agent) throw fsError('EACCES');
    return lstat.call(fs, target, options);
  });
  try {
    assert.equal(skillState(skill, path.join(source, 'skills')), 'foreign');
    assert.equal(agentFileState(claude, agent, 'runner'), 'foreign');
    const planned = planOnly(home, 'apply', { source });
    assert.equal(planned.actions.find((action) => action.path === skill).op, 'skip');
    assert.equal(planned.actions.find((action) => action.path === agent).op, 'skip');
  } finally {
    mock.mock.restore();
  }
});

test('source edge cases: a marker-named file and a linked skill folder are refused', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  write(path.join(source, 'skills', 'sample-skill', '.agent-routing-kit.json'), '{}\n');
  let result = cli(home, ['plan', '--source', source]);
  assert.equal(result.code, 1);
  assert.match(result.err, /may not hold a file named \.agent-routing-kit\.json/);
  fs.rmSync(path.join(source, 'skills', 'sample-skill', '.agent-routing-kit.json'));
  // Further down the tree the name is an ordinary file.
  write(path.join(source, 'skills', 'sample-skill', 'references', '.agent-routing-kit.json'), '{}\n');
  assert.equal(cli(home, ['plan', '--source', source]).code, 0);

  const outside = path.join(root, 'outside-skill');
  write(path.join(outside, 'SKILL.md'), '---\nname: outside-skill\ndescription: Outside.\n---\n');
  fs.symlinkSync(outside, path.join(source, 'skills', 'outside-skill'), 'junction');
  result = cli(home, ['plan', '--source', source]);
  assert.equal(result.code, 1);
  assert.match(result.err, /outside-skill: a skills source may hold only regular folders; links are not followed/);
  removeLink(path.join(source, 'skills', 'outside-skill'));
});

test('uninstall proceeds with a warning when the override file is malformed', (t) => {
  const { home } = sandbox(t);
  assert.equal(cli(home, ['apply']).code, 0);
  const dir = process.platform === 'win32' ? path.join(home, 'AppData', 'Roaming') : path.join(home, '.config');
  write(path.join(dir, 'agent-routing-kit', 'config.json'), '{ not json');
  const applied = cli(home, ['apply']);
  assert.equal(applied.code, 1);
  assert.match(applied.err, /not valid JSON/);
  const removed = cli(home, ['uninstall', '--apply']);
  assert.equal(removed.code, 0, removed.err);
  assert.match(JSON.parse(removed.out).warnings[0], /not valid JSON.*ignored, because uninstall does not need the override file/);
  assert.deepEqual(fs.readdirSync(path.join(home, '.claude', 'agents')), []);
  let text = '';
  run(['uninstall', '--home', home], { env: {}, osHome: home, cwd: home, stdout: (chunk) => { text += chunk; }, stderr: () => {} });
  assert.match(text, /\n {2}warning .+not valid JSON/);
});

test('an item that vanishes after it was moved aside is reported plainly, and nothing takes its place', (t) => {
  for (const [command, skills] of SWAPS) {
    const label = `${command} ${skills}`;
    const { home, source, copy, staging } = installedCopy(t);
    const planned = planOnly(home, command, { source, skills });
    const rename = fs.renameSync;
    t.mock.method(fs, 'renameSync', (from, to) => {
      rename.call(fs, from, to);
      if (from === copy && /\.old-[0-9a-f]{12}$/.test(to)) fs.rmSync(to, { recursive: true });
    });
    const results = executePlan(planned.actions, planned.ctx);
    t.mock.restoreAll();
    const { error } = resultFor(results, copy);
    // Gone from where it was moved counts as no longer the kit's: nothing is moved into its place.
    assert.match(error, /no longer this kit's/, label);
    assert.match(error, /the previous installation, moved aside to .+\.old-[0-9a-f]{12}, has since vanished, so it could not be put back$/, label);
    assert.doesNotMatch(error, /kept at/, label);
    assert.equal(fs.lstatSync(copy, { throwIfNoEntry: false }), undefined, label);
    assert.ok(!fs.existsSync(staging), `${label}: the new item was discarded`);
  }
});

test('a run holding the staging lock stops another run, which changes nothing', (t) => {
  const { home, source, copy, original, staging } = installedCopy(t);
  fs.mkdirSync(staging);
  const lock = path.join(staging, STAGING_LOCK_NAME);
  const held = JSON.stringify({ pid: process.pid, host: os.hostname(), started: '2026-01-01T00:00:00.000Z' });
  fs.writeFileSync(lock, held);
  for (const args of [['apply'], ['uninstall', '--apply']]) {
    const blocked = cli(home, [...args, '--source', source]);
    assert.equal(blocked.code, 1, args[0]);
    assert.ok(blocked.err.includes(`another run of agent-routing-kit is changing the skills that use ${staging} (process ${process.pid}, started 2026-01-01T00:00:00.000Z); nothing was changed. Wait for it to finish, then rerun. If no run is active, delete ${lock}`), blocked.err);
    assert.deepEqual(snapshot(copy), original, args[0]);
    assert.equal(read(lock), held, `${args[0]}: the other run's lock is kept`);
  }
  // Older than the stale limit, but its process is still running: still held.
  const old = new Date(Date.now() - 11 * 60 * 1000);
  fs.utimesSync(lock, old, old);
  assert.equal(cli(home, ['apply', '--source', source]).code, 1);
  assert.deepEqual(snapshot(copy), original);
  // A plan only reads: it needs no lock, and it reports the held lock with its holder, left alone, not as a leftover.
  const planned = cli(home, ['plan', '--source', source]);
  assert.equal(planned.code, 0, planned.err);
  assert.deepEqual(planned.actions.filter((action) => action.kind === 'staging').map(({ op, name, path: file }) => ({ op, name, file })),
    [{ op: 'skip', name: STAGING_LOCK_NAME, file: lock }]);
  assert.equal(planned.ops('skip').find((action) => action.path === lock).detail,
    `the lock of a run that may still be active (process ${process.pid}, on ${os.hostname()}, started 2026-01-01T00:00:00.000Z, last updated 11 minutes ago); left alone. While it is held, apply and uninstall --apply stop before changing these skills`);
  assert.equal(read(lock), held);
});

test('a second run during a replacement is stopped before it can remove the first run\'s staged items', (t) => {
  const { home, source, copy, staging } = installedCopy(t);
  const planned = planOnly(home, 'apply', { source, harness: ['claude'] });
  const rename = fs.renameSync;
  let second;
  t.mock.method(fs, 'renameSync', (from, to) => {
    rename.call(fs, from, to);
    // The first run has just moved the installed copy aside; a second run plans and applies now, and would otherwise
    // take the moved-aside copy and the prepared new one for leftovers and remove them.
    if (!second && from === copy) second = cli(home, ['apply', '--source', source, '--harness', 'claude']);
  });
  const results = executePlan(planned.actions, planned.ctx);
  t.mock.restoreAll();
  assert.equal(second.code, 1);
  assert.match(second.err, /another run of agent-routing-kit is changing the skills/);
  assert.equal(resultFor(results, copy).done, 'copied');
  assert.equal(read(copy, 'SKILL.md'), 'Changed.\n');
  assert.ok(!fs.existsSync(staging), 'the first run released its lock and removed the empty staging folder');
});

test('a stale lock is removed and reported; a recent one is respected', (t) => {
  const { home, source, copy, original, staging } = installedCopy(t);
  fs.mkdirSync(staging);
  const lock = path.join(staging, STAGING_LOCK_NAME);
  const ended = spawnSync(process.execPath, ['-e', '']).pid;
  fs.writeFileSync(lock, JSON.stringify({ pid: ended, host: os.hostname(), started: '2026-01-01T00:00:00.000Z' }));
  // Its process has ended, but the lock is recent, so it is not taken as stale.
  assert.equal(cli(home, ['apply', '--source', source]).code, 1);
  assert.deepEqual(snapshot(copy), original);
  const old = new Date(Date.now() - 11 * 60 * 1000);
  fs.utimesSync(lock, old, old);
  const applied = cli(home, ['apply', '--source', source]);
  assert.equal(applied.code, 0, applied.err);
  const { notes } = JSON.parse(applied.out);
  assert.deepEqual(notes, [`removed a stale lock left by a run that is no longer active (process ${ended}, started 2026-01-01T00:00:00.000Z): ${lock}`]);
  assert.equal(read(copy, 'SKILL.md'), 'Changed.\n');
  assert.ok(!fs.existsSync(staging), 'the run released its own lock and removed the empty staging folder');
});

/** Writes a lock as another run would; `ageMinutes` sets how long ago it was last updated. */
function writeLock(file, holder, ageMinutes = 0) {
  write(file, JSON.stringify(holder));
  const when = new Date(Date.now() - ageMinutes * 60 * 1000);
  fs.utimesSync(file, when, when);
}

function endedPid() {
  return spawnSync(process.execPath, ['-e', '']).pid;
}

test('breaking a stale lock never removes a fresh lock another run took in its place', (t) => {
  const { home, source, copy, original, staging } = installedCopy(t);
  const lock = path.join(staging, STAGING_LOCK_NAME);
  writeLock(lock, { pid: endedPid(), host: os.hostname(), started: '2026-01-01T00:00:00.000Z' }, 11);
  const planned = planOnly(home, 'apply', { source });
  const fresh = JSON.stringify({ pid: process.pid, host: os.hostname(), started: '2026-02-02T00:00:00.000Z' });
  const readFile = fs.readFileSync;
  let swapped = false;
  t.mock.method(fs, 'readFileSync', function (file, ...rest) {
    const result = readFile.call(fs, file, ...rest);
    if (!swapped && file === lock) {
      // This run has just judged the lock stale. Another run, judging the same stale lock, breaks it and takes its own.
      swapped = true;
      fs.unlinkSync(lock);
      fs.writeFileSync(lock, fresh);
    }
    return result;
  });
  let error;
  try { executePlan(planned.actions, planned.ctx); } catch (caught) { error = caught; }
  t.mock.restoreAll();
  assert.ok(swapped, 'the other run took its lock in between');
  assert.ok(error, 'only the other run proceeds');
  assert.equal(error.message, `another run of agent-routing-kit is changing the skills that use ${staging} (process ${process.pid}, started 2026-02-02T00:00:00.000Z); nothing was changed. Wait for it to finish, then rerun. If no run is active, delete ${lock}`);
  assert.equal(read(lock), fresh, 'the other run\'s lock survives');
  assert.deepEqual(fs.readdirSync(staging), [STAGING_LOCK_NAME], 'nothing else is left in the staging folder');
  assert.deepEqual(snapshot(copy), original);
});

test('plan lists a stale lock for removal, and apply or uninstall removes it even when nothing else changes', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  const staging = path.join(home, '.claude', STAGING_DIR_NAME);
  const lock = path.join(staging, STAGING_LOCK_NAME);
  const ended = endedPid();
  const holder = { pid: ended, host: os.hostname(), started: '2026-01-01T00:00:00.000Z' };
  writeLock(lock, holder, 11);
  const planned = cli(home, ['plan', '--source', source]);
  assert.equal(planned.code, 0, planned.err);
  assert.deepEqual(planned.ops('remove').map(({ kind, name, path: file, detail }) => ({ kind, name, file, detail })), [{
    kind: 'staging', name: STAGING_LOCK_NAME, file: lock,
    detail: `a stale lock left by a run that is no longer active (process ${ended}, on ${os.hostname()}, started 2026-01-01T00:00:00.000Z, last updated 11 minutes ago)`,
  }]);
  assert.equal(planned.actions.filter((action) => !['ok', 'remove'].includes(action.op)).length, 0, 'nothing else changes');
  const applied = cli(home, ['apply', '--source', source]);
  assert.equal(applied.code, 0, applied.err);
  assert.equal(applied.actions.find((action) => action.path === lock).done, 'removed');
  assert.deepEqual(JSON.parse(applied.out).notes, [`removed a stale lock left by a run that is no longer active (process ${ended}, started 2026-01-01T00:00:00.000Z): ${lock}`]);
  assert.ok(!fs.existsSync(staging), 'the stale lock and the empty staging folder are gone');

  // Nothing installed at all: uninstall --apply has only the stale lock to remove.
  const empty = sandbox(t).home;
  const emptyLock = path.join(empty, '.claude', STAGING_DIR_NAME, STAGING_LOCK_NAME);
  writeLock(emptyLock, holder, 11);
  const uninstalled = cli(empty, ['uninstall', '--apply', '--source', source]);
  assert.equal(uninstalled.code, 0, uninstalled.err);
  assert.deepEqual(uninstalled.ops('remove').map((action) => action.path), [emptyLock]);
  assert.ok(!fs.existsSync(path.dirname(emptyLock)));
});

test('plan names the holder of a recent lock and leaves it alone, as does an apply with nothing else to change', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  const lock = path.join(home, '.claude', STAGING_DIR_NAME, STAGING_LOCK_NAME);
  const ended = endedPid();
  writeLock(lock, { pid: ended, host: 'another-machine', started: '2026-01-01T00:00:00.000Z' }, 2);
  const held = read(lock);
  const planned = cli(home, ['plan', '--source', source]);
  assert.equal(planned.code, 0, planned.err);
  assert.deepEqual(planned.ops('remove'), []);
  assert.equal(planned.ops('skip').find((action) => action.path === lock).detail,
    `the lock of a run that may still be active (process ${ended}, on another-machine, started 2026-01-01T00:00:00.000Z, last updated 2 minutes ago); left alone. While it is held, apply and uninstall --apply stop before changing these skills`);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  assert.equal(read(lock), held);
});

test('a lock taken on another machine is judged by its age alone, whatever runs here under its process ID', (t) => {
  const { home, source, copy, original, staging } = installedCopy(t);
  const lock = path.join(staging, STAGING_LOCK_NAME);
  // The process ID is running on this machine, but the lock was taken elsewhere, so that says nothing about its holder.
  const holder = { pid: process.pid, host: 'another-machine', started: '2026-01-01T00:00:00.000Z' };
  writeLock(lock, holder, 2);
  const blocked = cli(home, ['apply', '--source', source]);
  assert.equal(blocked.code, 1);
  assert.ok(blocked.err.includes(`(process ${process.pid}, on another-machine, started 2026-01-01T00:00:00.000Z)`), blocked.err);
  assert.deepEqual(snapshot(copy), original);
  writeLock(lock, holder, 11);
  const applied = cli(home, ['apply', '--source', source]);
  assert.equal(applied.code, 0, applied.err);
  assert.deepEqual(JSON.parse(applied.out).notes, [`removed a stale lock left by a run that is no longer active (process ${process.pid}, on another-machine, started 2026-01-01T00:00:00.000Z): ${lock}`]);
  assert.equal(read(copy, 'SKILL.md'), 'Changed.\n');
});

test('the locks a run holds are refreshed between changes, so a long run is not taken for stale', (t) => {
  const { home, source, staging } = installedCopy(t);
  const lock = path.join(staging, STAGING_LOCK_NAME);
  const planned = planOnly(home, 'apply', { source });
  const skillChanges = planned.actions.filter((action) => action.kind === 'skill' && action.op === 'copy');
  assert.equal(skillChanges.length, 2, 'two changes, in two skills folders');
  const copyFile = fs.copyFileSync;
  let backdated = null;
  let later = null;
  t.mock.method(fs, 'copyFileSync', function (from, to, mode) {
    if (backdated === null) {
      // During the first change, the lock looks an hour old, as it would to a machine whose clock runs ahead.
      const old = new Date(Date.now() - 60 * 60 * 1000);
      fs.utimesSync(lock, old, old);
      backdated = fs.statSync(lock).mtimeMs;
    } else if (later === null && !String(to).startsWith(staging)) {
      later = fs.statSync(lock).mtimeMs;
    }
    return copyFile.call(fs, from, to, mode);
  });
  const results = executePlan(planned.actions, planned.ctx);
  t.mock.restoreAll();
  assert.deepEqual(results.map((result) => result.error).filter(Boolean), []);
  assert.ok(backdated !== null && later !== null, 'both changes copied files');
  assert.ok(later > backdated + 30 * 60 * 1000, `the lock was refreshed before the second change (${new Date(backdated).toISOString()} -> ${new Date(later).toISOString()})`);
  assert.ok(!fs.existsSync(staging));
});

test('a run releases only its own lock, never one another run has put in its place', (t) => {
  const { home, source, staging } = installedCopy(t);
  const lock = path.join(staging, STAGING_LOCK_NAME);
  const planned = planOnly(home, 'apply', { source, harness: ['claude'] });
  const other = JSON.stringify({ pid: process.pid, host: os.hostname(), started: '2026-02-02T00:00:00.000Z' });
  const copyFile = fs.copyFileSync;
  let replaced = false;
  t.mock.method(fs, 'copyFileSync', function (...args) {
    if (!replaced) {
      replaced = true;
      fs.writeFileSync(lock, other); // the lock is no longer this run's
    }
    return copyFile.apply(fs, args);
  });
  const results = executePlan(planned.actions, planned.ctx);
  t.mock.restoreAll();
  assert.ok(replaced);
  assert.deepEqual(results.map((result) => result.error).filter(Boolean), []);
  assert.equal(read(lock), other, 'the other run\'s lock is kept');
});

test('locks already taken are released when a later staging folder is held by another run', (t) => {
  const { home, source, copy, original, staging } = installedCopy(t);
  const agentsCopy = path.join(home, '.agents', 'skills', 'sample-skill');
  const agentsOriginal = snapshot(agentsCopy);
  const agentsLock = path.join(home, '.agents', STAGING_DIR_NAME, STAGING_LOCK_NAME);
  writeLock(agentsLock, { pid: process.pid, host: os.hostname(), started: '2026-01-01T00:00:00.000Z' });
  const held = read(agentsLock);
  const planned = planOnly(home, 'apply', { source });
  const order = planned.actions.filter((action) => action.kind === 'skill' && action.op === 'copy').map((action) => action.path);
  assert.deepEqual(order, [copy, agentsCopy], 'the folder held by another run is locked second');
  assert.throws(() => executePlan(planned.actions, planned.ctx), /another run of agent-routing-kit is changing the skills/);
  assert.ok(!fs.existsSync(staging), 'the lock already taken was released and its empty staging folder removed');
  assert.equal(read(agentsLock), held);
  assert.deepEqual(snapshot(copy), original);
  assert.deepEqual(snapshot(agentsCopy), agentsOriginal);
});

test('a staging folder that cannot be created names the write access the kit needs', (t) => {
  const { home, source, copy, original, staging } = installedCopy(t);
  const mkdir = fs.mkdirSync;
  t.mock.method(fs, 'mkdirSync', (dir, options) => {
    if (dir === staging) throw fsError('EACCES');
    return mkdir.call(fs, dir, options);
  });
  const applied = cli(home, ['apply', '--source', source, '--harness', 'claude']);
  t.mock.restoreAll();
  assert.equal(applied.code, 1);
  const { error } = applied.actions.find((action) => action.path === copy);
  assert.ok(error.includes(`could not create the kit's staging folder ${staging} (EACCES): the kit needs write access to ${path.join(home, '.claude')}, the folder that holds the skills folder`), error);
  assert.deepEqual(snapshot(copy), original);
});

test('leftovers are found and removed even when the skills folder itself is gone', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  assert.equal(cli(home, ['uninstall', '--apply', '--source', source]).code, 0);
  const skills = path.join(home, '.claude', 'skills');
  fs.rmdirSync(skills);
  const staging = path.join(home, '.claude', STAGING_DIR_NAME);
  const left = path.join(staging, 'sample-skill.new-a1b2c3d4e5f6');
  write(path.join(left, 'SKILL.md'), 'Partial.\n');
  const planned = cli(home, ['uninstall', '--source', source]);
  assert.deepEqual(planned.actions.filter((action) => action.kind === 'staging').map((action) => [action.op, action.path]), [['remove', left]]);
  const removed = cli(home, ['uninstall', '--apply', '--source', source]);
  assert.equal(removed.code, 0, removed.err);
  assert.ok(!fs.existsSync(staging));
  assert.ok(!fs.existsSync(skills), 'the skills folder is not recreated');
});

test('a skills source that cannot be read stops the run instead of looking empty', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  const copy = path.join(home, '.claude', 'skills', 'sample-skill');
  const sourceSkills = path.join(source, 'skills');
  const lstat = fs.lstatSync;
  for (const unreadable of [sourceSkills, path.join(sourceSkills, 'sample-skill', 'SKILL.md')]) {
    t.mock.method(fs, 'lstatSync', (target, options) => {
      if (target === unreadable) throw fsError('EACCES');
      return lstat.call(fs, target, options);
    });
    const planned = cli(home, ['plan', '--source', source]);
    const applied = cli(home, ['apply', '--source', source]);
    t.mock.restoreAll();
    for (const result of [planned, applied]) {
      assert.equal(result.code, 1, unreadable);
      assert.ok(result.err.includes(`${unreadable}: the skills source could not be read (EACCES); nothing was planned`), result.err);
    }
    assert.equal(skillState(copy, sourceSkills), 'our-copy', `${unreadable}: the installed copy is kept`);
  }
});

test('when the skills folder is a link, its staging folder sits beside the folder it points to', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  const real = path.join(root, 'elsewhere', 'skills');
  fs.mkdirSync(real, { recursive: true });
  const claudeSkills = path.join(home, '.claude', 'skills');
  fs.symlinkSync(real, claudeSkills, 'junction');
  const expected = path.join(realPath(path.dirname(real)), STAGING_DIR_NAME);
  assert.equal(stagingDirFor(claudeSkills), expected);
  assert.equal(cli(home, ['apply', '--source', source, '--harness', 'claude']).code, 0);
  write(path.join(source, 'skills', 'sample-skill', 'SKILL.md'), 'Changed.\n');
  const calls = spyMoves(t);
  const applied = cli(home, ['apply', '--source', source, '--harness', 'claude']);
  t.mock.restoreAll();
  assert.equal(applied.code, 0, applied.err);
  assert.equal(read(real, 'sample-skill', 'SKILL.md'), 'Changed.\n');
  assert.ok(calls.prepared.length > 0 && calls.prepared.every((item) => item.startsWith(expected + path.sep)), calls.prepared.join('\n'));
  assert.ok(!fs.existsSync(path.join(home, '.claude', STAGING_DIR_NAME)));
});

test('a staging folder that is a link is refused, and nothing is created through it', (t) => {
  const { root, home, source, copy, original, staging } = installedCopy(t);
  const elsewhere = path.join(root, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, staging, 'junction');
  const applied = cli(home, ['apply', '--source', source, '--harness', 'claude']);
  assert.equal(applied.code, 1);
  assert.match(applied.actions.find((action) => action.path === copy).error, /staging folder is not a plain folder/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  assert.deepEqual(snapshot(copy), original);
});

test('the planner never looks for leftovers through a staging folder that is a link', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  const elsewhere = path.join(root, 'elsewhere');
  const item = path.join(elsewhere, 'sample-skill.new-a1b2c3d4e5f6');
  write(path.join(item, 'SKILL.md'), 'Keep.\n');
  fs.symlinkSync(elsewhere, path.join(home, '.claude', STAGING_DIR_NAME), 'junction');
  const planned = cli(home, ['plan', '--source', source]);
  assert.deepEqual(planned.actions.filter((action) => action.kind === 'staging'), []);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  assert.equal(read(item, 'SKILL.md'), 'Keep.\n', 'nothing behind the link was removed');
});

test('the executor removes a leftover copy edited after planning only with --force', (t) => {
  const { root, home } = sandbox(t);
  const source = makeSource(root, ['runner']);
  assert.equal(cli(home, ['apply', '--source', source]).code, 0);
  const copy = path.join(home, '.claude', 'skills', 'sample-skill');
  const staging = path.join(home, '.claude', STAGING_DIR_NAME);
  const old = path.join(staging, 'sample-skill.old-a1b2c3d4e5f6');
  fs.mkdirSync(staging);
  fs.cpSync(copy, old, { recursive: true });
  for (const force of [false, true]) {
    const planned = planOnly(home, 'apply', { source });
    assert.equal(planned.actions.find((action) => action.path === old)?.op, 'remove', `force ${force}`);
    write(path.join(old, 'mine.md'), 'Mine.\n');
    const result = resultFor(executePlan(planned.actions, { ...planned.ctx, force }), old);
    if (force) {
      assert.equal(result.done, 'removed');
      assert.ok(!fs.existsSync(staging));
    } else {
      assert.match(result.error, /modified since it was planned/);
      assert.equal(read(old, 'mine.md'), 'Mine.\n');
      fs.rmSync(path.join(old, 'mine.md'));
    }
  }
});
