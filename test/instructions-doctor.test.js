// Tests for global instruction pointers and the read-only `doctor` command.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.js';
import { runDoctor } from '../src/doctor.js';
import { walk } from '../src/files.js';
import { INSTRUCTION_MARKER } from '../src/format.js';
import { executeInstruction } from '../src/instructions.js';
import { removeLink } from '../src/ownership.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function removeScratch(root) {
  if (!fs.existsSync(root)) return;
  for (const entry of walk(root).reverse()) if (entry.type === 'link') removeLink(path.join(root, entry.path));
  fs.rmSync(root, { recursive: true, force: true });
}

function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-kit-inst-'));
  t.after(() => removeScratch(root));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  for (const dir of ['.claude', '.codex', '.copilot', path.join('.gemini', 'config')]) {
    fs.mkdirSync(path.join(home, dir), { recursive: true });
  }
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'roles'), { recursive: true });
  fs.mkdirSync(path.join(source, 'skills', 'sample'), { recursive: true });
  fs.mkdirSync(path.join(source, 'global'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'roles', 'runner.md'), path.join(source, 'roles', 'runner.md'));
  fs.writeFileSync(path.join(source, 'skills', 'sample', 'SKILL.md'), '---\nname: sample\ndescription: Sample.\n---\nBody.\n');
  fs.writeFileSync(path.join(source, 'global', 'AGENTS.md'), '# Global\n\nPolicy version: **2026-12-01.1**.\n');
  return { root, home, source };
}

function cli(home, args) {
  let out = '';
  let err = '';
  const code = run([...args, '--home', home, '--json'], {
    env: {}, osHome: home, cwd: home, stdout: (text) => { out += text; }, stderr: (text) => { err += text; },
  });
  return { code, out, err, data: out ? JSON.parse(out) : null };
}

function canCreateFileSymlink(t, target, link) {
  fs.mkdirSync(path.dirname(link), { recursive: true });
  try {
    fs.symlinkSync(target, link, 'file');
    return true;
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip(`file symlinks need Developer Mode or elevation here (${error.code})`);
    return false;
  }
}

test('global instructions: plan is read-only, apply creates pointers, preserves blank line before trailing notes, uninstall cleans up safely', (t) => {
  const { root, home, source } = sandbox(t);
  const globalSrc = path.join(source, 'global', 'AGENTS.md');
  const probeLink = path.join(root, 'probe-link');
  const symlinksAllowed = canCreateFileSymlink(t, globalSrc, probeLink);
  if (!symlinksAllowed) return;
  fs.unlinkSync(probeLink);

  const planned = cli(home, ['plan', '--source', source, '--skills', 'copy']);
  assert.equal(planned.code, 0, planned.err);
  assert.equal(planned.data.instructions, fs.realpathSync.native(globalSrc));
  assert.ok(!fs.existsSync(path.join(home, '.claude', 'CLAUDE.md')));
  assert.ok(!fs.existsSync(path.join(home, '.gemini', 'AGENTS.md')));

  const applied = cli(home, ['apply', '--source', source, '--skills', 'copy']);
  assert.equal(applied.code, 0, applied.err);

  const claudeFile = path.join(home, '.claude', 'CLAUDE.md');
  const claudeText = fs.readFileSync(claudeFile, 'utf8');
  assert.ok(claudeText.startsWith(`${INSTRUCTION_MARKER}\n@`));

  for (const rel of [
    path.join('.codex', 'AGENTS.md'),
    path.join('.copilot', 'copilot-instructions.md'),
    path.join('.gemini', 'AGENTS.md'),
  ]) {
    const p = path.join(home, rel);
    assert.ok(fs.lstatSync(p).isSymbolicLink(), `${rel} should be a symlink`);
    assert.equal(fs.readFileSync(p, 'utf8'), fs.readFileSync(globalSrc, 'utf8'));
  }

  // Second apply is idempotent
  const second = cli(home, ['apply', '--source', source, '--skills', 'copy']);
  assert.equal(second.code, 0, second.err);
  assert.ok(second.data.actions.filter((a) => a.kind === 'instructions').every((a) => a.op === 'ok'));

  // Blank line before trailing Claude-only note must be preserved verbatim and remain idempotent
  fs.appendFileSync(claudeFile, '\n# Claude-only note\nKeep this.\n');
  const expectedClaude = fs.readFileSync(claudeFile, 'utf8');
  const third = cli(home, ['apply', '--source', source, '--skills', 'copy']);
  assert.equal(third.code, 0, third.err);
  assert.equal(fs.readFileSync(claudeFile, 'utf8'), expectedClaude);
  assert.equal(third.data.actions.find((a) => a.path === claudeFile).op, 'ok');

  const un = cli(home, ['uninstall', '--apply', '--source', source, '--skills', 'copy']);
  assert.equal(un.code, 0, un.err);
  assert.ok(fs.existsSync(claudeFile), 'Claude file with trailing user notes must be kept');
  assert.ok(!fs.existsSync(path.join(home, '.codex', 'AGENTS.md')));
  assert.ok(!fs.existsSync(path.join(home, '.copilot', 'copilot-instructions.md')));
  assert.ok(!fs.existsSync(path.join(home, '.gemini', 'AGENTS.md')));
});

