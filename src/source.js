// Unified source resolution: built-in packs (catalog.json) and opt-in custom-source skill inheritance (source.json).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UsageError } from './errors.js';
import { sourceManifest } from './files.js';
import { NAME_PATTERN } from './format.js';
import { inspect, isInside, lstatOrNull, realPath } from './ownership.js';

export const CATALOG_FILE = 'catalog.json';
export const SOURCE_MANIFEST_FILE = 'source.json';
export const SHA256_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

const INHERIT_MODES = ['none', 'selected', 'all'];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertAllowedKeys(object, allowed, where) {
  if (!isPlainObject(object)) throw new UsageError(`${where} must be an object`);
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      throw new UsageError(`${where}: unknown key "${key}" (allowed: ${allowed.join(', ')})`);
    }
  }
}

function readUniqueNameArray(value, where, { allowAll = false } = {}) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new UsageError(`${where} must be an array of names`);
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string' || (!NAME_PATTERN.test(item) && !(allowAll && item === 'all'))) {
      throw new UsageError(`${where}: "${String(item)}" is not a valid name${allowAll ? ' (or "all")' : ''}`);
    }
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/**
 * True when something is at `file`, false only when nothing is (ENOENT). Any other error stops the run: a skills source
 * that cannot be read must not look empty, or the plan would remove every installed skill as no longer existing.
 */
export function sourceHas(file) {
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

/** Deterministic SHA-256 digest from an already-computed sourceManifest() map. */
export function sourceDigestFromManifest(manifest) {
  const entries = Object.entries(manifest).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const hex = crypto.createHash('sha256').update(JSON.stringify(entries), 'utf8').digest('hex');
  return `sha256:${hex}`;
}

/** Deterministic SHA-256 digest of a skill folder's normalized sourceManifest(). */
export function sourceDigest(dir) {
  return sourceDigestFromManifest(sourceManifest(dir));
}

/** Reads and validates <packageRoot>/catalog.json. */
export function loadCatalog(packageRoot) {
  const catalogPath = path.join(packageRoot, CATALOG_FILE);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`${catalogPath}: could not read catalog (${error.message})`);
  }
  assertAllowedKeys(parsed, ['schemaVersion', 'packs', 'defaultPacks'], CATALOG_FILE);
  if (parsed.schemaVersion !== 1) {
    throw new Error(`${CATALOG_FILE}: unsupported schemaVersion "${String(parsed.schemaVersion)}" (expected 1)`);
  }
  if (!isPlainObject(parsed.packs) || Object.keys(parsed.packs).length === 0) {
    throw new Error(`${CATALOG_FILE}: packs must be a non-empty object`);
  }
  const bundledSkillsDir = path.join(packageRoot, 'skills');
  const bundledSkills = new Set(listSkills(bundledSkillsDir));
  const packs = {};
  for (const [id, entry] of Object.entries(parsed.packs)) {
    if (!NAME_PATTERN.test(id)) throw new Error(`${CATALOG_FILE}: invalid pack name "${id}"`);
    assertAllowedKeys(entry, ['title', 'description', 'roles', 'skills'], `${CATALOG_FILE}: packs.${id}`);
    if (typeof entry.title !== 'string' || !entry.title.trim()) {
      throw new Error(`${CATALOG_FILE}: packs.${id}.title must be a non-empty string`);
    }
    if (entry.description !== undefined && typeof entry.description !== 'string') {
      throw new Error(`${CATALOG_FILE}: packs.${id}.description must be a string`);
    }
    if (typeof entry.roles !== 'boolean') {
      throw new Error(`${CATALOG_FILE}: packs.${id}.roles must be a boolean`);
    }
    const skills = readUniqueNameArray(entry.skills, `${CATALOG_FILE}: packs.${id}.skills`);
    if (skills.length === 0 && !entry.roles) {
      throw new Error(`${CATALOG_FILE}: packs.${id} must provide roles or at least one skill`);
    }
    for (const skill of skills) {
      if (!bundledSkills.has(skill)) {
        throw new Error(`${CATALOG_FILE}: packs.${id}.skills references missing bundled skill "${skill}"`);
      }
    }
    packs[id] = { title: entry.title, description: entry.description ?? '', roles: entry.roles, skills };
  }
  const defaultPacks = readUniqueNameArray(parsed.defaultPacks, `${CATALOG_FILE}: defaultPacks`);
  if (defaultPacks.length === 0) throw new Error(`${CATALOG_FILE}: defaultPacks must be non-empty`);
  for (const id of defaultPacks) {
    if (!Object.hasOwn(packs, id)) {
      throw new Error(`${CATALOG_FILE}: defaultPacks references unknown pack "${id}"`);
    }
  }
  return { schemaVersion: 1, packs, defaultPacks };
}

