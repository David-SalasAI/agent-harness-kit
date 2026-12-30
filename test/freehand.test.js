// Tests for the Freehand adapter and for hooks (src/hooks.js). Every run uses a scratch home and an empty environment,
// so the real harness homes are never read or written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import freehand from '../src/adapters/freehand.js';
import { executePlan } from '../src/apply.js';
import { prepare, run } from '../src/cli.js';
import { walk } from '../src/files.js';
import { removeLink } from '../src/ownership.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = 'fake-secret-0123456789';
const WINDOWS = process.platform === 'win32';
const TEMP = os.tmpdir();

function removeScratch(root) {
  if (!fs.existsSync(root)) return;
  for (const entry of walk(root).reverse()) if (entry.type === 'link') removeLink(path.join(root, entry.path));
  fs.rmSync(root, { recursive: true, force: true });
}

function write(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (mode !== undefined) fs.chmodSync(file, mode);
}

const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');

/**
 * A scratch home with a Freehand folder, and a source with one role, one skill, global instructions and `hooks`. The kit
 * takes no hooks from a source in the temporary folder, so during the test that folder is another one.
 */
function sandbox(t, { hooks = ['pre_bash.sh', 'post_turn.sh'], harnessHome = '.freehand' } = {}) {
  const root = fs.mkdtempSync(path.join(TEMP, 'harness-kit-freehand-'));
  t.after(() => removeScratch(root));
  t.mock.method(os, 'tmpdir', () => path.join(root, 'tmp'));
  const home = path.join(root, 'home');
  const fh = path.join(home, harnessHome);
  fs.mkdirSync(fh, { recursive: true });
  const source = path.join(root, 'source');
  write(path.join(source, 'roles', 'runner.md'), read(REPO, 'roles', 'runner.md'));
  write(path.join(source, 'skills', 'sample', 'SKILL.md'), '---\nname: sample\ndescription: Sample.\n---\nBody.\n');
  write(path.join(source, 'global', 'AGENTS.md'), '# Global\n');
  for (const name of hooks) write(path.join(source, 'hooks', 'freehand', name), '#!/bin/sh\nexit 0\n', 0o755);
  return { root, home, fh, source, config: path.join(fh, 'config.json'), links: path.join(fh, 'hooks', 'agent-harness-kit') };
}

/** Runs the CLI in process for Freehand alone against the scratch home. */
function cli(box, args, { source = box.source, env = {}, home = ['--home', box.home], json = true } = {}) {
  let out = '';
  let err = '';
  const code = run([...args, '--harness', 'freehand', '--source', source, ...(args[0] === 'doctor' ? [] : ['--skills', 'copy']), ...home, ...(json ? ['--json'] : [])], {
    env, osHome: box.home, cwd: box.home, stdout: (text) => { out += text; }, stderr: (text) => { err += text; },
  });
  const data = json && out ? JSON.parse(out) : null;
  const actions = data?.actions ?? [];
  return { code, out, err, data, hooks: actions.filter((action) => action.kind === 'hook'), actions };
}

/** Plans without executing, so a test can change the disk in between. */
function planOnly(box, command = 'apply') {
  return prepare({ command, options: { home: box.home, source: box.source, skills: 'copy', harness: ['freehand'] }, env: {}, cwd: box.home, osHome: box.home });
}

/** Skips the test on Windows without the right to create file symlinks, as the instruction tests do. */
function needsSymlinks(t, root) {
  const probe = path.join(root, 'probe');
  try { fs.symlinkSync(path.join(root, 'nowhere'), probe, 'file'); } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip(`file symlinks need Developer Mode or elevation here (${error.code})`);
    return false;
  }
  fs.unlinkSync(probe);
  return true;
}

/** Every file, folder and link under a folder with its content or target, for proving that nothing changed. */
function snapshot(dir) {
  return walk(dir).map((entry) => {
    const file = path.join(dir, entry.path);
    return [entry.path, entry.type, entry.type === 'file' ? read(file) : entry.type === 'link' ? fs.readlinkSync(file) : ''];
  });
}

const backups = (box) => fs.readdirSync(box.fh).filter((name) => name.startsWith('config.json.bak-'));
const commandFor = (box, name) => `'${path.join(box.links, name)}'`;
const kitEntry = (box, name) => ({ command: commandFor(box, name), timeout_s: 15 });
const asFreehandWrites = (data) => `${JSON.stringify(data, null, 1)}\n`;

test('first run into an empty home: role commands, skills, instructions link, hook links and their registration', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  const planned = cli(box, ['plan']);
  assert.equal(planned.code, 0, planned.err);
  assert.deepEqual(fs.readdirSync(box.fh), [], 'plan changes nothing');

  const result = cli(box, ['apply']);
  assert.equal(result.code, 0, result.out + result.err);
  const text = read(box.fh, 'commands', 'runner.md');
  assert.match(text, /^---\ndescription: ".+"\nmodel: gpt-6-luna\neffort: low\n---\n\n<!-- GENERATED by agent-harness-kit from roles\/runner\.md /);
  assert.ok(text.endsWith('\n\n$ARGUMENTS\n'));
  assert.ok(fs.existsSync(path.join(box.home, '.agents', 'skills', 'sample', 'SKILL.md')), 'the default home reads the shared skills folder');
  assert.ok(!fs.existsSync(path.join(box.fh, 'skills')));
  assert.equal(read(box.fh, 'AGENTS.md'), '# Global\n');
  assert.ok(fs.lstatSync(path.join(box.fh, 'AGENTS.md')).isSymbolicLink());

  for (const name of ['pre_bash.sh', 'post_turn.sh']) {
    assert.equal(fs.realpathSync.native(path.join(box.links, name)), fs.realpathSync.native(path.join(box.source, 'hooks', 'freehand', name)));
  }
  assert.equal(read(box.config), asFreehandWrites({ hooks: { post_turn: [kitEntry(box, 'post_turn.sh')], pre_bash: [kitEntry(box, 'pre_bash.sh')] } }));
  if (!WINDOWS) assert.equal(fs.statSync(box.config).mode & 0o777, 0o600);
  assert.deepEqual(backups(box), [], 'there was nothing to back up');
  // The links come before the settings that name them.
  assert.deepEqual(result.hooks.map((action) => [action.op, action.name]), [['link', 'post_turn.sh'], ['link', 'pre_bash.sh'], ['write', 'config.json']]);
  assert.match(result.hooks[2].detail, /register post_turn, pre_bash/);
});

