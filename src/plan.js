// The planner: compares the sources with what is installed and lists the changes. It changes nothing itself.
//
// Action: { op, kind, harnesses, path, detail, ... }
//   op    'write' | 'link' | 'copy' | 'remove' (changes)   'ok' (up to date)   'skip' (not ours, or kept: left alone)
//   kind  'agent' (adapter, role, content)   'skill' (name, source)   'harness' (name: skipped as not installed)
//         'staging' (name: an item an interrupted run left in the kit's staging folder, or its run lock)
//         'hook' (name, adapter: a link in the kit's hooks folder, or the harness settings file that registers it)
//         'plugin' (name, adapter: a plugin's manifest, or an item in the kit's plugin folder that the kit left alone)
import fs from 'node:fs';
import path from 'node:path';
import { matchesManifest, sourceManifest } from './files.js';
import { renderCrossLabSection, resolveCrossLabReviewer } from './cross-lab.js';
import { KIT, toLf } from './format.js';
import { planHooks } from './hooks.js';
import { planInstructions } from './instructions.js';
import {
  PLUGIN_MANIFEST, SKILL_MARKER_FILE, STAGING_LOCK_NAME, agentFileState, inspect, lockHolder,
  pluginBlock, pluginManifestState, realPath, samePath, skillState, stagingDirFor, stagingItemState,
} from './ownership.js';
import { isEphemeralSource, listSkills } from './source.js';
import { resolveEffort, resolveModel } from './tiers.js';

export { isEphemeralSource, listSkills };
export const CHANGE_OPS = ['write', 'link', 'copy', 'remove'];

const MODIFIED = 'modified since installed; left alone (rerun with --force to replace or remove it)';
const EPHEMERAL_COPY_REASON = 'copied, not linked: the source is in node_modules, a package cache or the temporary folder, which may be deleted';

function allowedSourceDirsOf(ctx) {
  return ctx.allowedSourceDirs ?? (ctx.sourceSkillsDir ? [ctx.sourceSkillsDir] : []);
}

function resolvedSkillsOf(ctx) {
  if (ctx.resolvedSkills !== undefined) return ctx.resolvedSkills;
  if (!ctx.sourceSkillsDir) return [];
  return listSkills(ctx.sourceSkillsDir).map((name) => ({
    name,
    source: path.join(ctx.sourceSkillsDir, name),
    sourceDir: ctx.sourceSkillsDir,
    origin: null,
    ephemeral: false,
    sourceDigest: null,
    bundledDigest: null,
    basedOn: null,
    upstreamStatus: null,
  }));
}

/**
 * What each adapter writes: one file per role, or, for an adapter with a `bundle` (a harness that has no agent files,
 * such as Hermes Agent), one file for all roles. Returns { role: { name }, tier, effort, model, content, detail? } items;
 * `refused`, in place of content, is why this harness cannot use the role.
 */