/**
 * Parses and strictly validates <sourceRoot>/source.json. Returns null when absent (ENOENT).
 * Throws UsageError on unreadable files, invalid JSON, or schema violations.
 */
export function parseSourceManifest(sourceRoot, { bundledSkills, catalog }) {
  const manifestPath = path.join(sourceRoot, SOURCE_MANIFEST_FILE);
  const stat = inspect(manifestPath);
  if (stat === null) return null;
  if (!stat?.isFile()) {
    throw new UsageError(`${manifestPath}: must be a regular file`);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UsageError(`${manifestPath}: not valid JSON (${error.message})`);
  }
  const origin = manifestPath;
  assertAllowedKeys(parsed, ['schemaVersion', 'skills'], origin);
  if (parsed.schemaVersion !== 1) {
    throw new UsageError(`${origin}: schemaVersion must be 1 (got ${String(parsed.schemaVersion)})`);
  }
  if (parsed.skills === undefined) {
    throw new UsageError(`${origin}: skills section is required`);
  }
  assertAllowedKeys(parsed.skills, ['inherit', 'include', 'includePacks', 'exclude', 'overrides'], `${origin}: skills`);
  const { inherit } = parsed.skills;
  if (!INHERIT_MODES.includes(inherit)) {
    throw new UsageError(`${origin}: skills.inherit must be one of ${INHERIT_MODES.join(', ')}`);
  }

  const include = readUniqueNameArray(parsed.skills.include, `${origin}: skills.include`);
  const includePacks = readUniqueNameArray(parsed.skills.includePacks, `${origin}: skills.includePacks`);
  const exclude = readUniqueNameArray(parsed.skills.exclude, `${origin}: skills.exclude`);

  if (inherit !== 'selected' && include.length > 0) {
    throw new UsageError(`${origin}: skills.include is only allowed when skills.inherit is "selected"`);
  }
  if (inherit !== 'selected' && includePacks.length > 0) {
    throw new UsageError(`${origin}: skills.includePacks is only allowed when skills.inherit is "selected"`);
  }
  if (inherit !== 'all' && exclude.length > 0) {
    throw new UsageError(`${origin}: skills.exclude is only allowed when skills.inherit is "all"`);
  }

  const bundledSet = new Set(bundledSkills);
  for (const name of include) {
    if (!bundledSet.has(name)) {
      throw new UsageError(`${origin}: skills.include references unknown or removed bundled skill "${name}"`);
    }
  }
  for (const packId of includePacks) {
    if (!Object.hasOwn(catalog.packs, packId)) {
      throw new UsageError(`${origin}: skills.includePacks references unknown pack "${packId}" (known: ${Object.keys(catalog.packs).join(', ')})`);
    }
  }

  const unknownExcluded = exclude.filter((name) => !bundledSet.has(name));

  const overridesRaw = parsed.skills.overrides;
  const overrides = {};
  if (overridesRaw !== undefined) {
    if (!isPlainObject(overridesRaw)) throw new UsageError(`${origin}: skills.overrides must be an object`);
    const keys = Object.keys(overridesRaw);
    if (inherit === 'none' && keys.length > 0) {
      throw new UsageError(`${origin}: skills.overrides is not allowed when skills.inherit is "none"`);
    }
    for (const name of keys) {
      if (!NAME_PATTERN.test(name)) {
        throw new UsageError(`${origin}: skills.overrides: "${name}" is not a valid skill name`);
      }
      if (!bundledSet.has(name)) {
        throw new UsageError(`${origin}: skills.overrides references unknown or removed bundled skill "${name}"`);
      }
      const entry = overridesRaw[name];
      assertAllowedKeys(entry, ['reason', 'basedOn'], `${origin}: skills.overrides.${name}`);
      if (entry.reason !== undefined && (typeof entry.reason !== 'string' || !entry.reason.trim())) {
        throw new UsageError(`${origin}: skills.overrides.${name}.reason must be a non-empty string`);
      }
      if (entry.basedOn !== undefined && (typeof entry.basedOn !== 'string' || !SHA256_DIGEST_PATTERN.test(entry.basedOn))) {
        throw new UsageError(`${origin}: skills.overrides.${name}.basedOn must match sha256:<64 hex chars>`);
      }
      overrides[name] = { basedOn: entry.basedOn ?? null };
    }
  }

  if (inherit === 'selected') {
    const selectedBundled = new Set([
      ...include,
      ...includePacks.flatMap((packId) => catalog.packs[packId].skills),
    ]);
    for (const name of Object.keys(overrides)) {
      if (!selectedBundled.has(name)) {
        throw new UsageError(`${origin}: skills.overrides.${name} must also appear in skills.include or skills.includePacks when skills.inherit is "selected"`);
      }
    }
  } else if (inherit === 'all') {
    const excludeSet = new Set(exclude);
    for (const name of Object.keys(overrides)) {
      if (excludeSet.has(name)) {
        throw new UsageError(`${origin}: skill "${name}" cannot appear in both skills.overrides and skills.exclude`);
      }
    }
  }

  return {
    manifestPath,
    schemaVersion: 1,
    skills: { inherit, include, includePacks, exclude, overrides },
    unknownExcluded,
  };
}