test('a second apply plans no change and makes no backup, also after the user changed a timeout', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  write(box.config, asFreehandWrites({ model: 'x' }));
  assert.equal(cli(box, ['apply']).code, 0);
  assert.equal(backups(box).length, 1);
  const data = JSON.parse(read(box.config));
  data.hooks.pre_bash[0].timeout_s = 60;
  write(box.config, asFreehandWrites(data));
  const before = snapshot(box.home);
  const again = cli(box, ['apply']);
  assert.equal(again.code, 0, again.err);
  assert.deepEqual(again.actions.filter((action) => action.op !== 'ok'), []);
  assert.deepEqual(snapshot(box.home), before);
});

test('existing settings survive apply and uninstall in order, and a secret is never printed', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  const original = asFreehandWrites({
    model: 'gpt-x', name: 'caf\u00e9',
    mcp_servers: { files: { env: { TOKEN: SECRET } } },
    hooks: { post_bash: '~/log.sh', pre_bash: ['~/check.sh'] },
    effort: 'high',
  }).replace('"model"', '"big": 12345678901234567890,\n "ratio": 1.0,\n "z": {\n  "b": 1,\n  "2": 2,\n  "1": 1\n },\n "model"');
  write(box.config, original, 0o640);
  let printed = '';
  const step = (args, options) => {
    const result = cli(box, args, options);
    assert.equal(result.code, 0, result.out + result.err);
    printed += result.out + result.err;
  };
  step(['plan']);
  step(['apply']);
  const applied = JSON.parse(read(box.config));
  assert.deepEqual(applied.hooks, { post_bash: '~/log.sh', pre_bash: ['~/check.sh', kitEntry(box, 'pre_bash.sh')], post_turn: [kitEntry(box, 'post_turn.sh')] });
  if (!WINDOWS) assert.equal(fs.statSync(box.config).mode & 0o777, 0o640);
  const [backup] = backups(box);
  assert.match(backup, /^config\.json\.bak-\d{8}-\d{6}$/);
  assert.equal(read(box.fh, backup), original);
  if (!WINDOWS) assert.equal(fs.statSync(path.join(box.fh, backup)).mode & 0o777, 0o640);
  step(['doctor']);
  step(['doctor'], { json: false });
  step(['uninstall', '--apply'], { json: false });
  // Byte for byte: key order (number-like keys too), long numbers and 1.0 are what the user had.
  assert.equal(read(box.config), original);
  assert.ok(!fs.existsSync(box.links), 'the kit\'s empty hooks folder is gone');
  assert.ok(!printed.includes(SECRET));
});

test('a single hook of the user becomes the first item of a list, unchanged, and stays the only one after uninstall', (t) => {
  for (const own of ['~/check.sh', { command: '~/check.sh', timeout_s: 5 }]) {
    const box = sandbox(t);
    if (!needsSymlinks(t, box.root)) return;
    write(box.config, asFreehandWrites({ token: SECRET, hooks: { pre_bash: own }, model: 'x' }));
    assert.equal(cli(box, ['apply']).code, 0);
    assert.deepEqual(JSON.parse(read(box.config)).hooks.pre_bash, [own, kitEntry(box, 'pre_bash.sh')]);
    assert.equal(cli(box, ['uninstall', '--apply']).code, 0);
    assert.equal(read(box.config), asFreehandWrites({ token: SECRET, hooks: { pre_bash: [own] }, model: 'x' }));
  }
});

test('only the exact quoted path of the event\'s own file, directly inside the kit\'s folder, is the kit\'s entry', (t) => {
  const box = sandbox(t, { hooks: [] });
  const file = path.join(box.links, 'pre_bash.sh');
  const users = [
    file, `${commandFor(box, 'pre_bash.sh')} --strict`, `'${path.join(box.links, 'sub', 'pre_bash.sh')}'`, `'${path.join(box.fh, 'hooks', 'pre_bash.sh')}'`,
    `'${[box.links, '..', '..', 'hooks', 'agent-harness-kit', 'pre_bash.sh'].join(path.sep)}'`, { command: `"${file}"` }, { note: commandFor(box, 'x.sh') }, 7, null,
    kitEntry(box, 'x.sh'), commandFor(box, 'post_turn.sh'), ` ${commandFor(box, 'pre_bash.sh')}`,
  ];
  write(box.config, asFreehandWrites({ hooks: { post_bash: [kitEntry(box, 'pre_bash.sh')], pre_bash: users } }));
  const before = read(box.config);
  assert.equal(cli(box, ['uninstall', '--apply']).code, 0);
  assert.equal(read(box.config), before);
  // With exact entries added, in either form and under any event, those alone are removed.
  write(box.config, asFreehandWrites({ hooks: {
    post_turn: [kitEntry(box, 'post_turn.sh')], post_bash: [kitEntry(box, 'pre_bash.sh')], pre_bash: [commandFor(box, 'pre_bash.sh'), ...users, kitEntry(box, 'pre_bash.py')],
  } }));
  const removed = cli(box, ['uninstall', '--apply']);
  assert.equal(removed.code, 0, removed.out);
  assert.equal(read(box.config), before);
});

test('invalid settings are left alone with a reason that quotes nothing, and no hook is linked', (t) => {
  const cases = [
    [`{"token": ${SECRET}}`, /is not valid JSON/], [`["${SECRET}"]`, /does not hold a JSON object/],
    [`{"hooks": ["${SECRET}"]}`, /"hooks" value that is not an object/], [`{"hooks": {"pre_bash": 5}, "k": "${SECRET}"}`, /pre_bash that is not a hook/],
    [`{"hooks": {}, "hooks": {"k": "${SECRET}"}}`, /more than once/],
    [`{"hooks": {"pre_bash": "a", "pre_bash": "${SECRET}"}}`, /holds an event under "hooks" more than once/],
    [Buffer.from(`{"model": "\xff", "k": "${SECRET}"}`, 'latin1'), /is not valid UTF-8/],
  ];
  for (const [text, reason] of cases) {
    const box = sandbox(t);
    write(box.config, text);
    fs.rmSync(path.join(box.source, 'global'), { recursive: true });
    const result = cli(box, ['apply']);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(result.hooks.map((action) => [action.op, action.name]), [['skip', 'config.json']]);
    assert.match(result.hooks[0].detail, reason);
    assert.deepEqual(fs.readFileSync(box.config), Buffer.from(text));
    assert.ok(!fs.existsSync(path.join(box.fh, 'hooks')));
    assert.deepEqual(backups(box), []);
    // Not even the few characters a JSON parser quotes around an error.
    assert.ok(!(result.out + result.err).includes(SECRET.slice(0, 8)));
  }
});

