import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../bin/register-review-task.ps1', import.meta.url));
const windows = { skip: process.platform !== 'win32' };
const psEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
const ps = (...args) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive',
  '-ExecutionPolicy', 'RemoteSigned', '-File', ...args], { env: psEnv, encoding: 'utf8', timeout: 30000 });

function fixture(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'private review & test ')));
  // Windows can release the terminated operator's working directory just after process exit.
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(join(dir, 'inbox'));
  writeFileSync(join(dir, 'policy.json'), '{}');
  const operator = join(bin, 'review-operator.mjs');
  writeFileSync(operator, [
    "import { writeFileSync } from 'node:fs';",
    "writeFileSync('observed.json', JSON.stringify([process.execPath, ...process.argv.slice(1)]));",
    "process.exitCode = 37;",
  ].join('\n'));
  const build = (node = process.execPath, setup = script) => ps(setup, '-NodePath', node, '-BuildOnly', '-ReviewDirectory', dir);
  return { dir, operator, build, launcher: join(bin, 'review-windowless.exe') };
}

test('Windows review launcher is a GUI-subsystem executable that waits for one pinned operator', windows, t => {
  const { dir, operator, launcher, build } = fixture(t);
  const compiled = build();
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
  const binary = readFileSync(launcher);
  const setup = join(dir, 'register-review-task.ps1');
  copyFileSync(script, setup);
  const source = readFileSync(new URL('../bin/review-windowless.cs', import.meta.url), 'utf8');
  for (const newline of ['\n', '\r\n']) {
    writeFileSync(join(dir, 'review-windowless.cs'), source.replace(/\r?\n/g, newline));
    const repeated = build(process.execPath, setup);
    assert.equal(repeated.status, 0, repeated.stdout + repeated.stderr);
    assert.deepEqual(readFileSync(launcher), binary);
  }
  // IMAGE_OPTIONAL_HEADER.Subsystem = IMAGE_SUBSYSTEM_WINDOWS_GUI.
  assert.equal(binary.readUInt16LE(binary.readUInt32LE(0x3c) + 24 + 68), 2);
  const run = (...args) => spawnSync(launcher, args, { encoding: 'utf8', timeout: 10000,
    env: { ...process.env, NODE_OPTIONS: '--invalid-node-option' } });
  assert.equal(run('unexpected').status, 64);
  assert.equal(existsSync(join(dir, 'observed.json')), false);
  const result = run();
  assert.equal(result.status, 37, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'observed.json'))), [process.execPath, operator, '--once']);
  rmSync(operator);
  assert.equal(run().status, 126);
});

test('Windows setup rejects a launcher that fails its self-check', windows, t => {
  const { dir, build, launcher } = fixture(t);
  const setup = join(dir, 'register-review-task.ps1');
  copyFileSync(script, setup);
  writeFileSync(join(dir, 'review-windowless.cs'), 'class Broken { static int Main() { return 63; } }');
  const compiled = build(process.execPath, setup);
  assert.notEqual(compiled.status, 0);
  assert.match(compiled.stderr, /self-check failed/);
  assert.equal(existsSync(launcher), false);
  const retry = build();
  assert.equal(retry.status, 0, retry.stdout + retry.stderr);
});

test('terminating the launcher also ends the active operator', windows, async t => {
  const { dir, build, launcher, operator } = fixture(t);
  writeFileSync(operator, `import { renameSync, writeFileSync } from 'node:fs';
    writeFileSync('writing.pid', String(process.pid));
    renameSync('writing.pid', 'operator.pid');
    setTimeout(() => {}, 30000);`);
  const compiled = build();
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
  const child = spawn(launcher, [], { stdio: 'ignore' });
  const exited = once(child, 'exit');
  const file = join(dir, 'operator.pid');
  for (let i = 0; i < 200 && !existsSync(file); i++) await delay(25);
  child.kill();
  await exited;
  const pid = Number(readFileSync(file));
  assert.ok(pid > 0);
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0); } catch (error) {
      assert.equal(error.code, 'ESRCH');
      return;
    }
    await delay(25);
  }
  process.kill(pid);
  assert.fail('operator outlived the terminated launcher');
});

test('console child has no window and setup preserves foreign files and the Node pin', windows, t => {
  const { dir, build, launcher } = fixture(t);
  writeFileSync(launcher, 'foreign');
  assert.notEqual(build().status, 0);
  assert.equal(readFileSync(launcher, 'utf8'), 'foreign');
  rmSync(launcher);
  const node = join(dir, 'node.exe');
  // A console-subsystem stand-in checks its own Win32 console before exiting.
  const probe = join(dir, 'probe.cs');
  writeFileSync(probe, `using System;
    using System.Runtime.InteropServices;
    class Probe {
      [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
      static int Main() { return GetConsoleWindow() == IntPtr.Zero ? 73 : 74; }
    }`);
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe');
  const built = spawnSync(compiler, ['/nologo', '/target:exe', '/out:' + node, probe], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const compiled = build(node);
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
  assert.equal(spawnSync(launcher, [], { timeout: 10000 }).status, 73);
  assert.notEqual(build().status, 0, 'must reject a different pin');
  rmSync(node);
  const result = spawnSync(launcher, [], { encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 125);
  assert.equal(result.stdout + result.stderr, '');
});

test('Windows registration creates, upgrades and validates only the approved review task', windows, t => {
  const { dir } = fixture(t);
  const harness = fileURLToPath(new URL('review-scheduler.ps1', import.meta.url));
  const result = ps(harness, script, process.execPath, dir);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /scheduler checks passed/);
});
