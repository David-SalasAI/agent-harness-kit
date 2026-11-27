// The command line: plan | apply | uninstall. `run` takes its environment as arguments so tests never touch real homes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { adapters as allAdapters } from './adapters/index.js';
import { executePlan } from './apply.js';
import { UsageError } from './errors.js';
import { givenLocation, parseSetFlags, readConfig, resolvePaths } from './paths.js';
import { CHANGE_OPS, buildPlan, isEphemeralSource } from './plan.js';
import { loadRoles } from './roles.js';
import { loadDefaults, mergeSettings } from './tiers.js';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const help = (platform) => `agent-routing-kit - one set of agent roles, routed to the best-value model and effort in each AI coding harness

Usage
  agent-routing-kit plan       [options]   show what apply would change; changes nothing
  agent-routing-kit apply      [options]   generate the agent files and install the skills
  agent-routing-kit uninstall  [options]   show what would be removed; add --apply to remove it

Options
  --harness <ids>           harnesses to act on, comma-separated: ${allAdapters.map((a) => a.id).join(', ')}
                            (default: at user scope, those whose home folder exists; at project scope, all)
  --scope <user|project>    user (default): the harness homes under your home folder; project: the repository
  --project <dir>           the project root for --scope project (default: the current folder)
  --skills <auto|link|copy> how skills are installed (default: auto - link from a stable source, otherwise copy)
  --force                   also replace or remove skill copies modified since installed. It acts only on the kit's
                            own copy folders, including anything you added inside them; never on other files or folders
  --config <file>           the override file (default: see docs/DESIGN.md; also AGENT_ROUTING_KIT_CONFIG)
  --set <path=value>        override one setting for this run, repeatable, for example
                            --set harnesses.claude.models.top=opus  --set roles.implementer.tier=top
  --source <dir>            a folder with your own roles/ and skills/ instead of the built-in ones
  --home <dir>              use this folder instead of your home folder (also AGENT_ROUTING_KIT_HOME)
${allAdapters.map((a) => `  --${a.id}-home <dir>`.padEnd(28) + `${a.title} home (default: ${a.defaultHomeHint?.(platform) ?? `~/${a.homeDirName}`}${a.homeEnv ? `, or ${a.homeEnv}` : ''})`).join('\n')}
  --agents-skills-dir <dir> the skills folder shared by several harnesses (default: ~/.agents/skills)
  --json                    print the result as JSON
  --help, --version

Nothing is overwritten or removed unless this kit generated it, and an edited skill copy only with --force.
An explicit model or effort instruction in your prompt always wins over the generated agent files.
`;

function parse(argv) {
  const options = {
    harness: { type: 'string', multiple: true }, scope: { type: 'string' }, project: { type: 'string' },
    skills: { type: 'string' }, config: { type: 'string' }, set: { type: 'string', multiple: true },
    source: { type: 'string' }, home: { type: 'string' }, 'agents-skills-dir': { type: 'string' },
    apply: { type: 'boolean' }, force: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean' }, version: { type: 'boolean' },
  };
  for (const adapter of allAdapters) options[`${adapter.id}-home`] = { type: 'string' };
  try {
    return parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(error.message);
  }
}

function isDirectory(dir) {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}

function oneOf(value, allowed, flag, fallback) {
  if (value === undefined) return fallback;
  if (!allowed.includes(value)) throw new UsageError(`${flag} must be one of ${allowed.join(', ')}`);
  return value;
}