test('settings changed after planning are not written, and a link they still name is kept on uninstall', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  const changed = asFreehandWrites({ model: 'changed meanwhile' });
  // The file appeared, then changed, between plan and apply.
  for (const before of [null, asFreehandWrites({ model: 'x' })]) {
    if (before === null) fs.rmSync(box.config, { force: true }); else write(box.config, before);
    const { actions, ctx } = planOnly(box);
    write(box.config, changed);
    const failed = executePlan(actions, ctx).filter((result) => result.error);
    assert.deepEqual(failed.map((result) => [result.action.name, result.error]), [['config.json', 'changed since it was planned; left alone']]);
    assert.equal(read(box.config), changed);
  }
  assert.deepEqual(fs.readdirSync(box.fh).filter((name) => /bak|tmp/.test(name)), [], 'no backup and no temporary file');

  assert.equal(cli(box, ['apply']).code, 0);
  const { actions, ctx } = planOnly(box, 'uninstall');
  const registered = read(box.config).replace('changed meanwhile', 'changed again');
  write(box.config, registered);
  const errors = executePlan(actions, ctx).filter((result) => result.error);
  assert.deepEqual(errors.map((result) => result.action.name), ['config.json', 'post_turn.sh', 'pre_bash.sh']);
  assert.match(errors[1].error, /kept: config\.json still runs it/);
  assert.equal(read(box.config), registered);
  assert.ok(fs.existsSync(path.join(box.links, 'pre_bash.sh')), 'a registered hook keeps its file');
});

test('settings that change while they are being written are not replaced', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  write(box.config, asFreehandWrites({ model: 'x' }));
  const { actions, ctx } = planOnly(box);
  const changed = asFreehandWrites({ model: 'saved by Freehand' });
  const copy = fs.copyFileSync;
  t.mock.method(fs, 'copyFileSync', (from, to, ...rest) => {
    copy(from, to, ...rest);
    if (from === box.config) fs.writeFileSync(box.config, changed);
  });
  const failed = executePlan(actions, ctx).filter((result) => result.error);
  assert.deepEqual(failed.map((result) => result.error), ['changed since it was planned; left alone']);
  assert.equal(read(box.config), changed);
  assert.deepEqual(fs.readdirSync(box.fh).filter((name) => /bak|tmp/.test(name)), []);
});

test('settings that a scanner briefly holds open on Windows are still written, unless they change meanwhile', { skip: !WINDOWS && 'the retry applies to Windows only' }, (t) => {
  const rename = fs.renameSync;
  for (const meanwhile of [null, asFreehandWrites({ model: 'saved by Freehand' })]) {
    const box = sandbox(t);
    if (!needsSymlinks(t, box.root)) return;
    write(box.config, asFreehandWrites({ model: 'x' }));
    const { actions, ctx } = planOnly(box);
    let refused = 0;
    t.mock.method(fs, 'renameSync', (from, to) => {
      if (to === box.config && refused < 2) {
        refused += 1;
        if (meanwhile) fs.writeFileSync(box.config, meanwhile);
        throw Object.assign(new Error('busy'), { code: 'EPERM' });
      }
      return rename.call(fs, from, to);
    });
    const failed = executePlan(actions, ctx).filter((result) => result.error);
    t.mock.restoreAll();
    assert.deepEqual(failed.map((result) => result.error), meanwhile ? ['changed since it was planned; left alone'] : []);
    if (meanwhile) assert.equal(read(box.config), meanwhile);
    else assert.match(read(box.config), /pre_bash\.sh/);
  }
});

test('a hook that could not be linked is not registered', (t) => {
  const box = sandbox(t);
  const { actions, ctx } = planOnly(box);
  t.mock.method(fs, 'symlinkSync', () => { throw Object.assign(new Error('no'), { code: 'EPERM' }); });
  const failed = executePlan(actions, ctx).filter((result) => result.action.kind === 'hook');
  assert.ok(failed.every((result) => result.error), 'links and settings all fail');
  assert.match(failed[0].error, /could not create symlink \(EPERM\)/);
  if (WINDOWS) assert.match(failed[0].error, /Developer Mode/);
  assert.match(failed.at(-1).error, /is not in place/);
  assert.ok(!fs.existsSync(box.config));
});

test('a config.json that is a link or a folder is left alone, and no hook is linked', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  const real = path.join(box.root, 'dotfiles.json');
  write(real, '{}\n');
  fs.symlinkSync(real, box.config, 'file');
  const linked = cli(box, ['apply']);
  assert.match(linked.hooks[0].detail, /is a symbolic link/);
  assert.equal(linked.hooks.length, 1);
  assert.equal(read(real), '{}\n');
  assert.ok(fs.lstatSync(box.config).isSymbolicLink());
  fs.unlinkSync(box.config);
  fs.mkdirSync(box.config);
  const folder = cli(box, ['apply']);
  assert.match(folder.hooks[0].detail, /is not a regular file/);
  assert.ok(!fs.existsSync(path.join(box.fh, 'hooks')));
});

test('a foreign file or link at a hook path is neither replaced, registered nor removed', (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh'] });
  const hook = path.join(box.links, 'pre_bash.sh');
  write(hook, 'mine\n');
  const result = cli(box, ['apply']);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.hooks.map((action) => [action.op, action.name]), [['skip', 'pre_bash.sh']]);
  assert.ok(!fs.existsSync(box.config), 'nothing registered');
  assert.equal(cli(box, ['uninstall', '--apply']).code, 0);
  assert.equal(read(hook), 'mine\n');

  if (!needsSymlinks(t, box.root)) return;
  const other = path.join(box.root, 'elsewhere', 'pre_bash.sh');
  write(other, 'other\n', 0o755);
  fs.unlinkSync(hook);
  fs.symlinkSync(other, hook, 'file');
  assert.equal(cli(box, ['apply']).hooks[0].op, 'skip');
  cli(box, ['uninstall', '--apply']);
  assert.equal(fs.realpathSync.native(hook), fs.realpathSync.native(other));

  // One that appears after planning is not touched either.
  fs.unlinkSync(hook);
  const { actions, ctx } = planOnly(box);
  write(hook, 'appeared\n');
  assert.equal(executePlan(actions, ctx).filter((item) => item.error).length, 2, 'the link and the registration');
  assert.equal(read(hook), 'appeared\n');
  assert.ok(!fs.existsSync(box.config));
});

test('a hooks folder that is a link is left alone, and nothing is written through it', (t) => {
  const box = sandbox(t);
  const target = path.join(box.root, 'target');
  fs.mkdirSync(target);
  const { actions, ctx } = planOnly(box);
  fs.mkdirSync(path.dirname(box.links));
  fs.symlinkSync(target, box.links, 'junction');
  assert.match(cli(box, ['apply']).hooks[0].detail, /not a plain folder/);
  assert.ok(executePlan(actions, ctx).filter((item) => item.action.kind === 'hook').every((item) => /no longer a plain folder/.test(item.error)));
  assert.deepEqual(fs.readdirSync(target), []);
  assert.ok(!fs.existsSync(box.config));
});

