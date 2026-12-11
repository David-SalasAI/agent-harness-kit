// GitHub Copilot (Copilot CLI and Copilot in VS Code). Agent files: Markdown with YAML front matter (name, description, model).
// The model is a single ID string (documented for the CLI and VS Code); a tier mapped to null writes no line, so the agent inherits.
// Custom agent files have no effort field here: reasoning-effort is documented for VS Code only.
import path from 'node:path';
import { isGeneratedMarkdown, quoted, renderMarkdownAgent, yamlScalar } from '../format.js';

export default {
  id: 'copilot',
  title: 'GitHub Copilot',
  homeEnv: 'COPILOT_HOME',
  homeDirName: '.copilot',
  agentExtension: '.agent.md',
  roleKeys: [],
  globalInstructions: { file: 'copilot-instructions.md', mode: 'symlink' },

  locations({ scope, home, project, agentsSkillsDir }) {
    if (scope === 'project') {
      // Copilot also reads .claude/skills in a repository; the kit installs there only for Claude Code.
      return {
        agentsDir: path.join(project, '.github', 'agents'), skillsDir: path.join(project, '.agents', 'skills'),
        extraSkillsDirs: [path.join(project, '.claude', 'skills')],
      };
    }
    return { agentsDir: path.join(home, 'agents'), skillsDir: agentsSkillsDir };
  },

  render({ role, model }) {
    return renderMarkdownAgent([
      ['name', quoted(role.name)],
      ['description', quoted(role.description)],
      ['model', model && yamlScalar(model)],
    ], role.name, role.body);
  },

  isGenerated: isGeneratedMarkdown,
};