function agentUnits(ctx, adapter, table) {
  const crossLabReviewer = resolveCrossLabReviewer({
    settings: ctx.settings,
    role: ctx.roles.find((role) => role.name === 'reviewer'),
    allAdapters: ctx.allAdapters,
  });
  const resolved = ctx.roles.map((role) => {
    const tier = ctx.settings.roles[role.name]?.tier ?? role.tier;
    const effort = resolveEffort(table, ctx.settings.roles[role.name]?.effort ?? role.effort, adapter.id);
    const crossLab = role.name === 'reviewer' && crossLabReviewer && crossLabReviewer.targetId !== adapter.id ? crossLabReviewer : null;
    return { role, tier, effort, model: resolveModel(table, tier, adapter.id), crossLab };
  });
  if (!adapter.bundle) {
    return resolved.map((unit) => {
      const refused = adapter.roleProblem?.(unit.role.name);
      if (refused) return { ...unit, refused };
      // T3 parents see the description before they choose whether to spawn a native role.
      const role = unit.crossLab ? {
        ...unit.role,
        description: unit.crossLab.mode === 'paired'
          ? 'Read-only adversarial review. Parent uses adversarial-review to choose a verified different lab. In T3 Code dispatch via delegate_task.'
          : `In T3 Code do not spawn this wrapper. Follow agent-delegation before dispatch. Use a fresh delegate_task for ${unit.crossLab.targetTitle} (model ${unit.crossLab.model ?? 'harness default'}, effort ${unit.crossLab.effort ?? 'not set'}). ${unit.role.description}`,
        body: unit.crossLab.mode === 'paired'
          ? `${renderCrossLabSection(unit.crossLab)}\n\n${unit.role.body}`
          : `${unit.role.body}\n\n${renderCrossLabSection(unit.crossLab)}`,
      } : unit.role;
      let detail;
      if (unit.crossLab?.mode === 'paired') {
        detail = `${unit.role.name}: paired review via ${unit.crossLab.routes.map(({ targetId }) => targetId).join(' or ')}`;
      } else if (unit.crossLab) {
        detail = `${unit.role.name}: cross-lab via ${unit.crossLab.targetId} (model ${unit.crossLab.model ?? 'left to the harness'}, effort ${unit.crossLab.effort ?? 'not set'}; read-only: ${unit.crossLab.readOnly}; billing: ${unit.crossLab.billingMode})`;
      }
      return { ...unit, content: adapter.render({ ...unit, role }), ...(detail ? { detail } : {}) };
    });
  }
  const hasReviewer = resolved.some((unit) => unit.role.name === 'reviewer');
  const bundleCrossLab = hasReviewer && crossLabReviewer && crossLabReviewer.targetId !== adapter.id ? crossLabReviewer : null;
  const content = adapter.renderBundle({
    entries: resolved, skillsDir: ctx.locations[adapter.id].skillsDir,
    mid: { model: resolveModel(table, 'mid', adapter.id), effort: resolveEffort(table, 'medium', adapter.id) },
    crossLabReviewer: bundleCrossLab,
  });
  return [{ role: { name: adapter.bundle.name }, content, detail: adapter.bundle.detail }];
}

/**
 * For an adapter that installs into a plugin (Antigravity): { adapter, location }, carried by every change inside the
 * plugin so the executor can check the whole plugin again immediately before it (src/apply.js). Otherwise undefined.
 */
function pluginOf(ctx, adapter) {
  return adapter.plugin ? { adapter, location: ctx.locations[adapter.id] } : undefined;
}

