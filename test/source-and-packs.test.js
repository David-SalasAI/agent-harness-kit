// Behavioral tests for built-in packs (catalog.json), install/delivery settings, and opt-in source.json skill inheritance.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { adapters } from '../src/adapters/index.js';
import { run } from '../src/cli.js';
import { ANTIGRAVITY_WARN_TOKENS } from '../src/doctor.js';
import { walk } from '../src/files.js';
import { removeLink, skillState } from '../src/ownership.js';
import { buildPlan } from '../src/plan.js';
import { listSkills, loadCatalog, resolveSource, sourceDigest } from '../src/source.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLED_SKILLS = path.join(REPO, 'skills');

function removeScratch(root) {
  if (!fs.existsSync(root)) return;
  for (const entry of walk(root).reverse()) if (entry.type === 'link') removeLink(path.join(root, entry.path));
  fs.rmSync(root, { recursive: true, force: true });
}

function makeScratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-kit-source-'));
  t.after(() => removeScratch(root));
  const home = path.join(root, 'home');
  for (const dir of ['.claude', '.codex', '.copilot', path.join('.gemini', 'antigravity'), '.hermes']) {
    fs.mkdirSync(path.join(home, dir), { recursive: true });
  }
  return { root, home };
}

function makeCustomSource(root, { skills = {}, manifest = null, roles = ['implementer'] } = {}) {
  const dir = path.join(root, 'custom-source');
  fs.mkdirSync(path.join(dir, 'roles'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'skills'), { recursive: true });
  for (const role of roles) {
    fs.writeFileSync(
      path.join(dir, 'roles', `${role}.md`),
      `---\nname: ${role}\ndescription: Custom ${role}.\ntier: mid\neffort: medium\n---\nCustom ${role} instructions.\n`,
    );
  }
  for (const [name, body] of Object.entries(skills)) {
    const skillDir = path.join(dir, 'skills', name);
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), body);
  }
  if (manifest !== null) {
    fs.writeFileSync(
      path.join(dir, 'source.json'),
      typeof manifest === 'string' ? manifest : JSON.stringify(manifest, null, 2) + '\n',
    );
  }
  return dir;
}

function runCli(args, { home, env = {}, cwd = home }) {
  let out = '';
  let err = '';
  const code = run(args, {
    env,
    osHome: home,
    cwd,
    stdout: (text) => { out += text; },
    stderr: (text) => { err += text; },
  });
  return { code, out, err, json: out && out.trimStart().startsWith('{') ? JSON.parse(out) : null };
}

test('catalog.json covers every bundled skill and references no missing skill', () => {
  const catalog = loadCatalog(REPO);
  const bundled = listSkills(BUNDLED_SKILLS);
  const inPacks = new Set(Object.values(catalog.packs).flatMap((p) => p.skills));
  for (const name of bundled) {
    assert.ok(inPacks.has(name), `bundled skill "${name}" must belong to a pack in catalog.json`);
  }
  for (const name of inPacks) {
    assert.ok(bundled.includes(name), `catalog.json references missing skill "${name}"`);
  }
});

test('built-in default installs all default packs and roles; --packs utilities installs only youtube-transcript and removes kit agents', (t) => {
  const { home } = makeScratch(t);

  const first = runCli(['apply', '--home', home, '--skills', 'copy', '--json'], { home });
  assert.equal(first.code, 0, first.err);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'agents', 'implementer.md')));
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'engineering-handoffs', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'delivery-brief', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'cross-harness-memory', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'youtube-transcript', 'SKILL.md')));
  const deliveryMarker = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'skills', 'delivery-brief', '.agent-harness-kit.json'), 'utf8'));
  for (const rel of ['SKILL.md', 'routing.md', 'route.mjs', 'guidance.json']) {
    assert.ok(Object.hasOwn(deliveryMarker.files, rel), `delivery-brief manifest must hash ${rel}`);
  }
  assert.deepEqual(first.json.packs, ['routing', 'delivery', 'memory', 'utilities']);
  assert.equal(first.json.installRoles, true);

  // Foreign agent file must never be removed when switching packs.
  const foreignAgent = path.join(home, '.claude', 'agents', 'handwritten.md');
  fs.writeFileSync(foreignAgent, '# User agent\n');

  const second = runCli(['apply', '--home', home, '--packs', 'utilities', '--skills', 'copy', '--json'], { home });
  assert.equal(second.code, 0, second.err);
  assert.deepEqual(second.json.packs, ['utilities']);
  assert.equal(second.json.installRoles, false);
  assert.equal(fs.existsSync(path.join(home, '.claude', 'agents', 'implementer.md')), false);
  assert.equal(fs.existsSync(path.join(home, '.claude', 'skills', 'engineering-handoffs')), false);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'youtube-transcript', 'SKILL.md')));
  assert.equal(fs.readFileSync(foreignAgent, 'utf8'), '# User agent\n');
});

