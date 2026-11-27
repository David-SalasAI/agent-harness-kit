// The executor: carries out a plan's changes. Ownership is checked again immediately before every overwrite or removal.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertPlainSourceEntry, hashFile, walk } from './files.js';
import { KIT, SKILL_MARKER_FILE } from './format.js';
import {
  agentFileState, inspect, removeItem, skillState, stagingDirFor, stagingItemState,
} from './ownership.js';
import { CHANGE_OPS } from './plan.js';

const NOT_OURS = 'changed since it was planned and is no longer this kit\'s; left alone';
const MODIFIED = 'modified since it was planned; left alone (rerun with --force to replace or remove it)';

/** Throws unless the kit may replace or remove an item in this state. --force extends only to the kit's own copies. */
function assertReplaceable(state, ctx) {
  if (state === 'absent' || state === 'our-link' || state === 'our-copy') return;
  if (state === 'our-modified-copy') {
    if (ctx.force) return;
    throw new Error(MODIFIED);
  }
  throw new Error(NOT_OURS);
}

function stagingName(name, kind) {
  return `${name}.${kind}-${crypto.randomBytes(6).toString('hex')}`;
}

/** Creates the staging folder, or accepts it when it is a plain folder; anything else there is not the kit's. */
function ensureStaging(dir) {
  const stat = inspect(dir);
  if (stat === null) fs.mkdirSync(dir, { recursive: true });
  else if (!stat?.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`${dir}: the kit's staging folder is not a plain folder; move it away, then rerun`);
  }
}

/** Removes the staging folder once it is empty. */
function tidyStaging(dir) {
  const stat = inspect(dir);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
  try { fs.rmdirSync(dir); } catch { /* not empty: something is still staged */ }
}

/** Removes an item the kit itself staged; a failure leaves it for a later run to recognise and remove. */
function discard(item) {
  try { removeItem(item); } catch { /* left in the staging folder */ }
}

/** Copies the skill into `to`, keeping each file's mode, then writes the marker with the manifest of what was copied. */
function buildCopy(action, to) {
  fs.mkdirSync(to);
  const files = Object.create(null);
  for (const entry of walk(action.source)) {
    assertPlainSourceEntry(action.source, entry);
    const target = path.join(to, entry.path);
    if (entry.type === 'dir') fs.mkdirSync(target, { recursive: true });
    else if (entry.type === 'file') {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(action.source, entry.path), target, fs.constants.COPYFILE_EXCL);
      files[entry.path] = hashFile(target);
    }
  }
  const marker = { generatedBy: KIT, skill: action.name, files };
  fs.writeFileSync(path.join(to, SKILL_MARKER_FILE), JSON.stringify(marker, null, 2) + '\n', { flag: 'wx' });
}

/**
 * Puts `fresh` (a copy or link prepared in the staging folder; null to remove) at the target in place of the kit's
 * current item, in this order:
 *   1. rename the current item aside into the staging folder (a failure moves nothing);
 *   2. check the renamed item again, and rename it back if it is no longer the kit's;
 *   3. rename `fresh` into place;
 *   4. remove the old item; a failure leaves it in the staging folder, recognised and removed by a later run.
 * A failure before step 3 completes puts the original back. Returns a note when step 4 failed.
 */
