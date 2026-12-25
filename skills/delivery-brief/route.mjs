// Offline operational delivery policy (delivery-3).
// No tracker, model selection, submission, or experiment access.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const rules = JSON.parse(readFileSync(new URL('./guidance.json', import.meta.url), 'utf8'));
const topics = Object.keys(rules.modules);
const boundaries = ['oneOwner', 'jointApproval', 'jointRollback', 'dependenciesReady', 'fitsSession'];
const canonicalMethods = ['A', 'A+', 'B', 'B+', 'C', 'C+'];
const selectableDefaultMethods = ['adaptive', 'A+', 'B+', 'C', 'C+'];
const fixedDefaultMethods = ['A+', 'B+', 'C', 'C+'];
const methodLabels = {
  A: 'Safe Split',
  'A+': 'Bundled Issues',
  B: 'Plain Narrative',
  'B+': 'Outcome Brief + Guardrail',
  C: 'Full Risk Checklist',
  'C+': 'Targeted Risk Checklist',
};
const validStages = ['new', 'active'];
const digest = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const policy = 'delivery-3';

const stop = (reason) => ({ decision: { policy, status: 'hold', reason } });
const present = (x) => typeof x === 'string' && x.trim().length > 0 && !x.includes('\0');
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
  && Object.getPrototypeOf(x) === Object.prototype;

function fields(value, allowed) {
  return record(value) && Object.keys(value).every((k) => allowed.includes(k));
}

function normalizeMethod(method) {
  return method === 'C2' ? 'C+' : method;
}

function isKnownOverrideMethod(method) {
  return canonicalMethods.includes(method) || method === 'C2';
}

function normalizeOptions(options = {}) {
  if (!record(options)) {
    throw Error('Expected an options object for delivery policy configuration.');
  }
  if (!fields(options, ['defaultMethod', 'newProjectMethod', 'activeProjectMethod'])) {
    throw Error('Unknown option passed to delivery policy (allowed: defaultMethod, newProjectMethod, activeProjectMethod).');
  }
  const defaultMethod = options.defaultMethod === undefined ? 'adaptive' : normalizeMethod(options.defaultMethod);
  const newProjectMethod = options.newProjectMethod === undefined ? 'B+' : normalizeMethod(options.newProjectMethod);
  const activeProjectMethod = options.activeProjectMethod === undefined ? 'A+' : normalizeMethod(options.activeProjectMethod);

  if (defaultMethod === 'A') {
    throw Error('defaultMethod "A" is the automatic Safe Split fallback when boundaries cannot share one assignment, not a selectable default (use adaptive, A+, B+, C, or C+).');
  }
  if (!selectableDefaultMethods.includes(defaultMethod)) {
    throw Error(`defaultMethod must be one of ${selectableDefaultMethods.join(', ')} (got "${String(options.defaultMethod)}").`);
  }
  if (newProjectMethod === 'A') {
    throw Error('newProjectMethod "A" is the automatic Safe Split fallback, not a selectable default (use A+, B+, C, or C+).');
  }
  if (!fixedDefaultMethods.includes(newProjectMethod)) {
    throw Error(`newProjectMethod must be one of ${fixedDefaultMethods.join(', ')}.`);
  }
  if (activeProjectMethod === 'A') {
    throw Error('activeProjectMethod "A" is the automatic Safe Split fallback, not a selectable default (use A+, B+, C, or C+).');
  }
  if (!fixedDefaultMethods.includes(activeProjectMethod)) {
    throw Error(`activeProjectMethod must be one of ${fixedDefaultMethods.join(', ')}.`);
  }
  return { defaultMethod, newProjectMethod, activeProjectMethod };
}