test('a wrong file in the hooks source stops the run before anything is written', (t) => {
  const cases = [['pre_bsh.sh', /"pre_bsh" is not a Freehand hook event/], ['README.md', /"README" is not/], ['pre_bash.py', /a second file for the event pre_bash/]];
  for (const [name, message] of cases) {
    const box = sandbox(t);
    write(path.join(box.source, 'hooks', 'freehand', name), 'x\n', 0o755);
    const result = cli(box, ['apply']);
    assert.equal(result.code, 1);
    assert.match(result.err, message);
    assert.deepEqual(fs.readdirSync(box.home), ['.freehand']);
    assert.deepEqual(fs.readdirSync(box.fh), []);
    // Uninstall does not read the source's hooks, so it still works.
    assert.equal(cli(box, ['uninstall', '--apply']).code, 0);
  }
  const box = sandbox(t);
  fs.mkdirSync(path.join(box.source, 'hooks', 'freehand', 'lib'));
  assert.equal(cli(box, ['plan']).code, 0, 'a subfolder is ignored');
});

test('a source hook that is not executable is an error that names it', { skip: WINDOWS && 'Windows has no executable bit' }, (t) => {
  const box = sandbox(t);
  fs.chmodSync(path.join(box.source, 'hooks', 'freehand', 'pre_bash.sh'), 0o644);
  const result = cli(box, ['apply']);
  assert.equal(result.code, 1);
  assert.match(result.err, /pre_bash\.sh: not executable/);
  assert.deepEqual(fs.readdirSync(box.fh), []);
});

test('a source without hooks removes what the kit registered before, and touches nothing when there is nothing', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  const text = '{"model":"x"}';
  write(box.config, text);
  assert.deepEqual(cli(box, ['apply'], { source: REPO }).hooks, [], 'the built-in source ships no hooks');
  assert.equal(read(box.config), text);

  assert.equal(cli(box, ['apply']).code, 0);
  // The whole source is gone, so the links are broken; another source without hooks still cleans up, settings first.
  fs.rmSync(path.join(box.source, 'hooks'), { recursive: true });
  const result = cli(box, ['apply']);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(result.hooks.map((action) => [action.op, action.name]), [['write', 'config.json'], ['remove', 'post_turn.sh'], ['remove', 'pre_bash.sh']]);
  assert.equal(read(box.config), asFreehandWrites({ model: 'x' }));
  assert.ok(!fs.existsSync(box.links));
});

test('a hook renamed in the source, or shipped by another source, replaces the old one', (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh'] });
  if (!needsSymlinks(t, box.root)) return;
  assert.equal(cli(box, ['apply']).code, 0);
  const moved = path.join(box.root, 'moved');
  fs.renameSync(box.source, moved);
  assert.equal(cli(box, ['apply'], { source: moved }).code, 0);
  const link = path.join(box.links, 'pre_bash.sh');
  assert.equal(fs.realpathSync.native(link), fs.realpathSync.native(path.join(moved, 'hooks', 'freehand', 'pre_bash.sh')));
  assert.deepEqual(fs.readdirSync(box.links), ['pre_bash.sh'], 'no temporary link is left');

  fs.renameSync(path.join(moved, 'hooks', 'freehand', 'pre_bash.sh'), path.join(moved, 'hooks', 'freehand', 'pre_bash.py'));
  assert.equal(cli(box, ['apply'], { source: moved }).code, 0);
  assert.deepEqual(fs.readdirSync(box.links), ['pre_bash.py']);
  assert.deepEqual(JSON.parse(read(box.config)).hooks, { pre_bash: [kitEntry(box, 'pre_bash.py')] });
});

test('uninstall keeps a link that a hook the user changed still runs', (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh'] });
  if (!needsSymlinks(t, box.root)) return;
  assert.equal(cli(box, ['apply']).code, 0);
  const text = asFreehandWrites({ hooks: { pre_bash: ['~/.freehand/hooks/agent-harness-kit/pre_bash.sh --strict'] } });
  write(box.config, text);
  const result = cli(box, ['uninstall', '--apply']);
  assert.match(result.hooks[0].detail, /kept: an entry of yours under pre_bash in config\.json mentions the kit's hooks folder/);
  assert.equal(read(box.config), text);
  assert.ok(fs.existsSync(path.join(box.links, 'pre_bash.sh')));
});

test('a home with a quote and a space in its name is quoted for sh and recognised again', (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh'], harnessHome: 'it\'s a home' });
  if (!needsSymlinks(t, box.root)) return;
  const home = ['--home', box.home, '--freehand-home', box.fh];
  assert.equal(cli(box, ['apply'], { home }).code, 0);
  const { command } = JSON.parse(read(box.config)).hooks.pre_bash[0];
  assert.equal(command, `'${path.join(box.links, 'pre_bash.sh').replace('\'', '\'\\\'\'')}'`);
  assert.deepEqual(cli(box, ['apply'], { home }).hooks.map((action) => action.op), ['ok', 'ok']);
  assert.equal(cli(box, ['uninstall', '--apply'], { home }).code, 0);
  assert.equal(read(box.config), '{}\n');
});

test('credentials are never opened: auth.json and copilot-sdk stay as they are', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  write(path.join(box.fh, 'auth.json'), SECRET, 0o000);
  write(path.join(box.fh, 'copilot-sdk', 'token.json'), SECRET, 0o000);
  const opened = [];
  for (const name of ['readFileSync', 'openSync', 'readdirSync', 'copyFileSync', 'renameSync', 'rmSync', 'unlinkSync', 'writeFileSync', 'chmodSync']) {
    const original = fs[name];
    t.mock.method(fs, name, (...args) => {
      opened.push(...args.slice(0, 2).filter((arg) => typeof arg === 'string' && /[\\/](auth\.json|copilot-sdk)/.test(arg)));
      return original.apply(fs, args);
    });
  }
  let printed = '';
  for (const args of [['plan'], ['apply'], ['apply'], ['doctor'], ['uninstall', '--apply']]) {
    const result = cli(box, args);
    assert.equal(result.code, 0, result.out + result.err);
    printed += result.out + result.err;
  }
  assert.deepEqual(opened, []);
  t.mock.restoreAll();
  assert.ok(!printed.includes(SECRET));
  for (const file of [path.join(box.fh, 'auth.json'), path.join(box.fh, 'copilot-sdk', 'token.json')]) {
    fs.chmodSync(file, 0o600);
    assert.equal(read(file), SECRET);
  }
});

