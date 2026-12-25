import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { builderBrief, plan } from '../skills/delivery-brief/route.mjs';

const load = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const cli = fileURLToPath(new URL('../skills/delivery-brief/route.mjs', import.meta.url));
const voucher = () => JSON.parse(load('examples/voucher.json'));
const greenfield = () => JSON.parse(load('examples/greenfield-booking.json'));
const catalogue = () => JSON.parse(load('examples/catalogue.json'));
const rules = JSON.parse(load('skills/delivery-brief/guidance.json'));
const sha = (text) => createHash('sha256').update(text).digest('hex');

function settled() {
  const x = voucher();
  x.design = 'settled';
  x.risks = Object.fromEntries(Object.keys(x.risks).map((k) => [k, false]));
  return x;
}

function emit(x, opts) {
  return builderBrief(x, plan(x, opts).receipt, opts);
}

function blocked(x, opts) {
  const d = plan(x, opts);
  assert.equal(d.status, 'hold');
  assert.equal(d.receipt, undefined);
  assert.throws(() => builderBrief(x, undefined, opts), /matching ready/);
}

test('adaptive delivery-3 picks B+ for new projects, A+ for active multi-item backlogs, and A Safe Split for singletons', () => {
  const nf = greenfield();
  const nd = plan(nf);
  assert.equal(nd.policy, 'delivery-3');
  assert.equal(nd.defaultMethod, 'adaptive');
  assert.equal(nd.stage, 'new');
  assert.equal(nd.method, 'B+');
  assert.equal(emit(nf), [nf.common, nf.narrative.text, rules.addition].join('\n\n'));

  const vf = voucher();
  const vd = plan(vf);
  assert.equal(vd.stage, 'active');
  assert.equal(vd.method, 'A+');
  assert.equal(emit(vf), [vf.common, vf.parent, ...vf.items.map((i) => i.text)].join('\n\n'));

  const cat = catalogue();
  const cd = plan(cat);
  assert.equal(cd.method, 'A+');
  assert.equal(emit(cat), [cat.common, cat.parent, ...cat.items.map((i) => i.text)].join('\n\n'));

  const single = settled();
  single.items.pop();
  assert.equal(plan(single).method, 'A');
  assert.equal(emit(single), [single.common, single.parent, single.items[0].text].join('\n\n'));

  // Customized newProjectMethod uses its real label and collapses single-item A+ consistently to A
  const customNewC = plan(nf, { newProjectMethod: 'C' });
  assert.equal(customNewC.method, 'C');
  assert.match(customNewC.reason, /Full Risk Checklist/);
  assert.doesNotMatch(customNewC.reason, /Outcome Brief \+ Guardrail/);
  const customNewAPlus = plan(nf, { newProjectMethod: 'A+' });
  assert.equal(customNewAPlus.proposed, 'A');
  assert.equal(customNewAPlus.method, 'A');
});

test('fixed --default-method options work and defaultMethod A is rejected', () => {
  const x = voucher();
  assert.equal(plan(x, { defaultMethod: 'B+' }).method, 'B+');
  assert.equal(plan(x, { defaultMethod: 'A+' }).method, 'A+');
  assert.equal(plan(x, { defaultMethod: 'C' }).method, 'C');
  assert.equal(plan(x, { defaultMethod: 'C+' }).method, 'C+');
  assert.equal(plan(x, { defaultMethod: 'C2' }).method, 'C+');

  assert.throws(() => plan(x, { defaultMethod: 'A' }), /Safe Split fallback/i);
  assert.throws(() => plan(x, { newProjectMethod: 'A' }), /Safe Split fallback/i);
  assert.throws(() => plan(x, { activeProjectMethod: 'A' }), /Safe Split fallback/i);
  assert.throws(() => plan(x, { defaultMethod: 'unknown' }), /defaultMethod must be one of/);

  const badCli = spawnSync(process.execPath, [cli, '--default-method', 'A', 'plan', '-'], {
    encoding: 'utf8',
    input: JSON.stringify(x),
  });
  assert.equal(badCli.status, 1);
  assert.match(badCli.stderr, /Safe Split fallback/i);
});

test('each group split boundary forces Safe Split (A) and blocks joint-delivery overrides', () => {
  for (const key of Object.keys(voucher().group)) {
    const x = voucher();
    x.group[key] = false;
    blocked(x);
    x.firstReady = true;
    const d = plan(x);
    assert.equal(d.method, 'A');
    assert.deepEqual(d.split, [key]);
    assert.deepEqual(d.active, ['receive']);
    assert.deepEqual(d.deferred, ['recover']);
    assert.equal(emit(x), [x.common, x.parent, x.items[0].text].join('\n\n'));
    for (const method of ['A+', 'B', 'B+', 'C', 'C+', 'C2']) {
      x.override = { method, reason: 'Try to force joint delivery' };
      blocked(x);
    }
    x.items.pop();
    delete x.override;
    blocked(x);
  }
});