function planAgents(ctx, actions, blocked) {
  const rolesEnabled = ctx.installRoles !== false;
  for (const adapter of ctx.adapters) {
    if (blocked.has(adapter.id)) continue;
    const { agentsDir } = ctx.locations[adapter.id];
    const inPlugin = pluginOf(ctx, adapter);
    const table = ctx.settings.harnesses[adapter.id];
    const current = new Set();
    for (const unit of ctx.uninstall || !rolesEnabled ? [] : agentUnits(ctx, adapter, table)) {
      const { role, tier, effort, model, content } = unit;
      const file = path.join(agentsDir, role.name + adapter.agentExtension);
      const action = {
        kind: 'agent', harnesses: [adapter.id], adapter, role: role.name, path: file, content, inPlugin,
        detail: unit.detail ?? `${role.name}: tier ${tier}, model ${model ?? 'left to the harness'}, effort ${effort ?? 'not set'}`,
      };
      current.add(role.name);
      if (unit.refused) {
        actions.push({ ...action, op: 'skip', detail: unit.refused });
        continue;
      }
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
      const why = ctx.uninstall
        ? 'generated by this kit'
        : !rolesEnabled
          ? 'generated by this kit; roles disabled by selection'
          : 'generated by this kit; its role no longer exists';
      actions.push({
        op: 'remove', kind: 'agent', harnesses: [adapter.id], adapter, role: name, path: file, inPlugin,
        detail: why,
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

function isEmptyOrAbsent(dir) {
  try { return fs.readdirSync(dir).length === 0; } catch (error) { return error.code === 'ENOENT'; }
}

function planSkills(ctx, actions, blocked) {
  // Harnesses can share a skills folder; plan each folder once, and uninstall it only when every reader is selected or
  // was skipped as not installed (its home is absent). A named --harness skips none, so there an unselected reader keeps
  // the folder installed or not, except an adapter with readsWhenInstalled (Freehand): its home must exist, or at project
  // scope its agents folder in the project must hold something (an uninstall leaves the empty folder).
  const selected = new Set(ctx.adapters.map((adapter) => adapter.id));
  const absent = ctx.allAdapters.filter((adapter) => adapter.readsWhenInstalled
    && (ctx.scope === 'user' ? !fs.existsSync(ctx.homes[adapter.id]) : isEmptyOrAbsent(ctx.locations[adapter.id].agentsDir)));
  const notInstalled = new Set([...(ctx.notInstalled ?? []), ...absent.map((adapter) => adapter.id)]);
  const allowedDirs = allowedSourceDirsOf(ctx);
  const resolved = ctx.uninstall ? [] : resolvedSkillsOf(ctx);
  const activeNames = new Set(resolved.map((skill) => skill.name));
  const manifests = new Map(resolved.map((skill) => [skill.name, skill.manifest ?? sourceManifest(skill.source)]));
  const stagingDirs = [];

  for (const { dir, installers, readers } of skillFolders(ctx)) {
    const harnesses = installers.filter((id) => selected.has(id) && !blocked.has(id));
    if (harnesses.length === 0) continue;
    // A harness that loads only real folders (Antigravity) gets copies, whatever --skills asked for.
    const copyOnly = ctx.allAdapters.find((adapter) => harnesses.includes(adapter.id) && adapter.skillsMode === 'copy');
    const requestedMode = ctx.requestedSkillsMode ?? ctx.skillsMode;
    const unselected = readers.filter((id) => !selected.has(id) && !notInstalled.has(id));
    // A plugin's skills folder belongs to that plugin alone (src/adapters/antigravity.js).
    const owner = ctx.adapters.find((adapter) => adapter.plugin && harnesses.includes(adapter.id)
      && samePath(ctx.locations[adapter.id].skillsDir, dir));
    const inPlugin = owner && pluginOf(ctx, owner);
    for (const skill of resolved) {
      const { name, source, sourceDir, origin, ephemeral, sourceDigest, upstreamStatus } = skill;
      let mode;
      let copyReason = ctx.copyReason;
      if (copyOnly) {
        mode = 'copy';
        copyReason = ctx.skillsMode !== 'copy' ? copyOnly.skillsModeReason : ctx.copyReason;
      } else if (ctx.scope === 'project' || requestedMode === 'copy') {
        mode = 'copy';
      } else if (requestedMode === 'auto' && ephemeral) {
        mode = 'copy';
        copyReason = ctx.copyReason ?? EPHEMERAL_COPY_REASON;
      } else {
        mode = ctx.resolvedSkills !== undefined ? 'link' : ctx.skillsMode;
      }
      const target = path.join(dir, name);
      const originLabel = ctx.inheritance && origin ? ` (origin: ${origin})` : '';
      const action = {
        kind: 'skill', harnesses, name, source, path: target, detail: `from ${source}${originLabel}`, inPlugin,
        ...(origin ? { origin } : {}),
        ...(sourceDigest ? { sourceDigest } : {}),
        ...(upstreamStatus ? { upstreamStatus } : {}),
      };
      const state = skillState(target, allowedDirs);
      const exactLink = state === 'our-link' && skillState(target, sourceDir) === 'our-link';
      if (state === 'foreign') actions.push({ ...action, op: 'skip', detail: 'exists and is not this kit\'s link or copy; left alone' });
      else if (state === 'our-modified-copy' && !ctx.force) actions.push({ ...action, op: 'skip', detail: MODIFIED });
      else if (mode === 'copy') {
        if (state === 'our-copy' && matchesManifest(target, manifests.get(name), [SKILL_MARKER_FILE])) actions.push({ ...action, op: 'ok' });
        else actions.push({ ...action, op: 'copy', detail: [action.detail, copyReason, forced(state)].filter(Boolean).join('; ') });
      } else if (exactLink) actions.push({ ...action, op: 'ok' });
      else actions.push({ ...action, op: 'link', fallback: requestedMode === 'auto', detail: [action.detail, forced(state)].filter(Boolean).join('; ') });
    }
    // Installed skills that are no longer in the source; the staging folder below is planned even when the skills
    // folder is gone, because an interrupted run can leave items there after the folder was removed.
    const present = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
    for (const name of present) {
      if (activeNames.has(name)) continue;
      const target = path.join(dir, name);
      const state = skillState(target, allowedDirs);
      if (state === 'absent' || state === 'foreign') continue;
      const action = { kind: 'skill', harnesses, name, path: target, inPlugin };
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
    planStaging(ctx, staging, harnesses, actions, inPlugin);
  }
}

/**
 * Items an interrupted or partly failed run left in a staging folder: the kit's are removed, anything else reported.
 * The run lock is never removed: it is listed as left alone, with what it records about its holder.
 */
function planStaging(ctx, staging, harnesses, actions, inPlugin) {
  const stat = inspect(staging);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
  for (const name of fs.readdirSync(staging).sort()) {
    const file = path.join(staging, name);
    if (name === STAGING_LOCK_NAME) {
      planLock({ kind: 'staging', harnesses, name, path: file }, actions);
      continue;
    }
    const state = stagingItemState(file);
    const action = { kind: 'staging', harnesses, name, path: file, inPlugin };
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

/** Another run's lock, listed with its holder; while it is there, apply and uninstall --apply stop (src/apply.js). */
function planLock(action, actions) {
  const holder = lockHolder(action.path);
  if (holder.gone) return;
  actions.push({
    ...action, op: 'skip',
    detail: `the lock of another run (${holder.details}; process running: ${holder.status}); left alone. While it is there, `
      + `apply and uninstall --apply stop before changing these skills. If no ${KIT} run is active, delete it and run again`,
  });
}

function forced(state) {
  return state === 'our-modified-copy' ? 'modified since installed: --force discards those changes' : null;
}

/**
 * The manifest of each selected plugin harness (Antigravity), planned before the agents and skills that go inside the
 * plugin. Returns the ids of the harnesses whose plugin folder the kit must leave alone entirely (ownership.js,
 * pluginBlock): another plugin, or a folder that is not a plain one.
 */
function planPluginManifests(ctx, actions) {
  const blocked = new Set();
  for (const adapter of ctx.adapters) {
    if (!adapter.plugin) continue;
    const location = ctx.locations[adapter.id];
    const why = pluginBlock(adapter, location);
    if (why) {
      blocked.add(adapter.id);
      actions.push({ op: 'skip', kind: 'plugin', harnesses: [adapter.id], adapter, name: adapter.plugin.name, path: location.pluginDir, detail: why });
      continue;
    }
    if (ctx.uninstall) continue;
    const emptySelection = ctx.installRoles === false && resolvedSkillsOf(ctx).length === 0;
    const file = path.join(location.pluginDir, PLUGIN_MANIFEST);
    if (emptySelection && pluginManifestState(adapter, file) === 'absent') continue;
    const content = adapter.plugin.render();
    const action = {
      kind: 'plugin', harnesses: [adapter.id], adapter, name: PLUGIN_MANIFEST, path: file, content, inPlugin: pluginOf(ctx, adapter),
      detail: `the manifest of the ${adapter.plugin.name} plugin, which holds this harness's agents and skills`,
    };
    const ours = pluginManifestState(adapter, file) === 'ours';
    actions.push({ ...action, op: ours && toLf(fs.readFileSync(file, 'utf8')) === content ? 'ok' : 'write' });
  }
  return blocked;
}

/**
 * Names inside a folder, or none when it is absent or not a plain folder. A folder that cannot be read is added to
 * `unreadable` with the error code, to be reported on its own, rather than stopping the whole plan.
 */
function entries(dir, unreadable) {
  const stat = inspect(dir);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return [];
  try { return fs.readdirSync(dir).sort(); } catch (error) {
    unreadable.push({ dir, code: error?.code ?? error?.message });
    return [];
  }
}

/**
 * The rest of each plugin the kit owns, after its agents and skills: every item inside that the kit did not generate is
 * reported and left alone, and on uninstall the manifest goes last. The executor then removes the plugin's folders
 * that are empty, so the plugin folder stays while anything foreign is in it.
 */
function planPluginContents(ctx, actions, blocked) {
  for (const adapter of ctx.adapters) {
    if (!adapter.plugin || blocked.has(adapter.id)) continue;
    const { pluginDir, agentsDir, skillsDir } = ctx.locations[adapter.id];
    const manifest = path.join(pluginDir, PLUGIN_MANIFEST);
    const own = [manifest, agentsDir, skillsDir, stagingDirFor(skillsDir)];
    const planned = (file) => actions.some((action) => samePath(action.path, file));
    const unreadable = [];
    const allowedDirs = allowedSourceDirsOf(ctx);
    const foreign = [
      ...entries(pluginDir, unreadable).map((name) => path.join(pluginDir, name)).filter((file) => !own.some((item) => samePath(item, file))),
      ...entries(agentsDir, unreadable).map((name) => path.join(agentsDir, name)).filter((file) => !file.endsWith(adapter.agentExtension)
        || agentFileState(adapter, file, path.basename(file, adapter.agentExtension)) !== 'ours'),
      ...entries(skillsDir, unreadable).map((name) => path.join(skillsDir, name)).filter((file) => skillState(file, allowedDirs) === 'foreign'),
    ].filter((file) => !planned(file));
    const kept = ctx.uninstall ? '; the plugin folder is kept while it holds anything this kit did not generate' : '';
    for (const file of foreign) {
      actions.push({
        op: 'skip', kind: 'plugin', harnesses: [adapter.id], adapter, name: path.basename(file), path: file,
        detail: `in the kit's ${adapter.plugin.name} plugin but not generated by this kit; left alone${kept}`,
      });
    }
    for (const { dir, code } of unreadable) {
      actions.push({
        op: 'skip', kind: 'plugin', harnesses: [adapter.id], adapter, name: path.basename(dir), path: dir,
        detail: `could not be read (${code}), so what it holds was not checked; left alone${kept}`,
      });
    }
    if (!ctx.uninstall) continue;
    const tidy = [agentsDir, skillsDir, pluginDir];
    const manifestState = pluginManifestState(adapter, manifest);
    const removal = { op: 'remove', kind: 'plugin', harnesses: [adapter.id], adapter, tidy, inPlugin: pluginOf(ctx, adapter) };
    if (manifestState === 'ours' && unreadable.length > 0) {
      // The plugin may hold items the kit did not generate: it stays recognised as the kit's until that can be checked.
      actions.push({
        op: 'skip', kind: 'plugin', harnesses: [adapter.id], adapter, name: PLUGIN_MANIFEST, path: manifest,
        detail: `generated by this kit, but kept: ${unreadable.map((item) => item.dir).join(', ')} could not be read`,
      });
    } else if (manifestState === 'ours') {
      actions.push({
        ...removal, name: PLUGIN_MANIFEST, path: manifest,
        detail: 'generated by this kit; the plugin folder is then removed if nothing else is left in it',
      });
    } else if (manifestState === 'absent' && foreign.length === 0 && unreadable.length === 0 && inspect(pluginDir)) {
      // What an earlier uninstall kept for the user's items, once they are gone: only empty folders are ever removed.
      actions.push({
        ...removal, name: adapter.plugin.name, path: pluginDir,
        foldersOnly: true, detail: 'the plugin folder without a manifest, left by an earlier run; removed if nothing is left in it',
      });
    }
  }
}

/**
 * ctx: { adapters (selected), allAdapters, notInstalled (ids skipped as not installed), roles, settings,
 *        locations: { <id>: { agentsDir, skillsDir, extraSkillsDirs? } }, sourceSkillsDir,
 *        skillsMode: 'auto' | 'link' | 'copy', copyReason, uninstall, force,
 *        scope, homes: { <id>: dir }, sourceRoot (hooks: src/hooks.js) }
 */
export function buildPlan(ctx) {
  const actions = [];
  const blocked = planPluginManifests(ctx, actions);
  planAgents(ctx, actions, blocked);
  planSkills(ctx, actions, blocked);
  planInstructions(ctx, actions);
  planHooks(ctx, actions);
  planPluginContents(ctx, actions, blocked);
  return actions;
}
