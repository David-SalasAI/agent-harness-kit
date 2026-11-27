// Where things live: harness homes, the shared skills folder, the project root and the user's override file.
import fs from 'node:fs';
import path from 'node:path';
import { validateSettings } from './tiers.js';
import { KIT } from './format.js';

/**
 * Resolves every location from the options, then the environment, then the defaults.
 *
 * --home (or AGENT_ROUTING_KIT_HOME) relocates everything derived from the user's home folder, and then outranks the
 * harnesses' own environment variables, so a run pointed at a scratch home can never reach the real one.
 * Precedence per harness home: --<id>-home, then --home, then the harness's own variable, then the real home.
 */
export function resolvePaths({ options, env, platform, osHome, cwd, adapters }) {
  const abs = (value) => path.resolve(cwd, value);
  const givenHome = options.home ?? env.AGENT_ROUTING_KIT_HOME;
  const home = givenHome ? abs(givenHome) : osHome;

  const homes = {};
  for (const adapter of adapters) {
    const flag = options[`${adapter.id}-home`];
    const fromEnv = adapter.homeEnv ? env[adapter.homeEnv] : undefined;
    if (flag) homes[adapter.id] = abs(flag);
    else if (!givenHome && fromEnv) homes[adapter.id] = abs(fromEnv);
    else homes[adapter.id] = path.join(home, adapter.homeDirName);
  }

  const agentsSkillsDir = options['agents-skills-dir'] ? abs(options['agents-skills-dir']) : path.join(home, '.agents', 'skills');
  const project = abs(options.project ?? '.');

  let configPath;
  let configRequired = true;
  if (options.config) configPath = abs(options.config);
  else if (env.AGENT_ROUTING_KIT_CONFIG) configPath = abs(env.AGENT_ROUTING_KIT_CONFIG);
  else {
    configRequired = false;
    let base;
    if (platform === 'win32') base = !givenHome && env.APPDATA ? env.APPDATA : path.join(home, 'AppData', 'Roaming');
    else base = !givenHome && env.XDG_CONFIG_HOME ? env.XDG_CONFIG_HOME : path.join(home, '.config');
    configPath = path.join(base, KIT, 'config.json');
  }

  return { home, homes, agentsSkillsDir, project, configPath, configRequired };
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

/** Turns --set path=value flags into a settings object, for example harnesses.claude.models.top=opus. */
export function parseSetFlags(flags, adapterIds) {
  const settings = {};
  for (const flag of flags) {
    const eq = flag.indexOf('=');
    const keys = eq > 0 ? flag.slice(0, eq).split('.') : [];
    if (keys.length < 3 || keys.some((key) => key === '' || key === '__proto__')) {
      throw new Error(`--set ${flag}: expected path=value, for example harnesses.claude.models.top=opus or roles.implementer.tier=top`);
    }
    const value = flag.slice(eq + 1);
    let node = settings;
    for (const key of keys.slice(0, -1)) {
      if (!Object.hasOwn(node, key)) node[key] = {};
      node = node[key];
    }
    node[keys.at(-1)] = value === 'null' ? null : value;
  }
  return validateSettings(settings, adapterIds, '--set');
}