const business = [
  'budget-variance', 'crm-duplicate-review', 'invoice-reconciliation',
  'partner-qualification', 'sales-next-step', 'support-triage',
];
const quality = [
  'project-verification', 'skill-evaluation', 'skill-reflection',
  'state-model-verification', 'workflow-corrections', 'workflow-investigation',
];

test('workflow packs are separate, optional, removable and include a working offline helper', (t) => {
  const { home } = makeScratch(t);
  const shared = path.join(home, '.agents', 'skills');
  const apply = (...args) => {
    const result = runCli(['apply', '--home', home, '--skills', 'copy', '--json', ...args], { home });
    assert.equal(result.code, 0, result.err);
    return result.json;
  };
  const installed = () => fs.readdirSync(shared).filter(name => fs.existsSync(path.join(shared, name, 'SKILL.md'))).sort();
  assert.equal(apply('--packs', 'quality').installRoles, false);
  assert.deepEqual(installed(), quality);
  assert.equal(apply('--packs', 'business').installRoles, false);
  assert.deepEqual(installed(), business);
  const dir = path.join(shared, 'budget-variance');
  const result = spawnSync(process.execPath, ['variance.mjs'], {
    cwd: dir, input: fs.readFileSync(path.join(dir, 'example.json')), encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).deltaMinor, '12500');
  assert.equal(apply('--packs', 'all').installRoles, true);
  const expanded = installed();
  assert.equal(apply().installRoles, true);
  const defaults = installed();
  assert.equal(defaults.length, 7);
  assert.deepEqual(expanded, [...business, ...quality, ...defaults].sort());
  assert.ok(!fs.existsSync(dir));
  apply('--include-skill', 'support-triage');
  assert.deepEqual(installed(), [...defaults, 'support-triage'].sort());
});

test('a private source can select one workflow pack and a single skill from the other', (t) => {
  const { root, home } = makeScratch(t);
  const src = makeCustomSource(root, {
    manifest: { schemaVersion: 1, skills: { inherit: 'selected', includePacks: ['quality'], include: ['support-triage'] } },
  });
  const res = runCli(['apply', '--home', home, '--source', src, '--skills', 'copy', '--json'], { home });
  assert.equal(res.code, 0, res.err);
  for (const name of [...quality, ...business]) {
    const selected = quality.includes(name) || name === 'support-triage';
    assert.equal(fs.existsSync(path.join(home, '.claude', 'skills', name, 'SKILL.md')), selected, name);
  }
});

test('--no-roles, --include-skill, --exclude-skill, and unknown pack/skill validation', (t) => {
  const { home } = makeScratch(t);

  const res = runCli([
    'apply', '--home', home, '--packs', 'routing', '--no-roles',
    '--include-skill', 'youtube-transcript', '--exclude-skill', 'research-and-documents',
    '--skills', 'copy', '--json',
  ], { home });
  assert.equal(res.code, 0, res.err);
  assert.equal(res.json.installRoles, false);
  assert.equal(fs.existsSync(path.join(home, '.claude', 'agents', 'architect.md')), false);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'agent-delegation', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'youtube-transcript', 'SKILL.md')));
  assert.equal(fs.existsSync(path.join(home, '.claude', 'skills', 'research-and-documents')), false);

  const badPack = runCli(['plan', '--home', home, '--packs', 'nonexistent'], { home });
  assert.equal(badPack.code, 2);
  assert.match(badPack.err, /unknown pack "nonexistent"/);

  const badSkill = runCli(['plan', '--home', home, '--include-skill', 'nope'], { home });
  assert.equal(badSkill.code, 2);
  assert.match(badSkill.err, /unknown bundled skill "nope"/);

  const overlap = runCli(['plan', '--home', home, '--include-skill', 'agent-delegation', '--exclude-skill', 'agent-delegation'], { home });
  assert.equal(overlap.code, 2);
  assert.match(overlap.err, /both name "agent-delegation"/);
});

