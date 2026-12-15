// Regression tests for verifiable engineering guidance across skills, roles, generated adapter outputs, and scratch installs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.js';
import { ANTIGRAVITY_WARN_TOKENS } from '../src/doctor.js';
import { walk } from '../src/files.js';
import { removeLink } from '../src/ownership.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function removeScratch(root) {
  if (!fs.existsSync(root)) return;
  for (const entry of walk(root).reverse()) if (entry.type === 'link') removeLink(path.join(root, entry.path));
  fs.rmSync(root, { recursive: true, force: true });
}

function makeScratchHome(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-kit-guidance-'));
  t.after(() => removeScratch(root));
  const home = path.join(root, 'home');
  for (const dir of ['.claude', '.codex', '.copilot', path.join('.gemini', 'antigravity'), '.hermes']) {
    fs.mkdirSync(path.join(home, dir), { recursive: true });
  }
  return { root, home };
}

function runCli(args, { home, env = {} }) {
  let out = '';
  let err = '';
  const code = run(args, {
    env,
    osHome: home,
    cwd: home,
    stdout: (text) => { out += text; },
    stderr: (text) => { err += text; },
  });
  return { code, out, err, json: out ? JSON.parse(out) : null };
}

test('skills and roles contain no conflicting completion or two-round escalation wording', () => {
  const files = [
    ...fs.readdirSync(path.join(REPO, 'skills')).map((name) => path.join(REPO, 'skills', name, 'SKILL.md')),
    ...fs.readdirSync(path.join(REPO, 'roles')).map((name) => path.join(REPO, 'roles', name)),
  ];
  const forbidden = [
    /Done means your gates passed/i,
    /Done means a check passed/i,
    /remain after two rounds/i,
  ];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const pattern of forbidden) {
      assert.doesNotMatch(text, pattern, `${path.relative(REPO, file)} should not match ${pattern}`);
    }
  }
});

test('engineering-handoffs, agent-delegation, and role sources encode reconciled readiness and escalation rules', () => {
  const handoffs = fs.readFileSync(path.join(REPO, 'skills', 'engineering-handoffs', 'SKILL.md'), 'utf8');
  const delegation = fs.readFileSync(path.join(REPO, 'skills', 'agent-delegation', 'SKILL.md'), 'utf8');
  const architect = fs.readFileSync(path.join(REPO, 'roles', 'architect.md'), 'utf8');
  const implementer = fs.readFileSync(path.join(REPO, 'roles', 'implementer.md'), 'utf8');
  const reviewer = fs.readFileSync(path.join(REPO, 'roles', 'reviewer.md'), 'utf8');
  const runner = fs.readFileSync(path.join(REPO, 'roles', 'runner.md'), 'utf8');

  assert.match(handoffs, /stateful work/i);
  assert.match(handoffs, /authority boundaries/i);
  assert.match(handoffs, /positive control/i);
  assert.match(handoffs, /zero tests cannot pass/i);
  assert.match(handoffs, /two unsuccessful attempts to repair the same material finding/i);
  assert.match(handoffs, /initial submission is not a repair/i);

  assert.match(delegation, /two unsuccessful attempts to repair the same material finding/i);
  assert.match(delegation, /initial submission is not a repair/i);

  assert.match(architect, /choices left open/i);
  assert.match(implementer, /finishes your implementation handoff, not integration/i);
  assert.match(implementer, /zero-test run is not a pass/i);
  assert.match(reviewer, /additional failure scenarios independently/i);
  assert.match(runner, /executed zero tests is not a pass/i);
  assert.match(runner, /no integration or readiness decisions/i);
});

