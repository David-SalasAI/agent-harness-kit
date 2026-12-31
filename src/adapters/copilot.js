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
  headless: {
    binary: 'copilot',
    readOnly: 'sandbox',
    verified: '2026-12-31 (1.0.129 --help)',
    billingMode: 'credits-or-multiplier',
    meteredEnvVars: [],
    billingSummary: 'bills AI credits per token (input/cache/output; paid overage only if enabled) on current plans, or 1 x model multiplier per prompt on legacy annual plans',
    readOnlyNote: 'MXC OS sandbox (--sandbox) plus --allow-tool / --deny-tool filters (deny wins); Windows requires BaseContainer OS support',
    caveats: ['On Windows, a VS Code shim named copilot can shadow the standalone Copilot CLI on PATH. Use --max-ai-credits to cap spend on AI-credit plans.'],
    reviewCommand({ model, effort, quote = (v) => v }) {
      return [
        'copilot -p "<brief>"',
        model ? `--model ${quote(model)}` : null,
        effort ? `--reasoning-effort ${quote(effort)}` : null,
        "--sandbox --allow-tool='read,shell(git diff:*),shell(git status:*),shell(git log:*)' --deny-tool='write,shell(git push)' --no-ask-user -s",
      ].filter(Boolean).join(' ');
    },
  },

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