test('config.json install and delivery preferences, --delivery-method, --set, and rejecting A', (t) => {
  const { root, home } = makeScratch(t);
  const cfgPath = path.join(root, 'config.json');
  fs.writeFileSync(cfgPath, JSON.stringify({
    install: { roles: false, packs: ['routing'], excludeSkills: ['research-and-documents'] },
    delivery: { defaultMethod: 'B+', newProjectMethod: 'B+', activeProjectMethod: 'A+' },
  }, null, 2));

  const planned = runCli(['plan', '--home', home, '--config', cfgPath, '--json'], { home });
  assert.equal(planned.code, 0, planned.err);
  assert.equal(planned.json.installRoles, false);
  assert.deepEqual(planned.json.packs, ['routing']);
  assert.equal(planned.json.delivery.defaultMethod, 'B+');
  assert.equal(planned.json.actions.some((a) => a.kind === 'skill' && a.name === 'research-and-documents'), false);

  const overridden = runCli([
    'plan', '--home', home, '--config', cfgPath,
    '--delivery-method', 'C+',
    '--set', 'install.roles=true',
    '--set', 'install.packs=routing,utilities',
    '--set', 'install.excludeSkills=youtube-transcript',
    '--json',
  ], { home });
  assert.equal(overridden.code, 0, overridden.err);
  assert.equal(overridden.json.installRoles, true);
  assert.equal(overridden.json.delivery.defaultMethod, 'C+');
  assert.deepEqual(overridden.json.packs, ['routing', 'utilities']);
  assert.equal(overridden.json.actions.some((a) => a.kind === 'skill' && a.name === 'youtube-transcript'), false);

  const rejectAFlag = runCli(['plan', '--home', home, '--delivery-method', 'A'], { home });
  assert.equal(rejectAFlag.code, 2);
  assert.match(rejectAFlag.err, /safe-split fallback/i);

  const rejectASet = runCli(['plan', '--home', home, '--set', 'delivery.defaultMethod=A'], { home });
  assert.equal(rejectASet.code, 1);
  assert.match(rejectASet.err, /safe-split fallback/i);
});

test('custom --source without source.json keeps full replacement semantics', (t) => {
  const { root, home } = makeScratch(t);
  const src = makeCustomSource(root, {
    skills: {
      'private-only': '---\nname: private-only\ndescription: Private skill.\n---\n# Private\n',
    },
  });

  const first = runCli(['apply', '--home', home, '--skills', 'copy', '--json'], { home });
  assert.equal(first.code, 0, first.err);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'engineering-handoffs', 'SKILL.md')));

  const second = runCli(['apply', '--home', home, '--source', src, '--skills', 'copy', '--json'], { home });
  assert.equal(second.code, 0, second.err);
  assert.equal(second.json.inheritance, null);
  assert.equal(fs.existsSync(path.join(home, '.claude', 'skills', 'engineering-handoffs')), false);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'private-only', 'SKILL.md')));
});

test('source.json inherit:selected (include + includePacks) installs bundled + private skills and removes un-included ones', (t) => {
  const { root, home } = makeScratch(t);
  const src = makeCustomSource(root, {
    skills: {
      'team-private': '---\nname: team-private\ndescription: Private team helper.\n---\n# Team private\n',
    },
    manifest: {
      schemaVersion: 1,
      skills: {
        inherit: 'selected',
        include: ['agent-delegation'],
        includePacks: ['utilities'],
      },
    },
  });

  const first = runCli(['apply', '--home', home, '--skills', 'copy', '--json'], { home });
  assert.equal(first.code, 0, first.err);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'research-and-documents', 'SKILL.md')));

  const second = runCli(['apply', '--home', home, '--source', src, '--skills', 'copy', '--json'], { home });
  assert.equal(second.code, 0, second.err);
  assert.equal(second.json.inheritance.mode, 'selected');
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'agent-delegation', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'youtube-transcript', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'team-private', 'SKILL.md')));
  assert.equal(fs.existsSync(path.join(home, '.claude', 'skills', 'research-and-documents')), false);

  const marker = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'skills', 'team-private', '.agent-harness-kit.json'), 'utf8'));
  assert.equal(marker.origin, 'private');
  assert.match(marker.sourceDigest, /^sha256:[0-9a-f]{64}$/);
});

