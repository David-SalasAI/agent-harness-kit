// Role sources: roles/<name>.md, a restricted front matter block followed by the role's instructions.
//
// The front matter is deliberately not YAML. Each line is `key: value`; the value is the rest of the line, taken
// literally (no quoting, lists, comments or continuation lines). Unknown and duplicate keys are errors.
import fs from 'node:fs';
import path from 'node:path';
import { NAME_PATTERN, assertSingleLine, toLf } from './format.js';
import { EFFORTS, TIERS } from './tiers.js';

const CORE_KEYS = ['name', 'description', 'tier', 'effort'];

export function parseRole(text, fileName, adapters) {
  const fail = (message) => { throw new Error(`${fileName}: ${message}`); };
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(toLf(text));
  if (!match) fail('no front matter (the file must start with a --- line and close it with another)');

  const allowed = new Map(CORE_KEYS.map((key) => [key, null]));
  for (const adapter of adapters) for (const key of adapter.roleKeys) allowed.set(`${adapter.id}-${key}`, [adapter.id, key]);

  const meta = {};
  const harness = {};
  match[1].split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    const pair = /^([a-z][a-z0-9-]*):[ \t]*(.*)$/.exec(line);
    if (!pair) fail(`front matter line ${index + 2} is not "key: value"`);
    const [, key, raw] = pair;
    const value = raw.trim();
    if (!allowed.has(key)) fail(`unknown front matter key "${key}" (allowed: ${[...allowed.keys()].join(', ')})`);
    if (key in meta) fail(`duplicate front matter key "${key}"`);
    try { assertSingleLine(value, `"${key}"`); } catch (error) { fail(error.message); }
    meta[key] = value;
    const target = allowed.get(key);
    if (target) (harness[target[0]] ??= {})[target[1]] = value;
  });

  for (const key of CORE_KEYS) if (!meta[key]) fail(`missing "${key}"`);
  const base = fileName.replace(/\.md$/, '');
  if (!NAME_PATTERN.test(meta.name) || meta.name !== base) {
    fail(`name "${meta.name}" must equal the file name "${base}" (lower case, digits, hyphens)`);
  }
  if (!TIERS.includes(meta.tier)) fail(`tier "${meta.tier}" is not one of ${TIERS.join(', ')}`);
  if (!EFFORTS.includes(meta.effort)) fail(`effort "${meta.effort}" is not one of ${EFFORTS.join(', ')}`);
  const body = match[2].trim();
  if (!body) fail('empty role instructions');

  return { name: meta.name, description: meta.description, tier: meta.tier, effort: meta.effort, harness, body };
}

/** Parses every role before anything is planned, so a malformed source stops the run cleanly. */
export function loadRoles(rolesDir, adapters) {
  if (!fs.existsSync(rolesDir)) throw new Error(`role source folder not found: ${rolesDir}`);
  return fs.readdirSync(rolesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort()
    .map((name) => parseRole(fs.readFileSync(path.join(rolesDir, name), 'utf8'), name, adapters));
}