test('a relocated Freehand home gets its skills in its own folder; the default home shares ~/.agents/skills', (t) => {
  const box = sandbox(t, { hooks: [], harnessHome: 'elsewhere' });
  fs.rmSync(path.join(box.source, 'global'), { recursive: true });
  // By flag, and by Freehand's own variable (only without --home, so the user's home is given in process).
  for (const options of [{ home: ['--home', box.home, '--freehand-home', box.fh] }, { home: [], env: { FREEHAND_HOME: box.fh, APPDATA: box.root } }]) {
    const result = cli(box, ['apply'], options);
    assert.equal(result.code, 0, result.err);
    assert.ok(fs.existsSync(path.join(box.fh, 'skills', 'sample', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(box.fh, 'commands', 'runner.md')));
    assert.deepEqual(cli(box, ['doctor'], options).data.skillsHealth.map((item) => path.basename(path.dirname(item.dir))), ['elsewhere']);
    assert.equal(cli(box, ['uninstall', '--apply'], options).code, 0);
    assert.deepEqual(fs.readdirSync(path.join(box.fh, 'skills')), []);
  }
  assert.ok(!fs.existsSync(path.join(box.home, '.agents')) && !fs.existsSync(path.join(box.home, '.freehand')));
  // Naming the default home explicitly changes nothing.
  assert.equal(cli(box, ['apply'], { home: ['--home', box.home, '--freehand-home', path.join(box.home, '.freehand')] }).code, 0);
  assert.ok(fs.existsSync(path.join(box.home, '.agents', 'skills', 'sample')));
});

test('project scope writes commands and skills into the repository, and no hooks or settings', (t) => {
  const box = sandbox(t);
  const project = path.join(box.root, 'repo');
  fs.mkdirSync(project);
  const result = cli(box, ['apply', '--scope', 'project', '--project', project]);
  assert.equal(result.code, 0, result.err);
  assert.ok(fs.existsSync(path.join(project, '.freehand', 'commands', 'runner.md')));
  assert.ok(fs.existsSync(path.join(project, '.agents', 'skills', 'sample', 'SKILL.md')));
  assert.deepEqual(fs.readdirSync(path.join(project, '.freehand')), ['commands']);
  assert.deepEqual(fs.readdirSync(box.fh), []);
});

test('render: null model and effort write no line, and a body with its own $ARGUMENTS gets no second one', () => {
  const role = { name: 'helper', description: 'Helps: "always".', body: 'Do $ARGUMENTS now.' };
  const text = freehand.render({ role, model: null, effort: null });
  assert.equal(text, '---\ndescription: "Helps: \\"always\\"."\n---\n\n<!-- GENERATED by agent-harness-kit from roles/helper.md - edit the source, not this file -->\n\nDo $ARGUMENTS now.\n');
  assert.ok(freehand.isGenerated(text, 'helper') && !freehand.isGenerated(text, 'other'));
  assert.throws(() => freehand.render({ role: { ...role, name: 'a'.repeat(41) }, model: null, effort: null }), /at most 40 characters/);
});

test('doctor: a registered hook without a usable file is an error; unregistered hooks and long instructions are warnings', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  write(path.join(box.source, 'global', 'AGENTS.md'), '\u{1F600}'.repeat(40000));
  const fresh = cli(box, ['doctor']);
  assert.equal(fresh.code, 0, fresh.out);
  assert.ok(fresh.data.warnings.some((text) => /not registered: post_turn, pre_bash/.test(text)));
  assert.ok(!fresh.data.warnings.some((text) => /40000/.test(text)), 'characters are counted, not bytes');

  assert.equal(cli(box, ['apply']).code, 0);
  const healthy = cli(box, ['doctor']);
  assert.equal(healthy.code, 0, healthy.out);
  assert.ok(!healthy.data.warnings.some((text) => /registered/.test(text)));
  assert.match(cli(box, ['doctor'], { json: false }).out, /Registered hooks\n +ok +Freehand post_turn: /);

  write(path.join(box.source, 'global', 'AGENTS.md'), 'x'.repeat(40001));
  assert.ok(cli(box, ['doctor']).data.warnings.some((text) => /first 40000 characters .* has 40001/.test(text)));

  fs.rmSync(path.join(box.source, 'hooks'), { recursive: true });
  fs.unlinkSync(path.join(box.links, 'post_turn.sh'));
  const broken = cli(box, ['doctor']);
  assert.equal(broken.code, 1);
  assert.ok(broken.data.errors.some((text) => /hook post_turn is registered but its file is missing/.test(text)));
  assert.ok(broken.data.errors.some((text) => /hook pre_bash is registered but its file is a broken link: .* blocks every command/.test(text)));
});

test('doctor: a registered hook that is no longer executable is an error', { skip: WINDOWS && 'Windows has no executable bit' }, (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh'] });
  assert.equal(cli(box, ['apply']).code, 0);
  fs.chmodSync(path.join(box.source, 'hooks', 'freehand', 'pre_bash.sh'), 0o644);
  const result = cli(box, ['doctor']);
  assert.equal(result.code, 1);
  assert.ok(result.data.errors.some((text) => /hook pre_bash is registered but its file is not executable/.test(text)));
});

/** The folder the kit's hooks have in another home, and the entry that home's kit wrote for a hook. */
function otherHome(box, name) {
  const links = path.join(box.root, 'old', '.freehand', 'hooks', 'agent-harness-kit');
  return { file: path.join(links, name), entry: { command: `'${path.join(links, name)}'`, timeout_s: 15 } };
}