function prepare(input, rawOptions = {}) {
  const opts = normalizeOptions(rawOptions);
  if (input?.mode === 'study') return stop('Use the registered assignment and controller.');
  if (input?.mode === 'repair') return stop('Retain the original assignment and use the defect loop.');
  if (!fields(input, [
    'mode', 'stage', 'revision', 'approved', 'common', 'parent', 'items', 'group', 'design',
    'risks', 'narrative', 'invariants', 'override', 'firstReady',
  ]) || input.mode !== 'delivery') {
    return stop('Expected an operational delivery record with recognized fields only.');
  }
  const stage = input.stage === undefined ? 'active' : input.stage;
  if (!validStages.includes(stage)) {
    return stop('stage must be "new" or "active" when provided.');
  }
  const { revision, common, parent, items, group, risks, design, narrative, invariants, override } = input;
  if (input.approved !== true || !present(revision) || !present(common)) {
    return stop('Confirm authority, common obligations and the latest accepted revision.');
  }
  if (!Array.isArray(items) || !items.length
      || !items.every((x) => fields(x, ['id', 'text']) && present(x.id) && present(x.text))
      || new Set(items.map((x) => x.id.trim())).size !== items.length
      || new Set(items.map((x) => x.text.trim())).size !== items.length) {
    return stop('Supply distinct issue IDs and approved snapshots in dependency order.');
  }
  if (!fields(group, boundaries) || boundaries.some((k) => typeof group[k] !== 'boolean')) {
    return stop('Resolve ownership, approval, rollback, dependencies and session fit.');
  }
  if (!['settled', 'open'].includes(design) || !fields(risks, topics)
      || topics.some((k) => risks[k] !== false && !present(risks[k]))) {
    return stop('Resolve design discretion and record evidence or false for every risk topic.');
  }
  if (override !== undefined && (!fields(override, ['method', 'reason'])
      || !isKnownOverrideMethod(override.method) || !present(override.reason))) {
    return stop('An explicit choice needs a known method and a reason.');
  }
  if (narrative !== undefined && (!fields(narrative, ['text', 'covers'])
      || !present(narrative.text)
      || !Array.isArray(narrative.covers)
      || !narrative.covers.every((id) => present(id)))) {
    return stop('narrative must contain only text and covers (an array of non-empty IDs).');
  }
  if (invariants !== undefined && !present(invariants)) {
    return stop('invariants must be a non-empty string when provided.');
  }

  const normalizedOverride = override ? { method: normalizeMethod(override.method), reason: override.reason } : null;
  const split = boundaries.filter((k) => !group[k]);
  const picked = topics.filter((k) => risks[k] !== false);
  const single = items.length === 1;

  if (split.length && single) return stop('The one item is not ready as a unit. Re-scope it.');
  if (split.length && normalizedOverride && normalizedOverride.method !== 'A') {
    return stop('A method choice cannot combine separate delivery boundaries.');
  }

  let proposed;
  let reason;
  if (split.length) {
    proposed = 'A';
    reason = 'Safe Split: take only the first independently approved item and reassess after acceptance.';
  } else if (opts.defaultMethod === 'adaptive') {
    if (stage === 'new') {
      if (single && opts.newProjectMethod === 'A+') {
        proposed = 'A';
        reason = 'One approved issue (Safe Split single-item form of A+).';
      } else {
        proposed = opts.newProjectMethod;
        reason = `New project or scoping stage defaults to ${proposed} (${methodLabels[proposed]}).`;
      }
    } else if (single && opts.activeProjectMethod === 'A+') {
      proposed = 'A';
      reason = 'One approved issue (Safe Split single-item form of A+).';
    } else {
      proposed = opts.activeProjectMethod;
      reason = proposed === 'A+'
        ? 'The issues share one delivery decision.'
        : `Configured active-project default (${proposed}, ${methodLabels[proposed]}).`;
    }
  } else if (single && opts.defaultMethod === 'A+') {
    proposed = 'A';
    reason = 'One approved issue (Safe Split single-item form of A+).';
  } else {
    proposed = opts.defaultMethod;
    reason = `Configured fixed default (${proposed}, ${methodLabels[proposed]}).`;
  }

  let method = normalizedOverride?.method ?? proposed;
  if (single && method === 'A+') method = 'A';
  if (method === 'C+' && (!picked.length || picked.length === topics.length)) {
    return stop('C+ needs a supported subset of the eight topics. Review the choice.');
  }

  const active = method === 'A' ? items.slice(0, 1) : items;
  if (active.length < items.length && input.firstReady !== true) {
    return stop('Verify the first item and its context are independently authorized and ready.');
  }
  const parts = [common];
  if (method === 'A' || method === 'A+') {
    if (!present(parent)) return stop('Supply the approved parent context for this assignment.');
    parts.push(parent, ...active.map((x) => x.text));
  } else {
    if (!fields(narrative, ['text', 'covers']) || !present(narrative.text)
        || !Array.isArray(narrative.covers) || narrative.covers.length !== items.length
        || !items.every((x, i) => x.id === narrative.covers[i])) {
      return stop('Check the narrative against every approved issue, in order.');
    }
    parts.push(narrative.text);
    if (method === 'B+') parts.push(rules.addition);
  }
  const included = method === 'C' ? [...topics] : method === 'C+' ? picked : [];
  if (included.length) {
    if (!present(invariants)) return stop('Supply the observable guarantees for hybrid delivery.');
    parts.push(invariants, ...included.map((k) => rules.modules[k]));
  }
  const brief = parts.join('\n\n');
  const decision = {
    policy,
    status: 'ready',
    defaultMethod: opts.defaultMethod,
    stage,
    revision,
    proposed,
    reason,
    method,
    override: normalizedOverride ? { ...normalizedOverride } : null,
    split,
    active: active.map((x) => x.id),
    deferred: items.slice(active.length).map((x) => x.id),
    design,
    risks: { ...risks },
    included,
    inputSha256: digest(JSON.stringify(input)),
    briefSha256: digest(brief),
  };
  // Bind the decision, options, and rendered text. Any change yields a new receipt.
  decision.receipt = digest(JSON.stringify(decision));
  return { decision, brief };
}

