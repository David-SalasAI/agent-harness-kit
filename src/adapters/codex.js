// OpenAI Codex. Agent files: TOML with name, description, developer_instructions, and optional model and
// model_reasoning_effort. The marker is a TOML comment on the first line.
import path from 'node:path';
import { markerText, quoted, toLf } from '../format.js';

/** A TOML multi-line string: literal when the text allows it (readable), basic with escapes otherwise. */
function tomlMultiline(text) {
  if (!text.includes("'''") && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return `'''\n${text}\n'''`;
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return `"""\n${escaped}\n"""`;
}

export default {
  id: 'codex',
  title: 'OpenAI Codex',
  homeEnv: 'CODEX_HOME',
  homeDirName: '.codex',
  agentExtension: '.toml',
  roleKeys: [],
  globalInstructions: { file: 'AGENTS.md', mode: 'symlink' },

  locations({ scope, home, project, agentsSkillsDir }) {
    if (scope === 'project') {
      return { agentsDir: path.join(project, '.codex', 'agents'), skillsDir: path.join(project, '.agents', 'skills') };
    }
    return { agentsDir: path.join(home, 'agents'), skillsDir: agentsSkillsDir };
  },

  render({ role, model, effort }) {
    const lines = [`# ${markerText(role.name)}`, `name = ${quoted(role.name)}`, `description = ${quoted(role.description)}`];
    if (model) lines.push(`model = ${quoted(model)}`);
    if (effort) lines.push(`model_reasoning_effort = ${quoted(effort)}`);
    lines.push(`developer_instructions = ${tomlMultiline(role.body)}`, '');
    return lines.join('\n');
  },

  isGenerated(text, roleName) {
    return toLf(text).startsWith(`# ${markerText(roleName)}\n`);
  },
};
