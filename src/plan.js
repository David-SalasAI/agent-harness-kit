// The planner: compares the sources with what is installed and lists the changes. It changes nothing itself.
//
// Action: { op, kind, harnesses, path, detail, ... }
//   op    'write' | 'link' | 'copy' | 'remove' (changes)   'ok' (up to date)   'skip' (not ours, or kept: left alone)
//   kind  'agent' (adapter, role, content)   'skill' (name, source)   'harness' (name: skipped as not installed)
//         'staging' (name: an item an interrupted run left in the kit's staging folder, or its run lock)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { matchesManifest, sourceManifest } from './files.js';
import { NAME_PATTERN, toLf } from './format.js';
import {
  SKILL_MARKER_FILE, STAGING_LOCK_NAME, agentFileState, inspect, isInside, lockHolder, lstatOrNull, realPath, samePath,
  skillState, stagingDirFor, stagingItemState,
} from './ownership.js';
import { resolveEffort, resolveModel } from './tiers.js';

export const CHANGE_OPS = ['write', 'link', 'copy', 'remove'];

const MODIFIED = 'modified since installed; left alone (rerun with --force to replace or remove it)';

/**
 * True when something is at `file`, false only when nothing is (ENOENT). Any other error stops the run: a skills source
 * that cannot be read must not look empty, or the plan would remove every installed skill as no longer existing.
 */
function sourceHas(file) {
  const stat = inspect(file);
  if (stat !== undefined) return stat !== null;
  let code = 'unknown error';
  try { lstatOrNull(file); } catch (error) { code = error?.code ?? error?.message; }
  throw new Error(`${file}: the skills source could not be read (${code}); nothing was planned, because it would otherwise look absent and its installed skills would be removed`);
}

