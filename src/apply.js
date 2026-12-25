// The executor: carries out a plan's changes. Ownership is checked again immediately before every overwrite or removal.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertPlainSourceEntry, hashFile, walk } from './files.js';
import { KIT, SKILL_MARKER_FILE } from './format.js';
import { executeInstruction } from './instructions.js';
import {
  PLUGIN_MANIFEST, STAGING_LOCK_NAME, agentFileState, inspect, lockHolder, pluginBlock, pluginManifestState, removeItem, samePath, skillState,
  stagingDirFor, stagingItemState,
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

/**
 * The error when another run's lock is in a staging folder: where it is, what it records, whether its process is
 * running (this host only), and what to do. The kit never deletes a lock it does not hold, however old.
 */
function heldError(dir, file) {
  const holder = lockHolder(file);
  const status = holder.running === true ? 'that process is still running on this host'
    : holder.running === false ? 'the process that took it is no longer running'
      : `whether its process is still running is ${holder.status}`;
  return new Error(`another run of ${KIT} may be changing the skills that use ${dir}: its lock ${file} is there `
    + `(${holder.details}; ${status}); nothing was changed. `
    + `If no ${KIT} run is active, delete ${file} and run again.`);
}

/**
 * Takes the run lock in one staging folder: a file created only if it does not exist, so two runs cannot both hold
 * it. Throws, with nothing changed, when the lock is there, whoever left it. A lock released between the failed
 * creation and reading it is tried once more.
 */
function lockStaging(dir) {
  const file = path.join(dir, STAGING_LOCK_NAME);
  const content = JSON.stringify({ generatedBy: KIT, pid: process.pid, host: os.hostname(), started: new Date().toISOString() }) + '\n';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(file, content, { flag: 'wx' });
      return { dir, file, content };
    } catch (error) {
      if (error.code !== 'EEXIST') throw new Error(`could not create the lock ${file} (${error.code ?? error.message}): ${writeAccess(dir)}`);
    }
    if (inspect(file) !== null) throw heldError(dir, file);
  }
  throw new Error(`could not take the lock ${file}: other runs keep taking and releasing it; nothing was changed. Run again.`);
}

/** Releases a lock this run holds, never one another run has since taken, then removes the staging folder if empty. */
function unlockStaging(lock) {
  try {
    if (fs.readFileSync(lock.file, 'utf8') === lock.content) fs.unlinkSync(lock.file);
  } catch { /* already gone */ }
  tidyStaging(lock.dir);
}

/**
 * The staging folder a change must hold locked, or null. Every change inside a plugin (its manifest and agents as well
 * as its skills) locks the staging folder of the plugin's skills, so two runs cannot change one plugin at once; a
 * plugin the kit must now leave alone is not locked, and its changes fail on their own.
 */
function stagingDirToLock(action) {
  if (action.inPlugin) {
    const { adapter, location } = action.inPlugin;
    return pluginBlock(adapter, location) ? null : stagingDirFor(location.skillsDir);
  }
  if (action.kind === 'skill') return stagingDirFor(path.dirname(action.path));
  if (action.kind === 'staging') return path.dirname(action.path);
  return null;
}

/**
 * Locks every staging folder the changes use, so two runs at once cannot remove each other's staged items. A folder
 * that cannot be a staging folder (not a plain folder, no write access) is not locked: each change there fails on its
 * own and says why.
 */
