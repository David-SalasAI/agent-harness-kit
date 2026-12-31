// Google Antigravity. Agent files: Markdown with YAML front matter (name, description, subagent, mainAgent, tools, model).
//
// Two things differ from the other Markdown harnesses:
//   - `tools` is always written. Antigravity gives an agent with no `tools` line only a small read-only default set, and it
//     enforces the list it is given. A tool name it does not know can hang the subagent, so only its six native names are
//     ever written; anything else is an error here, not in the harness.
//   - `model` accepts only `inherit`, `flash` or `pro`, and there is no effort field.
//
// Everything is installed as ONE plugin the kit owns: <home>/config/plugins/agent-harness-kit/ at user scope and
// <project>/.agents/plugins/agent-harness-kit/ at project scope, holding plugin.json, agents/<role>.md and
// skills/<skill>/. A live run (27 November 2026) showed plugins load in the desktop app and the VS Code extension, inside
// and outside a project, while the shared ~/.agents/skills is read only in a project and its links are skipped. Skills in
// the plugin are therefore always real copies, never links (skillsMode 'copy'), and nothing is written to
// ~/.gemini/config/agents or ~/.gemini/config/skills.
import path from 'node:path';
import { KIT, isGeneratedMarkdown, quoted, renderMarkdownAgent, toLf, yamlScalar } from '../format.js';

export const NATIVE_TOOLS = ['read_file', 'edit_file', 'write_file', 'run_command', 'manage_task', 'search_web'];
export const MODELS = ['inherit', 'flash', 'pro'];

/** Claude Code tool name -> the Antigravity tools that cover it. */
const FROM_CLAUDE = {
  Read: ['read_file'], Glob: ['read_file'], Grep: ['read_file'],
  Edit: ['edit_file'], MultiEdit: ['edit_file'], NotebookEdit: ['edit_file'],
  Write: ['write_file'],
  Bash: ['run_command', 'manage_task'],
  WebSearch: ['search_web'], WebFetch: ['search_web'],
};

/** The plugin's folder name and manifest name. Antigravity keys a plugin by its folder; names share one namespace. */
export const PLUGIN_NAME = KIT;

/**
 * plugin.json: plain JSON (Antigravity parses it as JSONC). `generatedBy` is the kit's marker; Antigravity discards an
 * unknown top-level field without error (its built-in plugin skill, read 27 November 2026), so the marker is inert there.
 */
function renderManifest() {
  return JSON.stringify({
    name: PLUGIN_NAME,
    description: 'Subagent roles that route delegated work to a suitable model tier, and the skills that go with them. Generated; rerun the generator to change it.',
    generatedBy: KIT,
  }, null, 2) + '\n';
}

/** The manifest's text as JSON.parse should see it: a leading byte-order mark (an editor may add one) dropped. */
function manifestJson(text) {
  return toLf(text).replace(/^\uFEFF/, '');
}

/** True only for a manifest this kit generated: valid JSON whose `generatedBy` is exactly the kit's name. */
function isGeneratedManifest(text) {
  try { return JSON.parse(manifestJson(text))?.generatedBy === KIT; } catch { return false; }
}

const KIT_VALUE = (key) => new RegExp(`"${key}"\\s*:\\s*"${KIT.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}"`);

/**
 * True for a manifest that no longer parses as JSON (comments added, for example) but still names the kit as
 * `generatedBy` or `name`: most likely the kit's own, edited. It is still left alone, but reported as such.
 */
function looksGeneratedManifest(text) {
  try {
    JSON.parse(manifestJson(text));
    return false;
  } catch {
    return KIT_VALUE('generatedBy').test(text) || KIT_VALUE('name').test(text);
  }
}

const list = (value) => value.split(',').map((item) => item.trim()).filter(Boolean);

/**
 * The native tools for a role, always a non-empty subset of NATIVE_TOOLS in canonical order.
 * `antigravity-tools` (native names) wins; else the role's Claude Code allow list is translated; else its deny list is
 * subtracted from all six (a native tool is removed when any Claude tool that maps to it is denied: the stricter reading).
 */