test('global instructions: foreign regular files skipped unless --replace-copies; foreign symlinks never replaced', (t) => {
  const { root, home, source } = sandbox(t);
  const foreignTarget = path.join(root, 'other.md');
  const agyFile = path.join(home, '.gemini', 'AGENTS.md');
  fs.writeFileSync(foreignTarget, '# Foreign link target\n');
  if (!canCreateFileSymlink(t, foreignTarget, agyFile)) return;

  const claudeFile = path.join(home, '.claude', 'CLAUDE.md');
  const codexFile = path.join(home, '.codex', 'AGENTS.md');
  fs.writeFileSync(claudeFile, '# Custom Claude\n');
  fs.writeFileSync(codexFile, '# Custom Codex\n');

  const first = cli(home, ['apply', '--source', source, '--skills', 'copy']);
  assert.equal(first.code, 0);
  assert.equal(fs.readFileSync(claudeFile, 'utf8'), '# Custom Claude\n');
  assert.equal(fs.readFileSync(codexFile, 'utf8'), '# Custom Codex\n');

  const replaced = cli(home, ['apply', '--source', source, '--skills', 'copy', '--replace-copies']);
  assert.equal(replaced.code, 0, replaced.err);
  assert.ok(fs.readFileSync(claudeFile, 'utf8').startsWith(INSTRUCTION_MARKER));
  assert.ok(fs.lstatSync(codexFile).isSymbolicLink());
  assert.ok(fs.readdirSync(path.join(home, '.claude')).some((n) => n.startsWith('CLAUDE.md.bak-')));
  assert.ok(fs.readdirSync(path.join(home, '.codex')).some((n) => n.startsWith('AGENTS.md.bak-')));
  assert.equal(fs.readFileSync(agyFile, 'utf8'), '# Foreign link target\n');
});

test('global instructions: executor refuses target mutated after planning, and rejects directory --instructions', (t) => {
  const { root, home, source } = sandbox(t);
  const claudeFile = path.join(home, '.claude', 'CLAUDE.md');
  const planned = cli(home, ['plan', '--source', source, '--skills', 'copy', '--harness', 'claude']);
  const action = planned.data.actions.find((a) => a.kind === 'instructions');
  assert.equal(action.op, 'write');

  // Foreign file appears after plan -> executor must refuse
  fs.writeFileSync(claudeFile, '# Appeared after plan\n');
  assert.throws(
    () => executeInstruction({ ...action, path: claudeFile, source: planned.data.instructions, mode: 'claude-import' }, { replaceCopies: false }),
    /changed since it was planned/,
  );
  assert.equal(fs.readFileSync(claudeFile, 'utf8'), '# Appeared after plan\n');

  // Directory passed to --instructions -> usage error 2
  const dirErr = cli(home, ['plan', '--instructions', root]);
  assert.equal(dirErr.code, 2);
});