function lockStagingFolders(changes) {
  const dirs = [];
  for (const action of changes) {
    const dir = stagingDirToLock(action);
    if (dir && !dirs.some((seen) => samePath(seen, dir))) dirs.push(dir);
  }
  const locks = [];
  try {
    for (const dir of dirs) {
      try { ensureStaging(dir); } catch { continue; }
      locks.push(lockStaging(dir));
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
  const marker = {
    generatedBy: KIT,
    skill: action.name,
    ...(action.origin ? { origin: action.origin } : {}),
    ...(action.sourceDigest ? { sourceDigest: action.sourceDigest } : {}),
    files,
  };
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
  const allowedDirs = ctx.allowedSourceDirs ?? ctx.sourceSkillsDir;
  const before = skillState(target, allowedDirs);
  assertReplaceable(before, ctx);
  let backup = null;
  try {
    if (before !== 'absent') {
      const aside = path.join(staging, stagingName(action.name, 'old'));
      renameInto(target, aside);
      backup = aside;
      let again;
      try { again = skillState(backup, allowedDirs, { name: action.name, linkBase: path.dirname(target) }); } catch { again = 'foreign'; }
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
  const state = skillState(action.path, ctx.allowedSourceDirs ?? ctx.sourceSkillsDir);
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

/** Writes or removes a plugin's manifest, never one that is not the kit's; a new one is created only if none is there. */
function executeManifest(action) {
  if (action.foldersOnly) return 'removed'; // tidyPlugin removes the folders that are empty
  const state = pluginManifestState(action.adapter, action.path);
  if (action.op === 'remove') {
    if (state === 'ours') fs.rmSync(action.path);
    else if (state !== 'absent') throw new Error(NOT_OURS);
    return 'removed';
  }
  if (state !== 'ours' && state !== 'absent') throw new Error(NOT_OURS);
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

function executeOne(action, ctx) {
  if (action.inPlugin) {
    // The whole plugin is checked again: it may have become another plugin, or a link, since it was planned. The
    // manifest's own state is checked as it is written or removed.
    const why = pluginBlock(action.inPlugin.adapter, action.inPlugin.location, { manifest: action.kind !== 'plugin' });
    if (why) throw new Error(`the kit's plugin changed since it was planned and is no longer this kit's: ${why}`);
  }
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
  if (action.kind === 'staging') return removeStaged(action, ctx);
  if (action.kind === 'instructions') return executeInstruction(action, ctx);
  return executeSkill(action, ctx);
}

const isManifestWrite = (action) => action.kind === 'plugin' && action.op === 'write';

/**
 * Why a change inside a plugin must not run, given the results so far, or null. Nothing is installed into a plugin
 * whose manifest could not be written; on uninstall the manifest is kept while anything else of the kit's in the
 * plugin could not be removed, so the folder stays recognised as the kit's.
 */
function pluginGate(action, done) {
  if (!action.inPlugin) return null;
  const same = done.filter((result) => result.action.inPlugin && samePath(result.action.inPlugin.location.pluginDir, action.inPlugin.location.pluginDir));
  if (same.some((result) => isManifestWrite(result.action) && result.error)) {
    return 'the plugin\'s manifest could not be written; nothing else was installed into it';
  }
  if (action.kind === 'plugin' && action.op === 'remove' && !action.foldersOnly) {
    const failed = same.filter((result) => result.error);
    if (failed.length > 0) {
      return `kept: removing ${failed.length} other item${failed.length === 1 ? '' : 's'} of this plugin failed in this run `
        + `(${failed.map((result) => path.basename(result.action.path)).join(', ')}), and ${PLUGIN_MANIFEST} keeps the folder `
        + 'recognised as this kit\'s plugin. Resolve those failures and run uninstall again';
    }
  }
  return null;
}

/**
 * Runs every change in the plan. Returns one result per change, in plan order; a failure never stops the remaining
 * changes, except inside a plugin (pluginGate). On install a plugin's manifest is written before anything else in it.
 * The staging folders the changes use are locked for the whole run: when another run's lock is in one, this throws
 * before changing anything.
 */
export function executePlan(actions, ctx) {
  const changes = actions.filter((action) => CHANGE_OPS.includes(action.op));
  const order = [...changes.filter(isManifestWrite), ...changes.filter((action) => !isManifestWrite(action))];
  const locks = lockStagingFolders(changes);
  const done = [];
  try {
    for (const action of order) {
      try {
        const gate = pluginGate(action, done);
        if (gate) throw new Error(gate);
        done.push({ action, done: executeOne(action, ctx) });
      } catch (error) {
        done.push({ action, error: error.message });
      }
    }
  } finally {
    for (const lock of locks) unlockStaging(lock);
  }
  const results = changes.map((action) => done.find((result) => result.action === action));
  for (const result of results) if (result.action.tidy && result.done) tidyPlugin(result);
  return results;
}