test('an entry of the kit for another home is replaced, removed and reported only when its file is gone', (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh'] });
  if (!needsSymlinks(t, box.root)) return;
  const { file, entry } = otherHome(box, 'pre_bash.sh');
  const post = otherHome(box, 'post_turn.sh').entry;
  // Not the kit's, though their files are gone too: another event's name, an argument, another folder.
  const users = [post, `${entry.command} --strict`, `'${path.join(box.root, 'old', 'pre_bash.sh')}'`];
  const before = asFreehandWrites({ hooks: { post_turn: [post], pre_bash: [entry, ...users] } });
  const dead = () => cli(box, ['doctor']).data.errors.filter((text) => text.includes(file));
  const unchecked = () => cli(box, ['doctor']).data.warnings.filter((text) => /hook pre_bash: an entry that is not the kit's .*If its file is gone, Freehand blocks every command/.test(text));
  for (const state of ['missing', 'a broken link']) {
    write(box.config, before);
    if (state !== 'missing') {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.symlinkSync(path.join(box.root, 'nowhere', 'pre_bash.sh'), file, 'file');
    }
    assert.equal(dead().length, 1);
    assert.equal(unchecked().length, 2, 'the other event\'s name and the argument');
    assert.ok(cli(box, ['doctor']).data.warnings.some((text) => /hooks in the source are not registered: pre_bash\. Run apply/.test(text)), 'another home\'s entry does not count as this one\'s');
    assert.ok(dead()[0].includes(`hook pre_bash is registered but its file is ${state}: `) && dead()[0].includes('blocks every command'));
    assert.equal(cli(box, ['apply']).code, 0);
    assert.deepEqual(JSON.parse(read(box.config)).hooks, { pre_bash: [...users, kitEntry(box, 'pre_bash.sh')] });
    assert.deepEqual(dead(), []);
    write(box.config, before);
    assert.equal(cli(box, ['uninstall', '--apply']).code, 0);
    assert.deepEqual(JSON.parse(read(box.config)).hooks, { pre_bash: users });
  }
  // Something is there: the entry stays, beside this home's own, and doctor says whether it can run.
  fs.unlinkSync(file);
  const states = [['ok', () => write(file, '#!/bin/sh\n', 0o755)], ['not a regular file', () => fs.mkdirSync(file)]];
  if (!WINDOWS) states.push(['not executable', () => write(file, '#!/bin/sh\n', 0o644)]);
  for (const [status, make] of states) {
    make();
    write(box.config, asFreehandWrites({ hooks: { pre_bash: [entry] } }));
    assert.deepEqual(dead().map((text) => text.includes(`its file is ${status}: `)), status === 'ok' ? [] : [true]);
    const result = cli(box, ['apply']);
    assert.equal(result.code, 0);
    assert.match(result.hooks.find((action) => action.name === 'config.json').detail, /another entry under pre_bash also mentions the kit's hooks folder and was left alone/);
    assert.deepEqual(JSON.parse(read(box.config)).hooks, { pre_bash: [entry, kitEntry(box, 'pre_bash.sh')] });
    const { hooks, warnings } = cli(box, ['doctor']).data;
    assert.deepEqual(hooks[0].registered.map((item) => item.path), [path.join(box.links, 'pre_bash.sh')], 'only this home\'s own');
    assert.equal(warnings.filter((text) => text.includes(`hook pre_bash: an entry runs a file in another home: ${file}. `) && /Remove the entry if this home/.test(text)).length, status === 'ok' ? 1 : 0);
    assert.equal(cli(box, ['uninstall', '--apply']).code, 0);
    assert.deepEqual(JSON.parse(read(box.config)).hooks, { pre_bash: [entry] });
    fs.rmSync(file, { recursive: true });
  }
});

test('an entry of the user\'s that mentions the kit\'s folder is never changed, never counts as the kit\'s, and keeps the links', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  const file = path.join(box.links, 'pre_bash.sh');
  const mine = path.join(box.links, 'mine.sh');
  const cases = [
    `"${file}"`, file, '~/.freehand/hooks/agent-harness-kit/pre_bash.sh', `echo '${file}'`, { command: `${commandFor(box, 'pre_bash.sh')} -v`, timeout_s: 5 },
    `cd '${box.links}' && ./pre_bash.sh`, commandFor(box, 'mine.sh'),
    `"${file.replace(/[\\/]/g, '\\\\')}"`, `"${file.toUpperCase()}"`, // as Git Bash on Windows needs it; another letter case
  ].map((own) => ['pre_bash', own]);
  cases.push(['post_bash', kitEntry(box, 'pre_bash.sh')]); // the kit's entry copied under another event
  for (const [event, own] of cases) {
    const users = { [event]: [own] };
    if (own === commandFor(box, 'mine.sh')) write(mine, '#!/bin/sh\n', 0o755);
    write(box.config, asFreehandWrites({ hooks: users }));
    const result = cli(box, ['apply']);
    assert.equal(result.code, 0, result.out);
    // The kit's own entry is added all the same: a check that runs twice is harmless, one that does not run is not.
    const applied = JSON.parse(read(box.config)).hooks;
    assert.deepEqual(applied.pre_bash, [...(users.pre_bash ?? []), kitEntry(box, 'pre_bash.sh')]);
    assert.deepEqual(applied[event][0], own);
    const { detail } = result.hooks.find((action) => action.name === 'config.json');
    assert.equal(/another entry under pre_bash also mentions the kit's hooks folder and was left alone/.test(detail), event === 'pre_bash', detail);
    assert.equal(cli(box, ['apply']).hooks.find((action) => action.name === 'config.json').op, 'ok');

    const warned = () => cli(box, ['doctor']).data.warnings.filter((text) => text.includes(`hook ${event}: an entry that is not the kit's mentions the kit's hooks folder`));
    const healthy = cli(box, ['doctor']);
    assert.equal(healthy.code, 0, healthy.out);
    assert.equal(warned().length, 1);
    assert.equal(/The kit does not check or change it\. If its file is gone, Freehand blocks every command/.test(warned()[0]), event === 'pre_bash');
    assert.deepEqual(healthy.data.hooks[0].registered.map((item) => item.event).sort(), ['post_turn', 'pre_bash'], 'only the kit\'s own are reported as ok');

    // Neither a source without hooks nor uninstall removes a link while the entry may run it.
    for (const [args, options] of [[['apply'], { source: REPO }], [['uninstall', '--apply'], {}]]) {
      const removed = cli(box, args, options);
      assert.equal(removed.code, 0, removed.out);
      assert.deepEqual(JSON.parse(read(box.config)).hooks, users);
      const links = removed.hooks.filter((action) => ['post_turn.sh', 'pre_bash.sh'].includes(action.name));
      assert.deepEqual(links.map((action) => action.op), ['skip', 'skip']);
      for (const link of links) assert.match(link.detail, new RegExp(`kept: an entry of yours under ${event} in config\\.json mentions the kit's hooks folder`));
      assert.ok(fs.existsSync(file));
    }

    // Its file is gone: still a warning, because what the entry runs is not known.
    fs.unlinkSync(file);
    const broken = cli(box, ['doctor']);
    assert.equal(broken.code, 0, broken.out);
    assert.equal(warned().length, 1);
    assert.deepEqual(broken.data.hooks[0].registered, []);
    if (fs.existsSync(mine)) {
      assert.equal(cli(box, ['uninstall', '--apply']).code, 0);
      assert.ok(fs.existsSync(mine));
      fs.unlinkSync(mine);
    }
  }
  // Once the entry is gone, so are the links.
  write(box.config, '{}\n');
  assert.equal(cli(box, ['uninstall', '--apply']).code, 0);
  assert.ok(!fs.existsSync(box.links));
});

test('an entry of the kit\'s that should go but is in settings the kit cannot change is named, also without a hooks folder', (t) => {
  const box = sandbox(t, { hooks: [] });
  if (!needsSymlinks(t, box.root)) return;
  const real = path.join(box.root, 'dotfiles.json');
  fs.symlinkSync(real, box.config, 'file');
  const runs = [['apply'], ['uninstall', '--apply']];
  const text = asFreehandWrites({ hooks: { pre_bash: [kitEntry(box, 'pre_bash.sh')] } });
  write(real, text);
  for (const args of runs) {
    const { code, hooks } = cli(box, args);
    assert.equal(code, 0);
    assert.deepEqual(hooks.map((action) => [action.op, action.name]), [['skip', 'config.json']]);
    assert.match(hooks[0].detail, /is a symbolic link; .* The kit's entry under pre_bash should go but stays: remove it yourself/);
    assert.equal(read(real), text);
  }
  // Nothing of the kit's in it: nothing to say.
  write(real, asFreehandWrites({ hooks: { pre_bash: ['~/check.sh'] } }));
  for (const args of runs) assert.deepEqual(cli(box, args).hooks, []);
  // What cannot be read may hold one.
  fs.unlinkSync(box.config);
  write(box.config, '{');
  for (const args of runs) assert.match(cli(box, args).hooks[0].detail, /is not valid JSON; .* If it holds an entry of the kit's, that entry stays/);
});

test('doctor checks the hooks in a config.json that is a link', (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh'] });
  if (!needsSymlinks(t, box.root)) return;
  assert.equal(cli(box, ['apply']).code, 0);
  const real = path.join(box.root, 'dotfiles.json');
  fs.renameSync(box.config, real);
  fs.symlinkSync(real, box.config, 'file');
  const healthy = cli(box, ['doctor']);
  assert.equal(healthy.code, 0, healthy.out);
  assert.deepEqual(healthy.data.hooks[0].registered.map((item) => item.status), ['ok']);
  assert.ok(healthy.data.warnings.some((text) => /config\.json is a symbolic link, so the kit cannot change the hooks in it/.test(text)));
  fs.rmSync(box.links, { recursive: true });
  const broken = cli(box, ['doctor']);
  assert.equal(broken.code, 1);
  assert.ok(broken.data.errors.some((text) => /hook pre_bash is registered but its file is missing: .* blocks every command/.test(text)));
});

test('doctor counts characters as Freehand does, with CRLF as one, and in the source while nothing is installed', (t) => {
  const box = sandbox(t, { hooks: [] });
  const warned = () => cli(box, ['doctor']).data.warnings.filter((text) => /first 40000 characters/.test(text));
  write(path.join(box.source, 'global', 'AGENTS.md'), 'x\r\n'.repeat(20000));
  assert.deepEqual(warned(), []);
  write(path.join(box.source, 'global', 'AGENTS.md'), `${'x\r\n'.repeat(20000)}y`);
  assert.ok(!fs.existsSync(path.join(box.fh, 'AGENTS.md')));
  assert.equal(warned().length, 1);
  assert.match(warned()[0], /this one has 40001: /);
});

test('a role name Freehand cannot use is skipped for Freehand only', (t) => {
  const box = sandbox(t, { hooks: [] });
  fs.rmSync(path.join(box.source, 'global'), { recursive: true });
  const name = 'a'.repeat(41);
  write(path.join(box.source, 'roles', `${name}.md`), read(REPO, 'roles', 'runner.md').replace('name: runner', `name: ${name}`));
  let out = '';
  const code = run(['apply', '--harness', 'codex,freehand', '--source', box.source, '--skills', 'copy', '--home', box.home, '--json'], {
    env: {}, osHome: box.home, cwd: box.home, stdout: (text) => { out += text; }, stderr: (text) => { out += text; },
  });
  assert.equal(code, 0, out);
  const skipped = JSON.parse(out).actions.filter((action) => action.op === 'skip');
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].path, path.join(box.fh, 'commands', `${name}.md`));
  assert.match(skipped[0].detail, /a Freehand command name has at most 40 characters/);
  assert.ok(fs.existsSync(path.join(box.home, '.codex', 'agents', `${name}.toml`)));
  assert.deepEqual(fs.readdirSync(path.join(box.fh, 'commands')), ['runner.md']);
});

test('a temporary source gets no hook linked or registered, and entries from before stay', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  const cached = path.join(box.root, 'node_modules', 'source');
  fs.cpSync(box.source, cached, { recursive: true });
  fs.rmSync(path.join(cached, 'global'), { recursive: true });
  const first = cli(box, ['apply'], { source: cached });
  assert.equal(first.code, 0, first.err);
  assert.deepEqual(first.hooks.map((action) => action.op), ['skip']);
  assert.match(first.hooks[0].detail, /no hook was linked, registered or removed: the source is in node_modules/);
  assert.ok(!fs.existsSync(box.config) && !fs.existsSync(path.join(box.fh, 'hooks')));
  assert.ok(cli(box, ['doctor'], { source: cached }).data.warnings.some((text) => /not registered: .* use a folder that stays/.test(text)));

  assert.equal(cli(box, ['apply']).code, 0);
  const before = [read(box.config), snapshot(box.links)];
  fs.unlinkSync(path.join(cached, 'hooks', 'freehand', 'post_turn.sh'));
  assert.deepEqual(cli(box, ['apply'], { source: cached }).hooks.map((action) => action.op), ['skip']);
  fs.rmSync(path.join(cached, 'hooks'), { recursive: true });
  assert.deepEqual(cli(box, ['apply'], { source: cached }).hooks.map((action) => action.op), ['skip']);
  assert.deepEqual([read(box.config), snapshot(box.links)], before);
  // Uninstall is not concerned with where the source is.
  assert.equal(cli(box, ['uninstall', '--apply'], { source: cached }).code, 0);
  assert.ok(!fs.existsSync(box.links));
});

test('of a repeated command key the last one counts, as in Freehand', (t) => {
  const box = sandbox(t, { hooks: [] });
  const [own, users] = [JSON.stringify(commandFor(box, 'pre_bash.sh')), '"~/check.sh"'];
  write(box.config, `{"hooks": {"pre_bash": [{"command": ${own}, "command": ${users}}, {"command": ${users}, "command": ${own}}]}}`);
  assert.equal(cli(box, ['uninstall', '--apply']).code, 0);
  assert.equal(read(box.config).replaceAll(/\s/g, ''), `{"hooks":{"pre_bash":[{"command":${own},"command":${users}}]}}`.replaceAll(/\s/g, ''));
});

test('a temporary link of an interrupted run is removed; a temporary settings file is only reported', (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh'] });
  if (!needsSymlinks(t, box.root)) return;
  assert.equal(cli(box, ['apply']).code, 0);
  const left = path.join(box.links, '.pre_bash.sh.123.0a1b2c.tmp');
  const foreign = path.join(box.links, '.pre_bash.sh.124.0a1b2c.tmp');
  const settings = path.join(box.fh, '.config.json.123.0a1b2c.tmp');
  fs.symlinkSync(path.join(box.source, 'hooks', 'freehand', 'pre_bash.sh'), left, 'file');
  fs.symlinkSync(path.join(box.root, 'elsewhere', 'pre_bash.sh'), foreign, 'file');
  write(settings, SECRET);
  const report = cli(box, ['doctor']);
  assert.equal(report.data.warnings.filter((text) => text.includes(path.basename(settings))).length, 1);
  assert.ok(!report.out.includes(SECRET));
  const result = cli(box, ['apply']);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(result.hooks.filter((action) => action.op === 'remove').map((action) => action.path), [left]);
  assert.deepEqual(fs.readdirSync(box.links), [path.basename(foreign), 'pre_bash.sh']);
  assert.equal(read(settings), SECRET);
});

test('a backup that another run made under the same name is not removed', (t) => {
  const box = sandbox(t);
  if (!needsSymlinks(t, box.root)) return;
  write(box.config, asFreehandWrites({ model: 'x' }));
  const { actions, ctx } = planOnly(box);
  const copy = fs.copyFileSync;
  t.mock.method(fs, 'copyFileSync', (from, to, ...rest) => {
    if (from === box.config) fs.writeFileSync(to, 'of another run');
    copy(from, to, ...rest);
  });
  assert.equal(executePlan(actions, ctx).filter((result) => result.error).length, 1);
  assert.deepEqual(backups(box).map((name) => read(box.fh, name)), ['of another run']);
});

test('hidden files and editor backups in the hooks source are ignored; a link there is refused', (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh', '.DS_Store', '.pre_bash.sh.swp', 'pre_bash.sh~'] });
  if (!needsSymlinks(t, box.root)) return;
  const result = cli(box, ['apply']);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(fs.readdirSync(box.links), ['pre_bash.sh']);

  const target = path.join(box.root, 'post_turn.sh');
  write(target, '#!/bin/sh\n', 0o755);
  fs.symlinkSync(target, path.join(box.source, 'hooks', 'freehand', 'post_turn.sh'), 'file');
  const before = snapshot(box.home);
  const refused = cli(box, ['apply']);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /post_turn\.sh: a hook must be a regular file, not a link/);
  assert.deepEqual(snapshot(box.home), before);
});