test('doctor reports healthy pointers, Antigravity budget, stale copies, bloat, broken links/imports, and text output', (t) => {
  const { root, home, source } = sandbox(t);
  const probe = path.join(root, 'probe');
  if (!canCreateFileSymlink(t, path.join(source, 'global', 'AGENTS.md'), probe)) return;
  fs.unlinkSync(probe);

  assert.equal(cli(home, ['apply', '--source', source, '--skills', 'copy']).code, 0);

  const reposRoot = path.join(root, 'repos');
  const okRepo = path.join(reposRoot, 'ok-repo');
  const staleRepo = path.join(reposRoot, 'stale-repo');
  fs.mkdirSync(okRepo, { recursive: true });
  fs.writeFileSync(path.join(okRepo, 'AGENTS.md'), '# Repo\n');
  fs.writeFileSync(path.join(okRepo, 'CLAUDE.md'), '@AGENTS.md\n');

  fs.mkdirSync(path.join(staleRepo, '.workflow'), { recursive: true });
  fs.writeFileSync(path.join(staleRepo, 'AGENTS.md'), '# Stale\n');
  fs.writeFileSync(path.join(staleRepo, '.workflow', 'ENGINEERING-WORKFLOW.md'), 'Version: **2026-11-10.1**.\n');

  const healthy = cli(home, ['doctor', '--source', source, '--repo-roots', reposRoot]);
  assert.equal(healthy.code, 0, healthy.err);
  assert.equal(healthy.data.ok, true);
  assert.equal(healthy.data.pointers.length, 4);
  assert.ok(healthy.data.pointers.every((p) => p.status === 'our-import' || p.status === 'our-link'));
  assert.ok(healthy.data.antigravity.startupTokens > 0);
  assert.ok(healthy.data.warnings.some((w) => w.includes('stale local .workflow/ENGINEERING-WORKFLOW.md')));

  // Human-readable output renders cleanly without --json
  let textOut = '';
  const textCode = run(['doctor', '--source', source, '--home', home, '--repo-roots', reposRoot], {
    env: {}, osHome: home, cwd: home, stdout: (s) => { textOut += s; }, stderr: () => {},
  });
  assert.equal(textCode, 0);
  assert.ok(textOut.includes('agent-harness-kit doctor'));
  assert.ok(textOut.includes('Antigravity customization budget'));

  // Broken symlink detected even when doctor runs WITHOUT --instructions / global/AGENTS.md
  const missingTarget = path.join(root, 'deleted-file.md');
  fs.writeFileSync(missingTarget, 'bye\n');
  fs.unlinkSync(path.join(home, '.codex', 'AGENTS.md'));
  fs.symlinkSync(missingTarget, path.join(home, '.codex', 'AGENTS.md'), 'file');
  fs.unlinkSync(missingTarget);

  const noInstCheck = cli(home, ['doctor']);
  assert.equal(noInstCheck.code, 1);
  assert.equal(noInstCheck.data.pointers.find((p) => p.harness === 'codex').status, 'broken-link');

  // Missing import file triggers broken-import
  fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), `${INSTRUCTION_MARKER}\n@${missingTarget.replaceAll('\\', '/')}\n`);
  const brokenImport = cli(home, ['doctor', '--source', source]);
  assert.equal(brokenImport.code, 1);
  assert.equal(brokenImport.data.pointers.find((p) => p.harness === 'claude').status, 'broken-import');

  // Empty @ is rejected as regular-file (not our-import); restore Codex first so only Claude triggers a warning
  fs.writeFileSync(missingTarget, 'restored\n');
  fs.unlinkSync(path.join(home, '.claude', 'CLAUDE.md'));
  fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), `${INSTRUCTION_MARKER}\n@\n`);
  const emptyAt = cli(home, ['doctor', '--source', source]);
  assert.equal(emptyAt.code, 0, emptyAt.err);
  assert.equal(emptyAt.data.pointers.find((p) => p.harness === 'claude').status, 'regular-file');

  // Antigravity > 18k startup token cap -> error
  const hugeAgent = path.join(home, '.gemini', 'config', 'plugins', 'agent-harness-kit', 'agents', 'huge.md');
  fs.writeFileSync(hugeAgent, 'x'.repeat(75000));
  const capHit = cli(home, ['doctor', '--source', source]);
  assert.equal(capHit.code, 1);
  assert.ok(capHit.data.errors.some((e) => e.includes('20,000-token ceiling')));
  fs.unlinkSync(hugeAgent);

  // Add a reference loop repo -> doctor exits 1
  const loopRepo = path.join(reposRoot, 'loop-repo');
  fs.mkdirSync(loopRepo, { recursive: true });
  fs.writeFileSync(path.join(loopRepo, 'AGENTS.md'), 'See [CLAUDE.md](CLAUDE.md).\n');
  fs.writeFileSync(path.join(loopRepo, 'CLAUDE.md'), '@AGENTS.md\n');
  const broken = cli(home, ['doctor', '--source', source, '--repo-roots', reposRoot]);
  assert.equal(broken.code, 1);
  assert.ok(broken.data.errors.some((e) => e.includes('Reference loop')));
});

