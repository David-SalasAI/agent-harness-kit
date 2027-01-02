// Cross-lab CLI routing for the `reviewer` role (v1).
// Resolves the target harness CLI command from tiers/defaults.json (never hardcoding model IDs),
// checks PATH availability without executing binaries, and surfaces read-only isolation and billing warnings
// without ever reading or printing credential values.
import fs from 'node:fs';
import path from 'node:path';
import { resolveEffort, resolveModel } from './tiers.js';

function isPresentEnv(env, name, platform) {
  const value = getEnvInsensitive(env, name, platform);
  return typeof value === 'string' && value.trim() !== '';
}

function getEnvInsensitive(env, name, platform) {
  if (!env || typeof env !== 'object') return undefined;
  if (Object.hasOwn(env, name)) return env[name];
  if (platform !== 'win32') return undefined;
  const upper = name.toUpperCase();
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === upper);
  return key === undefined ? undefined : env[key];
}

function isWindowsShim(filePath) {
  return /[/\\]copilot-shim[/\\]copilot(\.(exe|cmd|bat|com))?$/i.test(filePath);
}

/** Leaves safe identifier tokens bare; single-quotes anything else for POSIX shells. */
export function shQuote(value) {
  const text = String(value);
  if (/^[A-Za-z0-9._:/@+-]+$/.test(text)) return text;
  return `'${text.replace(/'/g, "'\\''")}'`;
}

function isExecutableFile(filePath, platform) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (platform === 'win32') return true;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Finds all matching executables for `binary` on PATH without running them. */
export function findExecutables(binary, { env = {}, platform = process.platform } = {}) {
  const pathValue = getEnvInsensitive(env, 'PATH', platform) ?? '';
  if (!pathValue) return [];
  const sep = platform === 'win32' ? ';' : ':';
  const rawPathext = platform === 'win32' ? (getEnvInsensitive(env, 'PATHEXT', platform) ?? '.COM;.EXE;.BAT;.CMD') : '';
  const exts = platform === 'win32'
    ? rawPathext.split(';').map((e) => e.trim()).filter(Boolean)
    : [''];
  const matches = [];
  const seen = new Set();
  for (const rawDir of pathValue.split(sep)) {
    let dir = rawDir.trim();
    if (platform === 'win32' && dir.length >= 2 && dir.startsWith('"') && dir.endsWith('"')) {
      dir = dir.slice(1, -1).trim();
    }
    if (!dir) continue;
    const candidates = platform === 'win32' && !path.extname(binary)
      ? exts.flatMap((ext) => [path.join(dir, binary + ext), path.join(dir, binary + ext.toLowerCase())])
      : [path.join(dir, binary)];
    for (const candidate of candidates) {
      const key = platform === 'win32' ? candidate.toLowerCase() : candidate;
      if (seen.has(key)) continue;
      if (isExecutableFile(candidate, platform)) {
        seen.add(key);
        matches.push(candidate);
      }
    }
  }
  return matches;
}

/**
 * Resolves the configured cross-lab reviewer route, or null when `roles.reviewer.harness` is unset.
 * Model and effort always come from the target harness's resolved tier table.
 */
export function resolveCrossLabReviewer({ settings, role = { name: 'reviewer', tier: 'session', effort: 'high' }, allAdapters }) {
  const targetId = settings?.roles?.reviewer?.harness;
  if (!targetId) return null;
  const target = allAdapters.find((adapter) => adapter.id === targetId);
  if (!target?.headless) return null;
  const table = settings.harnesses?.[target.id];
  if (!table) return null;
  const tier = settings.roles?.reviewer?.tier ?? role.tier ?? 'session';
  const effortName = settings.roles?.reviewer?.effort ?? role.effort ?? 'high';
  const model = resolveModel(table, tier, target.id);
  const effort = resolveEffort(table, effortName, target.id);
  const headless = target.headless;
  const cliModel = headless.cliModel ? headless.cliModel(model) : model;
  const billingMode = headless.billingForModel ? headless.billingForModel(cliModel) : headless.billingMode;
  const command = headless.reviewCommand({ model, effort, quote: shQuote });
  return {
    targetId: target.id,
    targetTitle: target.title,
    binary: headless.binary,
    tier,
    model: cliModel,
    tierModel: model,
    effort,
    readOnly: headless.readOnly,
    readOnlyNote: headless.readOnlyNote,
    billingMode,
    billingSummary: headless.billingSummary,
    meteredEnvVars: headless.meteredEnvVars ?? [],
    verified: headless.verified,
    caveats: headless.caveats ?? [],
    command,
  };
}

