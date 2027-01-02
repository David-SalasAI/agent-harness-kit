// Read-only diagnostics for global instruction pointers, context/token budgets, Antigravity's customization ceiling,
// skill link/copy health, and repository AGENTS.md/CLAUDE.md reference loops.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adapters as allAdapters } from './adapters/index.js';
import { UsageError } from './errors.js';
import { auditCrossLabReviewer, pairedReviewerAuditRows, unpairedNotice } from './cross-lab.js';
import { auditHooks } from './hooks.js';
import { instructionState, resolveInstructionsSource } from './instructions.js';
import { auditClaudeAutoMemory, auditMcpMemorySplitBrain, auditMemoryStore } from './memory.js';
import { inspect, realPath, samePath, skillState } from './ownership.js';
import { givenLocation, parseSetFlags, readConfig, resolvePaths } from './paths.js';
import { loadRoles } from './roles.js';
import { resolveSource } from './source.js';
import { loadDefaults, mergeSettings, resolveDeliverySettings } from './tiers.js';

const DEFAULT_PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const GLOBAL_LINE_WARN = 100;
export const REPO_LINE_WARN = 150;
export const ANTIGRAVITY_WARN_TOKENS = 12000;
export const ANTIGRAVITY_ERROR_TOKENS = 18000;

function estimateTokens(bytes) {
  return Math.ceil(bytes / 4);
}

function measureTextFile(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const bytes = Buffer.byteLength(raw, 'utf8');
  const lines = raw.length === 0 ? 0 : raw.replace(/\r\n?/g, '\n').split('\n').length;
  return { lines, bytes, estimatedTokens: estimateTokens(bytes), raw };
}