test('all five adapters and doctor keep destinations inside scratch home and stay within Antigravity startup budget', (t) => {
  const { root, home } = makeScratchHome(t);
  const env = {
    CLAUDE_CONFIG_DIR: path.join(root, 'outside-claude'),
    CODEX_HOME: path.join(root, 'outside-codex'),
    COPILOT_HOME: path.join(root, 'outside-copilot'),
    HERMES_HOME: path.join(root, 'outside-hermes'),
  };

  const applied = runCli(['apply', '--home', home, '--skills', 'copy', '--json'], { home, env });
  assert.equal(applied.code, 0, applied.err);
  for (const action of applied.json.actions) {
    assert.ok(action.path.startsWith(home), `expected path inside scratch home: ${action.path}`);
  }
  for (const outside of Object.values(env)) {
    assert.equal(fs.existsSync(outside), false, `must not touch env path outside --home: ${outside}`);
  }

  assert.match(fs.readFileSync(path.join(home, '.claude', 'agents', 'implementer.md'), 'utf8'), /finishes your implementation handoff, not integration/i);
  assert.match(fs.readFileSync(path.join(home, '.codex', 'agents', 'reviewer.toml'), 'utf8'), /additional failure scenarios independently/i);
  assert.match(fs.readFileSync(path.join(home, '.copilot', 'agents', 'runner.agent.md'), 'utf8'), /executed zero tests is not a pass/i);
  assert.match(
    fs.readFileSync(path.join(home, '.gemini', 'config', 'plugins', 'agent-harness-kit', 'agents', 'architect.md'), 'utf8'),
    /choices left open/i,
  );
  assert.match(fs.readFileSync(path.join(home, '.hermes', 'routing.agent-harness-kit.yaml'), 'utf8'), /external_dirs:/);
  assert.match(
    fs.readFileSync(path.join(home, '.claude', 'skills', 'engineering-handoffs', 'SKILL.md'), 'utf8'),
    /two unsuccessful attempts to repair the same material finding/i,
  );

  const doc = runCli(['doctor', '--home', home, '--json'], { home, env });
  assert.equal(doc.code, 0, doc.err);
  assert.equal(doc.json.ok, true);
  assert.ok(
    doc.json.antigravity.startupTokens < ANTIGRAVITY_WARN_TOKENS,
    `expected Antigravity startup tokens (${doc.json.antigravity.startupTokens}) < ${ANTIGRAVITY_WARN_TOKENS}`,
  );

  const uninstalled = runCli(['uninstall', '--apply', '--home', home, '--json'], { home, env });
  assert.equal(uninstalled.code, 0, uninstalled.err);
});

test('custom --source replacement and ownership protections remain intact alongside updated built-in guidance', (t) => {
  const { root, home } = makeScratchHome(t);
  const customSource = path.join(root, 'custom-source');
  fs.mkdirSync(path.join(customSource, 'roles'), { recursive: true });
  fs.mkdirSync(path.join(customSource, 'skills', 'custom-only'), { recursive: true });
  fs.writeFileSync(path.join(customSource, 'roles', 'implementer.md'), '---\nname: implementer\ndescription: Custom implementer.\ntier: mid\neffort: medium\n---\nCustom body.\n');
  fs.writeFileSync(path.join(customSource, 'skills', 'custom-only', 'SKILL.md'), '---\nname: custom-only\ndescription: Custom skill.\n---\n# Custom\n');

  const first = runCli(['apply', '--home', home, '--skills', 'copy', '--json'], { home });
  assert.equal(first.code, 0, first.err);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'engineering-handoffs', 'SKILL.md')));

  // Simulate a foreign file and a locally edited skill copy before switching to a custom source.
  const foreignAgent = path.join(home, '.claude', 'agents', 'handwritten.md');
  fs.writeFileSync(foreignAgent, '# Hand-written\n');
  const editedSkillFile = path.join(home, '.claude', 'skills', 'agent-delegation', 'SKILL.md');
  fs.appendFileSync(editedSkillFile, '\n<!-- local edit -->\n');

  const second = runCli(['apply', '--home', home, '--source', customSource, '--skills', 'auto', '--json'], { home });
  assert.equal(second.code, 0, second.err);

  // Built-in unedited skills/agents are removed when switching to --source; custom-only is installed; edited/foreign stay safe.
  assert.equal(fs.existsSync(path.join(home, '.claude', 'skills', 'engineering-handoffs')), false);
  assert.equal(fs.existsSync(path.join(home, '.claude', 'agents', 'architect.md')), false);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'custom-only', 'SKILL.md')));
  assert.equal(fs.readFileSync(foreignAgent, 'utf8'), '# Hand-written\n');
  assert.match(fs.readFileSync(editedSkillFile, 'utf8'), /local edit/);
});
