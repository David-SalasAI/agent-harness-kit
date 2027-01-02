// Fixed and paired cross-lab routing for the `reviewer` role.
// Resolves the target harness CLI command from tiers/defaults.json (never hardcoding model IDs),
// checks PATH availability without executing binaries, and surfaces read-only isolation and billing warnings
// without ever reading or printing credential values.
import fs from 'node:fs';
import path from 'node:path';
import { profiles } from '../skills/adversarial-review/route.mjs';
import { resolveEffort, resolveModel } from './tiers.js';

export const unpairedNotice = 'Unpaired review. Every deliverable needs an approved different lab. Verify the route manually or set roles.reviewer.harness=paired. Hold when unavailable.';

const PAIRINGS = [
  { authorLab: 'anthropic', targetId: 'codex' },
  { authorLab: 'openai', targetId: 'claude' },
];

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
  const config = settings?.roles?.reviewer;
  const targetId = config?.harness;
  if (!targetId) return null;
  const resolve = (id, tier, effort) => resolveRoute(
    allAdapters.find((adapter) => adapter.id === id),
    settings.harnesses?.[id], config.tier ?? tier, config.effort ?? effort,
  );
  if (targetId === 'paired') {
    return {
      mode: 'paired',
      routes: PAIRINGS.map((pair) => ({
        ...pair,
        pinned: (config.tier !== undefined && config.tier !== 'top') ||
          (config.effort !== undefined && config.effort !== 'max'),
        profiles: Object.fromEntries(Object.entries(profiles).map(([name, { tier, effort }]) => {
          const route = resolve(pair.targetId, tier, effort);
          return [name, route && {
            ...route,
            command: route.model && route.effort ? route.command : null,
          }];
        })),
      })),
    };
  }
  return resolve(targetId, role?.tier ?? 'session', role?.effort ?? 'high');
}

function resolveRoute(target, table, tier, effortName) {
  if (!target?.headless || !table) return null;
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
  if (route.mode === 'paired') return renderPairedSection(route);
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

function criticalWarning({ profiles: { behavior, critical }, pinned, targetId }) {
  if (!critical?.command) return null;
  if (pinned || critical.effort === behavior?.effort || critical.tier !== 'top') {
    return 'Paired reviewer "' + targetId + '" critical profile is pinned or shares behavior effort. Verify the highest approved setting and any required floor before dispatch. Hold a mismatch.';
  }
  return null;
}

const profileLabel = (name, profile) => profile?.command
  ? `${name}: model ${profile.model}, effort ${profile.effort}`
  : `${name}: hold (explicit model and effort required)`;

function renderPairedSection({ routes }) {
  const lines = [
    '## Paired adversarial review',
    '',
    'The original parent uses the adversarial-review skill to select the profile from the review intent. Confirm the actual author lab from execution evidence and match a row below. The host, role name and model label do not establish the author lab. Confirm the reviewer will run in the different lab shown. For another known lab use the skill to select a verified independent lab under separate approval. Hold if the author is unknown, a matching route is unavailable, or required capabilities cannot be verified.',
    '',
    'Honor explicit user choices for model and effort. Hold conflicting requirements for the parent to resolve. Before dispatch verify provider, model, effort, billing, data egress permission and required isolation. Confirm the executed lab and model. Record requested and observed effort separately. Mark unreported effort unknown and hold if proof is required or a value conflicts.',
    '',
    'Access restriction is independent of profile. For scoped access, enforce the minimum access permitted by the brief. For restricted access, send screened evidence only after verifying tools, MCP, hooks and repository access are disabled. If required isolation cannot be assured, keep the review pending.',
    '',
    '**In T3 Code** (including a trusted parent assignment marked `Host: T3 Code`): The original parent checks `orchestrator_capabilities` and uses a fresh `delegate_task` on the approved provider instance with the resolved model and matching `target.options`. Standalone commands and flags do not transfer. Follow agent-delegation for native dispatch and evidence.',
    '',
    'A child already assigned this review on the verified target performs the review directly. If misrouted, unassigned or blocked, report the gap to the parent and keep the review pending. Never spawn another reviewer, launch a CLI, retry through another harness or fall back to the author lab from a child.',
    '',
    '### Review profiles',
  ];
  for (const pair of routes) {
    lines.push('', `Author lab ${pair.authorLab} → reviewer ${pair.targetId}`);
    const warning = criticalWarning(pair);
    if (warning) lines.push(warning);
    for (const [name, profile] of Object.entries(pair.profiles)) lines.push(`- ${profileLabel(name, profile)}`);
  }
  lines.push('', '### Standalone only (outside T3 Code)', '',
    'Only the original parent may use these commands. Send only the approved brief and diff or revision. These examples do not enforce restricted isolation. Check available CLI options and billing first. The command moves review material to a different provider.');
  for (const pair of routes) {
    lines.push('', `#### Author lab ${pair.authorLab} → reviewer ${pair.targetId}`);
    for (const [name, profile] of Object.entries(pair.profiles)) {
      if (profile?.command) lines.push('', `- ${name}`, '', '```sh', profile.command, '```');
    }
    const route = Object.values(pair.profiles).find(Boolean);
    if (route) {
      lines.push('', `- Read-only: ${route.readOnly} — ${route.readOnlyNote}.`,
        `- Billing: ${route.billingMode} — ${route.billingSummary}.`);
      for (const caveat of route.caveats) lines.push(`- Caveat: ${caveat}`);
    }
  }
  return lines.join('\n');
}

/** Rows shared by the plan and doctor text displays. */
export function pairedReviewerAuditRows({ routes }) {
  return routes.flatMap((pair) => {
    const route = Object.values(pair.profiles).find(Boolean);
    return [
      `  target  author lab ${pair.authorLab} → ${pair.targetId}`,
      ...Object.entries(pair.profiles).map(([name, profile]) => `          ${profileLabel(name, profile)}`),
      ...(route ? [
        `  cli     ${pair.binaryPath ?? `NOT FOUND on PATH (${route.binary})`} (standalone only)`,
        `  safety  read-only: ${route.readOnly} (${route.readOnlyNote})`,
        `  billing ${route.billingMode} (${route.billingSummary})`,
      ] : []),
    ];
  });
}

/** Read-only audit of `roles.reviewer.harness`: PATH resolution, shim shadowing, metered env presence, read-only & billing warnings. */
export function auditCrossLabReviewer({ settings, role, allAdapters, env = {}, platform = process.platform }) {
  const route = resolveCrossLabReviewer({ settings, role, allAdapters });
  if (!route) return null;
  if (route.mode !== 'paired') return auditRoute(route, env, platform);
  const routes = route.routes.map((pair) => {
    const diagnostics = Object.values(pair.profiles).find(Boolean);
    const { binaryPath = null, allMatches = [], meteredEnvVarsPresent = [], warnings = [] } =
      diagnostics ? auditRoute(diagnostics, env, platform) : {};
    for (const [name, profile] of Object.entries(pair.profiles)) {
      if (!profile?.command) warnings.push(`Paired reviewer "${pair.targetId}" profile "${name}" has no explicit model or effort mapping. Hold this review.`);
    }
    const warning = criticalWarning(pair);
    if (warning) warnings.push(warning);
    return { ...pair, binaryPath, allMatches, meteredEnvVarsPresent, warnings };
  });
  return { ...route, routes, warnings: routes.flatMap(({ warnings }) => warnings) };
}

function auditRoute(route, env, platform) {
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