/** Renders the deterministic cross-lab delegation instructions appended to a host harness's reviewer agent. */
export function renderCrossLabSection(route) {
  const lines = [
    '## Cross-lab review route',
    '',
    `Target: \`${route.targetTitle}\` (\`${route.targetId}\`, model \`${route.model ?? 'harness default'}\`, effort \`${route.effort ?? 'not set'}\`).`,
    '',
    '**In T3 Code** (including a trusted parent assignment marked `Host: T3 Code` even without T3 tools): The parent follows the agent-delegation skill. Check `orchestrator_capabilities` and send a fresh `delegate_task` directly to the approved provider instance with the matching model and `target.options`. Verify billing and required isolation independently. The CLI flags below do not transfer. A child already assigned this review on the approved target reviews directly. If misrouted or unable to satisfy a requirement, report the gap to the parent and leave the review pending. Never launch a CLI, another reviewer or a substitute from the child.',
    '',
    ...(route.targetId === 'claude' ? [
      'The original parent may only prepare a handoff for the separately authorized isolated review in agent-delegation when isolation alone blocks dispatch. Respect host restrictions. The standalone command below is insufficient for that procedure.',
      '',
    ] : []),
    '### Standalone only (outside T3 Code)',
    '',
    `Run this review via the \`${route.targetTitle}\` CLI. Pass the brief, affected invariants and diff/range to the command below, then report its ranked findings and final verdict without modifying the checkout.`,
    '',
    '```sh',
    route.command,
    '```',
    '',
    `- **Read-only enforcement:** \`${route.readOnly}\` — ${route.readOnlyNote}.`,
    `- **Billing / tokens:** \`${route.billingMode}\` — ${route.billingSummary}.`,
    '- **Data egress:** invoking a separate harness CLI sends the diff and brief to a second vendor/provider.',
  ];
  for (const caveat of route.caveats) lines.push(`- **Caveat:** ${caveat}`);
  lines.push('- An explicit user instruction in the prompt always overrides this route.');
  return lines.join('\n');
}

/** Read-only audit of `roles.reviewer.harness`: PATH resolution, shim shadowing, metered env presence, read-only & billing warnings. */
export function auditCrossLabReviewer({ settings, role, allAdapters, env = {}, platform = process.platform }) {
  const route = resolveCrossLabReviewer({ settings, role, allAdapters });
  if (!route) return null;
  const warnings = [];
  const matches = findExecutables(route.binary, { env, platform });
  const binaryPath = matches[0] ?? null;
  const shimShadow = platform === 'win32' && route.targetId === 'copilot' && binaryPath !== null && isWindowsShim(binaryPath);

  if (!binaryPath) {
    warnings.push(`Cross-lab reviewer "${route.targetId}" CLI ("${route.binary}") was not found on PATH.`);
  } else if (shimShadow) {
    warnings.push(`Cross-lab reviewer "copilot" resolves first to a VS Code shim (${binaryPath}), which may fail unless the standalone Copilot CLI precedes it on PATH.`);
  }
  const setMetered = route.meteredEnvVars.filter((name) => isPresentEnv(env, name, platform));
  if (setMetered.length > 0) {
    warnings.push(`Cross-lab reviewer "${route.targetId}" sees ${setMetered.join(', ')} set in the environment, which overrides subscription login and bills pay-per-token API usage (values not inspected).`);
  }
  if (route.readOnly === 'none') {
    warnings.push(`Cross-lab reviewer "${route.targetId}" has no built-in sandbox or approval prompt; run it only inside a container/VM or choose codex, claude or copilot.`);
  } else if (route.readOnly === 'weak') {
    warnings.push(`Cross-lab reviewer "${route.targetId}" has no built-in OS read-only sandbox flag; isolate with -w or restrict toolsets with -t.`);
  } else if (route.readOnly === 'unverified') {
    warnings.push(`Cross-lab reviewer "${route.targetId}" headless flags are not verified live in this kit; verify read-only flags and \`agy models\` IDs before relying on it.`);
  }
  if (route.billingMode === 'metered') {
    warnings.push(`Cross-lab reviewer "${route.targetId}" resolves to a metered route (${route.model}); every review consumes pay-per-token balance instead of a subscription allowance.`);
  } else if (route.billingMode === 'credits-or-multiplier') {
    warnings.push(`Cross-lab reviewer "${route.targetId}" consumes AI credits per token on current plans (or 1 x model multiplier per prompt on legacy annual plans).`);
  } else if (route.billingMode === 'subscription-or-payg') {
    warnings.push(`Cross-lab reviewer "${route.targetId}" uses shared plan quota on Gemini models, but third-party models on Workspace Team plans and AI credit overages bill PAYG.`);
  }

  return {
    ...route,
    binaryPath,
    allMatches: matches,
    shimShadow,
    meteredEnvVarsPresent: setMetered,
    warnings,
  };
}