test('C+ and legacy alias C2 normalize cleanly, reject 0 or all 8 risks, and guidance addition is exactly 50 words', () => {
  assert.equal(rules.addition.split(/\s+/).length, 50);

  const x = voucher();
  x.override = { method: 'C2', reason: 'Legacy alias check' };
  const d = plan(x);
  assert.equal(d.method, 'C+');
  assert.equal(d.override.method, 'C+');
  assert.deepEqual(d.included, ['state', 'interface', 'remote', 'operations']);
  const expected = [x.common, x.narrative.text, x.invariants, ...d.included.map((k) => rules.modules[k])].join('\n\n');
  assert.equal(emit(x), expected);
  assert.equal(emit(x).includes(x.override.reason), false);
  assert.equal(emit(x).includes(x.risks.state), false);

  const allRisks = voucher();
  for (const k of Object.keys(allRisks.risks)) allRisks.risks[k] = 'Confirmed evidence';
  allRisks.override = { method: 'C', reason: 'Full checklist' };
  assert.equal(plan(allRisks).included.length, 8);
  allRisks.override = { method: 'C+', reason: 'All 8 invalid for C+' };
  blocked(allRisks);

  const noRisks = settled();
  noRisks.override = { method: 'C+', reason: 'Zero risks invalid for C+' };
  blocked(noRisks);
});

test('incomplete or invalid inputs hold safely without issuing receipts', () => {
  for (const patch of [
    { approved: false }, { approved: 'yes' }, { revision: ' ' }, { common: null }, { mode: 'study' }, { mode: 'repair' },
    { mode: 'unknown' }, { stage: 'invalid' }, { design: 'unknown' }, { items: [] }, { group: {} }, { risks: {} },
    { override: null }, { override: { method: 'A+', reason: '' } }, { override: { method: 'C1', reason: 'invalid' } },
    { narrative: null }, { narrative: { text: 'ok', covers: ['receive', 'recover'], extra: true } }, { invariants: '   ' },
    { hiddenChecks: ['secret'] }, { scores: { B: 1 } },
    { narrative: null }, { narrative: { text: 'ok', covers: ['receive', 'recover'], extra: 1 } },
    { invariants: '   ' }, { invariants: 123 },
  ]) blocked({ ...voucher(), ...patch });
});

test('receipts bind input, stage, revision, and defaultMethod deterministically', () => {
  const x = voucher();
  const d = plan(x);
  assert.deepEqual(plan(x), d);
  assert.equal(d.briefSha256, sha(emit(x)));
  assert.throws(() => builderBrief(x, d.briefSha256), /matching ready/);
  assert.throws(() => builderBrief(x, d.receipt, { defaultMethod: 'B+' }), /matching ready/);
  for (const change of [
    (v) => { v.revision = 'r2'; },
    (v) => { v.stage = 'new'; },
    (v) => { v.risks.remote = 'Another reason'; },
    (v) => { v.items[1].text = 'Changed snapshot'; },
    (v) => { v.common += ' new'; },
    (v) => { v.override = { method: 'B', reason: 'Business review' }; },
  ]) {
    const v = voucher();
    change(v);
    assert.throws(() => builderBrief(v, d.receipt));
  }
});

test('CLI separates receipt from builder stream and works through symlinked folders', (t) => {
  const x = greenfield();
  const run = (args, input) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input });
  const a = run(['plan', '-'], JSON.stringify(x));
  assert.equal(a.status, 0);
  const d = JSON.parse(a.stdout);
  assert.equal(d.method, 'B+');
  assert.equal(a.stdout.includes(x.narrative.text), false);
  const b = run(['brief', '-', d.receipt], JSON.stringify(x));
  assert.equal(b.status, 0);
  assert.equal(b.stderr, '');
  assert.equal(b.stdout, emit(x));

  const root = mkdtempSync(join(tmpdir(), 'route-link-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, 'target');
  const alias = join(root, 'alias');
  mkdirSync(target);
  copyFileSync(cli, join(target, 'route.mjs'));
  copyFileSync(new URL('../skills/delivery-brief/guidance.json', import.meta.url), join(target, 'guidance.json'));
  symlinkSync(target, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const linkedPlan = spawnSync(process.execPath, [join(alias, 'route.mjs'), 'plan', '-'], {
    encoding: 'utf8',
    input: JSON.stringify(x),
  });
  assert.equal(linkedPlan.status, 0);
  assert.deepEqual(JSON.parse(linkedPlan.stdout), d);
});

test('importing route.mjs from eval or stdin does not invoke the CLI', () => {
  const source = `import(${JSON.stringify(pathToFileURL(cli).href)}).then(()=>process.stdout.write('imported'));`;
  for (const [args, input] of [
    [['-e', source, cli, 'plan', '-'], JSON.stringify(voucher())],
    [['--input-type=module', `--eval=${source}`, cli, 'plan', '-'], JSON.stringify(voucher())],
    [['--input-type=module', '-', cli], source],
  ]) {
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', input });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'imported');
    assert.equal(result.stderr, '');
  }
});