/** Skill folders in the source: every folder holding a SKILL.md. A link at the top of the source is an error. */
export function listSkills(sourceSkillsDir) {
  if (!sourceHas(sourceSkillsDir)) return [];
  const entries = fs.readdirSync(sourceSkillsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      throw new Error(`${path.join(sourceSkillsDir, entry.name)}: a skills source may hold only regular folders; links are not followed (replace it with a regular folder)`);
    }
  }
  return entries
    .filter((entry) => entry.isDirectory() && NAME_PATTERN.test(entry.name)
      && sourceHas(path.join(sourceSkillsDir, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
    .sort();
}

/**
 * A source a link may point at only when it will stay: not inside node_modules or a package-manager cache (npx, dlx),
 * which the package manager may delete or replace, and not under the system temporary folder.
 */
export function isEphemeralSource(sourceRoot, tmpdir = os.tmpdir()) {
  const cached = (root) => root.split(/[\\/]/).some((segment) => segment === 'node_modules' || segment === '_npx'
    || segment === 'dlx' || segment.startsWith('dlx-'));
  const real = realPath(sourceRoot);
  return cached(sourceRoot) || cached(real) || isInside(sourceRoot, tmpdir) || isInside(real, realPath(tmpdir));
}

/**
 * What each adapter writes: one file per role, or, for an adapter with a `bundle` (a harness that has no agent files,
 * such as Hermes Agent), one file for all roles. Returns { role: { name }, tier, effort, model, content, detail? } items.
 */
function agentUnits(ctx, adapter, table) {
  const resolved = ctx.roles.map((role) => {
    const tier = ctx.settings.roles[role.name]?.tier ?? role.tier;
    const effort = resolveEffort(table, ctx.settings.roles[role.name]?.effort ?? role.effort);
    return { role, tier, effort, model: resolveModel(table, tier, adapter.id) };
  });
  if (!adapter.bundle) return resolved.map((unit) => ({ ...unit, content: adapter.render(unit) }));
  const content = adapter.renderBundle({
    entries: resolved, skillsDir: ctx.locations[adapter.id].skillsDir,
    mid: { model: resolveModel(table, 'mid', adapter.id), effort: resolveEffort(table, 'medium') },
  });
  return [{ role: { name: adapter.bundle.name }, content, detail: adapter.bundle.detail }];
}

function planAgents(ctx, actions) {
  for (const adapter of ctx.adapters) {
    const { agentsDir } = ctx.locations[adapter.id];
    const table = ctx.settings.harnesses[adapter.id];
    const current = new Set();
    for (const unit of ctx.uninstall ? [] : agentUnits(ctx, adapter, table)) {
      const { role, tier, effort, model, content } = unit;
      const file = path.join(agentsDir, role.name + adapter.agentExtension);
      const action = {
        kind: 'agent', harnesses: [adapter.id], adapter, role: role.name, path: file, content,
        detail: [
          unit.detail ?? `${role.name}: tier ${tier}, model ${model ?? 'left to the harness'}, effort ${effort ?? 'not set'}`,
          adapter.experimental,
        ].filter(Boolean).join('; '),
      };
      current.add(role.name);
      const state = agentFileState(adapter, file, role.name);
      if (state === 'foreign') actions.push({ ...action, op: 'skip', detail: 'exists and was not generated by this kit; left alone' });
      else if (state === 'ours' && toLf(fs.readFileSync(file, 'utf8')) === content) actions.push({ ...action, op: 'ok' });
      else actions.push({ ...action, op: 'write' });
    }
    if (!fs.existsSync(agentsDir)) continue;
    for (const entry of fs.readdirSync(agentsDir).sort()) {
      if (!entry.endsWith(adapter.agentExtension)) continue;
      const name = entry.slice(0, -adapter.agentExtension.length);
      const file = path.join(agentsDir, entry);
      if (current.has(name) || agentFileState(adapter, file, name) !== 'ours') continue;
      actions.push({
        op: 'remove', kind: 'agent', harnesses: [adapter.id], adapter, role: name, path: file,
        detail: ctx.uninstall ? 'generated by this kit' : 'generated by this kit; its role no longer exists',
      });
    }
  }
}

/**
 * The skills folders, each once, compared by real path. installers: the harnesses that install there; readers: every
 * harness that reads it, including one that only reads a folder another installs into (Copilot and .claude/skills).
 */
function skillFolders(ctx) {
  const folders = [];
  const find = (real) => folders.find((folder) => samePath(folder.real, real));
  for (const adapter of ctx.allAdapters) {
    const dir = ctx.locations[adapter.id].skillsDir;
    const real = realPath(dir);
    const folder = find(real) ?? folders[folders.push({ dir, real, installers: [], readers: [] }) - 1];
    folder.installers.push(adapter.id);
    folder.readers.push(adapter.id);
  }
  for (const adapter of ctx.allAdapters) {
    for (const dir of ctx.locations[adapter.id].extraSkillsDirs ?? []) {
      const folder = find(realPath(dir));
      if (folder && !folder.readers.includes(adapter.id)) folder.readers.push(adapter.id);
    }
  }
  return folders;
}

function planSkills(ctx, actions) {
  // Harnesses can share a skills folder; plan each folder once, and uninstall it only when every reader is selected or
  // was skipped as not installed (its home is absent): only an installed, unselected reader keeps the folder.
  const selected = new Set(ctx.adapters.map((adapter) => adapter.id));
  const notInstalled = new Set(ctx.notInstalled ?? []);
  const skills = ctx.uninstall ? [] : listSkills(ctx.sourceSkillsDir);
  const manifests = new Map(skills.map((name) => [name, sourceManifest(path.join(ctx.sourceSkillsDir, name))]));
  const stagingDirs = [];

  for (const { dir, installers, readers } of skillFolders(ctx)) {
    const harnesses = installers.filter((id) => selected.has(id));
    if (harnesses.length === 0) continue;
    const unselected = readers.filter((id) => !selected.has(id) && !notInstalled.has(id));
    for (const name of skills) {
      const source = path.join(ctx.sourceSkillsDir, name);
      const target = path.join(dir, name);
      const action = { kind: 'skill', harnesses, name, source, path: target, detail: `from ${source}` };
      const state = skillState(target, ctx.sourceSkillsDir);
      if (state === 'foreign') actions.push({ ...action, op: 'skip', detail: 'exists and is not this kit\'s link or copy; left alone' });
      else if (state === 'our-modified-copy' && !ctx.force) actions.push({ ...action, op: 'skip', detail: MODIFIED });
      else if (ctx.skillsMode === 'copy') {
        if (state === 'our-copy' && matchesManifest(target, manifests.get(name), [SKILL_MARKER_FILE])) actions.push({ ...action, op: 'ok' });
        else actions.push({ ...action, op: 'copy', detail: [action.detail, ctx.copyReason, forced(state)].filter(Boolean).join('; ') });
      } else if (state === 'our-link') actions.push({ ...action, op: 'ok' });
      else actions.push({ ...action, op: 'link', fallback: ctx.skillsMode === 'auto', detail: [action.detail, forced(state)].filter(Boolean).join('; ') });
    }
    // Installed skills that are no longer in the source; the staging folder below is planned even when the skills
    // folder is gone, because an interrupted run can leave items there after the folder was removed.
    const present = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
    for (const name of present) {
      if (skills.includes(name)) continue;
      const target = path.join(dir, name);
      const state = skillState(target, ctx.sourceSkillsDir);
      if (state === 'absent' || state === 'foreign') continue;
      const action = { kind: 'skill', harnesses, name, path: target };
      if (state === 'our-modified-copy' && !ctx.force) actions.push({ ...action, op: 'skip', detail: MODIFIED });
      else if (ctx.uninstall && unselected.length > 0) {
        actions.push({ ...action, op: 'skip', detail: `kept: this folder also serves ${unselected.join(', ')}, which ${unselected.length > 1 ? 'are' : 'is'} not selected` });
      } else {
        const why = ctx.uninstall ? 'installed by this kit' : 'installed by this kit; the skill no longer exists';
        actions.push({ ...action, op: 'remove', detail: [why, forced(state)].filter(Boolean).join('; ') });
      }
    }
    const staging = stagingDirFor(dir);
    if (stagingDirs.some((seen) => samePath(seen, staging))) continue;
    stagingDirs.push(staging);
    planStaging(ctx, staging, harnesses, actions);
  }
}

/**
 * Items an interrupted or partly failed run left in a staging folder: the kit's are removed, anything else reported.
 * The run lock is judged as the executor judges it: a stale one is removed, one in use is reported with its holder.
 */
function planStaging(ctx, staging, harnesses, actions) {
  const stat = inspect(staging);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
  for (const name of fs.readdirSync(staging).sort()) {
    const file = path.join(staging, name);
    if (name === STAGING_LOCK_NAME) {
      planLock({ kind: 'staging', harnesses, name, path: file }, actions);
      continue;
    }
    const state = stagingItemState(file);
    const action = { kind: 'staging', harnesses, name, path: file };
    if (state === 'absent') continue;
    if (state === 'foreign') {
      actions.push({ ...action, op: 'skip', detail: 'in the kit\'s staging folder but not recognised as the kit\'s; left alone' });
    } else if (state === 'our-modified-copy' && !ctx.force) {
      actions.push({ ...action, op: 'skip', detail: 'a replaced copy left by an interrupted run, modified since installed; left alone (rerun with --force to remove it)' });
    } else {
      actions.push({ ...action, op: 'remove', detail: ['left by an interrupted run of this kit', forced(state)].filter(Boolean).join('; ') });
    }
  }
}

/**
 * A stale lock is removed when a run takes the lock (src/apply.js, lockStaging); listing it as a change makes apply
 * and uninstall --apply take that lock, and so remove it, even when nothing else in the folder changes.
 */
function planLock(action, actions) {
  const holder = lockHolder(action.path);
  if (holder.gone) return;
  if (holder.stale) {
    actions.push({ ...action, op: 'remove', detail: `a stale lock left by a run that is no longer active (${holder.who})` });
  } else {
    actions.push({
      ...action, op: 'skip',
      detail: `the lock of a run that may still be active (${holder.who}); left alone. While it is held, apply and uninstall --apply stop before changing these skills`,
    });
  }
}

function forced(state) {
  return state === 'our-modified-copy' ? 'modified since installed: --force discards those changes' : null;
}

/**
 * ctx: { adapters (selected), allAdapters, notInstalled (ids skipped as not installed), roles, settings,
 *        locations: { <id>: { agentsDir, skillsDir, extraSkillsDirs? } }, sourceSkillsDir,
 *        skillsMode: 'auto' | 'link' | 'copy', copyReason, uninstall, force }
 */
export function buildPlan(ctx) {
  const actions = [];
  planAgents(ctx, actions);
  planSkills(ctx, actions);
  return actions;
}
