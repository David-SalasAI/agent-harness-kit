// The executor: carries out a plan's changes. Ownership is checked again immediately before every overwrite or removal.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertPlainSourceEntry, hashFile, walk } from './files.js';
import { KIT, SKILL_MARKER_FILE } from './format.js';
import {
  LOCK_STALE_MS, STAGING_LOCK_NAME, agentFileState, inspect, lockHolder, pluginManifestState, removeItem, samePath,
  skillState, stagingDirFor, stagingItemState,
} from './ownership.js';
import { CHANGE_OPS } from './plan.js';

const NOT_OURS = 'changed since it was planned and is no longer this kit\'s; left alone';
const MODIFIED = 'modified since it was planned; left alone (rerun with --force to replace or remove it)';

export { LOCK_STALE_MS };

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

function writeAccess(dir) {
  return `the kit needs write access to ${path.dirname(dir)}, the folder that holds the skills folder (the real folder when the skills folder is a link), to keep its staging folder there`;
}

/** Creates the staging folder, or accepts it when it is a plain folder; anything else there is not the kit's. */
function ensureStaging(dir) {
  const stat = inspect(dir);
  if (stat === null) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch (error) {
      throw new Error(`could not create the kit's staging folder ${dir} (${error.code ?? error.message}): ${writeAccess(dir)}`);
    }
  } else if (!stat?.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`${dir}: the kit's staging folder is not a plain folder; move it away, then rerun`);
  }
}

/** Removes the staging folder once it is empty. */
function tidyStaging(dir) {
  const stat = inspect(dir);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
  try { fs.rmdirSync(dir); } catch { /* not empty: something is still staged, or a run holds its lock */ }
}

/** Removes an item the kit itself staged; a failure leaves it for a later run to recognise and remove. */
function discard(item) {
  try { removeItem(item); } catch { /* left in the staging folder */ }
}

function heldError(dir, file, describe) {
  return new Error(`another run of ${KIT} is changing the skills that use ${dir} (${describe}); nothing was changed. `
    + `Wait for it to finish, then rerun. If no run is active, delete ${file}`);
}

/**
 * Removes a lock judged stale so that only one run can break it. Deleting it after the judgment could delete a fresh
 * lock that another run, judging the same stale lock, had just taken in its place. Instead:
 *   1. rename the lock aside: of several runs breaking it, only one rename succeeds;
 *   2. compare what was moved with what was judged (content and modification time);
 *   3. if they match, delete it and return, so the caller tries again to take the lock;
 *   4. if not, another run took a fresh lock in between, or the holder refreshed it: put it back, only while no newer
 *      lock is there (a hard link, refused when something is there), and stop: that run holds the lock.
 */
function breakStaleLock(dir, file, holder, report) {
  const aside = `${file}.stale-${crypto.randomBytes(6).toString('hex')}`;
  try { fs.renameSync(file, aside); } catch (error) {
    if (error.code === 'ENOENT') return; // another run removed it first
    throw new Error(`could not remove the stale lock ${file} (${error.code ?? error.message}); nothing was changed`);
  }
  const stat = inspect(aside);
  let text = null;
  try { text = fs.readFileSync(aside, 'utf8'); } catch { /* unreadable: compared as such */ }
  if (text === holder.text && stat?.mtimeMs === holder.mtimeMs) {
    try { fs.unlinkSync(aside); } catch { /* left beside the lock; it no longer blocks anything */ }
    report(`removed a stale lock left by a run that is no longer active (${holder.describe}): ${file}`);
    return;
  }
  try { fs.linkSync(aside, file); } catch (error) {
    // Where hard links are not supported, an exclusive copy restores it, equally refused when something is there.
    if (error.code !== 'EEXIST') {
      try { fs.copyFileSync(aside, file, fs.constants.COPYFILE_EXCL); } catch { /* a newer lock is there */ }
    }
  }
  try { fs.unlinkSync(aside); } catch { /* left beside the lock */ }
  throw heldError(dir, file, lockHolder(file).describe);
}

/**
 * Takes the run lock in one staging folder: a file created only if it does not exist, so two runs cannot both hold
 * it. A stale lock (ownership.js, lockHolder) is broken and reported. Throws, with nothing changed, when another run
 * holds it.
 */
function lockStaging(dir, report) {
  const file = path.join(dir, STAGING_LOCK_NAME);
  const content = JSON.stringify({ generatedBy: KIT, pid: process.pid, host: os.hostname(), started: new Date().toISOString() }) + '\n';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      fs.writeFileSync(file, content, { flag: 'wx' });
      return { dir, file, content };
    } catch (error) {
      if (error.code !== 'EEXIST') throw new Error(`could not create the lock ${file} (${error.code ?? error.message}): ${writeAccess(dir)}`);
    }
    const holder = lockHolder(file);
    if (holder.gone) continue;
    if (!holder.stale) throw heldError(dir, file, holder.describe);
    breakStaleLock(dir, file, holder, report);
  }
  throw new Error(`could not take the lock ${file}: another run keeps creating it; nothing was changed`);
}