test('same-name collision without overrides fails closed with exit 2 and changes nothing', (t) => {
  const { root, home } = makeScratch(t);
  const src = makeCustomSource(root, {
    skills: {
      'engineering-handoffs': '---\nname: engineering-handoffs\ndescription: Colliding copy.\n---\n# Collision\n',
    },
    manifest: {
      schemaVersion: 1,
      skills: { inherit: 'selected', include: ['engineering-handoffs'] },
    },
  });

  const res = runCli(['apply', '--home', home, '--source', src, '--skills', 'copy'], { home });
  assert.equal(res.code, 2);
  assert.match(res.err, /collides with a bundled skill/);
  assert.equal(fs.existsSync(path.join(home, '.claude', 'skills', 'engineering-handoffs')), false);
});

test('explicit overrides record origin/digest, doctor reports drift without leaking private body or reason, and missing bundled skill fails closed', (t) => {
  const { root, home } = makeScratch(t);
  const bundledDigest = sourceDigest(path.join(BUNDLED_SKILLS, 'engineering-handoffs'));
  const staleDigest = 'sha256:' + '0'.repeat(64);
  const secretReason = 'TOP-SECRET-OVERRIDE-REASON-XYZ';
  const secretBody = 'TOP-SECRET-SKILL-BODY-ABC';

  const src = makeCustomSource(root, {
    skills: {
      'engineering-handoffs': `---\nname: engineering-handoffs\ndescription: Custom override.\n---\n${secretBody}\n`,
      'private-note': `---\nname: private-note\ndescription: Private note.\n---\n${secretBody}\n`,
    },
    manifest: {
      schemaVersion: 1,
      skills: {
        inherit: 'selected',
        include: ['agent-delegation', 'engineering-handoffs'],
        overrides: {
          'engineering-handoffs': { reason: secretReason, basedOn: staleDigest },
        },
      },
    },
  });

  const planned = runCli(['plan', '--home', home, '--source', src, '--skills', 'copy', '--json'], { home });
  assert.equal(planned.code, 0, planned.err);
  assert.equal(planned.out.includes(secretReason), false, 'plan JSON must not leak override.reason');
  assert.equal(planned.out.includes(secretBody), false, 'plan JSON must not leak private skill body');

  const applied = runCli(['apply', '--home', home, '--source', src, '--skills', 'copy', '--json'], { home });
  assert.equal(applied.code, 0, applied.err);
  const marker = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'skills', 'engineering-handoffs', '.agent-harness-kit.json'), 'utf8'));
  assert.equal(marker.origin, 'override');
  assert.match(marker.sourceDigest, /^sha256:[0-9a-f]{64}$/);

  // Doctor JSON & text: flags upstream-changed with full bundled digest, zero leaks
  const docJson = runCli(['doctor', '--home', home, '--source', src, '--json'], { home });
  assert.equal(docJson.code, 0, docJson.err);
  assert.equal(docJson.out.includes(secretReason), false, 'doctor JSON must not leak override.reason');
  assert.equal(docJson.out.includes(secretBody), false, 'doctor JSON must not leak private skill body');
  const prov = docJson.json.skillProvenance.find((s) => s.name === 'engineering-handoffs');
  assert.equal(prov.origin, 'override');
  assert.equal(prov.upstreamStatus, 'upstream-changed');
  assert.equal(prov.bundledDigest, bundledDigest);
  assert.ok(docJson.json.warnings.some((w) => w.includes(bundledDigest)));
  assert.ok(docJson.json.availableBundledSkills.includes('youtube-transcript'));

  const docText = runCli(['doctor', '--home', home, '--source', src], { home });
  assert.equal(docText.code, 0, docText.err);
  assert.match(docText.out, /Skill provenance/);
  assert.match(docText.out, /\[upstream-changed\]/);
  assert.equal(docText.out.includes(secretReason), false);
  assert.equal(docText.out.includes(secretBody), false);

  // Update basedOn to match bundled digest -> in-sync
  fs.writeFileSync(path.join(src, 'source.json'), JSON.stringify({
    schemaVersion: 1,
    skills: {
      inherit: 'selected',
      include: ['agent-delegation', 'engineering-handoffs'],
      overrides: {
        'engineering-handoffs': { reason: secretReason, basedOn: bundledDigest },
      },
    },
  }));
  const inSync = runCli(['doctor', '--home', home, '--source', src, '--json'], { home });
  assert.equal(inSync.json.skillProvenance.find((s) => s.name === 'engineering-handoffs').upstreamStatus, 'in-sync');

  // Omit basedOn -> untracked
  fs.writeFileSync(path.join(src, 'source.json'), JSON.stringify({
    schemaVersion: 1,
    skills: {
      inherit: 'selected',
      include: ['agent-delegation', 'engineering-handoffs'],
      overrides: { 'engineering-handoffs': {} },
    },
  }));
  const untracked = runCli(['doctor', '--home', home, '--source', src, '--json'], { home });
  assert.equal(untracked.json.skillProvenance.find((s) => s.name === 'engineering-handoffs').upstreamStatus, 'untracked');

  // Missing bundled skill in include -> exit 2
  const badInc = makeCustomSource(path.join(root, 'bad-inc'), {
    manifest: { schemaVersion: 1, skills: { inherit: 'selected', include: ['missing-bundled'] } },
  });
  const badRes = runCli(['plan', '--home', home, '--source', badInc], { home });
  assert.equal(badRes.code, 2);
  assert.match(badRes.err, /missing-bundled/);

  // availableBundledSkills excludes a skill added via CLI --include-skill
  const withCliInc = runCli(['doctor', '--home', home, '--source', src, '--include-skill', 'youtube-transcript', '--json'], { home });
  assert.equal(withCliInc.code, 0, withCliInc.err);
  assert.ok(withCliInc.json.skillProvenance.some((s) => s.name === 'youtube-transcript'));
  assert.equal(withCliInc.json.availableBundledSkills.includes('youtube-transcript'), false);
});