function validateCliSkillLists(cliSelection) {
  const inc = readUniqueNameArray(cliSelection.includeSkills, '--include-skill');
  const exc = readUniqueNameArray(cliSelection.excludeSkills, '--exclude-skill');
  const incSet = new Set(inc);
  for (const name of exc) {
    if (incSet.has(name)) {
      throw new UsageError(`--include-skill and --exclude-skill both name "${name}"`);
    }
  }
  return { includeSkills: inc, excludeSkills: exc };
}

function expandPacks(requestedPacks, catalog, where) {
  const known = Object.keys(catalog.packs);
  if (requestedPacks.includes('all')) {
    if (requestedPacks.length > 1) throw new UsageError(`${where}: "all" cannot be combined with specific pack names`);
    return [...known];
  }
  const seen = new Set();
  const out = [];
  for (const id of requestedPacks) {
    if (!Object.hasOwn(catalog.packs, id)) {
      throw new UsageError(`${where}: unknown pack "${id}" (known: ${known.join(', ')}, all)`);
    }
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Resolves the effective roles flag, skill descriptors, allowed link roots, and inheritance metadata.
 * Never exposes `override.reason` or private skill file bodies in returned metadata.
 */
export function resolveSource({
  packageRoot,
  sourceRoot,
  hasCustomSource,
  installConfig = {},
  cliSelection = {},
  forUninstall = false,
  tolerateMalformedManifest = false,
}) {
  const bundledSkillsDir = path.join(packageRoot, 'skills');
  const sourceSkillsDir = path.join(sourceRoot, 'skills');
  const warnings = [];
  const uninstallMode = forUninstall || tolerateMalformedManifest;

  // Uninstall needs no skill digests, collision checks, or role loading. Always include bundledSkillsDir
  // when --source is passed so previously inherited bundled symlinks are still recognised and removed.
  if (uninstallMode) {
    let inheritance = null;
    if (hasCustomSource) {
      const manifestPath = path.join(sourceRoot, SOURCE_MANIFEST_FILE);
      if (inspect(manifestPath) !== null) {
        try {
          const catalog = loadCatalog(packageRoot);
          const bundledSkills = listSkills(bundledSkillsDir);
          const parsed = parseSourceManifest(sourceRoot, { bundledSkills, catalog });
          inheritance = parsed ? { mode: parsed.skills.inherit, manifestPath: parsed.manifestPath, unknownExcluded: parsed.unknownExcluded } : null;
        } catch (error) {
          warnings.push(`${error.message}; ignored during uninstall`);
          inheritance = { mode: 'unknown', manifestPath, unknownExcluded: [] };
        }
      }
    }
    return {
      skills: [],
      allowedSourceDirs: hasCustomSource ? [sourceSkillsDir, bundledSkillsDir] : [bundledSkillsDir],
      installRoles: false,
      selectedPacks: null,
      catalog: null,
      inheritance,
      availableBundledSkills: [],
      warnings,
    };
  }

  const catalog = loadCatalog(packageRoot);
  const { includeSkills: cliInclude, excludeSkills: cliExclude } = validateCliSkillLists(cliSelection);
  const cliPacks = cliSelection.packs !== undefined
    ? readUniqueNameArray(cliSelection.packs, '--packs', { allowAll: true })
    : undefined;
  const packageEphemeral = isEphemeralSource(packageRoot);
  const customEphemeral = isEphemeralSource(sourceRoot);

  // Built-in mode (no --source)
  if (!hasCustomSource) {
    const bundledSkills = listSkills(bundledSkillsDir);
    const bundledSet = new Set(bundledSkills);
    const selectedPacks = cliPacks !== undefined
      ? expandPacks(cliPacks, catalog, '--packs')
      : installConfig.packs !== undefined
        ? expandPacks(installConfig.packs, catalog, 'install.packs')
        : [...catalog.defaultPacks];

    const configInclude = installConfig.includeSkills ?? [];
    const configExclude = installConfig.excludeSkills ?? [];
    for (const [label, list] of [
      ['install.includeSkills', configInclude],
      ['install.excludeSkills', configExclude],
      ['--include-skill', cliInclude],
      ['--exclude-skill', cliExclude],
    ]) {
      for (const name of list) {
        if (!bundledSet.has(name)) {
          throw new UsageError(`${label}: unknown bundled skill "${name}" (known: ${bundledSkills.join(', ')})`);
        }
      }
    }

    const active = new Set(selectedPacks.flatMap((id) => catalog.packs[id].skills));
    for (const name of configInclude) active.add(name);
    for (const name of configExclude) active.delete(name);
    for (const name of cliInclude) active.add(name);
    for (const name of cliExclude) active.delete(name);

    const skills = [...active].sort().map((name) => {
      const dir = path.join(bundledSkillsDir, name);
      const manifest = sourceManifest(dir);
      return {
        name,
        source: dir,
        sourceDir: bundledSkillsDir,
        origin: 'bundled',
        ephemeral: packageEphemeral,
        manifest,
        sourceDigest: sourceDigestFromManifest(manifest),
        bundledDigest: null,
        basedOn: null,
        upstreamStatus: null,
      };
    });
    const installRoles = cliSelection.noRoles
      ? false
      : typeof installConfig.roles === 'boolean'
        ? installConfig.roles
        : selectedPacks.some((id) => catalog.packs[id].roles);

    return {
      skills,
      allowedSourceDirs: [bundledSkillsDir],
      installRoles,
      selectedPacks,
      catalog,
      inheritance: null,
      availableBundledSkills: [],
      warnings,
    };
  }

  // Custom --source mode: check for opt-in <source>/source.json
  const bundledSkills = listSkills(bundledSkillsDir);
  const manifest = parseSourceManifest(sourceRoot, { bundledSkills, catalog });

  // Replacement mode (no source.json or inherit: "none")
  if (!manifest || manifest.skills.inherit === 'none') {
    if (cliPacks !== undefined) {
      throw new UsageError('--packs applies to built-in packs; with --source use skills.includePacks in source.json or --exclude-skill');
    }
    if (cliInclude.length > 0) {
      throw new UsageError('--include-skill adds skills on top of built-in packs or inherited skills; in --source replacement mode all local skills are already included (use --exclude-skill to omit one)');
    }
    const localSkills = listSkills(sourceSkillsDir);
    const localSet = new Set(localSkills);
    for (const name of cliExclude) {
      if (!localSet.has(name)) {
        throw new UsageError(`--exclude-skill: skill "${name}" not found in ${sourceSkillsDir}`);
      }
    }
    const active = new Set(localSkills);
    for (const name of cliExclude) active.delete(name);
    const skills = [...active].sort().map((name) => {
      const dir = path.join(sourceSkillsDir, name);
      const skillManifest = sourceManifest(dir);
      return {
        name,
        source: dir,
        sourceDir: sourceSkillsDir,
        origin: 'private',
        ephemeral: customEphemeral,
        manifest: skillManifest,
        sourceDigest: sourceDigestFromManifest(skillManifest),
        bundledDigest: null,
        basedOn: null,
        upstreamStatus: null,
      };
    });
    const installRoles = cliSelection.noRoles
      ? false
      : typeof installConfig.roles === 'boolean'
        ? installConfig.roles
        : true;

    return {
      skills,
      // Include bundledSkillsDir so rolling back from inherited mode cleans up orphaned bundled symlinks.
      allowedSourceDirs: [sourceSkillsDir, bundledSkillsDir],
      installRoles,
      selectedPacks: null,
      catalog,
      inheritance: null,
      availableBundledSkills: [],
      warnings,
    };
  }

  // Opt-in inheritance mode ("selected" or "all")
  if (cliPacks !== undefined) {
    throw new UsageError('--packs applies to built-in packs; use skills.includePacks in source.json instead');
  }
  const localSkills = listSkills(sourceSkillsDir);
  const bundledSet = new Set(bundledSkills);
  const localSet = new Set(localSkills);
  const { inherit, include, includePacks, exclude, overrides } = manifest.skills;

  // Collision guard: any local folder sharing a bundled skill name must be declared in skills.overrides.
  for (const name of localSkills) {
    if (bundledSet.has(name) && !Object.hasOwn(overrides, name)) {
      throw new UsageError(
        `${path.join(sourceSkillsDir, name)}: skill "${name}" collides with a bundled skill; `
        + `add "${name}" to skills.overrides in ${manifest.manifestPath} or remove the duplicate folder from ${sourceSkillsDir}`,
      );
    }
  }
  // Every declared override must exist on disk in <source>/skills/<name>.
  for (const name of Object.keys(overrides)) {
    if (!localSet.has(name)) {
      throw new UsageError(`${manifest.manifestPath}: skills.overrides.${name} requires ${path.join(sourceSkillsDir, name)} to exist`);
    }
  }

  const inheritedSet = inherit === 'selected'
    ? new Set([...include, ...includePacks.flatMap((id) => catalog.packs[id].skills)])
    : new Set(bundledSkills.filter((name) => !exclude.includes(name)));

  const resolvedMap = new Map();
  for (const name of inheritedSet) {
    const bundledDir = path.join(bundledSkillsDir, name);
    const bundledManifest = sourceManifest(bundledDir);
    if (Object.hasOwn(overrides, name)) {
      const localDir = path.join(sourceSkillsDir, name);
      const localManifest = sourceManifest(localDir);
      const localDigest = sourceDigestFromManifest(localManifest);
      const upstreamDigest = sourceDigestFromManifest(bundledManifest);
      const basedOn = overrides[name].basedOn;
      const upstreamStatus = !basedOn ? 'untracked' : basedOn === upstreamDigest ? 'in-sync' : 'upstream-changed';
      resolvedMap.set(name, {
        name,
        source: localDir,
        sourceDir: sourceSkillsDir,
        origin: 'override',
        ephemeral: customEphemeral,
        manifest: localManifest,
        sourceDigest: localDigest,
        bundledDigest: upstreamDigest,
        basedOn,
        upstreamStatus,
      });
    } else {
      resolvedMap.set(name, {
        name,
        source: bundledDir,
        sourceDir: bundledSkillsDir,
        origin: 'bundled',
        ephemeral: packageEphemeral,
        manifest: bundledManifest,
        sourceDigest: sourceDigestFromManifest(bundledManifest),
        bundledDigest: null,
        basedOn: null,
        upstreamStatus: null,
      });
    }
  }
  for (const name of localSkills) {
    if (bundledSet.has(name)) continue;
    const localDir = path.join(sourceSkillsDir, name);
    const localManifest = sourceManifest(localDir);
    resolvedMap.set(name, {
      name,
      source: localDir,
      sourceDir: sourceSkillsDir,
      origin: 'private',
      ephemeral: customEphemeral,
      manifest: localManifest,
      sourceDigest: sourceDigestFromManifest(localManifest),
      bundledDigest: null,
      basedOn: null,
      upstreamStatus: null,
    });
  }

  // CLI --include-skill / --exclude-skill refine the resolved set (validating names exist).
  for (const [label, list] of [['--include-skill', cliInclude], ['--exclude-skill', cliExclude]]) {
    for (const name of list) {
      if (!resolvedMap.has(name) && !bundledSet.has(name) && !localSet.has(name)) {
        throw new UsageError(`${label}: unknown skill "${name}"`);
      }
    }
  }
  for (const name of cliInclude) {
    if (!resolvedMap.has(name) && bundledSet.has(name)) {
      const bundledDir = path.join(bundledSkillsDir, name);
      const bundledManifest = sourceManifest(bundledDir);
      resolvedMap.set(name, {
        name,
        source: bundledDir,
        sourceDir: bundledSkillsDir,
        origin: 'bundled',
        ephemeral: packageEphemeral,
        manifest: bundledManifest,
        sourceDigest: sourceDigestFromManifest(bundledManifest),
        bundledDigest: null,
        basedOn: null,
        upstreamStatus: null,
      });
    }
  }
  for (const name of cliExclude) resolvedMap.delete(name);

  for (const name of manifest.unknownExcluded) {
    warnings.push(`${manifest.manifestPath}: skills.exclude references unknown or removed bundled skill "${name}"`);
  }

  const skills = [...resolvedMap.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const availableBundledSkills = inherit === 'selected'
    ? bundledSkills.filter((name) => !resolvedMap.has(name))
    : [];
  const installRoles = cliSelection.noRoles
    ? false
    : typeof installConfig.roles === 'boolean'
      ? installConfig.roles
      : true;

  return {
    skills,
    allowedSourceDirs: [sourceSkillsDir, bundledSkillsDir],
    installRoles,
    selectedPacks: inherit === 'selected' && includePacks.length > 0 ? includePacks : null,
    catalog,
    inheritance: {
      mode: inherit,
      manifestPath: manifest.manifestPath,
      unknownExcluded: manifest.unknownExcluded,
    },
    availableBundledSkills,
    warnings,
  };
}
