// Where things live: harness homes, the shared skills folder, the project root and the user's override file.
import fs from 'node:fs';
import path from 'node:path';
import { UsageError } from './errors.js';
import { validateSettings } from './tiers.js';
import { KIT } from './format.js';

/**
 * Returns a location given as a flag or environment variable, or undefined when it was not given. A value that is
 * given but empty or blank is an error: treating it as absent would silently fall back to the real home folder.
 */
export function givenLocation(value, what) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '') throw new UsageError(`${what} is empty: give a path, or leave it out`);
  return value;
}

/**
 * Resolves every location from the options, then the environment, then the defaults.
 *
 * --home (or AGENT_HARNESS_KIT_HOME) relocates everything derived from the user's home folder, and then outranks the
 * harnesses' own environment variables, so a run pointed at a scratch home can never reach the real one.
 * Precedence per harness home: --<id>-home, then --home, then the harness's own variable, then the real home.
 * Every location flag and variable that is set must be non-empty (see givenLocation), whether or not it is used, except a
 * harness variable that its adapter reads itself (homeFromEnv: Hermes treats a blank HERMES_HOME as unset).
 * namedHomes: the ids whose home was named by --<id>-home or the harness's own variable rather than derived.
 */
export function resolvePaths({ options, env, platform, osHome, cwd, adapters }) {
  const abs = (value) => path.resolve(cwd, value);
  const flag = (name) => givenLocation(options[name], `--${name}`);
  const variable = (name) => givenLocation(env[name], `the environment variable ${name}`);

  const homeFlag = flag('home');
  const homeVariable = variable('AGENT_HARNESS_KIT_HOME');
  const givenHome = homeFlag ?? homeVariable;
  const home = givenHome !== undefined ? abs(givenHome) : osHome;

  const homes = {};
  const namedHomes = new Set();
  for (const adapter of adapters) {
    const own = flag(`${adapter.id}-home`);
    let fromEnv;
    // A harness that reads its own variable (homeFromEnv) may refuse values it cannot read; a flag or --home outranks it, so it is not read.
    if (adapter.homeEnv && adapter.homeFromEnv) {
      if (own === undefined && givenHome === undefined) fromEnv = adapter.homeFromEnv(env[adapter.homeEnv], { home, platform, env });
    }
    else if (adapter.homeEnv) fromEnv = variable(adapter.homeEnv);
    if (own !== undefined) homes[adapter.id] = abs(own);
    else if (givenHome === undefined && fromEnv !== undefined) homes[adapter.id] = abs(fromEnv);
    else homes[adapter.id] = adapter.defaultHome && givenHome === undefined
      ? adapter.defaultHome({ home, platform, env })
      : path.join(home, adapter.homeDirName);
    if (own !== undefined || (givenHome === undefined && fromEnv !== undefined)) namedHomes.add(adapter.id);
  }

  const skillsFlag = flag('agents-skills-dir');
  const agentsSkillsDir = skillsFlag !== undefined ? abs(skillsFlag) : path.join(home, '.agents', 'skills');
  const project = abs(flag('project') ?? '.');

  const configFlag = flag('config');
  const configVariable = variable('AGENT_HARNESS_KIT_CONFIG');
  let configPath;
  let configRequired = true;
  if (configFlag !== undefined) configPath = abs(configFlag);
  else if (configVariable !== undefined) configPath = abs(configVariable);
  else {
    configRequired = false;
    let base;
    if (platform === 'win32') base = !givenHome && env.APPDATA ? env.APPDATA : path.join(home, 'AppData', 'Roaming');
    else base = !givenHome && env.XDG_CONFIG_HOME ? env.XDG_CONFIG_HOME : path.join(home, '.config');
    configPath = path.join(base, KIT, 'config.json');
  }

  return { home, homes, namedHomes, agentsSkillsDir, project, configPath, configRequired };
}

/** Reads the override file. A missing file is an error only when the user named it. */
export function readConfig(configPath, required, adapterIds) {
  if (!fs.existsSync(configPath)) {
    if (required) throw new Error(`override file not found: ${configPath}`);
    return null;
  }
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (error) {
    throw new Error(`${configPath}: not valid JSON (${error.message})`);
  }
  return validateSettings(parsed, adapterIds, configPath);
}

/** Turns --set path=value flags into a settings object, for example harnesses.claude.models.top=opus or delivery.defaultMethod=B+. */
export function parseSetFlags(flags, adapterIds) {
  const settings = {};
  for (const flag of flags) {
    const eq = flag.indexOf('=');
    const keys = eq > 0 ? flag.slice(0, eq).split('.') : [];
    const twoSegmentOk = keys.length === 2 && (keys[0] === 'delivery' || keys[0] === 'install');
    if ((keys.length < 3 && !twoSegmentOk) || keys.some((key) => key === '' || key === '__proto__' || key === 'constructor' || key === 'prototype')) {
      throw new Error(`--set ${flag}: expected path=value, for example harnesses.claude.models.top=opus, roles.implementer.tier=top or delivery.defaultMethod=B+`);
    }
    const rawValue = flag.slice(eq + 1);
    const keyPath = keys.join('.');
    let value;
    if (rawValue === 'null') value = null;
    else if (keyPath === 'install.roles' && (rawValue === 'true' || rawValue === 'false')) value = rawValue === 'true';
    else if (keyPath === 'install.packs' || keyPath === 'install.includeSkills' || keyPath === 'install.excludeSkills') {
      value = rawValue.trim() === '' ? [] : rawValue.split(',').map((item) => item.trim()).filter(Boolean);
    }
    else value = rawValue;
    let node = settings;
    for (const key of keys.slice(0, -1)) {
      if (!Object.hasOwn(node, key)) node[key] = {};
      node = node[key];
    }
    node[keys.at(-1)] = value;
  }
  return validateSettings(settings, adapterIds, '--set');
}