test('replacement mode rejects --include-skill with exit 2 and supports --exclude-skill', (t) => {
  const { root, home } = makeScratch(t);
  const src = makeCustomSource(root, {
    skills: {
      'alpha': '---\nname: alpha\ndescription: Alpha.\n---\n# Alpha\n',
      'beta': '---\nname: beta\ndescription: Beta.\n---\n# Beta\n',
    },
  });

  const rejected = runCli(['plan', '--home', home, '--source', src, '--include-skill', 'alpha'], { home });
  assert.equal(rejected.code, 2);
  assert.match(rejected.err, /--include-skill/);

  const excluded = runCli(['plan', '--home', home, '--source', src, '--exclude-skill', 'beta', '--json'], { home });
  assert.equal(excluded.code, 0, excluded.err);
  const names = excluded.json.actions.filter((a) => a.kind === 'skill' && a.harnesses.includes('claude')).map((a) => a.name);
  assert.deepEqual(names, ['alpha']);
});

test('inherit:all respects exclude and doctor warns on unknown excluded bundled skill', (t) => {
  const { root, home } = makeScratch(t);
  const src = makeCustomSource(root, {
    manifest: {
      schemaVersion: 1,
      skills: { inherit: 'all', exclude: ['youtube-transcript', 'old-removed-skill'] },
    },
  });

  const applied = runCli(['apply', '--home', home, '--source', src, '--skills', 'copy', '--json'], { home });
  assert.equal(applied.code, 0, applied.err);
  assert.equal(fs.existsSync(path.join(home, '.claude', 'skills', 'youtube-transcript')), false);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'engineering-handoffs', 'SKILL.md')));
  assert.ok(applied.json.warnings.some((w) => w.includes('old-removed-skill')));
  for (const name of [...quality, ...business]) {
    assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', name, 'SKILL.md')), name);
  }

  const doc = runCli(['doctor', '--home', home, '--source', src, '--json'], { home });
  assert.equal(doc.code, 0, doc.err);
  assert.ok(doc.json.warnings.some((w) => w.includes('old-removed-skill')));
});

