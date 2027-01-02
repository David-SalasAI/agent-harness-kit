// Tiers, efforts, install preferences and delivery defaults.
//
// Settings have one shape everywhere (built-in defaults, the user's override file, --set flags):
//   { harnesses: { <id>: { models: { <tier>: value }, efforts: { <effort>: value } } },
//     roles:     { <role>: { tier, effort, harness? } },  (v1: harness is supported for "reviewer" only)
//     install:   { roles?: boolean, packs?: string[], includeSkills?: string[], excludeSkills?: string[] },
//     delivery:  { defaultMethod?: string, newProjectMethod?: string, activeProjectMethod?: string } }
// A model value is a model ID, null (write no model: the harness decides) or "@<tier>" (use that tier's value).
// An effort value is the harness's own effort word, null (write no effort) or "@<effort>" (use that effort's value).
import fs from 'node:fs';
import { NAME_PATTERN, assertSingleLine } from './format.js';

/** Tiers a harness table maps. */
export const TABLE_TIERS = ['light', 'mid', 'top', 'session'];
/** Tiers a role may name. "harness-chosen" is never mapped: it always leaves the model to the harness. */
export const TIERS = [...TABLE_TIERS, 'harness-chosen'];
export const EFFORTS = ['low', 'medium', 'high', 'max'];

/** Selectable delivery method defaults (internal safe-split "A" is never an install default). */
export const DELIVERY_DEFAULT_METHODS = ['adaptive', 'A+', 'B+', 'C', 'C+'];
export const DELIVERY_FIXED_METHODS = ['A+', 'B+', 'C', 'C+'];
export const DEFAULT_DELIVERY = Object.freeze({
  defaultMethod: 'adaptive',
  newProjectMethod: 'B+',
  activeProjectMethod: 'A+',
});

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function checkKeys(object, allowed, where) {
  if (!isObject(object)) throw new Error(`${where} must be an object`);
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) throw new Error(`${where}: unknown key "${key}" (allowed: ${allowed.join(', ')})`);
  }
}

function checkNameList(value, where, { allowAll = false } = {}) {
  if (!Array.isArray(value)) throw new Error(`${where} must be an array of names`);
  for (const item of value) {
    if (typeof item !== 'string' || (!NAME_PATTERN.test(item) && !(allowAll && item === 'all'))) {
      throw new Error(`${where}: "${String(item)}" is not a valid name${allowAll ? ' (or "all")' : ''}`);
    }
  }
}

function checkDeliveryMethod(value, allowed, where) {
  if (value === 'A') {
    throw new Error(`${where}: "A" is the automatic safe-split fallback when boundaries cannot share one assignment, not a selectable default (use one of ${allowed.join(', ')})`);
  }
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new Error(`${where}: "${String(value)}" is not one of ${allowed.join(', ')}`);
  }
}

function checkValue(value, where, { aliasTargets = null }) {
  if (value === null) return;
  try { assertSingleLine(value, where); } catch (error) { throw new Error(`${error.message}, or null`); }
  if (value.length > 200) throw new Error(`${where} is longer than 200 characters`);
  if (value.startsWith('@')) {
    if (!aliasTargets?.length) throw new Error(`${where}: "${value}" cannot use an "@" reference`);
    if (!aliasTargets.includes(value.slice(1))) {
      throw new Error(`${where}: "${value}" is not a reference to one of ${aliasTargets.map((item) => '@' + item).join(', ')}`);
    }
  }
}