export function nativeTools(own = {}, claude = {}) {
  let chosen;
  if (own.tools !== undefined) {
    chosen = list(own.tools);
    const bad = chosen.filter((name) => !NATIVE_TOOLS.includes(name));
    if (bad.length) throw new Error(`antigravity-tools: unknown tool ${bad.map((name) => `"${name}"`).join(', ')} (allowed: ${NATIVE_TOOLS.join(', ')})`);
  } else {
    chosen = claude.tools === undefined ? [...NATIVE_TOOLS] : list(claude.tools).flatMap((name) => FROM_CLAUDE[name] ?? []);
    const denied = new Set(list(claude['disallowed-tools'] ?? '').flatMap((name) => FROM_CLAUDE[name] ?? []));
    chosen = chosen.filter((name) => !denied.has(name));
  }
  const tools = NATIVE_TOOLS.filter((name) => chosen.includes(name));
  if (tools.length === 0) throw new Error('the role maps to no Antigravity tool; set antigravity-tools');
  return tools;
}

export default {
  id: 'antigravity',
  title: 'Google Antigravity',
  homeEnv: null,
  homeDirName: '.gemini',
  // ~/.gemini alone is also Gemini CLI's home: Antigravity counts as installed only with one of these inside it.
  installMarkers: ['antigravity', 'config'],
  agentExtension: '.md',
  roleKeys: ['tools'],
  globalInstructions: { file: 'AGENTS.md', mode: 'symlink' },
  headless: {
    binary: 'agy',
    readOnly: 'unverified',
    verified: null,
    billingMode: 'subscription-or-payg',
    meteredEnvVars: ['GEMINI_API_KEY'],
    billingSummary: 'shares your plan quota (5h/weekly on personal Pro/Ultra and Workspace Team plans). Traps: personal AI Credit overages spend paid credits at 100%; Workspace Team third-party models (e.g. Claude) require org PAYG AI credits; Workspace PAYG, GCP Project PAYG, and GEMINI_API_KEY BYOK are consumption-only',
    readOnlyNote: 'unverified live: headless read-only review flags have not been smoke-tested in this kit',
    caveats: ['Plugin model tiers (flash, pro, inherit) are not CLI model IDs; check `agy models` for your account tier before passing --model. Overriding harnesses.antigravity.models.* to a CLI ID conflicts with Antigravity as a host harness (exclude antigravity via --harness if you do so).'],
    cliModel(model) {
      return model && !MODELS.includes(model) ? model : null;
    },
    reviewCommand({ model, quote = (v) => v }) {
      const cliModel = model && !MODELS.includes(model) ? model : null;
      return [
        'agy -p "<brief>"',
        cliModel ? `--model ${quote(cliModel)}` : null,
      ].filter(Boolean).join(' ');
    },
  },
  // Antigravity skips linked skill folders, so the kit always copies into the plugin, whatever --skills says.
  skillsMode: 'copy',
  skillsModeReason: 'copied, not linked: Antigravity does not load linked skills',
  plugin: { name: PLUGIN_NAME, render: renderManifest, isGenerated: isGeneratedManifest, looksGenerated: looksGeneratedManifest },

  locations({ scope, home, project }) {
    const pluginDir = scope === 'project'
      ? path.join(project, '.agents', 'plugins', PLUGIN_NAME)
      : path.join(home, 'config', 'plugins', PLUGIN_NAME);
    return { pluginDir, agentsDir: path.join(pluginDir, 'agents'), skillsDir: path.join(pluginDir, 'skills') };
  },

  render({ role, model }) {
    if (model && !MODELS.includes(model)) throw new Error(`Antigravity model "${model}" for ${role.name} must be one of ${MODELS.join(', ')}`);
    const tools = nativeTools(role.harness.antigravity, role.harness.claude);
    return renderMarkdownAgent([
      ['name', quoted(role.name)],
      ['description', quoted(role.description)],
      ['subagent', 'true'],
      ['mainAgent', 'false'],
      ['tools', `[${tools.join(', ')}]`],
      ['model', model && yamlScalar(model)],
    ], role.name, role.body);
  },

  isGenerated: isGeneratedMarkdown,
};