test('switching a linked skill between override and bundled repoints the link safely (multi-origin skillState)', (t) => {
  const { root, home } = makeScratch(t);
  const src = makeCustomSource(root, {
    skills: {
      'engineering-handoffs': '---\nname: engineering-handoffs\ndescription: Override.\n---\n# Override body\n',
    },
    manifest: {
      schemaVersion: 1,
      skills: {
        inherit: 'selected',
        include: ['engineering-handoffs'],
        overrides: { 'engineering-handoffs': {} },
      },
    },
  });

  // Multi-origin skillState recognises links pointing to either allowed source root
  const first = runCli(['apply', '--home', home, '--source', src, '--skills', 'link', '--json'], { home });
  assert.equal(first.code, 0, first.err);
  const linkPath = path.join(home, '.claude', 'skills', 'engineering-handoffs');
  const localSkillsDir = path.join(src, 'skills');
  assert.equal(skillState(linkPath, [localSkillsDir, BUNDLED_SKILLS]), 'our-link');
  assert.equal(skillState(linkPath, localSkillsDir), 'our-link');
  assert.equal(skillState(linkPath, BUNDLED_SKILLS), 'foreign');

  // Switch from override -> bundled: must NOT report 'ok'; must repoint to bundled source!
  fs.rmSync(path.join(localSkillsDir, 'engineering-handoffs'), { recursive: true, force: true });
  fs.writeFileSync(path.join(src, 'source.json'), JSON.stringify({
    schemaVersion: 1,
    skills: { inherit: 'selected', include: ['engineering-handoffs'] },
  }));
  const switched = runCli(['apply', '--home', home, '--source', src, '--skills', 'link', '--json'], { home });
  assert.equal(switched.code, 0, switched.err);
  const action = switched.json.actions.find((a) => a.kind === 'skill' && a.name === 'engineering-handoffs' && a.harnesses.includes('claude'));
  assert.equal(action.op, 'link');
  assert.equal(skillState(linkPath, BUNDLED_SKILLS), 'our-link');
  assert.equal(skillState(linkPath, [localSkillsDir, BUNDLED_SKILLS]), 'our-link');
  assert.equal(skillState(linkPath, localSkillsDir), 'foreign');

  // Switch back from bundled -> override: must repoint cleanly via multi-origin ownership check.
  fs.mkdirSync(path.join(localSkillsDir, 'engineering-handoffs'), { recursive: true });
  fs.writeFileSync(path.join(localSkillsDir, 'engineering-handoffs', 'SKILL.md'), '---\nname: engineering-handoffs\ndescription: Override 2.\n---\n# Override 2\n');
  fs.writeFileSync(path.join(src, 'source.json'), JSON.stringify({
    schemaVersion: 1,
    skills: {
      inherit: 'selected',
      include: ['engineering-handoffs'],
      overrides: { 'engineering-handoffs': {} },
    },
  }));
  const back = runCli(['apply', '--home', home, '--source', src, '--skills', 'link', '--json'], { home });
  assert.equal(back.code, 0, back.err);
  const backAction = back.json.actions.find((a) => a.kind === 'skill' && a.name === 'engineering-handoffs' && a.harnesses.includes('claude'));
  assert.equal(backAction.op, 'link');
  assert.equal(skillState(linkPath, localSkillsDir), 'our-link');
});

test('mixed --skills auto copies ephemeral skill and links stable skill in the same buildPlan', (t) => {
  const { root, home } = makeScratch(t);
  const fakePkg = path.join(root, 'node_modules', 'agent-harness-kit');
  fs.mkdirSync(path.join(fakePkg, 'skills', 'agent-delegation'), { recursive: true });
  fs.writeFileSync(path.join(fakePkg, 'skills', 'agent-delegation', 'SKILL.md'), '---\nname: agent-delegation\ndescription: Bundled.\n---\n# Bundled\n');
  fs.writeFileSync(path.join(fakePkg, 'catalog.json'), JSON.stringify({
    schemaVersion: 1,
    packs: { core: { title: 'Core', roles: true, skills: ['agent-delegation'] } },
    defaultPacks: ['core'],
  }));

  const stableSrc = path.join(root, 'stable-src');
  fs.mkdirSync(path.join(stableSrc, 'skills', 'my-private'), { recursive: true });
  fs.writeFileSync(path.join(stableSrc, 'skills', 'my-private', 'SKILL.md'), '---\nname: my-private\ndescription: Private.\n---\n# Private\n');

  const claude = adapters.find((a) => a.id === 'claude');
  const actions = buildPlan({
    adapters: [claude],
    allAdapters: [claude],
    notInstalled: [],
    roles: [],
    settings: { harnesses: { claude: { models: {}, efforts: {} } }, roles: {} },
    locations: { claude: claude.locations({ scope: 'user', home: path.join(home, '.claude'), project: home, agentsSkillsDir: path.join(home, '.agents', 'skills') }) },
    skillsMode: 'auto',
    requestedSkillsMode: 'auto',
    scope: 'user',
    installRoles: false,
    inheritance: { mode: 'selected' },
    allowedSourceDirs: [path.join(fakePkg, 'skills'), path.join(stableSrc, 'skills')],
    resolvedSkills: [
      { name: 'agent-delegation', source: path.join(fakePkg, 'skills', 'agent-delegation'), sourceDir: path.join(fakePkg, 'skills'), origin: 'bundled', ephemeral: true },
      { name: 'my-private', source: path.join(stableSrc, 'skills', 'my-private'), sourceDir: path.join(stableSrc, 'skills'), origin: 'private', ephemeral: false },
    ],
    uninstall: false,
    force: false,
  });

  const bundledAction = actions.find((a) => a.kind === 'skill' && a.name === 'agent-delegation');
  const privateAction = actions.find((a) => a.kind === 'skill' && a.name === 'my-private');
  assert.equal(bundledAction.op, 'copy');
  assert.match(bundledAction.detail, /node_modules|temporary folder/);
  assert.equal(privateAction.op, 'link');
  assert.equal(privateAction.fallback, true);

  // Confirm resolveSource sets ephemeral independently from real checkout vs node_modules path
  assert.equal(resolveSource({ packageRoot: fakePkg, sourceRoot: REPO, hasCustomSource: false }).skills[0].ephemeral, true);
  assert.equal(resolveSource({ packageRoot: REPO, sourceRoot: REPO, hasCustomSource: false }).skills[0].ephemeral, false);
});