test('a kit entry whose link the user replaced by a file of their own stays registered', (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh'] });
  write(path.join(box.links, 'pre_bash.sh'), '#!/bin/sh\n', 0o755);
  const text = asFreehandWrites({ hooks: { pre_bash: [kitEntry(box, 'pre_bash.sh')] } });
  write(box.config, text);
  const result = cli(box, ['apply']);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(result.hooks.map((action) => action.op), ['skip']);
  assert.equal(read(box.config), text);
  // It runs, so nothing is wrong with it, but it is not the hook from the source.
  const { code, data } = cli(box, ['doctor']);
  assert.equal(code, 0);
  assert.deepEqual(data.hooks[0].registered, []);
  const about = (warnings) => warnings.filter((warning) => /hook pre_bash: an entry runs a file that is not the kit's: /.test(warning));
  assert.deepEqual(about(data.warnings).map((warning) => /move that file away and run apply, both outside Freehand/.test(warning)), [true]);
  // Without such a hook in the source there is nothing to put in its place.
  fs.rmSync(path.join(box.source, 'hooks'), { recursive: true });
  assert.deepEqual(about(cli(box, ['doctor']).data.warnings).map((warning) => /run apply/.test(warning)), [false]);
});

test('uninstall keeps a link when the settings can no longer be read', (t) => {
  const box = sandbox(t, { hooks: ['pre_bash.sh'] });
  if (!needsSymlinks(t, box.root)) return;
  assert.equal(cli(box, ['apply']).code, 0);
  const { actions, ctx } = planOnly(box, 'uninstall');
  write(box.config, '{');
  const failed = executePlan(actions, ctx).filter((result) => result.error);
  assert.deepEqual(failed.map((result) => result.action.name), ['config.json', 'pre_bash.sh']);
  assert.match(failed[1].error, /kept: .*config\.json is not valid JSON, so whether it still runs this hook is unknown/);
  assert.ok(fs.existsSync(path.join(box.links, 'pre_bash.sh')));
});

test('uninstalling the other harnesses keeps the shared skills for Freehand only when it is installed', (t) => {
  for (const installed of [false, true]) {
    const box = sandbox(t);
    if (!installed) fs.rmdirSync(box.fh);
    const others = (...args) => run([...args, '--harness', 'claude,codex,copilot,antigravity,hermes', '--source', box.source, '--skills', 'copy', '--home', box.home, '--json'], {
      env: {}, osHome: box.home, cwd: box.home, stdout: (text) => { printed += text; }, stderr: (text) => { printed += text; },
    });
    let printed = '';
    assert.equal(others('apply'), 0, printed);
    const skill = path.join(box.home, '.agents', 'skills', 'sample');
    assert.ok(fs.existsSync(skill));
    printed = '';
    assert.equal(others('uninstall', '--apply'), 0, printed);
    assert.equal(fs.existsSync(skill), installed);
    assert.equal(/also serves freehand, which is not selected/.test(printed), installed);
  }
});

test('project scope: uninstalling the other harnesses keeps the shared skills only when the project has Freehand commands', (t) => {
  for (const state of ['no folder', 'an empty folder', 'a command', 'not a folder']) {
    const installed = ['a command', 'not a folder'].includes(state);
    const box = sandbox(t);
    const project = path.join(box.root, 'repo');
    const commands = path.join(project, '.freehand', 'commands');
    fs.mkdirSync(state === 'an empty folder' ? commands : project, { recursive: true });
    if (installed) write(state === 'a command' ? path.join(commands, 'mine.md') : commands, 'Do it.\n');
    let printed = '';
    const others = (...args) => run([...args, '--scope', 'project', '--project', project, '--harness', 'claude,codex,copilot,antigravity', '--source', box.source, '--home', box.home, '--json'], {
      env: {}, osHome: box.home, cwd: box.home, stdout: (text) => { printed += text; }, stderr: (text) => { printed += text; },
    });
    assert.equal(others('apply'), 0, printed);
    const skill = path.join(project, '.agents', 'skills', 'sample');
    assert.ok(fs.existsSync(skill));
    printed = '';
    assert.equal(others('uninstall', '--apply'), 0, printed);
    assert.equal(fs.existsSync(skill), installed);
    assert.equal(/also serves freehand, which is not selected/.test(printed), installed);
  }
});