function swapSkill(action, ctx, fresh) {
  const target = action.path;
  const staging = stagingDirFor(path.dirname(target));
  const before = skillState(target, ctx.sourceSkillsDir);
  assertReplaceable(before, ctx);
  let backup = null;
  try {
    if (before !== 'absent') {
      const aside = path.join(staging, stagingName(action.name, 'old'));
      fs.renameSync(target, aside);
      backup = aside;
      let again;
      try { again = skillState(backup, ctx.sourceSkillsDir, { name: action.name, linkBase: path.dirname(target) }); } catch { again = 'foreign'; }
      assertReplaceable(again === 'absent' ? 'foreign' : again, ctx);
    }
    if (fresh) fs.renameSync(fresh, target);
  } catch (error) {
    if (backup) {
      try { fs.renameSync(backup, target); } catch (restoreError) {
        throw new Error(`${error.message}; the previous installation could not be put back (${restoreError.code ?? restoreError.message}) and is kept at ${backup}`);
      }
    }
    throw error;
  }
  if (!backup) return null;
  try {
    removeItem(backup);
    return null;
  } catch (error) {
    const force = before === 'our-modified-copy' ? ' with --force' : '';
    return `the previous ${before === 'our-link' ? 'link' : 'copy'} could not be removed (${error.code ?? error.message}) and is left at ${backup}; a later apply or uninstall${force} removes it`;
  }
}

function executeSkill(action, ctx) {
  // Fail fast before preparing anything; swapSkill checks again immediately before it moves anything.
  const state = skillState(action.path, ctx.sourceSkillsDir);
  assertReplaceable(state, ctx);
  if (action.op === 'remove' && state === 'absent') return 'removed';
  const staging = stagingDirFor(path.dirname(action.path));
  if (action.op !== 'remove') fs.mkdirSync(path.dirname(action.path), { recursive: true });
  ensureStaging(staging);
  let fresh = null;
  try {
    let done = action.op === 'remove' ? 'removed' : 'copied';
    if (action.op === 'link') {
      const link = path.join(staging, stagingName(action.name, 'new'));
      try {
        // 'junction' is honoured on Windows (no special rights needed) and ignored elsewhere, where this is a symlink.
        fs.symlinkSync(action.source, link, 'junction');
        fresh = link;
        done = 'linked';
      } catch (error) {
        if (!action.fallback) throw new Error(`could not create the link (${error.code ?? error.message}); rerun with --skills copy`);
        done = `copied (a link could not be created here: ${error.code ?? error.message})`;
      }
    }
    if (action.op !== 'remove' && fresh === null) {
      fresh = path.join(staging, stagingName(action.name, 'new'));
      buildCopy(action, fresh);
    }
    const note = swapSkill(action, ctx, fresh);
    fresh = null;
    if (!note) return done;
    return done.endsWith(')') ? `${done.slice(0, -1)}; ${note})` : `${done} (${note})`;
  } finally {
    if (fresh && inspect(fresh)) discard(fresh);
    tidyStaging(staging);
  }
}

/** Removes an item left in a staging folder, after checking again that it is still the kit's. */
function removeStaged(action, ctx) {
  const state = stagingItemState(action.path);
  if (state === 'our-modified-copy' && !ctx.force) throw new Error(MODIFIED);
  if (!['absent', 'our-link', 'our-temporary', 'our-copy', 'our-modified-copy'].includes(state)) throw new Error(NOT_OURS);
  if (state !== 'absent') removeItem(action.path);
  tidyStaging(path.dirname(action.path));
  return 'removed';
}

function executeOne(action, ctx) {
  if (action.kind === 'agent') {
    const state = agentFileState(action.adapter, action.path, action.role);
    if (action.op === 'remove') {
      if (state === 'ours') fs.rmSync(action.path);
      else if (state !== 'absent') throw new Error(NOT_OURS);
      return 'removed';
    }
    if (state === 'foreign') throw new Error(NOT_OURS);
    fs.mkdirSync(path.dirname(action.path), { recursive: true });
    fs.writeFileSync(action.path, action.content);
    return 'wrote';
  }
  if (action.kind === 'staging') return removeStaged(action, ctx);
  return executeSkill(action, ctx);
}

/** Runs every change in the plan. Returns one result per change; a failure never stops the remaining changes. */
export function executePlan(actions, ctx) {
  return actions.filter((action) => CHANGE_OPS.includes(action.op)).map((action) => {
    try {
      return { action, done: executeOne(action, ctx) };
    } catch (error) {
      return { action, error: error.message };
    }
  });
}