export function plan(input, options) {
  return prepare(input, options).decision;
}

export function builderBrief(input, receipt, options) {
  const { decision, brief } = prepare(input, options);
  if (decision.status !== 'ready' || receipt !== decision.receipt) {
    throw Error('No matching ready decision. Review the current plan.');
  }
  return brief;
}

function parseCliArgs(argv) {
  const positional = [];
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--default-method') {
      if (i + 1 >= argv.length) throw Error('--default-method requires a value (adaptive, A+, B+, C, or C+).');
      options.defaultMethod = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--default-method=')) {
      options.defaultMethod = arg.slice('--default-method='.length);
    } else if (arg.startsWith('--')) {
      throw Error(`Unknown flag "${arg}". Use route.mjs [--default-method <adaptive|A+|B+|C|C+>] plan <input.json> or brief <input.json> <receipt>.`);
    } else {
      positional.push(arg);
    }
  }
  return { positional, options };
}

function main(argv) {
  const { positional, options } = parseCliArgs(argv);
  const [command, file, receipt, ...extra] = positional;
  if (!file || extra.length || !['plan', 'brief'].includes(command)
      || (command === 'brief' ? !receipt : receipt !== undefined)) {
    throw Error('Use route.mjs [--default-method <adaptive|A+|B+|C|C+>] plan <input.json> or brief <input.json> <receipt>.');
  }
  const raw = readFileSync(file === '-' ? 0 : file, 'utf8').replace(/^\uFEFF/, '');
  let input;
  try { input = JSON.parse(raw); } catch { throw Error('Expected valid delivery JSON.'); }
  if (command === 'brief') process.stdout.write(builderBrief(input, receipt, options));
  else {
    const decision = plan(input, options);
    process.stdout.write(JSON.stringify(decision, null, 2) + '\n');
    if (decision.status !== 'ready') process.exitCode = 2;
  }
}

function isMain() {
  if (typeof import.meta.main === 'boolean') return import.meta.main;
  // Earlier Node 22 versions lack import.meta.main. Eval and stdin may have no file entry.
  const entry = process.argv[1];
  if (!entry || entry === '-' || process.execArgv.some((arg) => /^(?:-e|-p|-pe|--eval|--print|--input-type)(?:=|$)/.test(arg))) {
    return false;
  }
  if (import.meta.url === pathToFileURL(entry).href) return true;
  try { return import.meta.url === pathToFileURL(realpathSync(entry)).href; } catch { return false; }
}

if (isMain()) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