/** Builds the whole run from options: paths, settings, roles and the plan. Exported for programmatic use. */
export function prepare({ command, options = {}, env = {}, cwd = process.cwd(), platform = process.platform, osHome = os.homedir() }) {
  const ids = allAdapters.map((adapter) => adapter.id);
  const wanted = (options.harness ?? []).flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean);
  for (const id of wanted) if (!ids.includes(id)) throw new UsageError(`--harness: unknown harness "${id}" (known: ${ids.join(', ')})`);
  const scope = oneOf(options.scope, ['user', 'project'], '--scope', 'user');
  const requested = oneOf(options.skills, ['auto', 'link', 'copy'], '--skills', 'auto');
  const paths = resolvePaths({ options, env, platform, osHome, cwd, adapters: allAdapters });
  const source = givenLocation(options.source, '--source');
  const sourceRoot = source !== undefined ? path.resolve(cwd, source) : PACKAGE_ROOT;

  // At user scope without --harness, a harness whose home folder does not exist is taken as not installed and skipped.
  // A harness with installMarkers also needs one of those folders inside a home that no override named.
  const installed = (adapter) => {
    const home = paths.homes[adapter.id];
    if (!isDirectory(home)) return false;
    if (!adapter.installMarkers || paths.namedHomes.has(adapter.id)) return true;
    return adapter.installMarkers.some((dir) => isDirectory(path.join(home, dir)));
  };
  const notInstalled = scope === 'user' && wanted.length === 0
    ? allAdapters.filter((adapter) => !installed(adapter)).map((adapter) => adapter.id)
    : [];
  // A user-scope-only harness named for project scope is a usage error; one only implied by the default is skipped.
  const userOnly = scope === 'project' ? allAdapters.filter((adapter) => adapter.userScopeOnly) : [];
  const namedUserOnly = userOnly.filter((adapter) => wanted.includes(adapter.id));
  if (namedUserOnly.length) {
    throw new UsageError(`--harness ${namedUserOnly.map((adapter) => adapter.id).join(', ')}: ${namedUserOnly.map((adapter) => adapter.title).join(', ')}`
      + ' supports user scope only (one configuration in its home, no project-level file) and cannot be used with --scope project;'
      + ' leave it out of --harness, or use --scope user');
  }
  const adapters = (wanted.length ? allAdapters.filter((adapter) => wanted.includes(adapter.id)) : allAdapters)
    .filter((adapter) => !notInstalled.includes(adapter.id) && !userOnly.includes(adapter));

  let skillsMode = requested;
  let copyReason;
  if (scope === 'project') {
    if (requested === 'link') throw new UsageError('--skills link cannot be used with --scope project: a link holds a path on this machine and does not travel with the repository');
    if (!fs.existsSync(paths.project)) throw new UsageError(`--project: folder not found: ${paths.project}`);
    skillsMode = 'copy';
  } else if (requested === 'auto' && isEphemeralSource(sourceRoot)) {
    skillsMode = 'copy';
    copyReason = 'copied, not linked: the source is in node_modules, a package cache or the temporary folder, which may be deleted';
  }

  // Uninstall needs no model settings, so an unreadable override file is reported and does not stop it.
  const warnings = [];
  let config;
  try {
    config = readConfig(paths.configPath, paths.configRequired, ids);
  } catch (error) {
    if (command !== 'uninstall') throw error;
    warnings.push(`${error.message}; ignored, because uninstall does not need the override file`);
    config = null;
  }
  const settings = mergeSettings(
    loadDefaults(path.join(PACKAGE_ROOT, 'tiers', 'defaults.json'), ids),
    config,
    parseSetFlags(options.set ?? [], ids),
  );
  // Uninstall recognises the kit's files by their markers; it needs no roles, so a broken role source cannot block it.
  const roles = command === 'uninstall' ? [] : loadRoles(path.join(sourceRoot, 'roles'), allAdapters);
  const locations = {};
  for (const adapter of allAdapters) {
    locations[adapter.id] = adapter.locations({ scope, home: paths.homes[adapter.id], project: paths.project, agentsSkillsDir: paths.agentsSkillsDir });
  }
  const ctx = {
    adapters, allAdapters, notInstalled, roles, settings, locations, skillsMode, copyReason,
    sourceSkillsDir: path.join(sourceRoot, 'skills'), uninstall: command === 'uninstall', force: options.force === true,
  };
  const skipped = notInstalled.map((id) => ({
    op: 'skip', kind: 'harness', harnesses: [id], name: id, path: paths.homes[id],
    detail: 'skipped: not installed (name it with --harness to install anyway)',
  })).concat(userOnly.filter(() => wanted.length === 0).map((adapter) => ({
    op: 'skip', kind: 'harness', harnesses: [adapter.id], name: adapter.id, path: paths.homes[adapter.id],
    detail: 'skipped: this harness supports user scope only',
  })));
  const harnesses = allAdapters.map((adapter) => ({
    id: adapter.id, title: adapter.title, home: paths.homes[adapter.id],
    status: adapters.includes(adapter) ? "selected" : notInstalled.includes(adapter.id) ? "not-installed" : userOnly.includes(adapter) ? "user-scope-only" : "not-selected",
  }));
  return { ctx, paths, scope, sourceRoot, warnings, harnesses, configFound: config !== null, actions: [...skipped, ...buildPlan(ctx)] };
}

