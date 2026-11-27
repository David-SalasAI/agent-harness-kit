// Google Antigravity. Agent files: Markdown with YAML front matter (name, description, subagent, mainAgent, tools, model).
//
// Two things differ from the other Markdown harnesses:
//   - `tools` is always written. Antigravity gives an agent with no `tools` line only a small read-only default set, and it
//     enforces the list it is given. A tool name it does not know can hang the subagent, so only its six native names are
//     ever written; anything else is an error here, not in the harness.
//   - `model` accepts only `inherit`, `flash` or `pro`, and there is no effort field.
// Skills are not installed into the harness's own folder: it reads the shared ~/.agents/skills (and .agents/skills in a
// project), so a second copy under ~/.gemini/config/skills would appear twice.
import path from 'node:path';
import { isGeneratedMarkdown, quoted, renderMarkdownAgent, yamlScalar } from '../format.js';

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
  // Shown with every planned agent file until a live run confirms the agents folder and model values (DESIGN section 11).
  experimental: 'experimental: a live run has not yet confirmed that Antigravity loads agents from this folder',
  agentExtension: '.md',
  roleKeys: ['tools'],

  locations({ scope, home, project, agentsSkillsDir }) {
    if (scope === 'project') {
      return { agentsDir: path.join(project, '.agents', 'agents'), skillsDir: path.join(project, '.agents', 'skills') };
    }
    return { agentsDir: path.join(home, 'config', 'agents'), skillsDir: agentsSkillsDir };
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