/**
 * Marks a lock this run still holds as in use, between changes, so that a run on another machine sharing the folder,
 * which can judge it only by its age, does not take it for stale during a long run.
 */
function refreshLock(lock) {
  try {
    if (fs.readFileSync(lock.file, 'utf8') !== lock.content) return;
    const now = new Date();
    fs.utimesSync(lock.file, now, now);
  } catch { /* gone or unreadable: nothing to refresh */ }
}

/** Releases a lock this run holds, never one another run has since taken, then removes the staging folder if empty. */
function unlockStaging(lock) {
  try {
    if (fs.readFileSync(lock.file, 'utf8') === lock.content) fs.unlinkSync(lock.file);
  } catch { /* already gone */ }
  tidyStaging(lock.dir);
}

/**
 * Locks every staging folder the changes use, so two runs at once cannot remove each other's staged items. A folder
 * that cannot be a staging folder (not a plain folder, no write access) is not locked: each change there fails on its
 * own and says why.
 */
function lockStagingFolders(changes, report) {
  const dirs = [];
  for (const action of changes) {
    const dir = action.kind === 'skill' ? stagingDirFor(path.dirname(action.path))
      : action.kind === 'staging' ? path.dirname(action.path) : null;
    if (dir && !dirs.some((seen) => samePath(seen, dir))) dirs.push(dir);
  }
  const locks = [];
  try {
    for (const dir of dirs) {
      try { ensureStaging(dir); } catch { continue; }
      locks.push(lockStaging(dir, report));
    }
  } catch (error) {
    for (const lock of locks) unlockStaging(lock);
    for (const dir of dirs) tidyStaging(dir);
    throw error;
  }
  return locks;
}

/**
 * Renames `from` to `to` only when nothing is at `to`. A rename can silently replace what is there: on Windows a
 * folder or junction renamed onto a regular file replaces the file, and elsewhere a symbolic link renamed onto a file
 * replaces it. The check leaves only the moment between it and the rename.
 */
function renameInto(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    if (inspect(to) !== null) {
      throw Object.assign(new Error(`something is now at ${to}; nothing was overwritten`), { code: 'EEXIST' });
    }
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (!isTransientRenameError(error) || attempt >= RENAME_RETRY_MS.length) throw error;
      pause(RENAME_RETRY_MS[attempt]);
    }
  }
}

/**
 * On Windows a folder cannot be renamed while any file in it is open, and a scanner or indexer briefly opens files
 * just written. A failed rename moves nothing, so it is retried a few times (about 0.3 s in all) before it counts.
 */
const RENAME_RETRY_MS = [10, 20, 40, 80, 160];

