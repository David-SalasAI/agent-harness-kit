// The client can only publish screened files and inspect results. There is no
// provider, command, network or checkout capability in this module.
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validateReceipt, validateRequest } from './review-contract.js';

const keys = /^[0-9a-f]{64}$/;
function requireSafe(value) {
  if (!value) throw new Error('Invalid or incomplete inbox state. Hold and inspect locally.');
}

function directory(path) {
  requireSafe(lstatSync(path).isDirectory() && realpathSync(path) === resolve(path));
}

export function jsonFile(path, limit = 512 * 1024) {
  const stat = lstatSync(path);
  requireSafe(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit);
  const bytes = readFileSync(path);
  requireSafe(bytes.length === stat.size);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function exclusive(path, body) {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(body));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function inbox(root, policy) {
  directory(root);
  function folder(key) {
    requireSafe(typeof key === 'string' && keys.test(key));
    directory(root);
    return join(root, key);
  }
  function load(key, historical = false) {
    const dir = folder(key);
    directory(dir);
    const record = jsonFile(join(dir, 'ready.json'));
    const { project, intent } = record.request;
    const checked = validateRequest(record.request, historical ? {
      projects: { [project]: true }, profiles: { [intent]: { model: record.model, effort: record.effort } },
    } : policy);
    requireSafe(Number.isSafeInteger(record.submitted));
    requireSafe(checked.key === key && checked.digest === record.digest &&
      checked.model === record.model && checked.effort === record.effort);
    return { dir, checked, request: record.request, submitted: record.submitted };
  }
  function submit(request) {
    const { key, digest, model, effort } = validateRequest(request, policy);
    const dir = folder(key);
    try {
      mkdirSync(dir, { mode: 0o700 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const prior = load(key);
      requireSafe(prior.checked.digest === digest && prior.request.intent === request.intent);
      return { key, digest, model, effort, duplicate: true, state: status(key).state };
    }
    // A crash before rename leaves an inert directory. Never infer consent
    // from a partial file, nor replace an earlier request after a timeout.
    exclusive(join(dir, 'preparing'), { request, digest, model, effort, submitted: Date.now() });
    renameSync(join(dir, 'preparing'), join(dir, 'ready.json'));
    return { key, digest, model, effort, duplicate: false };
  }
  function status(key) {
    const { dir, checked, request, submitted } = load(key, true);
    const summary = { key, submitted, digest: checked.digest, project: request.project,
      base: checked.packet.base, revision: checked.packet.revision,
      intent: request.intent, model: checked.model, effort: checked.effort };
    if (!existsSync(join(dir, 'claimed'))) {
      const age = Date.now() - submitted;
      if (age < 0 || age > 24 * 3600000) return { ...summary, state: 'expired' };
      if (policy.enabled === false) return { ...summary, state: 'paused' };
      try { load(key); } catch { return { ...summary, state: 'not-currently-approved' }; }
      return { ...summary, state: 'queued' };
    }
    if (!existsSync(join(dir, 'result.json'))) return {
      ...summary, state: 'pending', claimedAt: jsonFile(join(dir, 'claimed')).at,
      invocationPossible: existsSync(join(dir, 'invoking')),
    };
    const result = jsonFile(join(dir, 'result.json'), 8 * 1024 * 1024);
    if (result.state === 'held') return { ...summary, state: 'held', reason: result.reason };
    requireSafe(result.state === 'returned');
    const verdict = validateReceipt(result.receipt, checked);
    return { ...summary, state: 'returned', verdict, receipt: result.receipt };
  }
  function processOne(key, { current, invoke, cancel = false }) {
    const { dir, checked, request, submitted } = load(key, cancel);
    try {
      exclusive(join(dir, 'claimed'), { at: new Date().toISOString(), digest: checked.digest });
    } catch (error) {
      if (error.code === 'EEXIST') return;
      throw error;
    }
    // Never clear a claim, including on process termination or lost output.
    let reason = 'cancelled before dispatch';
    let result;
    let receipt;
    try {
      requireSafe(!cancel);
      reason = 'expired or invalid submission time';
      const age = Date.now() - submitted;
      requireSafe(age >= 0 && age <= 24 * 3600000);
      reason = 'stale or unavailable checkout';
      requireSafe(current(request.project, checked.packet) === true);
      reason = 'preflight or execution uncertain, inspect before any further action';
      exclusive(join(dir, 'invoking'), { at: new Date().toISOString() });
      receipt = invoke(checked);
      reason = 'unverified receipt';
      validateReceipt(receipt, checked);
      reason = 'candidate changed after dispatch';
      requireSafe(current(request.project, checked.packet) === true);
      const latest = load(key).checked;
      requireSafe(latest.digest === checked.digest && latest.effort === checked.effort && latest.model === checked.model);
      result = { state: 'returned', receipt };
    } catch (error) {
      // Never disclose held output as a verified verdict. Preserve structured
      // evidence locally if the candidate moved or cleanup failed.
      if (error?.cleanupReceipt) {
        receipt = error.cleanupReceipt;
        reason = 'operator cleanup failed';
      }
      if (error?.policyChanged) reason = 'operator policy changed';
      result = { state: 'held', reason, unverified: receipt };
    }
    exclusive(join(dir, 'finishing'), result);
    renameSync(join(dir, 'finishing'), join(dir, 'result.json'));
  }
  function queued() {
    directory(root);
    const entries = [];
    for (const key of readdirSync(root)) {
      if (!keys.test(key)) continue;
      try {
        const dir = folder(key);
        directory(dir);
        if (existsSync(join(dir, 'ready.json')) && !existsSync(join(dir, 'claimed'))) {
          entries.push({ key, submitted: load(key).submitted });
        }
      } catch {
        // Invalid entries cannot dispatch. Their own status requires inspection.
      }
    }
    return entries.sort((a, b) => a.submitted - b.submitted).map(entry => entry.key);
  }
  function cancel(key) {
    processOne(key, { cancel: true });
    return status(key);
  }
  return { submit, status, process: processOne, queued, cancel };
}
