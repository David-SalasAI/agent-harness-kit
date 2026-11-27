// The executor: carries out a plan's changes. Ownership is checked again immediately before every overwrite or removal.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertPlainSourceEntry, sha256, walk } from './files.js';
import { KIT } from './format.js';
import { SKILL_MARKER_FILE, agentFileState, removeLink, skillState } from './ownership.js';
import { CHANGE_OPS } from './plan.js';

const NOT_OURS = 'changed since it was planned and is no longer this kit\'s; left alone';

/** Removes the kit's own link or copy at target, after checking again that it is still the kit's. */
function removeOwnSkill(target, ctx) {
  const state = skillState(target, ctx.sourceSkillsDir);
  if (state === 'our-link') removeLink(target);
  else if (state === 'our-copy' || (state === 'our-modified-copy' && ctx.force)) fs.rmSync(target, { recursive: true });
  else if (state === 'our-modified-copy') throw new Error('modified since it was planned; left alone (rerun with --force to replace or remove it)');
  else if (state !== 'absent') throw new Error(NOT_OURS);
}

/**
 * Copies the skill into a temporary sibling folder, writes the marker with the manifest of what was copied, and only
 * then replaces the installed skill. An interrupted copy leaves the old installation (or nothing) at the target.
 */
function copySkill(action, ctx) {
  const temporary = path.join(path.dirname(action.path), `.${action.name}.ark-tmp-${crypto.randomBytes(6).toString('hex')}`);
  try {
    fs.mkdirSync(temporary);
    const files = Object.create(null);
    for (const entry of walk(action.source)) {
      assertPlainSourceEntry(action.source, entry);
      if (entry.type !== 'file') continue;
      const bytes = fs.readFileSync(path.join(action.source, entry.path));
      const to = path.join(temporary, entry.path);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, bytes);
      files[entry.path] = sha256(bytes);
    }
    const marker = { generatedBy: KIT, skill: action.name, files };
    fs.writeFileSync(path.join(temporary, SKILL_MARKER_FILE), JSON.stringify(marker, null, 2) + '\n');
    removeOwnSkill(action.path, ctx);
    fs.renameSync(temporary, action.path);
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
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

  if (action.op === 'remove') {
    removeOwnSkill(action.path, ctx);
    return 'removed';
  }
  fs.mkdirSync(path.dirname(action.path), { recursive: true });
  if (action.op === 'link') {
    removeOwnSkill(action.path, ctx);
    try {
      // 'junction' is honoured on Windows (no special rights needed) and ignored elsewhere, where this is a symlink.
      fs.symlinkSync(action.source, action.path, 'junction');
      return 'linked';
    } catch (error) {
      if (!action.fallback) throw new Error(`could not create the link (${error.code ?? error.message}); rerun with --skills copy`);
      copySkill(action, ctx);
      return `copied (a link could not be created here: ${error.code ?? error.message})`;
    }
  }
  copySkill(action, ctx);
  return 'copied';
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
