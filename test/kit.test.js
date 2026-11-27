// Behaviour tests. Every run uses a scratch home under the system temp folder and an empty environment, so the real
// harness homes are never read or written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { adapters } from '../src/adapters/index.js';
import { executePlan } from '../src/apply.js';
import { prepare, run } from '../src/cli.js';
import { walk } from '../src/files.js';
import { quoted } from '../src/format.js';
import { removeLink } from '../src/ownership.js';
import { resolvePaths } from '../src/paths.js';
import { isEphemeralSource } from '../src/plan.js';
import { parseRole } from '../src/roles.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROLES = ['architect', 'implementer', 'researcher', 'reviewer', 'runner'];
const HOMES = ['.claude', '.codex', '.copilot'];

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
function cli(home, args, env = {}) {
  let out = '';
  let err = '';
  const skills = args.some((arg) => arg === '--skills' || arg.startsWith('--skills=')) ? [] : ['--skills', 'copy'];
  const code = run([...args, ...skills, '--home', home, '--json'], {
    env, osHome: home, cwd: home, stdout: (text) => { out += text; }, stderr: (text) => { err += text; },
  });
  const actions = code === 0 || out ? JSON.parse(out || '{"actions":[]}').actions : [];
  for (const action of actions) assert.ok(action.path.startsWith(path.dirname(home)), `path outside the sandbox: ${action.path}`);
  return { code, out, err, actions, ops: (op) => actions.filter((action) => action.op === op) };
}

/** Plans in-process without executing, so a test can change the disk between planning and execution. */
function planOnly(home, command, options = {}) {
  return prepare({ command, options: { home, skills: 'copy', ...options }, env: {}, cwd: home, osHome: home });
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
  assert.match(partial.ops('skip')[0].detail, /also serves copilot/);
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
  fs.mkdirSync(elsewhere);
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
  assert.deepEqual(fs.readdirSync(elsewhere), [], 'removing a copy never followed the link inside it');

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
  assert.match(partial.ops('skip')[0].detail, /also serves codex, copilot/);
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
  assert.match(partial.ops('skip').find((action) => action.kind === 'skill').detail, /also serves copilot/);
  assert.ok(fs.existsSync(path.join(project, '.claude', 'skills', 'routing-kit-placeholder', 'SKILL.md')));
  assert.deepEqual(fs.readdirSync(path.join(project, '.claude', 'agents')), []);

  cli(home, ['uninstall', '--apply', '--scope', 'project', '--project', project]);
  assert.deepEqual(fs.readdirSync(path.join(project, '.github', 'agents')), []);
  assert.deepEqual(fs.readdirSync(path.join(project, '.claude', 'skills')), []);
});

test('at user scope a harness without a home folder is skipped unless named with --harness', (t) => {
  const { home } = sandbox(t, { homes: [] });
  const empty = cli(home, ['plan']);
  assert.equal(empty.code, 0);
  assert.deepEqual(empty.actions.map((action) => [action.op, action.kind, action.name]),
    [['skip', 'harness', 'claude'], ['skip', 'harness', 'codex'], ['skip', 'harness', 'copilot']]);
  for (const action of empty.actions) assert.equal(action.detail, 'skipped: not installed (name it with --harness to install anyway)');
  assert.deepEqual(allFiles(home), []);

  fs.mkdirSync(path.join(home, '.codex'));
  const partial = cli(home, ['apply']);
  assert.deepEqual(partial.ops('skip').map((action) => action.name), ['claude', 'copilot']);
  assert.ok(fs.existsSync(path.join(home, '.codex', 'agents', 'runner.toml')));
  assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'routing-kit-placeholder')));
  assert.ok(!fs.existsSync(path.join(home, '.claude')) && !fs.existsSync(path.join(home, '.copilot')));
  // Copilot shares the skills folder; while it is not installed, uninstall keeps the folder and says why.
  const kept = cli(home, ['uninstall', '--apply']);
  assert.match(kept.actions.find((action) => action.kind === 'skill').detail, /also serves copilot \(not installed; name it with --harness/);

  const named = cli(home, ['apply', '--harness', 'copilot']);
  assert.deepEqual(named.ops('skip'), []);
  assert.ok(fs.existsSync(path.join(home, '.copilot', 'agents', 'runner.agent.md')));
  const elsewhere = path.join(path.dirname(home), 'claude-elsewhere');
  fs.mkdirSync(elsewhere);
  assert.ok(cli(home, ['plan', '--claude-home', elsewhere]).ops('write').some((action) => action.path.startsWith(elsewhere)));
  cli(home, ['uninstall', '--apply', '--harness', 'claude,codex,copilot']);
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
