// Claude Code. Agent files: Markdown with YAML front matter (name, description, model, effort, tools, disallowedTools).
import path from 'node:path';
import { isGeneratedMarkdown, quoted, renderMarkdownAgent, yamlScalar } from '../format.js';

export default {
  id: 'claude',
  title: 'Claude Code',
  homeEnv: 'CLAUDE_CONFIG_DIR',
  homeDirName: '.claude',
  agentExtension: '.md',
  roleKeys: ['tools', 'disallowed-tools'],
  globalInstructions: { file: 'CLAUDE.md', mode: 'claude-import' },

  locations({ scope, home, project }) {
    const base = scope === 'project' ? path.join(project, '.claude') : home;
    return { agentsDir: path.join(base, 'agents'), skillsDir: path.join(base, 'skills') };
  },

  render({ role, model, effort }) {
    const own = role.harness.claude ?? {};
    return renderMarkdownAgent([
      ['name', quoted(role.name)],
      ['description', quoted(role.description)],
      ['model', model && yamlScalar(model)],
      ['effort', effort && yamlScalar(effort)],
      ['tools', own.tools && yamlScalar(own.tools)],
      ['disallowedTools', own['disallowed-tools'] && yamlScalar(own['disallowed-tools'])],
    ], role.name, role.body);
  },

  isGenerated: isGeneratedMarkdown,
};