function isRegularTarget(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

function isDir(dir) {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}

function extractPolicyVersion(text) {
  const m = /(?:Policy version:\s*\*\*|Policy\s+|Version:\s*\*\*)(\d{4}-\d{2}-\d{2}\.\d+)/.exec(text);
  return m ? m[1] : null;
}

function dirFileBytes(dir) {
  let total = 0;
  if (!isDir(dir)) return 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirFileBytes(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

function antigravityBudget(pluginDir, resolvedSkills, sourceRoot) {
  if (isDir(pluginDir)) {
    let agentBytes = 0;
    let skillBytes = 0;
    let skillFrontmatterBytes = 0;
    const manifestPath = path.join(pluginDir, 'plugin.json');
    if (isRegularTarget(manifestPath)) agentBytes += fs.statSync(manifestPath).size;
    const agentsDir = path.join(pluginDir, 'agents');
    if (isDir(agentsDir)) agentBytes += dirFileBytes(agentsDir);
    const skillsDir = path.join(pluginDir, 'skills');
    if (isDir(skillsDir)) {
      for (const name of fs.readdirSync(skillsDir)) {
        const skillMd = path.join(skillsDir, name, 'SKILL.md');
        if (!isRegularTarget(skillMd)) continue;
        const text = fs.readFileSync(skillMd, 'utf8');
        skillBytes += Buffer.byteLength(text, 'utf8');
        const fm = /^---\r?\n[\s\S]*?\r?\n---/.exec(text);
        skillFrontmatterBytes += Buffer.byteLength(fm ? fm[0] : text.slice(0, 300), 'utf8');
      }
    }
    const startupBytes = agentBytes + skillFrontmatterBytes;
    const totalBytes = agentBytes + skillBytes;
    return {
      source: 'installed-plugin',
      path: pluginDir,
      startupTokens: estimateTokens(startupBytes),
      totalPluginTokens: estimateTokens(totalBytes),
    };
  }
  const sourceSkillsDir = path.join(sourceRoot, 'skills');
  let skillFrontmatterBytes = 0;
  let totalSkillBytes = 0;
  for (const skill of resolvedSkills) {
    const text = fs.readFileSync(path.join(skill.source, 'SKILL.md'), 'utf8');
    totalSkillBytes += Buffer.byteLength(text, 'utf8');
    const fm = /^---\r?\n[\s\S]*?\r?\n---/.exec(text);
    skillFrontmatterBytes += Buffer.byteLength(fm ? fm[0] : text.slice(0, 300), 'utf8');
  }
  return {
    source: 'source-estimate',
    path: sourceSkillsDir,
    startupTokens: estimateTokens(skillFrontmatterBytes),
    totalPluginTokens: estimateTokens(totalSkillBytes),
  };
}

function inspectRepoFile(file) {
  const lstat = inspect(file);
  if (lstat === null) return { present: false, brokenLink: false, nonFile: false, data: null };
  if (lstat === undefined) return { present: true, brokenLink: false, nonFile: true, data: null };
  if (lstat.isSymbolicLink() && !fs.existsSync(file)) return { present: true, brokenLink: true, nonFile: false, data: null };
  if (!isRegularTarget(file)) return { present: true, brokenLink: false, nonFile: true, data: null };
  return { present: true, brokenLink: false, nonFile: false, data: measureTextFile(file) };
}

export function inspectRepoInstructions(repoDir, globalPolicyVersion = null) {
  const claudeFile = inspectRepoFile(path.join(repoDir, 'CLAUDE.md'));
  const agentsFile = inspectRepoFile(path.join(repoDir, 'AGENTS.md'));
  if (!claudeFile.present && !agentsFile.present) return null;

  const brokenFiles = [];
  if (claudeFile.brokenLink) brokenFiles.push('CLAUDE.md');
  if (agentsFile.brokenLink) brokenFiles.push('AGENTS.md');
  const nonFiles = [];
  if (claudeFile.nonFile) nonFiles.push('CLAUDE.md');
  if (agentsFile.nonFile) nonFiles.push('AGENTS.md');

  let loopStatus;
  if (claudeFile.data && agentsFile.data) {
    const cImport = /^@AGENTS\.md\b/m.test(claudeFile.data.raw);
    const cLink = /\]\(AGENTS\.md/.test(claudeFile.data.raw);
    const aPoints = /^@CLAUDE\.md\b/m.test(agentsFile.data.raw) || /\]\(CLAUDE\.md/.test(agentsFile.data.raw);
    if ((cImport || cLink) && aPoints) loopStatus = 'LOOP';
    else if (cImport) loopStatus = 'OK';
    else if (aPoints) loopStatus = 'OK-OWNER';
    else if (cLink) loopStatus = 'LINK-ONLY';
    else loopStatus = 'NO-POINTER';
  } else if (brokenFiles.length > 0) {
    loopStatus = 'BROKEN-LINK';
  } else if (nonFiles.length > 0) {
    loopStatus = 'NON-FILE';
  } else {
    loopStatus = 'SINGLE';
  }

  let staleWorkflowCopy = null;
  const workflowCopy = path.join(repoDir, '.workflow', 'ENGINEERING-WORKFLOW.md');
  if (isRegularTarget(workflowCopy) && globalPolicyVersion) {
    const copyVersion = extractPolicyVersion(fs.readFileSync(workflowCopy, 'utf8'));
    if (copyVersion && copyVersion !== globalPolicyVersion) {
      staleWorkflowCopy = { path: workflowCopy, found: copyVersion, expected: globalPolicyVersion };
    }
  }

  return {
    name: path.basename(repoDir),
    path: repoDir,
    loopStatus,
    brokenFiles,
    nonFiles,
    agentsLines: agentsFile.data?.lines ?? null,
    agentsTokens: agentsFile.data?.estimatedTokens ?? null,
    claudeLines: claudeFile.data?.lines ?? null,
    claudeTokens: claudeFile.data?.estimatedTokens ?? null,
    staleWorkflowCopy,
  };
}

export function runDoctor({ options = {}, env = {}, cwd = process.cwd(), platform = process.platform, osHome = os.homedir(), packageRoot = DEFAULT_PACKAGE_ROOT }) {
  const ids = allAdapters.map((a) => a.id);
  const wanted = (options.harness ?? []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
  for (const id of wanted) if (!ids.includes(id)) throw new UsageError(`--harness: unknown harness "${id}" (known: ${ids.join(', ')})`);
  const paths = resolvePaths({ options, env, platform, osHome, cwd, adapters: allAdapters });
  const source = givenLocation(options.source, '--source');
  const hasCustomSource = source !== undefined;
  const sourceRoot = hasCustomSource ? path.resolve(cwd, source) : packageRoot;
  const warnings = [];
  const errors = [];

  let config = null;
  try {
    config = readConfig(paths.configPath, paths.configRequired, ids);
  } catch (error) {
    warnings.push(`${error.message}; ignored during doctor audit`);
  }
  const listFlag = (vals) => (vals && vals.length ? vals.flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean) : undefined);
  const cliSelection = {
    packs: listFlag(options.packs),
    noRoles: options['no-roles'] === true,
    includeSkills: listFlag(options['include-skill']),
    excludeSkills: listFlag(options['exclude-skill']),
  };
  const mergedSettings = mergeSettings(loadDefaults(path.join(packageRoot, 'tiers', 'defaults.json'), ids), config,
    parseSetFlags(options.set ?? [], ids));
  const resolved = resolveSource({
    packageRoot,
    sourceRoot,
    hasCustomSource,
    installConfig: mergedSettings.install ?? {},
    cliSelection,
  });
  warnings.push(...resolved.warnings);
  const delivery = resolveDeliverySettings(mergedSettings);
  let reviewerRole;
  if (resolved.installRoles) {
    try {
      reviewerRole = loadRoles(path.join(sourceRoot, 'roles'), allAdapters).find((role) => role.name === 'reviewer');
    } catch {
      reviewerRole = undefined;
    }
  }
  const crossLabReviewer = resolved.installRoles && reviewerRole
    ? auditCrossLabReviewer({ settings: mergedSettings, role: reviewerRole, allAdapters, env, platform })
    : null;
  if (crossLabReviewer) warnings.push(...crossLabReviewer.warnings);

  const instructionsArg = givenLocation(options.instructions, '--instructions');
  let instructionsInfo;
  try {
    instructionsInfo = resolveInstructionsSource(sourceRoot, instructionsArg, cwd, { requiredForMissing: false });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const instructionsPath = instructionsInfo?.path ?? null;

  const installed = (adapter) => {
    const home = paths.homes[adapter.id];
    if (!isDir(home)) return false;
    if (!adapter.installMarkers || paths.namedHomes.has(adapter.id)) return true;
    return adapter.installMarkers.some((d) => isDir(path.join(home, d)));
  };
  const selectedAdapters = (wanted.length ? allAdapters.filter((a) => wanted.includes(a.id)) : allAdapters)
    .filter((a) => wanted.includes(a.id) || installed(a));

  let globalInstructions = null;
  let globalPolicyVersion = null;
  if (instructionsPath && isRegularTarget(instructionsPath)) {
    const m = measureTextFile(instructionsPath);
    globalPolicyVersion = extractPolicyVersion(m.raw);
    globalInstructions = { path: instructionsPath, lines: m.lines, bytes: m.bytes, estimatedTokens: m.estimatedTokens, policyVersion: globalPolicyVersion };
    if (m.lines > GLOBAL_LINE_WARN) {
      warnings.push(`Global instructions file is ${m.lines} lines (> ${GLOBAL_LINE_WARN}); consider moving procedural details into skills.`);
    }
  } else if (instructionsPath) {
    errors.push(`Global instructions file not found: ${instructionsPath}`);
  }

  const pointers = [];
  for (const adapter of selectedAdapters) {
    if (!adapter.globalInstructions) continue;
    const target = path.join(paths.homes[adapter.id], adapter.globalInstructions.file);
    const st = instructionState(target, instructionsPath, adapter.globalInstructions.mode);
    let status = st.state;
    if (st.broken) {
      status = 'broken-link';
    } else if (st.state === 'our-import') {
      const importedPath = path.resolve(path.dirname(target), st.imported);
      if (!isRegularTarget(importedPath)) status = 'broken-import';
      else if (instructionsPath && !samePath(importedPath, instructionsPath)) status = 'wrong-target';
    }
    pointers.push({ harness: adapter.id, title: adapter.title, path: target, mode: adapter.globalInstructions.mode, status, resolved: st.resolved ?? st.imported ?? null });
    if (status === 'broken-link' || status === 'broken-import') errors.push(`${adapter.title} global instructions pointer is broken: ${target}`);
    else if (instructionsPath && status === 'absent') warnings.push(`${adapter.title} has no global instructions pointer at ${target}`);
    else if (instructionsPath && status === 'regular-file') warnings.push(`${adapter.title} uses a regular file copy instead of a pointer: ${target}`);
    else if (instructionsPath && (status === 'other-link' || status === 'wrong-target')) warnings.push(`${adapter.title} points to a different instructions file (${st.resolved ?? st.imported}): ${target}`);

    const { maxChars } = adapter.globalInstructions;
    const read = [target, instructionsPath].find((file) => file && isRegularTarget(file));
    if (maxChars && read) {
      const chars = [...measureTextFile(read).raw.replaceAll('\r\n', '\n')].length;
      if (chars > maxChars) warnings.push(`${adapter.title} reads only the first ${maxChars} characters of its instructions file; this one has ${chars}: ${read}`);
    }
  }

  // Hooks registered in a harness's own settings file (Freehand)
  const hooks = [];
  for (const adapter of selectedAdapters) {
    if (!adapter.hooks) continue;
    const audit = auditHooks(adapter, paths.homes[adapter.id], sourceRoot);
    hooks.push(audit.report);
    warnings.push(...audit.warnings);
    errors.push(...audit.errors);
  }

  // Skills health across installed skill folders
  const skillsHealth = [];
  const sourceSkills = resolved.skills;
  const allowedSourceDirs = resolved.allowedSourceDirs;
  const checkedDirs = [];
  for (const adapter of selectedAdapters) {
    const loc = adapter.locations({ scope: 'user', home: paths.homes[adapter.id], project: paths.project, agentsSkillsDir: paths.agentsSkillsDir, userHome: paths.home });
    const dir = realPath(loc.skillsDir);
    if (checkedDirs.some((seen) => samePath(seen, dir))) continue;
    const stat = inspect(dir);
    if (stat === null) continue;
    checkedDirs.push(dir);
    if (!isDir(dir)) {
      errors.push(`${dir} is not a directory.`);
      continue;
    }
    let modified = 0;
    let broken = 0;
    const items = fs.readdirSync(dir);
    for (const entry of items) {
      const target = path.join(dir, entry);
      const itemStat = fs.lstatSync(target);
      if (itemStat.isSymbolicLink() && !fs.existsSync(target)) broken += 1;
      else if (allowedSourceDirs.some((d) => fs.existsSync(d)) && skillState(target, allowedSourceDirs) === 'our-modified-copy') modified += 1;
    }
    skillsHealth.push({ dir, count: items.length, modified, broken });
    if (broken > 0) errors.push(`${dir} has ${broken} broken skill link(s).`);
    if (modified > 0) warnings.push(`${dir} has ${modified} locally modified skill copy/copies.`);
  }

  // Provenance & upstream override drift (metadata only; never private file contents or override.reason)
  const skillProvenance = sourceSkills.map((s) => ({
    name: s.name,
    origin: s.origin,
    sourceDigest: s.sourceDigest,
    upstreamStatus: s.upstreamStatus,
    basedOn: s.basedOn,
    bundledDigest: s.bundledDigest,
  }));
  for (const s of skillProvenance) {
    if (s.upstreamStatus === 'upstream-changed') {
      warnings.push(
        `Skill override "${s.name}" is behind upstream bundled skill (basedOn ${s.basedOn.slice(0, 19)}... != bundled ${s.bundledDigest.slice(0, 19)}...; current bundled digest: ${s.bundledDigest}).`,
      );
    }
  }

  // Antigravity customization budget
  let antigravity = null;
  const agy = selectedAdapters.find((a) => a.id === 'antigravity');
  if (agy) {
    const loc = agy.locations({ scope: 'user', home: paths.homes.antigravity, project: paths.project, agentsSkillsDir: paths.agentsSkillsDir, userHome: paths.home });
    antigravity = antigravityBudget(loc.pluginDir, sourceSkills, sourceRoot);
    if (antigravity.startupTokens > ANTIGRAVITY_ERROR_TOKENS) {
      errors.push(`Antigravity startup customization estimate (${antigravity.startupTokens} tokens) is near/above the 20,000-token ceiling.`);
    } else if (antigravity.startupTokens > ANTIGRAVITY_WARN_TOKENS) {
      warnings.push(`Antigravity startup customization estimate is ${antigravity.startupTokens} tokens (watch the 20,000-token ceiling).`);
    }
  }

  // Repository checks (instructions + Markdown memory stores)
  const rawRoots = (options['repo-roots'] ?? []).map((v) => givenLocation(v, '--repo-roots'));
  const repoRoots = rawRoots.flatMap((v) => v.split(',')).map((v) => givenLocation(v, '--repo-roots').trim()).map((v) => path.resolve(cwd, v));
  const repos = [];
  const repoDirs = [];
  const repoMemories = [];
  for (const root of repoRoots) {
    if (!isDir(root)) {
      warnings.push(`Repo root not found: ${root}`);
      continue;
    }
    let rootEntries = [];
    try {
      rootEntries = fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      warnings.push(`Cannot read repo root: ${root}`);
      continue;
    }
    for (const entry of rootEntries) {
      if (!entry.isDirectory()) continue;
      const repoDir = path.join(root, entry.name);
      repoDirs.push(repoDir);
      for (const rel of [
        { sub: path.join('.agents', 'memory', 'MEMORY.md'), checkGitIgnore: false },
        { sub: path.join('.local', 'memory', 'MEMORY.md'), checkGitIgnore: true },
      ]) {
        const memFile = path.join(repoDir, rel.sub);
        const audit = auditMemoryStore(memFile, {
          label: `${entry.name}/${rel.sub.replaceAll('\\', '/')}`,
          checkGitIgnore: rel.checkGitIgnore,
          repoDir,
        });
        if (audit.status === 'absent') continue;
        repoMemories.push(audit);
        warnings.push(...audit.warnings);
        errors.push(...audit.errors);
      }
      const result = inspectRepoInstructions(repoDir, globalPolicyVersion);
      if (!result) continue;
      repos.push(result);
      if (result.loopStatus === 'LOOP') errors.push(`Reference loop in ${repoDir}: CLAUDE.md and AGENTS.md point at each other.`);
      else if (result.loopStatus === 'BROKEN-LINK') errors.push(`Broken instruction symlink(s) (${result.brokenFiles.join(', ')}) in ${repoDir}.`);
      else if (result.loopStatus === 'NON-FILE') warnings.push(`${result.name}: non-file instruction path (${result.nonFiles.join(', ')}) in ${repoDir}.`);
      else if (result.loopStatus === 'LINK-ONLY' || result.loopStatus === 'NO-POINTER') {
        warnings.push(`${result.name}: ${result.loopStatus} between CLAUDE.md and AGENTS.md (${repoDir}).`);
      }
      if ((result.agentsLines ?? 0) > REPO_LINE_WARN) {
        warnings.push(`${result.name}: AGENTS.md is ${result.agentsLines} lines (> ${REPO_LINE_WARN}); consider splitting path-scoped rules or skills.`);
      }
      if ((result.claudeLines ?? 0) > REPO_LINE_WARN) {
        warnings.push(`${result.name}: CLAUDE.md is ${result.claudeLines} lines (> ${REPO_LINE_WARN}); consider slimming or scoping.`);
      }
      if (result.staleWorkflowCopy) {
        warnings.push(`${result.name}: stale local .workflow/ENGINEERING-WORKFLOW.md (${result.staleWorkflowCopy.found} vs global ${result.staleWorkflowCopy.expected}).`);
      }
    }
  }

  // Personal memory audit (--memory or auto-detected <source>/memory/MEMORY.md)
  const memoryArg = givenLocation(options.memory, '--memory');
  let personalMemory = null;
  if (memoryArg !== undefined) {
    const resolvedMemory = path.resolve(cwd, memoryArg);
    const stat = inspect(resolvedMemory);
    if (stat === null) {
      errors.push(`Personal memory file not found: ${resolvedMemory}`);
      personalMemory = { label: 'personal', path: resolvedMemory, status: 'absent', lines: null, estimatedTokens: null, topicCount: 0, brokenLinks: [], invalidTopics: [], gitIgnored: null, warnings: [], errors: [`Personal memory file not found: ${resolvedMemory}`] };
    } else if (isDir(resolvedMemory)) {
      throw new UsageError(`--memory must be a file, not a directory: ${resolvedMemory}`);
    } else {
      personalMemory = auditMemoryStore(resolvedMemory, { label: 'personal' });
      if (personalMemory.status === 'unreadable') {
        errors.push(`Personal memory file is unreadable: ${resolvedMemory}`);
      } else {
        warnings.push(...personalMemory.warnings);
      }
      errors.push(...personalMemory.errors);
    }
  } else {
    const autoMemory = path.join(sourceRoot, 'memory', 'MEMORY.md');
    const audit = auditMemoryStore(autoMemory, { label: 'personal' });
    if (audit.status !== 'absent') {
      personalMemory = audit;
      warnings.push(...audit.warnings);
      errors.push(...audit.errors);
    }
  }

  // Claude auto-memory hygiene & silent-when-unused MCP MEMORY_FILE_PATH split-brain checks
  const claudeSelected = selectedAdapters.some((a) => a.id === 'claude');
  const claudeAutoMemory = claudeSelected
    ? auditClaudeAutoMemory(paths.homes.claude, { repoDirs, repoRoots, platform })
    : null;
  if (claudeAutoMemory) warnings.push(...claudeAutoMemory.warnings);

  const mcpSplitBrain = auditMcpMemorySplitBrain({ home: paths.home, homes: paths.homes, platform });
  warnings.push(...mcpSplitBrain.warnings);

  return {
    ok: errors.length === 0,
    sourceRoot,
    globalInstructions,
    sourceSkillsCount: sourceSkills.length,
    delivery,
    crossLabReviewer,
    reviewNotice: reviewerRole && crossLabReviewer?.mode !== 'paired' ? unpairedNotice : undefined,
    inheritance: resolved.inheritance ? { mode: resolved.inheritance.mode, manifestPath: resolved.inheritance.manifestPath } : null,
    skillProvenance,
    availableBundledSkills: resolved.availableBundledSkills,
    pointers,
    hooks,
    skillsHealth,
    antigravity,
    repos,
    memory: {
      personal: personalMemory,
      repos: repoMemories,
      claudeAutoMemory,
      mcpSplitBrain,
    },
    warnings,
    errors,
  };
}

export function renderDoctor(report) {
  const lines = ['agent-harness-kit doctor', `  source  ${report.sourceRoot} (${report.sourceSkillsCount} skills${report.inheritance ? `, inherits: ${report.inheritance.mode}` : ''})`];
  if (report.globalInstructions) {
    const g = report.globalInstructions;
    lines.push(`  global  ${g.path} (${g.lines} lines, ~${g.estimatedTokens} tokens${g.policyVersion ? `, policy ${g.policyVersion}` : ''})`);
  }
  if (report.reviewNotice) lines.push('  review  ' + report.reviewNotice);
  if (report.crossLabReviewer?.mode === 'paired') {
    lines.push('', 'Paired adversarial review', ...pairedReviewerAuditRows(report.crossLabReviewer));
  } else if (report.crossLabReviewer) {
    const r = report.crossLabReviewer;
    lines.push('', 'Cross-lab reviewer');
    lines.push(`  target  ${r.targetTitle} (${r.targetId}) — model ${r.model ?? 'harness default'}, effort ${r.effort ?? 'not set'}`);
    lines.push(`  cli     ${r.binaryPath ?? `NOT FOUND on PATH (${r.binary})`}`);
    lines.push(`  safety  read-only: ${r.readOnly} (${r.readOnlyNote})`);
    lines.push(`  billing ${r.billingMode} (${r.billingSummary})`);
  }
  if (report.pointers.length) {
    lines.push('', 'Global instruction pointers');
    for (const p of report.pointers) lines.push(`  ${p.status.padEnd(14)} ${p.title}: ${p.path}`);
  }
  if (report.hooks.some((h) => h.registered.length)) {
    lines.push('', 'Registered hooks');
    for (const h of report.hooks) for (const r of h.registered) lines.push(`  ${r.status.padEnd(14)} ${h.title} ${r.event}: ${r.path}`);
  }
  if (report.antigravity) {
    const a = report.antigravity;
    lines.push('', `Antigravity customization budget (${a.source})`, `  ~${a.startupTokens} startup tokens (agents + skill frontmatter), ~${a.totalPluginTokens} total tokens / 20,000 cap`);
  }
  if (report.skillsHealth.length) {
    lines.push('', 'Installed skills');
    for (const s of report.skillsHealth) lines.push(`  ${s.dir}: ${s.count} item(s), ${s.modified} modified, ${s.broken} broken`);
  }
  if (report.inheritance && report.skillProvenance?.length) {
    lines.push('', 'Skill provenance');
    for (const s of report.skillProvenance) {
      const digest = s.sourceDigest ? s.sourceDigest.slice(0, 19) : 'unknown';
      const status = s.upstreamStatus ? ` [${s.upstreamStatus}]` : '';
      lines.push(`  ${s.origin.padEnd(9)} ${s.name} (${digest})${status}`);
    }
    if (report.availableBundledSkills?.length) {
      lines.push(`  Available bundled skills not included: ${report.availableBundledSkills.join(', ')}`);
    }
  }
  if (report.repos.length) {
    lines.push('', 'Repositories');
    for (const r of report.repos) {
      const sizes = [r.agentsLines !== null ? `AGENTS:${r.agentsLines}L` : null, r.claudeLines !== null ? `CLAUDE:${r.claudeLines}L` : null].filter(Boolean).join(', ');
      lines.push(`  ${r.loopStatus.padEnd(11)} ${r.name} (${sizes})${r.staleWorkflowCopy ? ' [stale .workflow copy]' : ''}`);
    }
  }
  const mem = report.memory;
  const hasMemorySection = mem && (
    mem.personal
    || mem.repos.length > 0
    || (mem.claudeAutoMemory && mem.claudeAutoMemory.folders.length > 0)
    || mem.mcpSplitBrain?.splitBrain
  );
  if (hasMemorySection) {
    lines.push('', 'Memory');
    if (mem.personal) {
      const p = mem.personal;
      const stats = p.status === 'ok' ? ` (${p.lines}L, ${p.topicCount} topic(s))` : '';
      lines.push(`  ${p.status.padEnd(11)} personal: ${p.path}${stats}`);
    }
    for (const r of mem.repos) {
      const stats = r.status === 'ok' ? ` (${r.lines}L, ${r.topicCount} topic(s)${r.gitIgnored === false ? ', NOT ignored' : ''})` : '';
      lines.push(`  ${r.status.padEnd(11)} ${r.label}${stats}`);
    }
    if (mem.claudeAutoMemory && mem.claudeAutoMemory.folders.length > 0) {
      lines.push(`  claude-auto ${mem.claudeAutoMemory.folders.length} folder(s) under ${mem.claudeAutoMemory.projectsDir}`);
      for (const f of mem.claudeAutoMemory.folders) {
        const flags = [f.oversized ? 'oversized' : null, f.duplicate ? 'duplicate' : null, f.overlap ? 'overlap' : null, f.orphaned ? 'orphan' : null].filter(Boolean).join(', ');
        lines.push(`              ${f.key}: ${f.fileCount} file(s)${f.memoryLines !== null ? `, ${f.memoryLines}L` : ''}${flags ? ` [${flags}]` : ''}`);
      }
    }
    if (mem.mcpSplitBrain?.splitBrain) {
      lines.push(`  split-brain MCP MEMORY_FILE_PATH has ${mem.mcpSplitBrain.distinctPaths.length} distinct path(s)`);
    }
  }
  if (report.warnings.length) {
    lines.push('', `Warnings (${report.warnings.length})`);
    for (const w of report.warnings) lines.push(`  WARN  ${w}`);
  }
  if (report.errors.length) {
    lines.push('', `Errors (${report.errors.length})`);
    for (const e of report.errors) lines.push(`  ERR   ${e}`);
  }
  lines.push('', `Status: ${report.ok ? 'OK' : 'FAILED'} (${report.errors.length} error(s), ${report.warnings.length} warning(s))`);
  return lines.join('\n') + '\n';
}