function render(run, results, applied, command) {
  const lines = [];
  const outcome = new Map((results ?? []).map((result) => [result.action, result]));
  lines.push(`agent-routing-kit ${command}${applied ? '' : ' (plan only: nothing is changed)'}`);
  lines.push(`  source  ${run.sourceRoot}`);
  lines.push(`  scope   ${run.scope}${run.scope === 'project' ? ` (${run.paths.project})` : ''}`);
  lines.push(`  config  ${run.paths.configPath}${run.configFound ? '' : run.warnings.length ? ' (not used: built-in defaults)' : ' (not found: built-in defaults)'}`);
  for (const warning of run.warnings) lines.push(`  warning ${warning}`);
  let heading;
  for (const action of run.actions) {
    const titles = action.harnesses.map((id) => allAdapters.find((adapter) => adapter.id === id).title).join(', ');
    const next = {
      agent: `${titles} agents`, plugin: `${titles} plugin`, skill: `Skills for ${titles}`, staging: `Left over from an interrupted run (skills for ${titles})`, harness: 'Harnesses',
    }[action.kind];
    if (next !== heading) lines.push('', heading = next);
    const result = outcome.get(action);
    const label = result ? (result.error ? 'FAILED' : result.done.split(' ')[0]) : action.op;
    const note = result?.error ?? (result && result.done.includes(' ') ? result.done : action.detail);
    lines.push(`  ${label.padEnd(8)}${action.path}`, `          ${note}`);
  }
  const count = (op) => run.actions.filter((action) => action.op === op).length;
  lines.push('', `Summary: ${CHANGE_OPS.map((op) => `${count(op)} ${op}`).join(', ')}, ${count('ok')} up to date, ${count('skip')} left alone`);
  const changes = run.actions.filter((action) => CHANGE_OPS.includes(action.op)).length;
  if (!applied && changes > 0) {
    lines.push(`Nothing was changed. To make these changes run: agent-routing-kit ${command === 'uninstall' ? 'uninstall --apply' : 'apply'} (with the same options)`);
  }
  const failed = (results ?? []).filter((result) => result.error).length;
  if (failed) lines.push(`${failed} change(s) failed.`);
  return lines.join('\n') + '\n';
}

/** Runs the CLI and returns the exit code: 0 done, 1 a failure, 2 a usage error. */
export function run(argv, io = {}) {
  const out = io.stdout ?? ((text) => process.stdout.write(text));
  const err = io.stderr ?? ((text) => process.stderr.write(text));
  try {
    const { values, positionals } = parse(argv);
    if (values.version) {
      out(JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')).version + '\n');
      return 0;
    }
    if (values.help || positionals.length === 0) { out(help(io.platform ?? process.platform)); return 0; }
    const [command, ...extra] = positionals;
    if (!['plan', 'apply', 'uninstall'].includes(command) || extra.length) {
      throw new UsageError(`expected one command: plan, apply or uninstall (got "${positionals.join(' ')}")`);
    }
    if (values.apply && command === 'plan') throw new UsageError('plan never changes anything; use the apply command');
    const applied = command === 'apply' || (command === 'uninstall' && values.apply === true);

    const prepared = prepare({
      command, options: values, env: io.env ?? process.env, cwd: io.cwd ?? process.cwd(),
      platform: io.platform ?? process.platform, osHome: io.osHome ?? os.homedir(),
    });
    const results = applied ? executePlan(prepared.actions, prepared.ctx) : null;
    if (values.json) {
      const outcome = new Map((results ?? []).map((result) => [result.action, result]));
      out(JSON.stringify({
        command, applied, scope: prepared.scope, source: prepared.sourceRoot,
        config: prepared.paths.configPath, configFound: prepared.configFound, warnings: prepared.warnings,
        harnesses: prepared.harnesses,
        actions: prepared.actions.map((action) => ({
          op: action.op, kind: action.kind, harnesses: action.harnesses, name: action.role ?? action.name,
          path: action.path, detail: action.detail,
          ...(outcome.has(action) ? { done: outcome.get(action).done, error: outcome.get(action).error } : {}),
        })),
      }, null, 2) + '\n');
    } else {
      out(render(prepared, results, applied, command));
    }
    return results?.some((result) => result.error) ? 1 : 0;
  } catch (error) {
    err(`agent-routing-kit: ${error.message}\n`);
    if (error instanceof UsageError) { err('Run agent-routing-kit --help for usage.\n'); return 2; }
    return 1;
  }
}
