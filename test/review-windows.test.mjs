import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../bin/register-review-task.ps1', import.meta.url));
const windows = { skip: process.platform !== 'win32' };
const ps = (...args) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive',
  '-ExecutionPolicy', 'RemoteSigned', '-File', ...args], { encoding: 'utf8', timeout: 30000 });

function fixture(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'private review & test ')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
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