test('doctor programmatic call works without osHome or packageRoot, rejects unknown --harness with exit 2, and flags wrong-target Claude import', (t) => {
  const { root, home, source } = sandbox(t);
  assert.equal(cli(home, ['apply', '--source', source, '--skills', 'copy', '--harness', 'claude']).code, 0);

  const prog = runDoctor({ options: { home, source }, env: {}, cwd: home });
  assert.equal(prog.ok, true);

  const bad = cli(home, ['doctor', '--harness', 'unknown-tool']);
  assert.equal(bad.code, 2);

  const other = path.join(root, 'other-global.md');
  fs.writeFileSync(other, '# Other\n');
  fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), `${INSTRUCTION_MARKER}\n@${other.replaceAll('\\', '/')}\n`);
  const wrong = cli(home, ['doctor', '--source', source, '--harness', 'claude']);
  assert.equal(wrong.code, 0);
  const claudePtr = wrong.data.pointers.find((p) => p.harness === 'claude');
  assert.equal(claudePtr.status, 'wrong-target');
  assert.ok(wrong.data.warnings.some((w) => w.includes('points to a different instructions file')));

  // Uninstall skips CLAUDE.md pointing to a different file, then removes one pointing to source without trailing notes
  const unSkip = cli(home, ['uninstall', '--apply', '--source', source, '--skills', 'copy', '--harness', 'claude']);
  assert.equal(unSkip.code, 0);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'CLAUDE.md')));
  assert.equal(unSkip.data.actions.find((a) => a.kind === 'instructions').op, 'skip');

  assert.equal(cli(home, ['apply', '--source', source, '--skills', 'copy', '--harness', 'claude', '--replace-copies']).code, 0);
  const unClean = cli(home, ['uninstall', '--apply', '--source', source, '--skills', 'copy', '--harness', 'claude']);
  assert.equal(unClean.code, 0);
  assert.ok(!fs.existsSync(path.join(home, '.claude', 'CLAUDE.md')));

  // Empty --repo-roots is rejected with exit 2
  assert.equal(cli(home, ['doctor', '--repo-roots', '']).code, 2);

  // Non-directory Antigravity plugin skillsDir and non-file repo instruction files do not crash doctor
  const agySkills = path.join(home, '.gemini', 'config', 'plugins', 'agent-harness-kit', 'skills');
  fs.mkdirSync(path.dirname(agySkills), { recursive: true });
  fs.writeFileSync(agySkills, 'not-a-dir\n');
  const reposRoot = path.join(root, 'edge-repos');
  fs.mkdirSync(path.join(reposRoot, 'dir-agents', 'AGENTS.md'), { recursive: true });
  const nonCrash = cli(home, ['doctor', '--source', source, '--repo-roots', reposRoot]);
  assert.equal(nonCrash.code, 1);
  assert.ok(nonCrash.data.errors.some((e) => e.includes('is not a directory')));
  assert.equal(nonCrash.data.repos.find((r) => r.name === 'dir-agents').loopStatus, 'NON-FILE');
});