function isTransientRenameError(error) {
  return process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(error?.code);
}

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Creates a link at `target`. The system refuses (EEXIST) when anything is there, so nothing is ever replaced. */
function createLink(source, target) {
  // 'junction' is honoured on Windows (no special rights needed) and ignored elsewhere, where this is a symlink.
  fs.symlinkSync(source, target, 'junction');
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

/** Puts the item moved aside back at the target after a failure, never over something that appeared there. */
function putBack(backup, target, error) {
  if (inspect(backup) === null) {
    throw new Error(`${error.message}; the previous installation, moved aside to ${backup}, has since vanished, so it could not be put back`);
  }
  try { renameInto(backup, target); } catch (restoreError) {
    throw new Error(`${error.message}; the previous installation could not be put back (${restoreError.code ?? restoreError.message}) and is kept at ${backup}`);
  }
}

/**
 * Puts `fresh` at the target in place of the kit's current item: { dir } a copy prepared in the staging folder,
 * { link } the folder a new link points to, or null to remove. In this order:
 *   1. rename the current item aside into the staging folder (a failure moves nothing);
 *   2. check the renamed item again, and rename it back if it is no longer the kit's;
 *   3. create the link at the target, or rename the copy into place, only while nothing is there;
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
      renameInto(target, aside);
      backup = aside;
      let again;
      try { again = skillState(backup, ctx.sourceSkillsDir, { name: action.name, linkBase: path.dirname(target) }); } catch { again = 'foreign'; }
      assertReplaceable(again === 'absent' ? 'foreign' : again, ctx);
    }
    if (fresh?.link) createLink(fresh.link, target);
    else if (fresh) renameInto(fresh.dir, target);
  } catch (error) {
    if (backup) putBack(backup, target, error);
    throw error;
  }
  if (!backup) return null;
  const previous = `the previous ${before === 'our-link' ? 'link' : 'copy'}`;
  try {
    removeItem(backup);
    return null;
  } catch (error) {
    if (inspect(backup) === null) return `${previous}, moved aside to ${backup}, vanished before the kit could remove it`;
    const force = before === 'our-modified-copy' ? ' with --force' : '';
    return `${previous} could not be removed (${error.code ?? error.message}) and is left at ${backup}; a later apply or uninstall${force} removes it`;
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
  let prepared = null; // a copy being built in the staging folder: discarded unless it was moved into place
  try {
    let done = action.op === 'remove' ? 'removed' : 'copied';
    let fresh = null;
    if (action.op === 'link') {
      // A trial link in the staging folder, on the same volume as the target, shows before anything moves whether a
      // link can be created here. The link itself is then created directly at the target.
      const trial = path.join(staging, stagingName(action.name, 'new'));
      try {
        createLink(action.source, trial);
        discard(trial);
        fresh = { link: action.source };
        done = 'linked';
      } catch (error) {
        if (!action.fallback) throw new Error(`could not create the link (${error.code ?? error.message}); rerun with --skills copy`);
        done = `copied (a link could not be created here: ${error.code ?? error.message})`;
      }
    }
    if (action.op !== 'remove' && fresh === null) {
      prepared = path.join(staging, stagingName(action.name, 'new'));
      buildCopy(action, prepared);
      fresh = { dir: prepared };
    }
    const note = swapSkill(action, ctx, fresh);
    prepared = null;
    if (!note) return done;
    return done.endsWith(')') ? `${done.slice(0, -1)}; ${note})` : `${done} (${note})`;
  } finally {
    if (prepared && inspect(prepared)) discard(prepared);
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

/**
 * A stale lock the plan listed was broken when this run took the lock in that staging folder (lockStaging); this run's
 * own lock is there now and is released at the end of the run.
 */
function staleLockRemoved(action, locks) {
  if (locks.some((lock) => samePath(lock.file, action.path))) return 'removed';
  throw new Error('the staging folder could not be locked, so the lock was left as it is');
}

/** Writes or removes a plugin's manifest, never one that is not the kit's; a new one is created only if none is there. */
function executeManifest(action) {
  if (action.foldersOnly) return 'removed'; // tidyPlugin removes the folders that are empty
  const state = pluginManifestState(action.adapter, action.path);
  if (action.op === 'remove') {
    if (state === 'ours') fs.rmSync(action.path);
    else if (state !== 'absent') throw new Error(NOT_OURS);
    return 'removed';
  }
  if (state === 'foreign') throw new Error(NOT_OURS);
  fs.mkdirSync(path.dirname(action.path), { recursive: true });
  try {
    fs.writeFileSync(action.path, action.content, { flag: state === 'absent' ? 'wx' : 'w' });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(NOT_OURS);
    throw error;
  }
  return 'wrote';
}

/**
 * After the manifest of a plugin was removed, and the staging folders were released, removes the plugin's folders that
 * are now empty, innermost first. A folder that still holds anything (a file the kit did not generate) is kept.
 */
function tidyPlugin(result) {
  const dirs = result.action.tidy;
  for (const dir of dirs) {
    const stat = inspect(dir);
    if (!stat?.isDirectory() || stat.isSymbolicLink()) continue;
    try { fs.rmdirSync(dir); } catch { /* not empty: left alone */ }
  }
  if (inspect(dirs.at(-1)) !== null) result.done = 'removed (the plugin folder is kept: it holds items this kit did not generate)';
}

function executeOne(action, ctx, locks) {
  if (action.kind === 'plugin') return executeManifest(action);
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
  if (action.kind === 'staging') {
    return path.basename(action.path) === STAGING_LOCK_NAME ? staleLockRemoved(action, locks) : removeStaged(action, ctx);
  }
  return executeSkill(action, ctx);
}

/**
 * Runs every change in the plan. Returns one result per change; a failure never stops the remaining changes.
 * The staging folders the changes use are locked for the whole run, and the locks are refreshed before each change:
 * when another run holds one, this throws before changing anything. `report` receives notes about the run itself, such
 * as a stale lock that was removed.
 */
export function executePlan(actions, ctx, { report = () => {} } = {}) {
  const changes = actions.filter((action) => CHANGE_OPS.includes(action.op));
  const locks = lockStagingFolders(changes, report);
  let results;
  try {
    results = changes.map((action) => {
      for (const lock of locks) refreshLock(lock);
      try {
        return { action, done: executeOne(action, ctx, locks) };
      } catch (error) {
        return { action, error: error.message };
      }
    });
  } finally {
    for (const lock of locks) unlockStaging(lock);
  }
  for (const result of results) if (result.action.tidy && result.done) tidyPlugin(result);
  return results;
}