/** Validates one settings object. `origin` names its source in error messages. */
export function validateSettings(settings, adapterIds, origin) {
  checkKeys(settings, ['harnesses', 'roles', 'install', 'delivery'], origin);
  if (settings.harnesses !== undefined) {
    checkKeys(settings.harnesses, adapterIds, `${origin}: harnesses`);
    for (const [id, table] of Object.entries(settings.harnesses)) {
      checkKeys(table, ['models', 'efforts'], `${origin}: harnesses.${id}`);
      if (table.models !== undefined) {
        checkKeys(table.models, TABLE_TIERS, `${origin}: harnesses.${id}.models`);
        for (const [tier, value] of Object.entries(table.models)) {
          checkValue(value, `${origin}: harnesses.${id}.models.${tier}`, { aliasTargets: TABLE_TIERS });
        }
      }
      if (table.efforts !== undefined) {
        checkKeys(table.efforts, EFFORTS, `${origin}: harnesses.${id}.efforts`);
        for (const [effort, value] of Object.entries(table.efforts)) {
          checkValue(value, `${origin}: harnesses.${id}.efforts.${effort}`, { aliasTargets: EFFORTS });
        }
      }
    }
  }
  if (settings.roles !== undefined) {
    if (!isObject(settings.roles)) throw new Error(`${origin}: roles must be an object`);
    for (const [name, entry] of Object.entries(settings.roles)) {
      if (!NAME_PATTERN.test(name)) throw new Error(`${origin}: roles: "${name}" is not a role name`);
      checkKeys(entry, ['tier', 'effort', 'harness'], `${origin}: roles.${name}`);
      if (entry.tier !== undefined && !TIERS.includes(entry.tier)) {
        throw new Error(`${origin}: roles.${name}.tier "${entry.tier}" is not one of ${TIERS.join(', ')}`);
      }
      if (entry.effort !== undefined && !EFFORTS.includes(entry.effort)) {
        throw new Error(`${origin}: roles.${name}.effort "${entry.effort}" is not one of ${EFFORTS.join(', ')}`);
      }
      if (entry.harness !== undefined) {
        if (name !== 'reviewer') {
          throw new Error(`${origin}: roles.${name}.harness is supported for "reviewer" only in v1 (see skills/agent-delegation/SKILL.md for ad-hoc cross-lab architect handoff)`);
        }
        const reviewerHarnesses = [...adapterIds, 'paired'];
        if (entry.harness !== null && !reviewerHarnesses.includes(entry.harness)) {
          throw new Error(`${origin}: roles.${name}.harness "${String(entry.harness)}" is not one of ${reviewerHarnesses.join(', ')}, or null`);
        }
      }
    }
  }
  if (settings.install !== undefined) {
    checkKeys(settings.install, ['roles', 'packs', 'includeSkills', 'excludeSkills'], `${origin}: install`);
    if (settings.install.roles !== undefined && typeof settings.install.roles !== 'boolean') {
      throw new Error(`${origin}: install.roles must be a boolean`);
    }
    if (settings.install.packs !== undefined) checkNameList(settings.install.packs, `${origin}: install.packs`, { allowAll: true });
    if (settings.install.includeSkills !== undefined) checkNameList(settings.install.includeSkills, `${origin}: install.includeSkills`);
    if (settings.install.excludeSkills !== undefined) checkNameList(settings.install.excludeSkills, `${origin}: install.excludeSkills`);
    const inc = new Set(settings.install.includeSkills ?? []);
    for (const skill of settings.install.excludeSkills ?? []) {
      if (inc.has(skill)) throw new Error(`${origin}: install.includeSkills and install.excludeSkills both name "${skill}"`);
    }
  }
  if (settings.delivery !== undefined) {
    checkKeys(settings.delivery, ['defaultMethod', 'newProjectMethod', 'activeProjectMethod'], `${origin}: delivery`);
    if (settings.delivery.defaultMethod !== undefined) {
      checkDeliveryMethod(settings.delivery.defaultMethod, DELIVERY_DEFAULT_METHODS, `${origin}: delivery.defaultMethod`);
    }
    if (settings.delivery.newProjectMethod !== undefined) {
      checkDeliveryMethod(settings.delivery.newProjectMethod, DELIVERY_FIXED_METHODS, `${origin}: delivery.newProjectMethod`);
    }
    if (settings.delivery.activeProjectMethod !== undefined) {
      checkDeliveryMethod(settings.delivery.activeProjectMethod, DELIVERY_FIXED_METHODS, `${origin}: delivery.activeProjectMethod`);
    }
  }
  return settings;
}

/** Reads the built-in tier table and checks that it maps every tier and effort for every adapter. */
export function loadDefaults(file, adapterIds) {
  const defaults = validateSettings(JSON.parse(fs.readFileSync(file, 'utf8')), adapterIds, 'tiers/defaults.json');
  for (const id of adapterIds) {
    const table = defaults.harnesses?.[id];
    for (const tier of TABLE_TIERS) {
      if (table?.models?.[tier] === undefined) throw new Error(`tiers/defaults.json: harnesses.${id}.models.${tier} is missing`);
    }
    for (const effort of EFFORTS) {
      if (table?.efforts?.[effort] === undefined) throw new Error(`tiers/defaults.json: harnesses.${id}.efforts.${effort} is missing`);
    }
  }
  return defaults;
}

/** Merges settings in precedence order: later layers win, key by key. */
export function mergeSettings(...layers) {
  const merged = { harnesses: {}, roles: {} };
  let hasInstall = false;
  let hasDelivery = false;
  const install = {};
  const delivery = {};
  for (const layer of layers) {
    for (const [id, table] of Object.entries(layer?.harnesses ?? {})) {
      const target = (merged.harnesses[id] ??= { models: {}, efforts: {} });
      Object.assign(target.models, table.models);
      Object.assign(target.efforts, table.efforts);
    }
    for (const [name, entry] of Object.entries(layer?.roles ?? {})) {
      merged.roles[name] = { ...merged.roles[name], ...entry };
    }
    if (layer?.install !== undefined) {
      hasInstall = true;
      Object.assign(install, layer.install);
    }
    if (layer?.delivery !== undefined) {
      hasDelivery = true;
      Object.assign(delivery, layer.delivery);
    }
  }
  if (hasInstall) merged.install = install;
  if (hasDelivery) merged.delivery = delivery;
  return merged;
}

/** Effective delivery preferences with defaults applied. */
export function resolveDeliverySettings(settings = {}) {
  return { ...DEFAULT_DELIVERY, ...(settings?.delivery ?? {}) };
}

/** The model to write for a tier in one harness, or null when the model is left to the harness. */
export function resolveModel(table, tier, harnessId) {
  const seen = [];
  let current = tier;
  for (;;) {
    if (current === 'harness-chosen') return null;
    if (seen.includes(current)) {
      throw new Error(`harnesses.${harnessId}.models: tier references form a loop (${[...seen, current].join(' -> ')})`);
    }
    seen.push(current);
    const value = table.models[current];
    if (value === undefined) throw new Error(`harnesses.${harnessId}.models.${current} is missing`);
    if (value === null) return null;
    if (!value.startsWith('@')) return value;
    current = value.slice(1);
  }
}

export function resolveEffort(table, effort, harnessId = 'unknown') {
  const seen = [];
  let current = effort;
  for (;;) {
    if (seen.includes(current)) {
      throw new Error(`harnesses.${harnessId}.efforts: effort references form a loop (${[...seen, current].join(' -> ')})`);
    }
    seen.push(current);
    const value = table.efforts[current];
    if (value === undefined) throw new Error(`harnesses.${harnessId}.efforts.${current} is missing`);
    if (value === null) return null;
    if (!value.startsWith('@')) return value;
    current = value.slice(1);
  }
}