test('Antigravity plugin gets copies of inherited+private skills within budget; Hermes discovery unchanged', (t) => {
  const { root, home } = makeScratch(t);
  const src = makeCustomSource(root, {
    skills: {
      'team-helper': '---\nname: team-helper\ndescription: Short helper.\n---\n# Helper\n',
    },
    manifest: {
      schemaVersion: 1,
      skills: { inherit: 'selected', include: ['agent-delegation', 'engineering-handoffs'] },
    },
  });

  const applied = runCli(['apply', '--home', home, '--source', src, '--skills', 'auto', '--json'], { home });
  assert.equal(applied.code, 0, applied.err);
  const agySkills = path.join(home, '.gemini', 'config', 'plugins', 'agent-harness-kit', 'skills');
  for (const name of ['agent-delegation', 'engineering-handoffs', 'team-helper']) {
    const stat = fs.lstatSync(path.join(agySkills, name));
    assert.equal(stat.isSymbolicLink(), false, `Antigravity skill ${name} must be a copy`);
    assert.equal(stat.isDirectory(), true);
  }
  const hermesYaml = fs.readFileSync(path.join(home, '.hermes', 'routing.agent-harness-kit.yaml'), 'utf8');
  assert.match(hermesYaml, /external_dirs:/);

  const doc = runCli(['doctor', '--home', home, '--source', src, '--json'], { home });
  assert.equal(doc.code, 0, doc.err);
  assert.ok(doc.json.antigravity.startupTokens > 0);
  assert.ok(doc.json.antigravity.startupTokens < ANTIGRAVITY_WARN_TOKENS);
});

test('modified-copy protection, rollback to inherit:none, and uninstall --source tolerating malformed source.json', (t) => {
  const { root, home } = makeScratch(t);
  const src = makeCustomSource(root, {
    skills: {
      'team-skill': '---\nname: team-skill\ndescription: Team skill.\n---\n# Team\n',
    },
    manifest: {
      schemaVersion: 1,
      skills: { inherit: 'selected', include: ['agent-delegation'] },
    },
  });

  const first = runCli(['apply', '--home', home, '--source', src, '--skills', 'copy', '--json'], { home });
  assert.equal(first.code, 0, first.err);

  // Locally modify the inherited copy
  const edited = path.join(home, '.claude', 'skills', 'agent-delegation', 'SKILL.md');
  fs.appendFileSync(edited, '\n<!-- local tweak -->\n');

  // Rollback to inherit: "none" -> unedited copy untouched? Wait: agent-delegation is now absent from source, so modified copy is protected!
  fs.writeFileSync(path.join(src, 'source.json'), JSON.stringify({
    schemaVersion: 1,
    skills: { inherit: 'none' },
  }));
  const rollback = runCli(['apply', '--home', home, '--source', src, '--skills', 'copy', '--json'], { home });
  assert.equal(rollback.code, 0, rollback.err);
  assert.match(fs.readFileSync(edited, 'utf8'), /local tweak/);

  // Corrupt source.json -> uninstall --source proceeds with a warning instead of failing
  fs.writeFileSync(path.join(src, 'source.json'), '{not valid json');
  const uninstalled = runCli(['uninstall', '--apply', '--home', home, '--source', src, '--json'], { home });
  assert.equal(uninstalled.code, 0, uninstalled.err);
  assert.ok(uninstalled.json.warnings.some((w) => w.includes('ignored during uninstall')));
  assert.equal(fs.existsSync(path.join(home, '.claude', 'skills', 'team-skill')), false);
  // Modified copy still kept without --force
  assert.match(fs.readFileSync(edited, 'utf8'), /local tweak/);
});

test('rollback and uninstall --source remove bundled and custom symlinks across missing source.json, inherit:none, collision, and missing override', (t) => {
  const { root, home } = makeScratch(t);
  const src = makeCustomSource(root, {
    skills: {
      'team-skill': '---\nname: team-skill\ndescription: Team skill.\n---\n# Team\n',
    },
    manifest: {
      schemaVersion: 1,
      skills: { inherit: 'selected', include: ['agent-delegation'] },
    },
  });
  const bundledLink = path.join(home, '.claude', 'skills', 'agent-delegation');
  const privateLink = path.join(home, '.claude', 'skills', 'team-skill');

  // 1. Install inherited bundled + private as links, then rollback to inherit: "none"
  assert.equal(runCli(['apply', '--home', home, '--source', src, '--skills', 'link'], { home }).code, 0);
  assert.equal(skillState(bundledLink, BUNDLED_SKILLS), 'our-link');
  assert.equal(skillState(privateLink, path.join(src, 'skills')), 'our-link');

  fs.writeFileSync(path.join(src, 'source.json'), JSON.stringify({ schemaVersion: 1, skills: { inherit: 'none' } }));
  assert.equal(runCli(['apply', '--home', home, '--source', src, '--skills', 'link'], { home }).code, 0);
  assert.equal(fs.existsSync(bundledLink), false, 'bundled symlink must be removed on rollback to inherit:none');
  assert.equal(skillState(privateLink, path.join(src, 'skills')), 'our-link');

  // 2. Re-install inherited, delete source.json, and uninstall --source -> removes both links cleanly
  fs.writeFileSync(path.join(src, 'source.json'), JSON.stringify({ schemaVersion: 1, skills: { inherit: 'selected', include: ['agent-delegation'] } }));
  assert.equal(runCli(['apply', '--home', home, '--source', src, '--skills', 'link'], { home }).code, 0);
  fs.unlinkSync(path.join(src, 'source.json'));
  const uninstallMissing = runCli(['uninstall', '--apply', '--home', home, '--source', src, '--json'], { home });
  assert.equal(uninstallMissing.code, 0, uninstallMissing.err);
  assert.equal(fs.existsSync(bundledLink), false, 'uninstall with missing source.json must remove bundled symlink');
  assert.equal(fs.existsSync(privateLink), false, 'uninstall with missing source.json must remove private symlink');

  // 3. Re-install inherited, introduce colliding local skill (no overrides entry), and uninstall --source -> succeeds
  fs.writeFileSync(path.join(src, 'source.json'), JSON.stringify({ schemaVersion: 1, skills: { inherit: 'selected', include: ['agent-delegation'] } }));
  assert.equal(runCli(['apply', '--home', home, '--source', src, '--skills', 'link'], { home }).code, 0);
  fs.mkdirSync(path.join(src, 'skills', 'agent-delegation'), { recursive: true });
  fs.writeFileSync(path.join(src, 'skills', 'agent-delegation', 'SKILL.md'), '---\nname: agent-delegation\ndescription: Collide.\n---\n# Collide\n');
  const uninstallCollide = runCli(['uninstall', '--apply', '--home', home, '--source', src, '--json'], { home });
  assert.equal(uninstallCollide.code, 0, uninstallCollide.err);
  assert.equal(fs.existsSync(bundledLink), false, 'uninstall with colliding local skill must remove bundled symlink');
  assert.equal(fs.existsSync(privateLink), false);

  // 4. Missing override folder on disk during uninstall --source -> still succeeds
  fs.rmSync(path.join(src, 'skills', 'agent-delegation'), { recursive: true, force: true });
  assert.equal(runCli(['apply', '--home', home, '--source', src, '--skills', 'link'], { home }).code, 0);
  fs.writeFileSync(path.join(src, 'source.json'), JSON.stringify({
    schemaVersion: 1,
    skills: { inherit: 'selected', include: ['agent-delegation'], overrides: { 'agent-delegation': {} } },
  }));
  const uninstallMissingOverride = runCli(['uninstall', '--apply', '--home', home, '--source', src, '--json'], { home });
  assert.equal(uninstallMissingOverride.code, 0, uninstallMissingOverride.err);
  assert.equal(fs.existsSync(bundledLink), false);
  assert.equal(fs.existsSync(privateLink), false);
});
